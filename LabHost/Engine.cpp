#include "Engine.h"

#include <windows.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <propsys.h>
#include <wrl/client.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <bitset>
#include <cctype>
#include <cmath>
#include <cstring>

using namespace juce;

namespace
{
using Microsoft::WRL::ComPtr;

long long nowTicks() noexcept
{
    LARGE_INTEGER ticks{};
    QueryPerformanceCounter(&ticks);
    return ticks.QuadPart;
}

String endpointId(IMMDevice* device)
{
    LPWSTR raw = nullptr;
    if (device == nullptr || FAILED(device->GetId(&raw))) return {};
    const String id(raw);
    CoTaskMemFree(raw);
    return id;
}

// The editor stores an endpoint ID. JUCE 7 opens devices by display name,
// numbers duplicate names and puts eMultimedia first. Keep the ID associated
// with its name and reject a changed device list instead of using a fallback.
String resolveWasapi(const String& requested, const StringArray& juceNames, double& rate)
{
    ComPtr<IMMDeviceEnumerator> enumerator;
    if (FAILED(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(enumerator.GetAddressOf()))))
        return {};

    ComPtr<IMMDevice> target, preferred;
    if (FAILED(requested.isEmpty()
                   ? enumerator->GetDefaultAudioEndpoint(eRender, eConsole, &target)
                   : enumerator->GetDevice(requested.toWideCharPointer(), &target)))
        return {};

    const auto targetId = endpointId(target.Get());
    enumerator->GetDefaultAudioEndpoint(eRender, eMultimedia, &preferred);
    const auto firstId = endpointId(preferred.Get());
    ComPtr<IMMDeviceCollection> devices;
    UINT count = 0;
    if (targetId.isEmpty() || FAILED(enumerator->EnumAudioEndpoints(eAll, DEVICE_STATE_ACTIVE, &devices))
        || FAILED(devices->GetCount(&count)))
        return {};

    StringArray ids, names;
    constexpr PROPERTYKEY friendlyName {
        { 0xa45c254e, 0xdf1c, 0x4efd, { 0x80, 0x20, 0x67, 0xd1, 0x46, 0xa8, 0x50, 0xe0 } }, 14
    };
    for (UINT i = 0; i < count; ++i)
    {
        ComPtr<IMMDevice> device;
        ComPtr<IMMEndpoint> endpoint;
        ComPtr<IPropertyStore> properties;
        EDataFlow flow{};
        if (FAILED(devices->Item(i, &device)) || FAILED(device.As(&endpoint))
            || FAILED(endpoint->GetDataFlow(&flow)) || flow != eRender
            || FAILED(device->OpenPropertyStore(STGM_READ, &properties)))
            continue;
        const auto id = endpointId(device.Get());
        PROPVARIANT value{};
        if (SUCCEEDED(properties->GetValue(friendlyName, &value)) && value.vt == VT_LPWSTR)
        {
            const int index = id == firstId ? 0 : -1;
            ids.insert(index, id);
            names.insert(index, String(value.pwszVal));
        }
        PropVariantClear(&value);
    }
    names.appendNumbersToDuplicates(false, false);
    const int index = ids.indexOf(targetId, true);
    if (index < 0 || names != juceNames || names.indexOf(names[index]) != index)
        return {};

    ComPtr<IAudioClient> client;
    WAVEFORMATEX* mix = nullptr;
    if (FAILED(target->Activate(__uuidof(IAudioClient), CLSCTX_INPROC_SERVER, nullptr,
                                reinterpret_cast<void**>(client.GetAddressOf())))
        || FAILED(client->GetMixFormat(&mix)))
        return {};
    rate = mix->nSamplesPerSec;
    CoTaskMemFree(mix);
    return names[index];
}

String resolveAsio(const String& key, const StringArray& names)
{
    // NAudio lists the registry subkey. JUCE prefers the Description value.
    if (key.isEmpty() || key.containsChar('\\')) return {};
    const auto base = "HKEY_LOCAL_MACHINE\\SOFTWARE\\ASIO\\" + key;
    if (WindowsRegistry::getValue(base + "\\CLSID").isEmpty()) return {};
    const auto description = WindowsRegistry::getValue(base + "\\Description", key);
    const int index = names.indexOf(description, true);
    if (index < 0 || names.indexOf(description, true, index + 1) >= 0) return {};
    return names[index];
}

constexpr size_t largestPreset = 512u * 1024u * 1024u;

bool presetPath(const String& path)
{
    return File::isAbsolutePath(path) && path.endsWithIgnoreCase(".vstpreset");
}

// Validate the v1 envelope before handing untrusted offsets to the SDK.
// Controller state is optional. Component state must exist and be nonempty.
// The SDK additionally compares the class ID against the loaded instrument.
bool validPreset(const MemoryBlock& data)
{
    const auto size = data.getSize();
    const auto* p = static_cast<const uint8*>(data.getData());
    if (size < 56 || size > largestPreset || std::memcmp(p, "VST3", 4) != 0
        || ByteOrder::littleEndianInt(p + 4) != 1)
        return false;
    for (int i = 8; i < 40; ++i)
        if (! std::isxdigit(p[i])) return false;

    const auto list = ByteOrder::littleEndianInt64(p + 40);
    if (list < 48 || list > size - 8 || std::memcmp(p + list, "List", 4) != 0)
        return false;
    const auto entries = ByteOrder::littleEndianInt(p + list + 4);
    if (entries > 128 || entries > (size - list - 8) / 20) return false;
    bool component = false;
    for (unsigned int i = 0; i < entries; ++i)
    {
        const auto* entry = p + list + 8 + i * 20;
        const auto offset = ByteOrder::littleEndianInt64(entry + 4);
        const auto length = ByteOrder::littleEndianInt64(entry + 12);
        if (offset < 48 || offset > list || length > list - offset) return false;
        if (std::memcmp(entry, "Comp", 4) == 0)
        {
            if (component || length == 0) return false;
            component = true;
        }
    }
    return component;
}

struct Preset : ExtensionsVisitor
{
    MemoryBlock data;
    bool restore = false, restored = false;

    void visitVST3Client(const VST3Client& client) override
    {
        if (restore) restored = client.setPreset(data);
        else         data = client.getPreset();
    }
};

bool restorePreset(AudioPluginInstance& plugin, const String& path)
{
    if (! presetPath(path)) return false;
    FileInputStream stream{File(path)};
    const auto size = stream.getTotalLength();
    if (! stream.openedOk() || size < 56 || size > static_cast<int64>(largestPreset))
        return false;
    Preset preset;
    preset.restore = true;
    if (stream.readIntoMemoryBlock(preset.data, static_cast<ssize_t>(size)) != static_cast<size_t>(size)
        || ! validPreset(preset.data))
        return false;
    plugin.getExtensions(preset);
    return preset.restored;
}

struct PluginWindow final : DocumentWindow
{
    explicit PluginWindow(AudioPluginInstance& plugin)
        : DocumentWindow(plugin.getName(), Colours::black, DocumentWindow::closeButton)
    {
        setUsingNativeTitleBar(true);
        auto* editor = plugin.createEditorIfNeeded();
        if (editor == nullptr) editor = new GenericAudioProcessorEditor(plugin);
        setResizable(editor->isResizable(), false);
        setContentOwned(editor, true);
        centreWithSize(getWidth(), getHeight());
    }

    void closeButtonPressed() override { setVisible(false); }
};
}

struct Engine::Impl final : AudioIODeviceCallback
{
    std::unique_ptr<AudioIODeviceType> type;
    std::unique_ptr<AudioIODevice> device;
    VST3PluginFormat vst3;
    std::unique_ptr<AudioPluginInstance> plugin;
    std::unique_ptr<PluginWindow> window;
    String description;
    double rate = 48000.0, frequency = 0;
    int frames = 64, outputLatency = -1, mainChannels = 0;
    bool offline = false;
    AudioBuffer<float> audio;
    MidiBuffer midi;
    std::atomic<float> gain { 1.0f };
    enum class Error { none, stopped, changed, overflow, render };
    std::atomic<Error> fault { Error::none };

    // The pipe reader publishes fully written packets. The callback consumes
    // a bounded snapshot, without waiting for the producer or allocating.
    struct Packet
    {
        long long time;
        unsigned int word, generation;
    };
    static constexpr unsigned int capacity = 4096;
    static constexpr int maxEvents = 2048; // JUCE's VST3 event conversion limit
    std::array<Packet, capacity> queue{};
    std::atomic<unsigned int> written { 0 }, read { 0 }, panicGeneration { 0 };
    unsigned int generation = 0;
    std::bitset<16 * 128> held;
    bool muted = false;
    std::atomic<unsigned int> timingVersion { 0 };
    std::atomic<long long> hits { 0 }, sumUs { 0 }, maxUs { 0 };

    ~Impl() override
    {
        if (device != nullptr)
        {
            device->stop();
            device->close();
        }
        window.reset();
        if (plugin != nullptr) plugin->releaseResources();
    }

    String openDevice(const String& output, int latencyMs, bool lowLatency)
    {
        const bool asio = output.startsWithIgnoreCase("asio:");
        const auto mode = lowLatency ? WASAPIDeviceMode::sharedLowLatency : WASAPIDeviceMode::shared;
        type.reset(asio ? AudioIODeviceType::createAudioIODeviceType_ASIO()
                        : AudioIODeviceType::createAudioIODeviceType_WASAPI(mode));
        if (type == nullptr) return asio ? "ASIO is unavailable in this build." : "WASAPI is unavailable.";
        type->scanForDevices();
        const auto names = type->getDeviceNames(false);
        const auto name = asio ? resolveAsio(output.substring(5), names)
                               : resolveWasapi(output.substring(7), names, rate);
        if (name.isEmpty())
            return asio ? "ASIO driver not found or ambiguous."
                        : "WASAPI endpoint unavailable or changed. Select the output again.";

        device.reset(type->createDevice(name, {}));
        if (device == nullptr) return "Cannot initialise audio device: " + name;
        if (asio) rate = device->getCurrentSampleRate();
        if (! (rate > 0.0)) return "Invalid device sample rate.";

        int requested = asio ? device->getDefaultBufferSize()
                             : roundToInt(rate * jlimit(3, 500, latencyMs) / 1000.0);
        if (! asio && lowLatency)
        {
            const auto sizes = device->getAvailableBufferSizes();
            if (sizes.isEmpty()) return "No low-latency periods available.";
            requested = *std::min_element(sizes.begin(), sizes.end(), [requested](int a, int b)
            {
                return std::abs(requested - a) < std::abs(requested - b);
            });
        }
        const auto error = device->open({}, BigInteger(3), rate, requested);
        if (error.isNotEmpty()) return error;
        if (! device->isOpen() || device->getActiveOutputChannels().countNumberOfSetBits() != 2)
            return "The selected device needs two active output channels.";

        frames = device->getCurrentBufferSizeSamples();
        rate = device->getCurrentSampleRate();
        outputLatency = device->getOutputLatencyInSamples();
        description = (asio ? "ASIO / " : lowLatency ? "WASAPI low latency / " : "WASAPI / ") + name;
        return {};
    }

    String open(const String& path, const String& output, int latencyMs, const String& restorePath)
    {
        if (plugin != nullptr || device != nullptr) return "A session is already open.";
        if (! File::isAbsolutePath(path) || ! path.endsWithIgnoreCase(".vst3"))
            return "Select a local VST3 instrument.";
        File file(path);
        if (! file.exists()) return "The VST3 instrument could not be found.";
        if (file.existsAsFile() && file.getParentDirectory().getFileName().equalsIgnoreCase("x86_64-win"))
        {
            const auto contents = file.getParentDirectory().getParentDirectory();
            const auto bundle = contents.getParentDirectory();
            if (contents.getFileName().equalsIgnoreCase("Contents") && bundle.hasFileExtension(".vst3"))
                file = bundle;
        }

        LARGE_INTEGER qpcFrequency{};
        if (! QueryPerformanceFrequency(&qpcFrequency)) return "No Windows performance counter.";
        frequency = static_cast<double>(qpcFrequency.QuadPart);

        offline = output.equalsIgnoreCase("offline");
        description = "Offline";
        if (! offline)
        {
            const bool wasapi = output.equalsIgnoreCase("wasapi") || output.startsWithIgnoreCase("wasapi:");
            if (! wasapi && ! output.startsWithIgnoreCase("asio:")) return "Unknown audio output.";
            const bool low = wasapi && latencyMs <= 10;
            auto error = openDevice(output, latencyMs, low);
            if (low && error.isNotEmpty())
            {
                // Older drivers can lack IAudioClient3. Retry in shared mode
                // with exactly the same endpoint selection.
                device.reset();
                error = openDevice(output, latencyMs, false);
            }
            if (error.isNotEmpty()) return error;
        }
        if (frames <= 0 || frames > 262144 || ! (rate > 0.0 && rate <= 768000.0))
            return "Invalid audio format.";
        description += " / " + String(roundToInt(rate)) + " Hz / " + String(frames) + " frames";

        OwnedArray<PluginDescription> types;
        vst3.findAllTypesForFile(types, file.getFullPathName());
        String error;
        for (auto* entry : types)
        {
            if (! entry->isInstrument) continue;
            plugin = vst3.createInstanceFromDescription(*entry, rate, frames, error);
            break;
        }
        if (plugin == nullptr)
            return error.isNotEmpty() ? error : String("No loadable x64 VST3 instrument in this module.");
        if (! plugin->acceptsMidi()) return "This instrument has no MIDI input.";

        plugin->releaseResources();
        if (restorePath.isNotEmpty() && ! restorePreset(*plugin, restorePath))
            return "Invalid, incompatible or rejected VST3 preset.";
        // Some multi-output instruments insist on all buses staying active.
        // Allocate space for those too, but route only the main bus.
        plugin->disableNonMainBuses();
        plugin->setNonRealtime(offline);
        plugin->prepareToPlay(rate, frames);
        mainChannels = plugin->getMainBusNumOutputChannels();
        if (mainChannels < 1) return "No main instrument output.";
        const int channels = jmax(plugin->getTotalNumInputChannels(), plugin->getTotalNumOutputChannels());
        audio.setSize(channels, frames);
        midi.ensureSize(maxEvents * 10);
        if (! offline)
        {
            device->start(this);
            if (! device->isPlaying()) return "Unable to start the audio output.";
        }
        return {};
    }

    void push(unsigned int word, long long ticks)
    {
        const auto command = word & 0xf0;
        const auto key = (word >> 8) & 255;
        const auto value = (word >> 16) & 255;
        if (command < 0x80 || command > 0xe0 || key > 127
            || (command != 0xc0 && command != 0xd0 && value > 127))
            return;
        if (command == 0xb0 && (key == 120 || key == 123))
        {
            ++panicGeneration;
            return;
        }
        const auto next = written.load(std::memory_order_relaxed);
        if (next - read.load(std::memory_order_acquire) == capacity)
        {
            fault = Error::overflow;
            return;
        }
        queue[next % capacity] = { ticks > 0 ? ticks : nowTicks(), word, panicGeneration.load() };
        written.store(next + 1, std::memory_order_release);
    }

    int stopNotes()
    {
        int count = 0;
        for (int i = 0; i < 16 * 128; ++i)
            if (held[i])
            {
                midi.addEvent(MidiMessage::noteOff(1 + i / 128, i % 128), 0);
                ++count;
            }
        held.reset();
        for (int channel = 1; channel <= 16 && count <= maxEvents - 3; ++channel)
        {
            midi.addEvent(MidiMessage::controllerEvent(channel, 64, 0), 0);
            midi.addEvent(MidiMessage::allSoundOff(channel), 0);
            midi.addEvent(MidiMessage::allNotesOff(channel), 0);
            count += 3;
        }
        muted = true;
        return count;
    }

    void fillMidi()
    {
        midi.clear();
        const auto end = written.load(std::memory_order_acquire);
        const auto arrival = nowTicks();
        auto cursor = read.load(std::memory_order_relaxed);
        const auto latest = panicGeneration.load();
        int remaining = maxEvents;
        if (latest != generation)
        {
            generation = latest;
            remaining -= stopNotes();
        }
        long long first = 0, newHits = 0, total = 0, peak = 0;
        int offset = 0;
        while (cursor != end && remaining > 0)
        {
            const auto event = queue[cursor++ % capacity];
            if (event.generation != generation) continue;
            --remaining;

            // No extra lookahead. Start the oldest packet immediately and
            // retain the relative spacing of subsequent events in this block.
            if (first == 0) first = event.time;
            const auto delta = static_cast<double>(event.time - first) * rate / frequency;
            offset = roundToInt(jlimit<double>(offset, frames - 1, delta));
            const auto command = event.word & 0xf0;
            const int length = command == 0xc0 || command == 0xd0 ? 2 : 3;
            midi.addEvent(&event.word, length, offset);

            if (command == 0x90 || command == 0x80)
            {
                const bool on = command == 0x90 && (event.word & 0x7f0000) != 0;
                held[(event.word & 15) * 128 + ((event.word >> 8) & 127)] = on;
                if (on)
                {
                    muted = false;
                    const double seconds = jmax(0LL, arrival - event.time) / frequency + offset / rate;
                    const auto us = std::llround(seconds * 1000000.0);
                    ++newHits;
                    total += us;
                    peak = jmax(peak, us);
                }
            }
        }
        read.store(cursor, std::memory_order_release);
        if (newHits != 0)
        {
            ++timingVersion;
            sumUs += total;
            maxUs = jmax(maxUs.load(), peak);
            hits += newHits;
            ++timingVersion;
        }
    }

    bool render() noexcept
    {
        if (fault != Error::none) return false;
        const ScopedTryLock lock(plugin->getCallbackLock());
        if (! lock.isLocked() || plugin->isSuspended()) return false;
        const ScopedNoDenormals noDenormals;
        if (plugin->getTotalNumOutputChannels() > audio.getNumChannels()
            || plugin->getTotalNumInputChannels() > audio.getNumChannels()
            || plugin->getMainBusNumOutputChannels() != mainChannels)
        {
            fault = Error::changed;
            return false;
        }
        try
        {
            audio.clear();
            fillMidi();
            plugin->processBlock(audio, midi);
            if (muted) return false;
            audio.applyGain(gain.load(std::memory_order_relaxed));
            return true;
        }
        catch (...)
        {
            fault = Error::render;
            return false;
        }
    }

    void audioDeviceIOCallbackWithContext(const float* const*, int, float* const* outputs,
                                          int channels, int samples, const AudioIODeviceCallbackContext&) override
    {
        if (samples != frames || channels != 2) fault = Error::changed;
        const bool ok = render();
        for (int c = 0; c < channels; ++c)
        {
            if (outputs[c] == nullptr) continue;
            if (! ok)
            {
                FloatVectorOperations::clear(outputs[c], samples);
                continue;
            }
            const auto* source = audio.getReadPointer(mainChannels == 1 ? 0 : c);
            for (int i = 0; i < samples; ++i)
                outputs[c][i] = std::isfinite(source[i]) ? jlimit(-1.0f, 1.0f, source[i]) : 0.0f;
        }
    }

    void audioDeviceAboutToStart(AudioIODevice* d) override
    {
        if (d->getCurrentBufferSizeSamples() != frames || d->getCurrentSampleRate() != rate)
            fault = Error::changed;
    }

    void audioDeviceStopped() override { fault = Error::stopped; }
    void audioDeviceError(const String&) override { fault = Error::stopped; }
};

Engine::Engine() : impl(std::make_unique<Impl>()) {}
Engine::~Engine() = default;

String Engine::open(String path, String output, int latencyMs, int volume, String restorePath)
{
    setVolume(volume);
    return impl->open(path, output, latencyMs, restorePath);
}

String Engine::name() const { return impl->plugin != nullptr ? impl->plugin->getName() : String(); }
String Engine::format() const { return impl->description; }
void Engine::send(unsigned int word, long long ticks) { impl->push(word, ticks); }
void Engine::panic() { ++impl->panicGeneration; }
void Engine::setVolume(int volume) { impl->gain = jlimit(0, 100, volume) / 100.0f; }

String Engine::deviceError() const
{
    switch (impl->fault.load())
    {
        case Impl::Error::none:
            if (impl->device == nullptr || impl->device->isPlaying()) return {};
            [[fallthrough]];
        case Impl::Error::stopped:  return "Audio device stopped. Reopen the host.";
        case Impl::Error::changed:  return "Audio format changed. Reopen the host.";
        case Impl::Error::overflow: return "MIDI queue overflow. Reopen the host.";
        case Impl::Error::render:   return "VST3 audio processing failed.";
    }
    return {};
}

void Engine::showEditor()
{
    if (impl->plugin == nullptr) return;
    if (impl->window == nullptr) impl->window = std::make_unique<PluginWindow>(*impl->plugin);
    impl->window->setVisible(true);
    impl->window->toFront(true);
}

bool Engine::save(String path)
{
    if (! presetPath(path) || impl->plugin == nullptr || File(path).exists()) return false;
    Preset preset;
    {
        // Never block the audio thread on a plug-in state transfer or file I/O.
        const ScopedLock lock(impl->plugin->getCallbackLock());
        impl->plugin->getExtensions(preset);
    }
    if (! validPreset(preset.data)) return false;
    TemporaryFile temporary{File(path)};
    const auto& file = temporary.getFile();
    if (! file.replaceWithData(preset.data.getData(), preset.data.getSize())) return false;
    // Publish only a complete file and do not replace an existing snapshot.
    return MoveFileExW(file.getFullPathName().toWideCharPointer(), path.toWideCharPointer(),
                       MOVEFILE_WRITE_THROUGH) != 0;
}

LabStats Engine::stats() const
{
    LabStats result;
    result.rate = roundToInt(impl->rate);
    result.frames = impl->frames;
    result.pluginSamples = impl->plugin != nullptr ? impl->plugin->getLatencySamples() : -1;
    result.outputSamples = impl->outputLatency;
    // Avoid mixing a new block's accumulated time with an earlier hit count.
    // Only the telemetry reader ever retries.
    for (;;)
    {
        const auto version = impl->timingVersion.load();
        if ((version & 1) != 0) continue;
        result.hits = impl->hits.load();
        const auto us = impl->sumUs.load();
        result.maxMs = impl->maxUs.load() / 1000.0;
        if (version != impl->timingVersion.load()) continue;
        if (result.hits > 0) result.meanMs = us / (1000.0 * result.hits);
        return result;
    }
}

float Engine::renderOffline()
{
    if (! impl->offline || impl->plugin == nullptr || ! impl->render()) return 0.0f;
    return impl->audio.getMagnitude(0, impl->frames);
}

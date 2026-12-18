#include "Engine.h"
#include <windows.h>
#include <array>
#include <atomic>
#include <future>
#include <thread>

namespace
{
using juce::String;
using juce::var;
using juce::File;
constexpr DWORD frameLimit = 65536;
constexpr auto nonceVariable = L"TD27_PRIVATE_INSTRUMENT_SESSION";

// On a synchronous Win32 handle a pending read can block a write on the
// message thread until a *second* command arrives. Use independent events.
struct PipeEvent
{
    HANDLE handle = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    ~PipeEvent() { if (handle) CloseHandle(handle); }
};

bool transfer(HANDLE pipe, void* data, DWORD size, bool writing)
{
    thread_local PipeEvent event;
    if (!event.handle) return false;
    auto* bytes = static_cast<unsigned char*>(data);
    while (size != 0)
    {
        DWORD done = 0;
        OVERLAPPED operation {};
        operation.hEvent = event.handle;
        const auto issued = writing ? WriteFile(pipe, bytes, size, nullptr, &operation)
                                    : ReadFile(pipe, bytes, size, nullptr, &operation);
        if ((!issued && GetLastError() != ERROR_IO_PENDING)
            || !GetOverlappedResult(pipe, &operation, &done, TRUE) || done == 0)
            return false;
        size -= done;
        bytes += done;
    }
    return true;
}

var readObject(HANDLE pipe)
{
    DWORD n = 0;
    if (!transfer(pipe, &n, sizeof(n), false) || n < 2 || n > frameLimit) return {};
    std::vector<char> text(n);
    if (!transfer(pipe, text.data(), n, false)) return {};
    return juce::JSON::parse(String::fromUTF8(text.data(), static_cast<int>(n)));
}

var object() { return var(new juce::DynamicObject()); }

bool sendObject(HANDLE pipe, const var& report)
{
    auto text = juce::JSON::toString(report, true);
    auto n = static_cast<DWORD>(text.getNumBytesAsUTF8());
    return n <= frameLimit && transfer(pipe, &n, sizeof(n), true)
        && transfer(pipe, const_cast<char*>(text.toRawUTF8()), n, true);
}

bool validPreset(const String& path)
{
    return File::isAbsolutePath(path) && path.endsWithIgnoreCase(".vstpreset");
}

var measurements(const LabStats& value)
{
    auto data = object();
    auto& m = *data.getDynamicObject();
    m.setProperty("Rate", value.rate);
    m.setProperty("Frames", value.frames);
    m.setProperty("PluginSamples", value.pluginSamples);
    m.setProperty("OutputSamples", value.outputSamples);
    m.setProperty("Hits", static_cast<juce::int64>(value.hits));
    m.setProperty("MeanMs", value.meanMs);
    m.setProperty("MaxMs", value.maxMs);
    return data;
}

class LabApplication final : public juce::JUCEApplication
{
    HANDLE pipe = INVALID_HANDLE_VALUE;
    std::future<void> reader;
    std::atomic<bool> closing { false };
    std::unique_ptr<Engine> engine;
    bool offline = false;

    bool connectParent()
    {
        const auto args = getCommandLineParameterArray();
        wchar_t nonce[65] {};
        auto length = GetEnvironmentVariableW(nonceVariable, nonce, 65);
        SetEnvironmentVariableW(nonceVariable, nullptr);
        if (length != 64 || !String(nonce).containsOnly("0123456789ABCDEF")
            || args.size() != 2 || args[0] != "--td27-instrument"
            || !args[1].containsOnly("0123456789")) return false;
        auto pid = static_cast<DWORD>(args[1].getLargeIntValue());
        if (!pid || pid == GetCurrentProcessId()) return false;
        auto parent = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
        if (parent == nullptr) return false;

        // Only a sibling editor holding our private pipe can supply a module path.
        wchar_t image[32768] {};
        DWORD n = 32768;
        const auto sibling = QueryFullProcessImageNameW(parent, 0, image, &n)
            && File(String(image)).getParentDirectory() ==
               File::getSpecialLocation(File::currentExecutableFile).getParentDirectory();
        if (sibling)
        {
            const auto address = std::wstring(L"\\\\.\\pipe\\TD27-Instrument-") + nonce;
            pipe = CreateFileW(address.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr,
                               OPEN_EXISTING, FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, nullptr);
        }
        ULONG server = 0;
        if (pipe == INVALID_HANDLE_VALUE || !GetNamedPipeServerProcessId(pipe, &server)
            || server != pid || WaitForSingleObject(parent, 0) != WAIT_TIMEOUT)
        {
            CloseHandle(parent);
            return false;
        }
        // A plug-in can block the message thread, even during startup or teardown.
        // Keep the original process handle so PID reuse cannot orphan this host.
        std::thread([parent] {
            if (WaitForSingleObject(parent, INFINITE) == WAIT_OBJECT_0)
                TerminateProcess(GetCurrentProcess(), 1);
            CloseHandle(parent);
        }).detach();
        return true;
    }

    void report(String state, String error = {}, juce::int64 request = 0, float peak = -1)
    {
        auto msg = object();
        auto& m = *msg.getDynamicObject();
        m.setProperty("State", state);
        if (state == "ready")
        {
            m.setProperty("Name", engine->name());
            m.setProperty("Format", engine->format());
        }
        if (state == "alive")
        {
            m.setProperty("Metrics", measurements(engine->stats()));
            if (offline) m.setProperty("Peak", peak);
        }
        if (request != 0) m.setProperty("RequestId", request);
        if (error.isNotEmpty()) m.setProperty("Error", error.substring(0, 2048));
        if (!sendObject(pipe, msg) || state == "error")
        {
            closing = true;
            quit();
        }
    }

    template<class Fn> void dispatch(Fn action)
    {
        juce::MessageManager::callAsync([this, action] {
            if (closing) return;
            try { action(); }
            catch (...) { report("error", "Lab Player command failed."); }
        });
    }

    bool command(unsigned int word, long long stamp)
    {
        const auto kind = word & 255u;
        switch (kind)
        {
            case 1: engine->panic(); break;
            case 2: dispatch([this] { engine->showEditor(); }); break;
            case 3: engine->setVolume(static_cast<int>((word >> 8) & 255)); break;
            case 4:
            {
                // In the device-free integration test only, drive a finite render
                // on the reader before accepting further commands.
                float peak = -1;
                if (offline)
                    for (int i = 0; i < 64; ++i) peak = juce::jmax(peak, engine->renderOffline());
                dispatch([this, peak] {
                    auto error = engine->deviceError();
                    if (error.isNotEmpty()) report("error", error);
                    else report("alive", {}, 0, peak);
                });
                break;
            }
            case 5:
            {
                auto req = readObject(pipe);
                if (!req.isObject()) return false;
                const auto id = static_cast<juce::int64>(req["Id"]);
                const auto path = req["Path"].toString();
                if (id <= 0) return false;
                dispatch([this, id, path] {
                    bool ok = false;
                    try { ok = validPreset(path) && !File(path).exists() && engine->save(path); }
                    catch (...) {}
                    report(ok ? "saved" : "saveFailed", {}, id);
                });
                break;
            }
            default:
                if (kind < 0x80 || kind >= 0xf0 || (word & 0xff808000u) != 0) return false;
                engine->send(word, stamp);
        }
        return true;
    }

    void receive()
    {
        try
        {
            // Fixed wire size avoids structure padding between the two languages.
            std::array<unsigned char, 12> bytes {};
            while (!closing && transfer(pipe, bytes.data(), 12, false))
            {
                unsigned int word;
                long long stamp;
                std::memcpy(&word, bytes.data(), 4);
                std::memcpy(&stamp, bytes.data() + 4, 8);
                if (closing || !command(word, stamp)) break;
            }
        }
        catch (...) {}
        if (!closing.exchange(true)) quit();
    }

    void start()
    {
        auto config = readObject(pipe);
        const auto path = config["Path"].toString();
        const auto output = config["Output"].toString();
        const auto restore = config["RestorePath"].toString();
        const int latency = config["Latency"], gain = config["Volume"];
        offline = output == "offline";
        if (!config.isObject() || config["Host"].toString() != "lab" || (int)config["Protocol"] != 1
            || !File::isAbsolutePath(path) || !path.endsWithIgnoreCase(".vst3") || !File(path).exists()
            || (!offline && output != "wasapi" && !output.startsWith("wasapi:") && !output.startsWith("asio:"))
            || latency < 1 || latency > 500
            || gain < 0 || gain > 100
            || (restore.isNotEmpty() && (!validPreset(restore) || !File(restore).existsAsFile())))
            return report("error", "Invalid Lab Player settings, module or preset.");

        engine = std::make_unique<Engine>();
        auto error = engine->open(path, output, latency, gain, restore);
        if (error.isNotEmpty()) return report("error", error);
        report("ready");
        if (!closing)
        {
            reader = std::async(std::launch::async, [this] { receive(); });
        }
    }

public:
    const String getApplicationName() override { return JUCE_APPLICATION_NAME_STRING; }
    const String getApplicationVersion() override { return JUCE_APPLICATION_VERSION_STRING; }
    bool moreThanOneInstanceAllowed() override { return true; }
    void initialise(const String&) override
    {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
        if (!connectParent()) return quit();
        dispatch([this] { start(); });
    }

    void shutdown() override
    {
        closing = true;
        if (reader.valid())
        {
            while (reader.wait_for(std::chrono::milliseconds(20)) == std::future_status::timeout)
                CancelIoEx(pipe, nullptr);
            reader.get();
        }
        engine.reset();
        if (pipe != INVALID_HANDLE_VALUE) CloseHandle(pipe);
    }
};
}

START_JUCE_APPLICATION(LabApplication)

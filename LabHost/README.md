# Lab Player for the TD-27 Editor

A Windows x64 VST3 instrument host for the [TD-27 Editor](../README.md). It generalizes the standalone Lab Player design so the editor can select an installed instrument at runtime. The original standalone player, sound libraries and plug-in sources stay separate. No specific drum instrument is required to build the host.

- [Engine.h](Engine.h) and [Engine.cpp](Engine.cpp) contain the reusable JUCE engine. The caller owns the message loop and supplies MIDI and audio settings. The engine selects the first instrument class in a VST3 file or bundle and plays its main output through the first stereo pair. It can show the instrument's own editor or a generic parameter window.
- [Main.cpp](Main.cpp) connects the engine to the private Windows pipe started by [InstrumentBridge.cs](../InstrumentBridge.cs). The executable exits when run without an editor session. Both processes run under the same account. Only open trusted plug-ins and presets.
- A layout can save standard VST3 preset data, the host and the selected devices. This depends on the state exposed by the plug-in. MIDI CC4 and channel pressure depend on VST3 controller mappings. The instrument decides how to handle cymbal chokes. The host has no separate VST2 loader, effects chain or multitrack recorder.

## Build the companion

Use a Windows x64 developer shell with CMake 3.26–3.31, Ninja and a C++17 compiler. Tested with MinGW-w64 GCC 14.3 (POSIX threads, UCRT), CMake 3.31 and JUCE 7.0.12. Start in the repository root.

```powershell
$juce = Join-Path $env:TEMP 'td27-juce-7.0.12'
git clone --branch 7.0.12 --depth 1 https://github.com/juce-framework/JUCE.git $juce
cmake -S LabHost -B LabHost/build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DJUCE_DIR=$juce"
cmake --build LabHost/build --target TD27LabHost --parallel 4
$companion = Resolve-Path 'LabHost/build/TD27LabHost_artefacts/Release/TD27-LabHost.exe'
```

WASAPI is available by default. To include ASIO, add `"-DASIO_COMMON=D:\SDKs\ASIO\common"` to the configure command, pointing to your SDK directory containing `iasiodrv.h`. Rebuild after changing that setting. The project does not vendor JUCE, the ASIO SDK or their binaries. Review the [JUCE 7 terms](https://github.com/juce-framework/JUCE/blob/7.0.12/LICENSE.md) and applicable [SDK terms](https://www.steinberg.net/developers/) before redistributing a compiled companion.

To use the official editor download, copy the companion into the same folder and refresh **VSTi**. To build both executables locally, install the .NET 10 SDK and continue with the commands below.

```powershell
dotnet publish TD27.csproj -c Release -r win-x64 --self-contained true -o artifacts/editor
Copy-Item -LiteralPath $companion -Destination artifacts/editor
& '.\artifacts\editor\TD-27 Editor.exe'
```

## Device-free integration test

The test starts in a separate process and uses the same pipe, plug-in loader, MIDI queue and preset path as the editor. Supply a trusted local instrument that responds to channel 10 notes 36 and 38. An optional second argument is a compatible `.vstpreset` file. No audio device is opened.

```powershell
dotnet build tests/Host/Host.csproj -c Release -o artifacts/test
Copy-Item -LiteralPath $companion -Destination artifacts/test
& '.\artifacts\test\Host.exe' 'D:\Instruments\Drum Kit.vst3'
```

With the companion present, the test plays the instrument in NAudio, saves a preset, restores and resaves it in Lab Player, then reopens it in a fresh NAudio process. It checks non-silent output, timing counters, panic, mute and resume. The offline render cadence has no relation to live latency. The same test also works with NAudio alone.

## Compare live timing

In **VSTi**, select the same plug-in, preset and devices in each run. Allow samples to load, play the same pattern and wait for the hit count to settle before unloading. WASAPI targets of 5 or 10 ms request a low-latency shared stream. Lab Player retries ordinary shared mode on that endpoint if necessary. ASIO takes its buffer size from the driver. Compare actual rates and callback sizes.

The editor timestamps each MIDI packet using the Windows performance counter before queueing it for the child process. The host counts positive note-ons as it schedules them for rendering. NAudio starts all queued notes at the beginning of a block. Lab Player starts the oldest packet at frame zero and preserves relative timing up to the last frame in that block. The mean and maximum include that frame offset. Each report covers the whole run. Device and plug-in delays are shown separately when available. A physical measurement from pad to audible sound requires an external reference.

## Kurzfassung

Die gebaute Datei `TD27-LabHost.exe` neben die Editor-EXE legen. Den Editor starten, unter **VSTi** die Liste aktualisieren und **Lab Player (JUCE)** wählen. Für den Vergleich das Instrument entladen und mit NAudio dasselbe Preset laden. Abtastrate, Blockgröße und Ausgabegerät prüfen. Bei aktivierter Option **VSTi-Einstellungen speichern** merkt sich der Aufbau auch den Host.

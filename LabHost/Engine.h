#pragma once

#include <juce_audio_utils/juce_audio_utils.h>

struct LabStats
{
    int rate = 0, frames = 0, pluginSamples = -1, outputSamples = -1;
    long long hits = 0;
    double meanMs = 0, maxMs = 0;
};

// One VST3 instance and audio device per process. The message thread owns
// the session. Only send, panic and setVolume run on the pipe reader thread.
class Engine
{
public:
    Engine();
    ~Engine();

    juce::String open(juce::String path, juce::String output, int latencyMs,
                      int volume, juce::String restorePath);
    juce::String name() const;
    juce::String format() const;
    juce::String deviceError() const;
    void send(unsigned int midiWord, long long qpcTicks);
    void panic();
    void setVolume(int volume);
    void showEditor();
    bool save(juce::String path);
    LabStats stats() const;
    float renderOffline();

private:
    struct Impl;
    std::unique_ptr<Impl> impl;
};

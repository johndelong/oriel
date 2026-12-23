package com.johndelong.oriel.voice;

/**
 * Removes what the speaker is playing from the microphone, so the wake word can
 * be heard over Rhys's own voice. The speaker signal must be no later than its
 * echo; anything up to the tail length earlier is absorbed by the filter.
 */
final class EchoCanceller implements AutoCloseable {
    static final int FRAME = 160; // 10 ms at 16 kHz

    static {
        System.loadLibrary("orielecho");
    }

    private final long handle;

    EchoCanceller(int tailSamples, int sampleRate) {
        handle = create(FRAME, tailSamples, sampleRate);
    }

    /** Cancels one frame. Arrays are FRAME samples; out may not alias mic. */
    void process(short[] mic, short[] speaker, short[] out) {
        process(handle, mic, speaker, out);
    }

    @Override
    public void close() {
        destroy(handle);
    }

    private static native long create(int frame, int tail, int rate);
    private static native void process(long handle, short[] mic, short[] speaker, short[] out);
    private static native void destroy(long handle);
}

package com.johndelong.oriel.voice;

import java.util.Arrays;

/**
 * What the speaker is about to play, placed on the wall clock at 16 kHz, so the
 * echo canceller can be handed the speaker signal matching each microphone
 * chunk. The page plays replies, so it reports each chunk and when it reaches
 * the speaker; this holds them until the microphone catches up.
 */
final class SpeakerReference {
    static final int RATE = 16_000;
    private static final int CAPACITY = RATE * 60;

    private final short[] ring = new short[CAPACITY];
    // Wall-clock ms of sample index 0. Indexes only grow; a slot is zeroed once
    // read, so audio is never cancelled twice.
    private long originMs = -1;
    private long readUpTo = 0;

    /** A chunk at its own sample rate, starting at the given wall-clock ms. */
    synchronized void add(short[] pcm, int sampleRate, long startsAtMs) {
        if (pcm.length == 0) return;
        if (originMs < 0) originMs = startsAtMs;
        long start = (startsAtMs - originMs) * RATE / 1000;
        int length = (int) ((long) pcm.length * RATE / sampleRate);
        for (int i = 0; i < length; i++) {
            long at = start + i;
            if (at < readUpTo || at - readUpTo >= CAPACITY) continue;
            // Linear interpolation is plenty for a reference the filter adapts to.
            double source = (double) i * sampleRate / RATE;
            int k = (int) source;
            double frac = source - k;
            int next = Math.min(k + 1, pcm.length - 1);
            ring[(int) (at % CAPACITY)] = (short) (pcm[k] * (1 - frac) + pcm[next] * frac);
        }
    }

    /** Whatever was queued will not play: the reply was cut off. */
    synchronized void clear() {
        Arrays.fill(ring, (short) 0);
    }

    /**
     * Fills dst with the speaker signal ending at the given wall-clock ms, and
     * returns whether any of it was sound.
     */
    synchronized boolean read(long endMs, short[] dst) {
        if (originMs < 0) {
            Arrays.fill(dst, (short) 0);
            return false;
        }
        long end = (endMs - originMs) * RATE / 1000;
        long start = end - dst.length;
        boolean playing = false;
        for (int i = 0; i < dst.length; i++) {
            long at = start + i;
            if (at < readUpTo || at - readUpTo >= CAPACITY) {
                dst[i] = 0;
                continue;
            }
            int slot = (int) (at % CAPACITY);
            dst[i] = ring[slot];
            ring[slot] = 0;
            if (dst[i] != 0) playing = true;
        }
        readUpTo = Math.max(readUpTo, end);
        return playing;
    }
}

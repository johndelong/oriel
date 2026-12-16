package com.johndelong.oriel.voice;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import java.nio.FloatBuffer;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.Collections;

/**
 * openWakeWord's streaming pipeline: 16 kHz PCM, 1280 samples (80 ms) at a time,
 * through a mel spectrogram, a shared speech embedding, and a per-word classifier.
 * The buffer sizes and the mel scaling match openWakeWord's own `AudioFeatures`,
 * since the classifiers were trained on exactly those features.
 */
public final class WakeWordDetector implements AutoCloseable {

    public static final int SAMPLE_RATE = 16000;
    public static final int CHUNK = 1280;

    // The mel model needs three hops of the previous chunk to produce eight
    // frames for each new one.
    private static final int MEL_CONTEXT = 160 * 3;
    private static final int MEL_BINS = 32;
    private static final int EMBEDDING_WINDOW = 76;
    private static final int MEL_FRAMES_KEPT = 970;
    private static final int EMBEDDING_SIZE = 96;
    private static final int CLASSIFIER_WINDOW = 16;

    private final OrtEnvironment env = OrtEnvironment.getEnvironment();
    private final OrtSession mel;
    private final OrtSession embedding;
    private final OrtSession classifier;
    private final String melInput;
    private final String embeddingInput;
    private final String classifierInput;

    private final float[] previous = new float[MEL_CONTEXT];
    private final ArrayDeque<float[]> melFrames = new ArrayDeque<>();
    private final ArrayDeque<float[]> embeddings = new ArrayDeque<>();

    public WakeWordDetector(byte[] melModel, byte[] embeddingModel, byte[] classifierModel) throws OrtException {
        OrtSession.SessionOptions options = new OrtSession.SessionOptions();
        options.setIntraOpNumThreads(1);
        mel = env.createSession(melModel, options);
        embedding = env.createSession(embeddingModel, options);
        classifier = env.createSession(classifierModel, options);
        melInput = mel.getInputNames().iterator().next();
        embeddingInput = embedding.getInputNames().iterator().next();
        classifierInput = classifier.getInputNames().iterator().next();
        reset();
    }

    /** Forgets everything heard so far, so audio that already fired cannot fire again. */
    public void reset() {
        Arrays.fill(previous, 0f);
        melFrames.clear();
        // openWakeWord starts from a buffer of ones, not silence.
        for (int i = 0; i < EMBEDDING_WINDOW; i++) {
            float[] ones = new float[MEL_BINS];
            Arrays.fill(ones, 1f);
            melFrames.add(ones);
        }
        embeddings.clear();
    }

    /**
     * @param chunk exactly {@link #CHUNK} samples
     * @return the classifier's score in [0, 1], or 0 until enough audio has been
     *     heard to fill the classifier's window
     */
    public float process(short[] chunk) throws OrtException {
        if (chunk.length != CHUNK) throw new IllegalArgumentException("chunk must be " + CHUNK + " samples");

        float[] samples = new float[MEL_CONTEXT + CHUNK];
        System.arraycopy(previous, 0, samples, 0, MEL_CONTEXT);
        for (int i = 0; i < CHUNK; i++) samples[MEL_CONTEXT + i] = chunk[i];
        System.arraycopy(samples, CHUNK, previous, 0, MEL_CONTEXT);

        for (float[] frame : melSpectrogram(samples)) melFrames.add(frame);
        while (melFrames.size() > MEL_FRAMES_KEPT) melFrames.poll();

        embeddings.add(embed());
        while (embeddings.size() > CLASSIFIER_WINDOW) embeddings.poll();
        if (embeddings.size() < CLASSIFIER_WINDOW) return 0f;
        return classify();
    }

    private float[][] melSpectrogram(float[] samples) throws OrtException {
        try (OnnxTensor input = OnnxTensor.createTensor(env, FloatBuffer.wrap(samples), new long[] {1, samples.length});
             OrtSession.Result result = mel.run(Collections.singletonMap(melInput, input))) {
            FloatBuffer out = ((OnnxTensor) result.get(0)).getFloatBuffer();
            int frames = out.remaining() / MEL_BINS;
            float[][] spectrogram = new float[frames][MEL_BINS];
            for (int f = 0; f < frames; f++) {
                for (int b = 0; b < MEL_BINS; b++) spectrogram[f][b] = out.get() / 10f + 2f;
            }
            return spectrogram;
        }
    }

    private float[] embed() throws OrtException {
        FloatBuffer window = FloatBuffer.allocate(EMBEDDING_WINDOW * MEL_BINS);
        int skip = melFrames.size() - EMBEDDING_WINDOW;
        for (float[] frame : melFrames) {
            if (skip-- > 0) continue;
            window.put(frame);
        }
        window.flip();
        try (OnnxTensor input = OnnxTensor.createTensor(env, window, new long[] {1, EMBEDDING_WINDOW, MEL_BINS, 1});
             OrtSession.Result result = embedding.run(Collections.singletonMap(embeddingInput, input))) {
            FloatBuffer out = ((OnnxTensor) result.get(0)).getFloatBuffer();
            float[] vector = new float[EMBEDDING_SIZE];
            out.get(vector);
            return vector;
        }
    }

    private float classify() throws OrtException {
        FloatBuffer window = FloatBuffer.allocate(CLASSIFIER_WINDOW * EMBEDDING_SIZE);
        for (float[] vector : embeddings) window.put(vector);
        window.flip();
        try (OnnxTensor input = OnnxTensor.createTensor(env, window, new long[] {1, CLASSIFIER_WINDOW, EMBEDDING_SIZE});
             OrtSession.Result result = classifier.run(Collections.singletonMap(classifierInput, input))) {
            return ((OnnxTensor) result.get(0)).getFloatBuffer().get(0);
        }
    }

    @Override
    public void close() throws OrtException {
        mel.close();
        embedding.close();
        classifier.close();
    }
}

package com.johndelong.oriel.voice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayDeque;

/**
 * Keeps the microphone open and runs the wake word on the device. Audio stays in
 * this process until the wake word fires; only then is it handed to the page,
 * starting with the buffered audio that contains the wake word itself.
 *
 * Android only lets a microphone foreground service start while the app is in
 * front, so this is started by the page, never from the boot receiver.
 */
public class VoiceService extends Service {

    public interface Listener {
        void onWake(float score);

        void onAudio(short[] chunk);

        void onSessionEnded(String reason);
    }

    private static final String TAG = "OrielVoice";
    private static final String CHANNEL = "voice";
    private static final int NOTIFICATION_ID = 1;
    private static final String MODEL_DIR = "wakeword/";

    public static final String EXTRA_THRESHOLD = "threshold";
    public static final String EXTRA_MODEL = "model";
    public static final String DEFAULT_MODEL = "hey_jarvis_v0.1.onnx";

    // Long enough to hold the wake word, so the engine hears it too.
    private static final int PRE_ROLL_CHUNKS = 25;
    // A real "hey jarvis" scores high across several chunks, while most false
    // wakes are a single spike. One dip between two high scores is allowed.
    private static final int WAKE_WINDOW = 3;
    private static final int WAKE_HITS = 2;
    // Scores kept for the log line written at each wake, so a false wake can
    // be told apart from a real one afterwards.
    private static final int SCORES_LOGGED = 8;
    // A session the page never ended (say, the page reloaded mid-conversation)
    // must not stream indefinitely.
    private static final long MAX_SESSION_MS = 10 * 60 * 1000;

    private static VoiceService running;
    private static Listener listener;

    private volatile boolean stopping;
    private volatile boolean streaming;
    private long sessionStartedAt;
    private volatile float threshold = 0.5f;
    private String model = DEFAULT_MODEL;
    private Thread worker;

    /** Starts listening, or applies new settings to the service already listening. */
    public static void start(Context context, float threshold, String model) {
        Intent intent = new Intent(context, VoiceService.class)
            .putExtra(EXTRA_THRESHOLD, threshold)
            .putExtra(EXTRA_MODEL, model);
        context.startForegroundService(intent);
    }

    /** Releases the microphone entirely. */
    public static void stop(Context context) {
        context.stopService(new Intent(context, VoiceService.class));
    }

    public static synchronized void setListener(Listener l) {
        listener = l;
        if (l == null && running != null) running.endSession("listener detached");
    }

    public static synchronized void endCurrentSession() {
        if (running != null) running.endSession("ended by page");
    }

    private static synchronized Listener listener() {
        return listener;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        if (intent != null) {
            threshold = intent.getFloatExtra(EXTRA_THRESHOLD, threshold);
            String requested = intent.getStringExtra(EXTRA_MODEL);
            if (requested != null) model = requested;
        }
        synchronized (VoiceService.class) {
            running = this;
        }
        // A page that reloaded mid-session knows nothing of it, and the wake
        // word is not listened for until it ends.
        endSession("page started listening");
        if (worker == null) {
            stopping = false;
            worker = new Thread(this::listen, "oriel-voice");
            worker.start();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        stopping = true;
        if (worker != null) worker.interrupt();
        worker = null;
        synchronized (VoiceService.class) {
            if (running == this) running = null;
        }
        if (streaming) {
            streaming = false;
            Listener l = listener();
            if (l != null) l.onSessionEnded("service stopped");
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void endSession(String reason) {
        if (!streaming) return;
        streaming = false;
        Log.i(TAG, "session ended: " + reason);
        Listener l = listener();
        if (l != null) l.onSessionEnded(reason);
    }

    private void listen() {
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "RECORD_AUDIO not granted; stopping");
            stopSelf();
            return;
        }
        try (WakeWordDetector detector = new WakeWordDetector(
                asset(MODEL_DIR + "melspectrogram.onnx"),
                asset(MODEL_DIR + "embedding_model.onnx"),
                asset(MODEL_DIR + model))) {
            Log.i(TAG, "listening for " + model + " at threshold " + threshold);
            // One recorder for the wake word and the conversation: reopening it
            // at the wake loses the words said straight after it. The audio
            // HAL cancels the speaker's echo from the capture itself.
            AudioRecord recorder = open();
            try {
                listen(recorder, detector);
            } finally {
                recorder.stop();
                recorder.release();
            }
        } catch (Exception e) {
            Log.e(TAG, "voice listener failed", e);
            stopSelf();
        }
    }

    private AudioRecord open() {
        int minBuffer = AudioRecord.getMinBufferSize(WakeWordDetector.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord recorder = new AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            WakeWordDetector.SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            Math.max(minBuffer, WakeWordDetector.CHUNK * 2) * 4);
        if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
            recorder.release();
            throw new IllegalStateException("microphone did not initialize");
        }
        recorder.startRecording();
        return recorder;
    }

    /**
     * Listens for the wake word between sessions, and streams each chunk to the
     * page during one. Everything said in a session reaches the engine as it is,
     * so there is nothing for the wake word to do until it ends.
     */
    private void listen(AudioRecord recorder, WakeWordDetector detector) throws Exception {
        ArrayDeque<short[]> preRoll = new ArrayDeque<>();
        ArrayDeque<Float> recent = new ArrayDeque<>();
        while (!stopping) {
            short[] chunk = new short[WakeWordDetector.CHUNK];
            int filled = 0;
            while (filled < chunk.length && !stopping) {
                int read = recorder.read(chunk, filled, chunk.length - filled);
                if (read < 0) throw new IllegalStateException("AudioRecord.read returned " + read);
                filled += read;
            }
            if (stopping) return;

            Listener l = listener();
            if (streaming) {
                if (l != null) l.onAudio(chunk);
                if (SystemClock.elapsedRealtime() - sessionStartedAt > MAX_SESSION_MS) endSession("session too long");
                continue;
            }

            preRoll.add(chunk);
            while (preRoll.size() > PRE_ROLL_CHUNKS) preRoll.poll();
            float score = detector.process(chunk);
            if (score > 0.1f) Log.d(TAG, "score " + score);
            recent.add(score);
            while (recent.size() > SCORES_LOGGED) recent.poll();
            if (l == null || !heardWakeWord(recent, threshold)) continue;

            Log.i(TAG, "wake word, scores " + recent + " (threshold " + threshold + ")");
            sessionStartedAt = SystemClock.elapsedRealtime();
            streaming = true;
            l.onWake(score);
            for (short[] buffered : preRoll) l.onAudio(buffered);
            // Nothing heard so far may count after the session: the detector
            // starts over, and needs over a second of new audio to score again.
            preRoll.clear();
            recent.clear();
            detector.reset();
        }
    }

    private static boolean heardWakeWord(ArrayDeque<Float> recent, float threshold) {
        int hits = 0;
        int older = recent.size() - WAKE_WINDOW;
        for (float score : recent) {
            if (older-- > 0) continue;
            if (score >= threshold) hits++;
        }
        return hits >= WAKE_HITS;
    }

    private byte[] asset(String path) throws IOException {
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private Notification notification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Voice", NotificationManager.IMPORTANCE_LOW));
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Oriel is listening for its wake word")
            .setContentText("Audio stays on this device until the wake word is heard.")
            .setOngoing(true)
            .build();
    }
}

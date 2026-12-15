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
    // Stops the same utterance from firing again as soon as a session ends.
    private static final long REARM_DELAY_MS = 1500;
    // A session the page never ended (say, the page reloaded mid-conversation)
    // must not stream indefinitely.
    private static final long MAX_SESSION_MS = 10 * 60 * 1000;

    private static VoiceService running;
    private static Listener listener;

    private volatile boolean stopping;
    private volatile boolean streaming;
    private volatile long rearmAt;
    private volatile boolean resetRequested;
    private long sessionStartedAt;
    private float threshold = 0.5f;
    private String model = DEFAULT_MODEL;
    private Thread worker;

    public static void start(Context context, float threshold, String model) {
        Intent intent = new Intent(context, VoiceService.class)
            .putExtra(EXTRA_THRESHOLD, threshold)
            .putExtra(EXTRA_MODEL, model);
        context.startForegroundService(intent);
    }

    public static void stop(Context context) {
        context.stopService(new Intent(context, VoiceService.class));
    }

    public static synchronized void setListener(Listener l) {
        listener = l;
        if (l == null && running != null) running.endSession("listener detached");
    }

    public static synchronized boolean isRunning() {
        return running != null;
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
        resetRequested = true;
        rearmAt = SystemClock.elapsedRealtime() + REARM_DELAY_MS;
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
            ArrayDeque<short[]> preRoll = new ArrayDeque<>();
            // The two phases want different capture: the wake word model was
            // trained on unprocessed speech, while a conversation needs echo
            // cancellation so the engine does not hear its own replies. Reopening
            // the recorder at each switch costs a few tens of milliseconds, which
            // the pre-roll covers on the way in.
            while (!stopping) {
                boolean conversation = streaming;
                AudioRecord recorder = open(conversation
                    ? MediaRecorder.AudioSource.VOICE_COMMUNICATION
                    : MediaRecorder.AudioSource.VOICE_RECOGNITION);
                try {
                    run(recorder, detector, preRoll, conversation);
                } finally {
                    recorder.stop();
                    recorder.release();
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "voice listener failed", e);
            stopSelf();
        }
    }

    private AudioRecord open(int source) {
        int minBuffer = AudioRecord.getMinBufferSize(WakeWordDetector.SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioRecord recorder = new AudioRecord(
            source,
            WakeWordDetector.SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            Math.max(minBuffer, WakeWordDetector.CHUNK * 2) * 4);
        if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
            recorder.release();
            throw new IllegalStateException("microphone did not initialize for source " + source);
        }
        recorder.startRecording();
        return recorder;
    }

    /** Reads until the phase changes or the service stops. */
    private void run(AudioRecord recorder, WakeWordDetector detector, ArrayDeque<short[]> preRoll, boolean conversation) throws Exception {
        while (!stopping && streaming == conversation) {
            short[] chunk = new short[WakeWordDetector.CHUNK];
            int filled = 0;
            while (filled < chunk.length && !stopping) {
                int read = recorder.read(chunk, filled, chunk.length - filled);
                if (read < 0) throw new IllegalStateException("AudioRecord.read returned " + read);
                filled += read;
            }
            if (stopping) return;

            if (conversation) {
                if (!streaming) return;
                Listener l = listener();
                if (l != null) l.onAudio(chunk);
                if (SystemClock.elapsedRealtime() - sessionStartedAt > MAX_SESSION_MS) endSession("session too long");
                continue;
            }

            if (resetRequested) {
                resetRequested = false;
                detector.reset();
                preRoll.clear();
            }
            preRoll.add(chunk);
            while (preRoll.size() > PRE_ROLL_CHUNKS) preRoll.poll();

            float score = detector.process(chunk);
            if (score > 0.1f) Log.d(TAG, "score " + score);
            Listener l = listener();
            if (score < threshold || l == null || SystemClock.elapsedRealtime() < rearmAt) continue;

            Log.i(TAG, "wake word, score " + score);
            sessionStartedAt = SystemClock.elapsedRealtime();
            streaming = true;
            l.onWake(score);
            for (short[] buffered : preRoll) l.onAudio(buffered);
            preRoll.clear();
            return;
        }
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

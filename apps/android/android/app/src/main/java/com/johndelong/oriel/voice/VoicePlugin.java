package com.johndelong.oriel.voice;

import android.Manifest;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.johndelong.oriel.display.ScreenSchedule;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * The page's handle on {@link VoiceService}. Audio reaches the page only between
 * a `wake` event and the matching `sessionEnded`, as base64 little-endian PCM16
 * at 16 kHz mono, the format the voice engine expects.
 */
@CapacitorPlugin(
    name = "OrielVoice",
    permissions = @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "microphone")
)
public class VoicePlugin extends Plugin implements VoiceService.Listener {

    @Override
    public void load() {
        VoiceService.setListener(this);
    }

    @Override
    protected void handleOnDestroy() {
        VoiceService.setListener(null);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphoneGranted");
            return;
        }
        startService(call);
    }

    @PermissionCallback
    private void microphoneGranted(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("Microphone permission was not granted", "permission-denied");
            return;
        }
        startService(call);
    }

    private void startService(PluginCall call) {
        float threshold = call.getFloat("threshold", 0.5f);
        int patience = call.getInt("patience", 1);
        String model = call.getString("model", VoiceService.DEFAULT_MODEL);
        if (threshold <= 0f || threshold >= 1f) {
            call.reject("threshold must be between 0 and 1");
            return;
        }
        if (patience < 1 || patience > 10) {
            call.reject("patience must be between 1 and 10");
            return;
        }
        if (model.contains("/") || !model.endsWith(".onnx")) {
            call.reject("model must be a file name in the app's wake word assets");
            return;
        }
        VoiceService.start(getContext(), threshold, patience, model);
        call.resolve();
    }

    /** Privacy: releases the microphone until the next start. */
    @PluginMethod
    public void stop(PluginCall call) {
        VoiceService.stop(getContext());
        call.resolve();
    }

    /** Returns to listening for the wake word; nothing more reaches the page until it fires again. */
    @PluginMethod
    public void endSession(PluginCall call) {
        VoiceService.endCurrentSession();
        call.resolve();
    }

    /** Reply audio as the page schedules it, so the microphone can cancel it. */
    @PluginMethod
    public void speaker(PluginCall call) {
        String pcm16 = call.getString("pcm16", "");
        int sampleRate = call.getInt("sampleRate", 0);
        Double startsAt = call.getDouble("startsAt");
        if (sampleRate <= 0 || startsAt == null) {
            call.reject("speaker needs pcm16, sampleRate and startsAt");
            return;
        }
        ByteBuffer bytes = ByteBuffer.wrap(Base64.decode(pcm16, Base64.DEFAULT)).order(ByteOrder.LITTLE_ENDIAN);
        short[] samples = new short[bytes.remaining() / 2];
        bytes.asShortBuffer().get(samples);
        VoiceService.speakerAudio(samples, sampleRate, startsAt.longValue());
        call.resolve();
    }

    @PluginMethod
    public void speakerStopped(PluginCall call) {
        VoiceService.speakerStopped();
        call.resolve();
    }

    @Override
    public void onWake(float score) {
        // Asking a dark panel something should light it up.
        ScreenSchedule.turnOn(getContext());
        JSObject event = new JSObject();
        event.put("score", score);
        notifyListeners("wake", event);
    }

    @Override
    public void onAudio(short[] chunk) {
        ByteBuffer bytes = ByteBuffer.allocate(chunk.length * 2).order(ByteOrder.LITTLE_ENDIAN);
        for (short sample : chunk) bytes.putShort(sample);
        JSObject event = new JSObject();
        event.put("pcm16", Base64.encodeToString(bytes.array(), Base64.NO_WRAP));
        notifyListeners("audio", event);
    }

    @Override
    public void onSessionEnded(String reason) {
        JSObject event = new JSObject();
        event.put("reason", reason);
        notifyListeners("sessionEnded", event);
    }
}

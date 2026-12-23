import { useEffect, useRef, useState } from 'react';
import type { VoiceSensitivity } from '@dashboard/shared';
import { VoiceSatelliteClient, VoiceSession, type VoiceLine, type VoicePhase, type VoiceSessionState } from 'voice-satellite';

export type { VoiceLine, VoicePhase };

/**
 * The Android app's wake word service, as Capacitor exposes it to this page.
 * Absent in an ordinary browser, where voice stays off.
 */
interface OrielVoicePlugin {
  start(options?: { threshold?: number; patience?: number; model?: string }): Promise<void>;
  stop(): Promise<void>;
  endSession(): Promise<void>;
  /** Absent from apps built before echo cancellation. */
  speaker?(audio: { pcm16: string; sampleRate: number; startsAt: number }): Promise<void>;
  speakerStopped?(): Promise<void>;
  addListener(event: 'wake', handler: (event: { score: number }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'audio', handler: (event: { pcm16: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'sessionEnded', handler: (event: { reason: string }) => void): Promise<{ remove(): Promise<void> }>;
}

function nativeVoice(): OrielVoicePlugin | null {
  const capacitor = (window as unknown as { Capacitor?: { Plugins?: { OrielVoice?: OrielVoicePlugin } } }).Capacitor;
  return capacitor?.Plugins?.OrielVoice ?? null;
}

/**
 * The detector scores every 80 ms. A score has to clear the threshold for
 * `patience` chunks in a row: a real "hey jarvis" holds its score across
 * several, while most false wakes are a single spike.
 */
export const WAKE_TUNING: Record<VoiceSensitivity, { threshold: number; patience: number }> = {
  Low: { threshold: 0.75, patience: 3 },
  Normal: { threshold: 0.6, patience: 2 },
  High: { threshold: 0.5, patience: 1 },
};

export interface Voice extends VoiceSessionState {
  /** Voice is set up and this is the Android app, so there is a microphone to switch off. */
  available: boolean;
  /** Ends the conversation now, stopping any reply, and goes back to waiting for the wake word. */
  dismiss: () => void;
}

const AVAILABILITY_CHECK_MS = 60_000;

async function voiceAvailable(): Promise<boolean> {
  try {
    const response = await fetch('/api/voice');
    return response.ok && (await response.json()).available === true;
  } catch {
    return false;
  }
}

function decode(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

/**
 * Connects the on-device wake word to the voice engine. Audio reaches this page
 * only once the wake word has fired; until then it never leaves the app. With
 * `micOff` the app releases the microphone altogether.
 */
export function useVoice({ sensitivity, micOff }: { sensitivity: VoiceSensitivity; micOff: boolean }): Voice {
  const [state, setState] = useState<VoiceSessionState>({ phase: 'off', lines: [], error: null });
  const [available, setAvailable] = useState(false);
  const sessionRef = useRef<VoiceSession | null>(null);

  useEffect(() => {
    const plugin = nativeVoice();
    if (!plugin) return undefined;
    let cancelled = false;
    const removers: Array<() => void> = [];

    void (async () => {
      // Voice is set up in Settings, possibly after this page loaded.
      while (!(await voiceAvailable())) {
        await new Promise((resolve) => setTimeout(resolve, AVAILABILITY_CHECK_MS));
        if (cancelled) return;
      }
      if (cancelled) return;

      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const client = new VoiceSatelliteClient({ url: `${scheme}://${window.location.host}/api/voice/ws`, deviceWake: true });
      const session = new VoiceSession({ client, externalAudio: true });
      sessionRef.current = session;
      removers.push(
        session.on('change', setState),
        session.on('end', () => void plugin.endSession()),
        () => {
          session.dispose();
          client.disconnect();
        },
      );
      // The app cancels Rhys's voice out of the microphone, so it needs to
      // know exactly what the speaker plays and when.
      removers.push(
        client.on('playback_audio', (audio) => void plugin.speaker?.(audio).catch(() => undefined)),
        client.on('playback_stopped', () => void plugin.speakerStopped?.().catch(() => undefined)),
      );
      client.connect();

      const subscriptions = await Promise.all([
        plugin.addListener('wake', () => session.wake()),
        plugin.addListener('audio', ({ pcm16 }) => session.pushAudio(decode(pcm16))),
        plugin.addListener('sessionEnded', () => session.hostEnded()),
      ]);
      removers.push(...subscriptions.map((s) => () => void s.remove()));
      if (!cancelled) setAvailable(true);
    })().catch((error: unknown) => {
      setState((s) => ({ ...s, phase: 'off', error: error instanceof Error ? error.message : String(error) }));
    });

    return () => {
      cancelled = true;
      if (sessionRef.current?.inSession) void plugin.endSession();
      removers.forEach((remove) => remove());
      sessionRef.current = null;
      setAvailable(false);
    };
  }, []);

  // Applied to the running service, so a change in Settings or the mic switch
  // takes effect without reloading.
  useEffect(() => {
    const plugin = nativeVoice();
    const session = sessionRef.current;
    if (!available || !plugin || !session) return;
    const failed = (error: unknown) =>
      setState((s) => ({ ...s, error: error instanceof Error ? error.message : String(error) }));
    // The app and this page update separately, so a native method may not exist
    // yet. Thrown here it would take down the whole dashboard, not just voice.
    const call = (run: () => Promise<void>) => {
      try {
        return run().catch(failed);
      } catch (error) {
        failed(error);
        return undefined;
      }
    };
    if (micOff) {
      session.dismiss();
      void call(() => plugin.stop());
      return;
    }
    void call(() => plugin.start(WAKE_TUNING[sensitivity]).then(() => session.ready()));
  }, [available, micOff, sensitivity]);

  return { ...state, available, dismiss: () => sessionRef.current?.dismiss() };
}

const MIC_OFF_KEY = 'oriel.micOff';

/** The privacy switch belongs to this display, so it is kept on the device rather than in household settings. */
export function useMicOff(): [boolean, (off: boolean) => void] {
  const [off, setOff] = useState(() => {
    try {
      return window.localStorage.getItem(MIC_OFF_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const update = (next: boolean) => {
    setOff(next);
    try {
      window.localStorage.setItem(MIC_OFF_KEY, String(next));
    } catch {
      /* storage unavailable: the switch still works until a reload */
    }
  };
  return [off, update];
}

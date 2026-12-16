import { useEffect, useRef, useState } from 'react';
import { VoiceSatelliteClient, VoiceSession, type VoiceLine, type VoicePhase, type VoiceSessionState } from 'voice-satellite';

export type { VoiceLine, VoicePhase };

/**
 * The Android app's wake word service, as Capacitor exposes it to this page.
 * Absent in an ordinary browser, where voice stays off.
 */
interface OrielVoicePlugin {
  start(options?: { threshold?: number; model?: string }): Promise<void>;
  endSession(): Promise<void>;
  addListener(event: 'wake', handler: (event: { score: number }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'audio', handler: (event: { pcm16: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: 'sessionEnded', handler: (event: { reason: string }) => void): Promise<{ remove(): Promise<void> }>;
}

function nativeVoice(): OrielVoicePlugin | null {
  const capacitor = (window as unknown as { Capacitor?: { Plugins?: { OrielVoice?: OrielVoicePlugin } } }).Capacitor;
  return capacitor?.Plugins?.OrielVoice ?? null;
}

export interface Voice extends VoiceSessionState {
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
 * only once the wake word has fired; until then it never leaves the app.
 */
export function useVoice(): Voice {
  const [state, setState] = useState<VoiceSessionState>({ phase: 'off', lines: [], error: null });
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
      client.connect();

      const subscriptions = await Promise.all([
        plugin.addListener('wake', () => session.wake()),
        plugin.addListener('audio', ({ pcm16 }) => session.pushAudio(decode(pcm16))),
        plugin.addListener('sessionEnded', () => session.hostEnded()),
      ]);
      removers.push(...subscriptions.map((s) => () => void s.remove()));
      if (cancelled) return;
      await plugin.start();
      session.ready();
    })().catch((error: unknown) => {
      setState((s) => ({ ...s, phase: 'off', error: error instanceof Error ? error.message : String(error) }));
    });

    return () => {
      cancelled = true;
      if (sessionRef.current?.inSession) void plugin.endSession();
      removers.forEach((remove) => remove());
      sessionRef.current = null;
    };
  }, []);

  return { ...state, dismiss: () => sessionRef.current?.dismiss() };
}

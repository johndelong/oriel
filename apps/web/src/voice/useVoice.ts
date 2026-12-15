import { useEffect, useRef, useState } from 'react';
import { VoiceSatelliteClient } from 'voice-satellite-web';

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

export type VoicePhase = 'off' | 'waiting' | 'listening' | 'thinking' | 'speaking';

export interface VoiceLine {
  role: 'user' | 'assistant';
  text: string;
  partial: boolean;
}

export interface VoiceState {
  phase: VoicePhase;
  /** The current exchange: what was heard, and what came back. */
  lines: VoiceLine[];
  error: string | null;
}

export interface Voice extends VoiceState {
  /** Ends the conversation now, stopping any reply, and goes back to waiting for the wake word. */
  dismiss: () => void;
}

/**
 * After a reply finishes, keep streaming this long so a follow-up does not need
 * the wake word again. Also how long a wake with nothing said after it lasts.
 */
const FOLLOW_UP_MS = 10_000;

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
  const [state, setState] = useState<VoiceState>({ phase: 'off', lines: [], error: null });
  const clientRef = useRef<VoiceSatelliteClient | null>(null);
  const dismissRef = useRef<() => void>(() => {});

  useEffect(() => {
    const plugin = nativeVoice();
    if (!plugin) return undefined;
    let cancelled = false;
    let inSession = false;
    let followUp: number | undefined;
    // The display cannot listen and speak at once well enough for talking over
    // a reply to work: its echo cancellation leaves enough of the reply in the
    // microphone to interrupt itself. So the microphone is deaf from the moment
    // a reply starts until it has finished playing, and the follow-up window
    // is where the next thing gets said.
    let replyPlaying = false;
    const removers: Array<() => void> = [];

    const endSession = () => {
      window.clearTimeout(followUp);
      replyPlaying = false;
      if (!inSession) return;
      inSession = false;
      clientRef.current?.closeMic();
      void plugin.endSession();
      setState((s) => ({ ...s, phase: 'waiting' }));
    };
    dismissRef.current = endSession;
    const armFollowUp = () => {
      window.clearTimeout(followUp);
      followUp = window.setTimeout(endSession, FOLLOW_UP_MS);
    };

    void (async () => {
      const status = await fetch('/api/voice').then((r) => (r.ok ? r.json() : { available: false })).catch(() => ({ available: false }));
      if (cancelled || !status.available) return;

      const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const client = new VoiceSatelliteClient({ url: `${scheme}://${window.location.host}/api/voice/ws` });
      clientRef.current = client;
      removers.push(
        client.on('state', (engine) => {
          if (!inSession) return;
          if (engine === 'speaking') replyPlaying = true;
          if (engine === 'listening' || engine === 'thinking' || engine === 'speaking') {
            window.clearTimeout(followUp);
            setState((s) => ({ ...s, phase: engine }));
          }
        }),
        client.on('transcript', ({ role, text, partial }) => {
          if (role !== 'user' && role !== 'assistant') return;
          const speaker: VoiceLine['role'] = role;
          setState((s) => {
            let lines = s.lines;
            // A new question starts a fresh exchange on screen.
            if (speaker === 'user' && lines.at(-1)?.role === 'assistant') lines = [];
            // A partial is replaced as it grows, never repeated.
            const last = lines.at(-1);
            if (last?.role === speaker && last.partial) lines = lines.slice(0, -1);
            return { ...s, lines: text ? [...lines, { role: speaker, text, partial }].slice(-4) : lines };
          });
        }),
        client.on('playback_done', () => {
          replyPlaying = false;
          if (inSession) armFollowUp();
          setState((s) => (inSession ? { ...s, phase: 'listening' } : s));
        }),
        client.on('error', (message) => setState((s) => ({ ...s, error: message }))),
        client.on('connection', (c) => {
          if (c === 'connected') setState((s) => ({ ...s, error: null }));
          else endSession();
        }),
      );
      client.connect();

      const subscriptions = await Promise.all([
        plugin.addListener('wake', () => {
          inSession = true;
          void client.openMic({ external: true });
          setState({ phase: 'listening', lines: [], error: null });
          armFollowUp();
        }),
        plugin.addListener('audio', ({ pcm16 }) => {
          if (!replyPlaying) client.pushAudio(decode(pcm16));
        }),
        plugin.addListener('sessionEnded', () => {
          inSession = false;
          replyPlaying = false;
          window.clearTimeout(followUp);
          client.closeMic();
          setState((s) => ({ ...s, phase: 'waiting' }));
        }),
      ]);
      removers.push(...subscriptions.map((s) => () => void s.remove()));
      if (cancelled) return;
      await plugin.start();
      setState((s) => ({ ...s, phase: 'waiting' }));
    })().catch((error: unknown) => {
      setState((s) => ({ ...s, phase: 'off', error: error instanceof Error ? error.message : String(error) }));
    });

    return () => {
      cancelled = true;
      endSession();
      removers.forEach((remove) => remove());
      clientRef.current?.disconnect();
      clientRef.current = null;
      dismissRef.current = () => {};
    };
  }, []);

  return { ...state, dismiss: () => dismissRef.current() };
}

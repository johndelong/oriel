import { EASE, col } from '../theme';
import { Icon } from '../components/ui';
import type { VoiceState } from './useVoice';

const LABELS: Record<'listening' | 'thinking' | 'speaking', string> = {
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking',
};

/** Shown only during a conversation; the dashboard is untouched while waiting for the wake word. */
export function VoicePanel({ voice, night }: { voice: VoiceState; night: boolean }) {
  if (voice.phase !== 'listening' && voice.phase !== 'thinking' && voice.phase !== 'speaking') return null;
  const accent = col(258, night);
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 'calc(var(--tabbar-height) + var(--space-6))',
        transform: 'translateX(-50%)',
        zIndex: 120,
        width: 'min(92vw, 640px)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-3)',
        padding: 'var(--space-5) var(--space-6)',
        borderRadius: 'var(--radius-card)',
        background: 'var(--card)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-card)',
        borderLeft: `4px solid ${accent}`,
        animation: `dropIn .4s ${EASE} both`,
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', fontSize: 'var(--text-lg)', fontWeight: 800 }}>
        <Icon name="mic" size={24} style={{ color: accent }} />
        {LABELS[voice.phase]}
      </span>
      {voice.lines.map((line, i) => (
        <p
          key={i}
          style={{
            margin: 0,
            fontSize: line.role === 'assistant' ? 'var(--text-lg)' : 'var(--text-md)',
            fontWeight: line.role === 'assistant' ? 700 : 500,
            color: line.role === 'user' ? 'var(--ink2)' : 'var(--ink)',
          }}
        >
          {line.text}
        </p>
      ))}
    </div>
  );
}

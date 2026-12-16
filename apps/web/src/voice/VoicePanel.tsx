import { type CSSProperties, useEffect, useRef } from 'react';
import { EASE, col } from '../theme';
import { Icon, IconButton } from '../components/ui';
import type { Voice, VoiceLine } from './useVoice';

const LABELS: Record<'listening' | 'thinking' | 'speaking', string> = {
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking',
};

// What Rhys says reads darkest; the question and the working behind the
// answer recede, the working most of all, since none of it is spoken.
const LINE_STYLES: Record<VoiceLine['role'], CSSProperties> = {
  user: { fontSize: 'var(--text-md)', fontWeight: 600, color: 'var(--ink2)' },
  working: { fontSize: 'var(--text-sm)', fontWeight: 500, color: 'var(--ink2)', opacity: 0.7 },
  assistant: { fontSize: 'var(--text-lg)', fontWeight: 700, color: 'var(--ink)' },
};

/** Shown only during a conversation; the dashboard is untouched while waiting for the wake word. */
export function VoicePanel({ voice, night }: { voice: Voice; night: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);

  // A long answer scrolls rather than growing off the screen; keep its latest words in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [voice.lines]);

  const phase = voice.phase;
  if (phase !== 'listening' && phase !== 'thinking' && phase !== 'speaking') return null;
  const accent = col(258, night);
  return (
    // Centered by insets rather than a transform: the entrance animation
    // animates `transform`, and would otherwise undo the centering.
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        left: 'var(--space-page)',
        right: 'var(--space-page)',
        bottom: 'calc(var(--tabbar-height) + var(--space-4))',
        zIndex: 120,
        maxWidth: 640,
        maxHeight: 'calc(100dvh - var(--tabbar-height) - var(--space-8) * 2)',
        marginInline: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-3)',
        padding: 'var(--space-4) var(--space-4) var(--space-5) var(--space-6)',
        borderRadius: 'var(--radius-card)',
        background: 'var(--card)',
        color: 'var(--ink)',
        boxShadow: 'var(--shadow-card)',
        borderLeft: `4px solid ${accent}`,
        animation: `dropIn .4s ${EASE} both`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
        <Icon name="mic" size={24} style={{ color: accent }} />
        <span style={{ flex: 1, fontSize: 'var(--text-lg)', fontWeight: 800 }}>{LABELS[phase]}</span>
        <IconButton name="x" size="md" title="Stop" onClick={voice.dismiss} />
      </div>
      <div
        ref={scroller}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-3)',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          paddingRight: 'var(--space-2)',
        }}
      >
        {voice.lines.map((line, i) => (
          <p
            key={i}
            style={{
              margin: 0,
              overflowWrap: 'anywhere',
              ...LINE_STYLES[line.role],
            }}
          >
            {line.speaker && (
              <span style={{ display: 'block', fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--ink2)', marginBottom: 'var(--space-1)' }}>
                {line.speaker}
              </span>
            )}
            {line.text}
          </p>
        ))}
      </div>
    </div>
  );
}

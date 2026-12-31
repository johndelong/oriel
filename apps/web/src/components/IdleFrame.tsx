import { type CalendarEvent, type HomeDashboard, type HomeDashboardItem, type Person, type Settings, eventEnd, eventStart } from '@dashboard/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Icon } from './ui';
import { EASE, type IconName, col, homeTone, homeVisualHue } from '../theme';
import { eventPeople, fmtTime } from '../screens/calendar/useEvents';

/**
 * Frame mode: what the panel shows when nobody has touched it. Big clock, the
 * next few things happening, and nothing tappable — any touch wakes it.
 *
 * Always black, in both themes. On the OLED panels this runs on, black is
 * pixels that are switched off — so frame mode is the one screen that should
 * never honour the light theme. That also means it cannot use --ink and
 * --ink2, which follow the theme and would leave dark text on a dark screen.
 */

/** Deliberately below pure white: a wall panel at 2am is in someone's hallway. */
const FRAME_INK = '#e4e7ee';
const FRAME_INK2 = '#767c88';

/** Icon for a needs-attention alert — a jammed lock, low battery, water detected, etc. */
function frameAlertIcon(item: HomeDashboardItem): IconName {
  if (item.domain === 'lock') return 'lock';
  if (item.deviceClass === 'battery' || /battery/i.test(item.alertLabel ?? '')) return 'batteryLow';
  if (item.deviceClass === 'moisture') return 'droplet';
  return 'alert';
}

/**
 * Icon for a normal-operation status — a door open, a lock unlocked, a cover
 * raised. Only ever rendered while {@link homeStatusNotable} is true, so the
 * open/raised variant always applies here, never the closed/at-rest one.
 */
function frameStatusIcon(item: HomeDashboardItem): IconName {
  if (item.domain === 'lock') return 'lockOpen';
  if (item.deviceClass === 'garage_door') return 'garageOpen';
  if (['door', 'window', 'opening'].includes(item.deviceClass ?? '')) return 'doorOpen';
  if (item.domain === 'cover') return item.deviceClass === 'garage' ? 'garageOpen' : 'shades';
  return 'alert';
}

interface Photo { id: string; url: string }

/**
 * A photo goes on screen only once the browser has finished downloading and
 * decoding it; until then the one before it stays up. Showing it any earlier
 * lets the panel paint the picture strip by strip as it arrives.
 */
function ImmichSlideshow({ settings, topScrim }: { settings: Settings; topScrim: boolean }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [{ shown, leaving }, setSlides] = useState<{ shown: Photo | null; leaving: Photo | null }>({ shown: null, leaving: null });
  const nextImage = useRef<HTMLImageElement>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const result = await api.immichPhotos();
        // Shuffling gives each visit a different starting point, without
        // putting a predictable first family photo on a wall visible from a
        // doorway.
        if (!cancelled) setPhotos(settings.photoOrder === 'shuffle' ? shuffle(result.photos) : result.photos);
      } catch {
        // Keep the photos we have; the next refresh tries again.
      }
    };
    void load();
    const refresh = window.setInterval(() => void load(), 15 * 60_000);
    return () => { cancelled = true; window.clearInterval(refresh); };
  }, [settings.photoOrder]);

  // A refreshed album may no longer hold the photo on screen, which makes the
  // next one the first in the new list.
  const next = photos.length ? photos[(photos.findIndex((photo) => photo.id === shown?.id) + 1) % photos.length]! : null;
  const nextId = next?.id;

  useEffect(() => {
    if (!next || next.id === shown?.id) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      nextImage.current?.decode().then(
        () => { if (!cancelled) setSlides({ shown: next, leaving: shown }); },
        () => { if (!cancelled) setPhotos((current) => current.filter((photo) => photo.id !== next.id)); },
      );
    }, shown ? settings.photoDuration * 1_000 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextId, shown?.id, settings.photoDuration]);

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const transition = reducedMotion && settings.photoTransition !== 'none' ? 'fade' : settings.photoTransition;
  const dim = { low: '.60', medium: '.76', high: '.88' }[settings.photoDim];
  if (!photos.length) return null;
  const slides = [leaving, shown, next].filter((photo, position, all): photo is Photo =>
    photo !== null && all.findIndex((other) => other?.id === photo.id) === position);
  return (
    <div aria-hidden style={{ position: 'absolute', inset: 0, background: '#000' }}>
      {slides.map((photo) => {
        const visible = photo.id === shown?.id;
        return (
        <img
          key={photo.id}
          ref={photo.id === nextId ? nextImage : undefined}
          src={photo.url}
          alt=""
          style={{
            position: 'absolute', inset: 0, width: '100%', height: '100%',
            opacity: visible ? 1 : 0,
            objectFit: settings.photoFit === 'fit' ? 'contain' : 'cover',
            transform: transition === 'slide' ? (visible ? 'translateX(0)' : 'translateX(7%)') : transition === 'zoom' && visible ? 'scale(1.04)' : 'scale(1)',
            transition: transition === 'none' ? 'none' : 'opacity 1.6s ease, transform 4s ease-out',
          }}
        />
        );
      })}
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(180deg, rgba(0,0,0,.14) 0%, rgba(0,0,0,${dim}) 90%)` }} />
      {topScrim && (
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '30%', background: `linear-gradient(180deg, rgba(0,0,0,${dim}) 0%, rgba(0,0,0,0) 100%)` }} />
      )}
    </div>
  );
}

/**
 * The frame owns the whole waking gesture, rather than letting the touch reach
 * the app underneath it.
 *
 * Waking on the press would tear the tap in half: the frame unmounts while the
 * finger is still down, so the browser sends the rest of the gesture —
 * pointerup, then click — to whatever button happened to be under that spot,
 * and the touch that woke the panel also ticked off a chore. So we wake on the
 * release, hold the frame up for the whole press, and eat the click the
 * gesture leaves behind.
 */
const swallow = (e: React.PointerEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/**
 * preventDefault on the pointer events already suppresses the mouse events a
 * touch would synthesise, but a real mouse still gets its click through. The
 * timer matters as much as the listener: on touch no click ever arrives, and a
 * once-listener left armed would silently eat the user's next real tap.
 */
const eatNextClick = () => {
  const eat = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', eat, { capture: true, once: true });
  window.setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 400);
};

/** Which calendar square a date falls on locally, as a sortable number. */
const dayKey = (d: Date): number => d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();

/**
 * Chronological, but grouped by day so that a day's all-day events sit above
 * its timed ones — the same order the day view uses, and the reason a birthday
 * reads as belonging to the day rather than to a moment in it.
 *
 * Sorting on the raw strings cannot do this: an all-day event is a plain date
 * and a timed one is a UTC instant, so a 9pm tonight (stored as tomorrow's
 * date in UTC) sorted below tomorrow's all-day events.
 *
 * Anything already under way is pulled up to today, since a trip that started
 * on Tuesday is happening now and shouldn't sort above what's left of today.
 */
const byWhen =
  (now: Date) =>
  (a: CalendarEvent, b: CalendarEvent): number => {
    const today = dayKey(now);
    const dayOf = (e: CalendarEvent) => Math.max(today, dayKey(eventStart(e)));

    const byDay = dayOf(a) - dayOf(b);
    if (byDay !== 0) return byDay;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;

    const byStart = eventStart(a).getTime() - eventStart(b).getTime();
    if (byStart !== 0) return byStart;

    // Same start: longest first, which is the order the day view stacks them in.
    return eventEnd(b).getTime() - eventEnd(a).getTime();
  };

export function IdleFrame({
  now,
  events,
  people,
  settings,
  dashboard,
  onWake,
}: {
  now: Date;
  events: CalendarEvent[];
  people: Person[];
  settings: Settings;
  dashboard: HomeDashboard;
  onWake: () => void;
}) {
  const homeAlerts = dashboard.items.filter((item) => item.alertActive);
  const homeStatus = dashboard.items.filter((item) => item.statusActive);
  const homeStale = dashboard.stale && dashboard.items.length > 0;
  // What is left of today, plus anything already under way. The events query is
  // a deliberately coarse prefilter that reaches into the neighbouring days, so
  // without the day bound tomorrow's 7pm could appear here showing only "7 PM"
  // — under an empty state that promises this is today.
  const upcoming = events
    .filter((e) => eventEnd(e) > now && dayKey(eventStart(e)) <= dayKey(now))
    .sort(byWhen(now))
    .slice(0, 4);

  const byPerson = new Map(people.map((p) => [p.id, p]));

  return (
    <div
      onPointerDown={swallow}
      onPointerMove={swallow}
      onPointerCancel={swallow}
      onPointerUp={(e) => {
        swallow(e);
        eatNextClick();
        onWake();
      }}
      className="idle-frame"
      style={{
        background: '#000',
        color: FRAME_INK,
        animation: `fadeIn .8s ${EASE} both`,
      }}
    >
      <ImmichSlideshow settings={settings} topScrim={homeAlerts.length > 0 || homeStatus.length > 0 || homeStale} />
      {(homeAlerts.length > 0 || homeStatus.length > 0 || homeStale) && (
        <div className="idle-frame-alerts">
          {homeAlerts.map((item) => (
            <div key={item.entityId} className="idle-frame-alert" title={item.alertLabel ?? undefined} style={{ color: FRAME_INK }}>
              <Icon name={frameAlertIcon(item)} style={{ width: 'var(--icon-xs)', height: 'var(--icon-xs)', color: '#ff8278' }} />
              <span className="idle-frame-alert-name">{item.displayName}</span>
            </div>
          ))}
          {homeStatus.map((item) => (
            <div key={item.entityId} className="idle-frame-alert" title={item.statusLabel ?? undefined} style={{ color: FRAME_INK }}>
              <Icon name={frameStatusIcon(item)} style={{ width: 'var(--icon-xs)', height: 'var(--icon-xs)', color: homeTone(homeVisualHue(item), true).accent }} />
              <span className="idle-frame-alert-name">{item.displayName}</span>
            </div>
          ))}
          {homeStale && (
            <div className="idle-frame-stale">
              <Icon name="alert" style={{ width: 'var(--text-lg)', height: 'var(--text-lg)' }} />
              Home states may be out of date
            </div>
          )}
        </div>
      )}
      <div className="idle-frame-main">
        <div>
          <div className="idle-frame-clock">
            {now.getHours() % 12 || 12}
            <span style={{ animation: 'colonPulse 1s ease-in-out infinite' }}>:</span>
            {String(now.getMinutes()).padStart(2, '0')}
          </div>
          <div className="idle-frame-date" style={{ color: FRAME_INK2 }}>
            {now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </div>
        </div>

        <div className="idle-frame-schedule">
          {upcoming.map((e) => {
            const p = eventPeople(e, byPerson)[0];
            return (
              <div key={e.id} className="idle-frame-event">
                <span
                  style={{
                    flex: 'none',
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    // Always the night palette: the ground is always black here.
                    background: col(p?.hue ?? -1, true),
                  }}
                />
                <span className="idle-frame-event-title">
                  {e.title}
                </span>
                <span className="idle-frame-event-time" style={{ color: FRAME_INK2 }}>
                  {e.allDay ? 'All day' : fmtTime(eventStart(e))}
                </span>
              </div>
            );
          })}
          {upcoming.length === 0 && (
            <div className="idle-frame-empty" style={{ color: FRAME_INK2 }}>Nothing else today.</div>
          )}
        </div>
      </div>
    </div>
  );
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

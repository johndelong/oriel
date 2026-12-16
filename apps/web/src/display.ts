import { DEFAULT_SETTINGS, type Settings } from '@dashboard/shared';
import { useEffect } from 'react';

export interface DisplayStatus {
  /** Whether Android lets Oriel switch the screen off. Without it the system screen timeout does the job. */
  adminActive: boolean;
  asleep: boolean;
}

/**
 * The Android app's screen schedule, as Capacitor exposes it to this page.
 * Absent in an ordinary browser, which never turns the screen off.
 */
interface OrielDisplayPlugin {
  setSchedule(options: { enabled: boolean; sleepAt: string; wakeAt: string }): Promise<DisplayStatus>;
  getStatus(): Promise<DisplayStatus>;
  requestAdmin(): Promise<DisplayStatus>;
}

export function nativeDisplay(): OrielDisplayPlugin | null {
  const capacitor = (window as unknown as { Capacitor?: { Plugins?: { OrielDisplay?: OrielDisplayPlugin } } }).Capacitor;
  return capacitor?.Plugins?.OrielDisplay ?? null;
}

/**
 * Hands the household's sleep window to the wall display, which keeps it
 * through reboots. Nothing is sent until the server's settings have arrived:
 * the placeholder defaults would otherwise wipe the display's saved schedule
 * whenever the server is unreachable.
 */
export function useScreenSchedule(settings: Settings): void {
  const loaded = settings !== DEFAULT_SETTINGS;
  const { screenSleep, screenSleepAt, screenWakeAt } = settings;
  useEffect(() => {
    const plugin = nativeDisplay();
    if (!plugin || !loaded) return;
    plugin.setSchedule({ enabled: screenSleep, sleepAt: screenSleepAt, wakeAt: screenWakeAt }).catch(() => undefined);
  }, [loaded, screenSleep, screenSleepAt, screenWakeAt]);
}

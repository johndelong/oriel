package com.johndelong.oriel.display;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import java.time.LocalTime;
import java.time.ZonedDateTime;

/**
 * Turns the screen off at the household's sleep time and back on at its wake
 * time. The schedule is kept here as well as on the server so it still runs
 * after a reboot before the page has loaded.
 *
 * Inside the window the activity stops holding the screen on, so if someone
 * wakes the panel at night the normal screen timeout puts it back to sleep.
 */
public final class ScreenSchedule {

    static final String ACTION_SLEEP = "com.johndelong.oriel.display.SLEEP";
    static final String ACTION_WAKE = "com.johndelong.oriel.display.WAKE";
    private static final String TAG = "OrielScreen";
    private static final String PREFS = "screen_schedule";

    /** Called on the main thread when the window opens or closes. */
    public interface Listener {
        void onSleepWindowChanged(boolean asleep);
    }

    private static Listener listener;

    private ScreenSchedule() {}

    public static void setListener(Listener l) {
        listener = l;
    }

    public static void save(Context context, boolean enabled, String sleepAt, String wakeAt) {
        SleepWindow.parse(sleepAt);
        SleepWindow.parse(wakeAt);
        prefs(context).edit()
            .putBoolean("enabled", enabled)
            .putString("sleepAt", sleepAt)
            .putString("wakeAt", wakeAt)
            .apply();
        reschedule(context);
        notifyListener(context);
    }

    /** The saved window, or null when the schedule is off. */
    static SleepWindow window(Context context) {
        SharedPreferences p = prefs(context);
        if (!p.getBoolean("enabled", false)) return null;
        try {
            return new SleepWindow(SleepWindow.parse(p.getString("sleepAt", null)), SleepWindow.parse(p.getString("wakeAt", null)));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    public static boolean isSleepTime(Context context) {
        SleepWindow w = window(context);
        return w != null && w.contains(LocalTime.now());
    }

    /** Sets the next sleep and wake alarms, or clears them when the schedule is off. */
    public static void reschedule(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent sleep = alarm(context, ACTION_SLEEP);
        PendingIntent wake = alarm(context, ACTION_WAKE);
        SleepWindow w = window(context);
        if (w != null) AwakeService.start(context);
        else AwakeService.stop(context);
        if (w == null) {
            alarms.cancel(sleep);
            alarms.cancel(wake);
            return;
        }
        ZonedDateTime now = ZonedDateTime.now();
        set(alarms, SleepWindow.next(now, w.sleepAt).toInstant().toEpochMilli(), sleep);
        set(alarms, SleepWindow.next(now, w.wakeAt).toInstant().toEpochMilli(), wake);
    }

    static void onAlarm(Context context, String action) {
        reschedule(context);
        boolean asleep = isSleepTime(context);
        // A late or stale alarm (the clock or the schedule changed) must not act
        // against the window it now finds itself in.
        if (ACTION_SLEEP.equals(action) && asleep) {
            notifyListener(context);
            turnOff(context);
        } else if (ACTION_WAKE.equals(action) && !asleep) {
            notifyListener(context);
            turnOn(context);
        }
    }

    public static boolean adminActive(Context context) {
        return context.getSystemService(DevicePolicyManager.class).isAdminActive(adminComponent(context));
    }

    public static ComponentName adminComponent(Context context) {
        return new ComponentName(context, DisplayAdminReceiver.class);
    }

    /**
     * Without device admin there is no way for an app to switch the screen off;
     * the released keep-awake still lets the system timeout do it.
     */
    private static void turnOff(Context context) {
        if (!adminActive(context)) {
            Log.i(TAG, "Sleep time, but device admin is off; leaving it to the screen timeout");
            return;
        }
        context.getSystemService(DevicePolicyManager.class).lockNow();
    }

    /** Wakes the screen even when nothing is touching it, which is the whole point of a morning wake. */
    @SuppressWarnings("deprecation")
    public static void turnOn(Context context) {
        PowerManager power = context.getSystemService(PowerManager.class);
        if (power.isInteractive()) return;
        PowerManager.WakeLock lock = power.newWakeLock(
            PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
            "oriel:wake");
        lock.acquire(3_000);
    }

    /** Posted to the main thread: plugin calls arrive on Capacitor's worker thread, and the listener touches the window. */
    private static void notifyListener(Context context) {
        boolean asleep = isSleepTime(context);
        new Handler(Looper.getMainLooper()).post(() -> {
            if (listener != null) listener.onSleepWindowChanged(asleep);
        });
    }

    private static void set(AlarmManager alarms, long at, PendingIntent intent) {
        if (alarms.canScheduleExactAlarms()) {
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, intent);
        } else {
            alarms.setWindow(AlarmManager.RTC_WAKEUP, at, 60_000, intent);
        }
    }

    private static PendingIntent alarm(Context context, String action) {
        Intent intent = new Intent(context, ScreenAlarmReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}

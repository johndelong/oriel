package com.johndelong.oriel.display;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;

/**
 * Keeps the processor awake while the screen schedule is on.
 *
 * The ApoloSign's RK3576 does not resume from suspend for an RTC alarm, so
 * once it suspends with the screen off, the morning wake alarm waits for
 * someone to press the power button. A wake lock alone is not enough: about a
 * minute after the screen goes off Android marks a background uid idle and
 * disables its wake locks. A foreground service keeps the uid active, so the
 * lock holds and the alarms, Wi-Fi and wake word keep running. Wall powered,
 * so the cost is a few watts overnight.
 */
public class AwakeService extends Service {

    private static final String TAG = "OrielScreen";
    private static final String CHANNEL = "screen";
    private static final int NOTIFICATION_ID = 2;

    private PowerManager.WakeLock lock;

    static void start(Context context) {
        try {
            context.startForegroundService(new Intent(context, AwakeService.class));
        } catch (RuntimeException e) {
            // Android refuses a foreground start from some background states;
            // the next activity start, alarm or boot tries again.
            Log.w(TAG, "Could not start the keep-awake service", e);
        }
    }

    static void stop(Context context) {
        context.stopService(new Intent(context, AwakeService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "oriel:schedule");
        lock.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        if (!lock.isHeld()) lock.acquire();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (lock.isHeld()) lock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification notification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Screen schedule", NotificationManager.IMPORTANCE_MIN));
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("Oriel is keeping the screen schedule")
            .setOngoing(true)
            .build();
    }
}

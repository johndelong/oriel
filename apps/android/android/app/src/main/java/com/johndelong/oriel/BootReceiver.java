package com.johndelong.oriel;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.util.Log;
import com.johndelong.oriel.display.ScreenSchedule;

/**
 * Opens Oriel when the display boots. Android 10+ blocks activity starts from
 * the background unless the app holds "Display over other apps"
 * (SYSTEM_ALERT_WINDOW), so that permission must be granted once on the device.
 *
 * Android also turns wireless debugging off at boot. When WRITE_SECURE_SETTINGS
 * has been granted over adb, turn it back on so new builds can still be pushed.
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        enableWirelessDebugging(context);
        // Alarms do not survive a reboot.
        ScreenSchedule.reschedule(context);
        Intent launch = new Intent(context, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(launch);
    }

    private static void enableWirelessDebugging(Context context) {
        if (context.checkSelfPermission("android.permission.WRITE_SECURE_SETTINGS") != PackageManager.PERMISSION_GRANTED) return;
        try {
            Settings.Global.putInt(context.getContentResolver(), "adb_wifi_enabled", 1);
        } catch (SecurityException e) {
            Log.w("Oriel", "Could not turn on wireless debugging", e);
        }
    }
}

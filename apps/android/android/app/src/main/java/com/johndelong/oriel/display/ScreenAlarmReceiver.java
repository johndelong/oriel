package com.johndelong.oriel.display;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Fires at the sleep and wake times, and re-arms the schedule when the clock or time zone changes. */
public class ScreenAlarmReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ScreenSchedule.ACTION_SLEEP.equals(action) || ScreenSchedule.ACTION_WAKE.equals(action)) {
            ScreenSchedule.onAlarm(context, action);
        } else {
            ScreenSchedule.reschedule(context);
        }
    }
}

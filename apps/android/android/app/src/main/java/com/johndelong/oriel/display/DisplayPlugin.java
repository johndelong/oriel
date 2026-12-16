package com.johndelong.oriel.display;

import android.app.admin.DevicePolicyManager;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page's handle on the nightly screen-off schedule and the device admin it needs. */
@CapacitorPlugin(name = "OrielDisplay")
public class DisplayPlugin extends Plugin {

    @PluginMethod
    public void setSchedule(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        String sleepAt = call.getString("sleepAt");
        String wakeAt = call.getString("wakeAt");
        if (enabled == null) {
            call.reject("enabled is required");
            return;
        }
        try {
            ScreenSchedule.save(getContext(), enabled, sleepAt, wakeAt);
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        call.resolve(status());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(status());
    }

    /** Opens Android's "Activate device admin app" screen; resolves with the status once it closes. */
    @PluginMethod
    public void requestAdmin(PluginCall call) {
        if (ScreenSchedule.adminActive(getContext())) {
            call.resolve(status());
            return;
        }
        Intent intent = new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
            .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, ScreenSchedule.adminComponent(getContext()))
            .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Lets Oriel turn the screen off at night and back on in the morning.");
        startActivityForResult(call, intent, "adminResult");
    }

    @ActivityCallback
    private void adminResult(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve(status());
    }

    private JSObject status() {
        JSObject status = new JSObject();
        status.put("adminActive", ScreenSchedule.adminActive(getContext()));
        status.put("asleep", ScreenSchedule.isSleepTime(getContext()));
        return status;
    }
}

package com.johndelong.oriel;

import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.johndelong.oriel.display.DisplayPlugin;
import com.johndelong.oriel.display.ScreenSchedule;
import com.johndelong.oriel.google.GooglePlugin;

public class MainActivity extends BridgeActivity implements ScreenSchedule.Listener {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DisplayPlugin.class);
        registerPlugin(GooglePlugin.class);
        super.onCreate(savedInstanceState);
        // Start on the bundled page, which opens the dashboard once the server
        // answers. Loading the server directly can hang on a blank screen.
        getBridge().getWebView().loadUrl(getBridge().getErrorUrl());
        hideSystemBars();
        ScreenSchedule.reschedule(this);
    }

    @Override
    public void onResume() {
        super.onResume();
        ScreenSchedule.setListener(this);
        onSleepWindowChanged(ScreenSchedule.isSleepTime(this));
        // Android also turns wireless debugging off whenever Wi-Fi drops.
        BootReceiver.enableWirelessDebugging(this);
    }

    @Override
    public void onDestroy() {
        ScreenSchedule.setListener(null);
        super.onDestroy();
    }

    /**
     * A wall display: hold the screen on while Oriel is in front, except during
     * the nightly sleep window, when the system screen timeout applies again.
     */
    @Override
    public void onSleepWindowChanged(boolean asleep) {
        if (asleep) getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // Dialogs and the notification shade bring the bars back; hide them again.
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
}

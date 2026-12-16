package com.johndelong.oriel.display;

import android.app.admin.DeviceAdminReceiver;

/**
 * Device admin that asks only for "lock the screen", which is what lets Oriel
 * turn the panel off at night. The display has no lock screen, so locking just
 * switches the screen off.
 */
public class DisplayAdminReceiver extends DeviceAdminReceiver {}

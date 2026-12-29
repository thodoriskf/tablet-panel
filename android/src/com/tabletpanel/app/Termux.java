package com.tabletpanel.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.util.Log;

/** Starts the panel server inside Termux (needs allow-external-apps = true in ~/.termux/termux.properties). */
final class Termux {
    static final String TAG = "Panel";
    static final String PKG = "com.termux";
    static final String PERMISSION = "com.termux.permission.RUN_COMMAND";
    // same guard as the ~/.bashrc autostart: never runs two copies of the boot loop.
    // Written so this command line itself never contains "boot/panel.sh" (pgrep -f would match itself).
    private static final String CMD =
            "pgrep -f '[b]oot/panel.sh' >/dev/null || (nohup \"$HOME/.termux/boot\"/panel.sh >/dev/null 2>&1 &)";

    private Termux() {}

    static boolean installed(Context c) {
        try {
            c.getPackageManager().getPackageInfo(PKG, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    static boolean allowed(Context c) {
        return c.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED;
    }

    /** Fire and forget; returns false if Termux is missing or refused the request. */
    static boolean startServer(Context c) {
        if (!installed(c) || !allowed(c)) {
            Log.w(TAG, "can't start Termux: installed=" + installed(c) + " allowed=" + allowed(c));
            return false;
        }
        Intent i = new Intent("com.termux.RUN_COMMAND");
        i.setClassName(PKG, "com.termux.app.RunCommandService");
        i.putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/sh");
        i.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[] {"-c", CMD});
        i.putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home");
        i.putExtra("com.termux.RUN_COMMAND_BACKGROUND", true);
        try {
            c.startForegroundService(i);
            Log.i(TAG, "asked Termux to start the panel server");
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Termux refused RUN_COMMAND", e);
            return false;
        }
    }
}

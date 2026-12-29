package com.tabletpanel.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** After a reboot (or an app update) start the Termux server and bring the panel to the front. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        Log.i(Termux.TAG, "boot receiver: " + intent.getAction());
        Termux.startServer(c);
        Intent open = new Intent(c, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try {
            c.startActivity(open);   // on Android 10+ this needs the "display over other apps" grant
        } catch (Exception e) {
            Log.w(Termux.TAG, "couldn't open the panel from the background", e);
        }
    }
}

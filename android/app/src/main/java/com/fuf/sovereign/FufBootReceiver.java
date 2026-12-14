package com.fuf.sovereign;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.VpnService;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * Automatically resumes FUF DNS Firewall VPN after device reboot or app update
 * when the user previously enabled protection and granted VPN consent.
 */
public class FufBootReceiver extends BroadcastReceiver {
    private static final String TAG = "FufBootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }

        if (!FufVpnService.isDesiredActive(context)) {
            return;
        }

        // Only auto-start if Android VPN permission has already been granted by user
        if (VpnService.prepare(context) != null) {
            return;
        }

        try {
            Intent serviceIntent = new Intent(context, FufVpnService.class);
            serviceIntent.setAction(FufVpnService.ACTION_START);
            ContextCompat.startForegroundService(context, serviceIntent);
            Log.i(TAG, "Auto-resumed FUF DNS Firewall VPN after " + action);
        } catch (Exception e) {
            Log.w(TAG, "Could not auto-resume VPN on boot: " + e.getMessage());
        }
    }
}

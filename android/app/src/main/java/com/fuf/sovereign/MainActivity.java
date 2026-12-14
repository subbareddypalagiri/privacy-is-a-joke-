package com.fuf.sovereign;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int REQ_NOTIFICATIONS = 40402;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FufVpnPlugin.class);
        super.onCreate(savedInstanceState);

        // Pre-warm the 66k domain blocklist off the UI main thread so 1-tap VPN start is instant
        new Thread(() -> FufVpnService.getBlocklist(getApplicationContext()), "FufBlocklistPrewarm").start();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                        this,
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        REQ_NOTIFICATIONS
                );
            }
        }
    }
}

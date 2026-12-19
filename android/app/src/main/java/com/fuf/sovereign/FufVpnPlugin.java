package com.fuf.sovereign;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.VpnService;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "FufVpn")
public class FufVpnPlugin extends Plugin {

    @PluginMethod
    public void isSupported(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("supported", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isVpnActive(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", FufVpnService.isRunning);
        call.resolve(ret);
    }

    @PluginMethod
    public void startVpn(PluginCall call) {
        Context context = getContext();
        Intent prepareIntent = VpnService.prepare(context);

        if (prepareIntent != null) {
            startActivityForResult(call, prepareIntent, "vpnPermissionResult");
        } else {
            awaitVpnStartAndResolve(call);
        }
    }

    @ActivityCallback
    private void vpnPermissionResult(PluginCall call, ActivityResult result) {
        if (result.getResultCode() == Activity.RESULT_OK) {
            awaitVpnStartAndResolve(call);
        } else {
            call.reject("VPN permission denied by user");
        }
    }

    private void awaitVpnStartAndResolve(PluginCall call) {
        try {
            startServiceDirectly();
        } catch (Exception e) {
            call.reject("Could not start VPN service: " + e.getMessage());
            return;
        }

        new Thread(() -> {
            long deadline = System.currentTimeMillis() + 3000L;
            while (System.currentTimeMillis() < deadline) {
                if (FufVpnService.isRunning) {
                    JSObject ret = new JSObject();
                    ret.put("success", true);
                    ret.put("active", true);
                    call.resolve(ret);
                    return;
                }
                if (FufVpnService.lastError != null) {
                    call.reject(FufVpnService.lastError);
                    return;
                }
                try {
                    Thread.sleep(50);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            String err = FufVpnService.lastError != null
                    ? FufVpnService.lastError
                    : "VPN service did not establish within 3s (disable any conflicting Always-on VPN and retry).";
            call.reject(err);
        }, "FufVpnStartWaiter").start();
    }

    @PluginMethod
    public void stopVpn(PluginCall call) {
        Context context = getContext();
        FufVpnService.setDesiredActive(context, false);
        Intent intent = new Intent(context, FufVpnService.class);
        intent.setAction(FufVpnService.ACTION_STOP);
        context.startService(intent);

        new Thread(() -> {
            long deadline = System.currentTimeMillis() + 1200L;
            while (FufVpnService.isRunning && System.currentTimeMillis() < deadline) {
                try {
                    Thread.sleep(40);
                } catch (InterruptedException ignored) {
                    break;
                }
            }
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("active", FufVpnService.isRunning);
            call.resolve(ret);
        }, "FufVpnStopWaiter").start();
    }

    @PluginMethod
    public void getVpnStats(PluginCall call) {
        JSONObject stats = FufVpnService.getStatsJson(getContext());
        try {
            JSObject ret = JSObject.fromJSONObject(stats);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to serialize stats: " + e.getMessage());
        }
    }

    @PluginMethod
    public void resetStats(PluginCall call) {
        FufVpnService.resetStats(getContext());
        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearLogs(PluginCall call) {
        FufVpnService.clearLogs();
        JSObject ret = new JSObject();
        ret.put("success", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void setUpstreamMode(PluginCall call) {
        String mode = call.getString("mode", "cloudflare_doh");
        FufVpnService.setUpstreamMode(getContext(), mode);
        JSObject ret = new JSObject();
        ret.put("success", true);
        ret.put("upstreamMode", FufVpnService.upstreamMode);
        call.resolve(ret);
    }

    @PluginMethod
    public void addCustomRule(PluginCall call) {
        String domain = call.getString("domain", "");
        String action = call.getString("action", "block");
        TrackerBlocklist bl = FufVpnService.getBlocklist(getContext());
        if ("allow".equalsIgnoreCase(action)) {
            bl.addCustomAllow(domain);
        } else {
            bl.addCustomBlock(domain);
        }
        FufVpnService.clearDnsCache();
        JSObject ret = new JSObject();
        ret.put("success", true);
        ret.put("totalRules", bl.getTotalRuleCount());
        call.resolve(ret);
    }

    @PluginMethod
    public void removeCustomRule(PluginCall call) {
        String domain = call.getString("domain", "");
        TrackerBlocklist bl = FufVpnService.getBlocklist(getContext());
        bl.removeCustomRule(domain);
        FufVpnService.clearDnsCache();
        JSObject ret = new JSObject();
        ret.put("success", true);
        ret.put("totalRules", bl.getTotalRuleCount());
        call.resolve(ret);
    }

    @PluginMethod
    public void syncThreatFeed(PluginCall call) {
        new Thread(() -> {
            TrackerBlocklist bl = FufVpnService.getBlocklist(getContext());
            TrackerBlocklist.SyncResult sr = bl.syncFromRemoteFeeds();
            if (sr.success) {
                FufVpnService.clearDnsCache();
            }
            JSObject ret = new JSObject();
            ret.put("success", sr.success);
            ret.put("totalRules", sr.totalRules);
            ret.put("downloadedRules", sr.downloadedRules);
            ret.put("source", sr.source);
            if (sr.error != null) {
                ret.put("error", sr.error);
            }
            call.resolve(ret);
        }, "FufFeedSync").start();
    }

    @PluginMethod
    public void getCustomRules(PluginCall call) {
        TrackerBlocklist bl = FufVpnService.getBlocklist(getContext());
        JSObject ret = new JSObject();
        ret.put("blocked", new JSArray(bl.getCustomBlocks()));
        ret.put("allowed", new JSArray(bl.getCustomAllows()));
        ret.put("totalRules", bl.getTotalRuleCount());
        call.resolve(ret);
    }

    @PluginMethod
    public void getAppBypassPolicy(PluginCall call) {
        Context context = getContext();
        java.util.Set<String> excluded = FufVpnService.getExcludedApps(context);
        JSArray excludedArr = new JSArray();
        for (String pkg : excluded) {
            excludedArr.put(pkg);
        }

        JSArray appsArr = new JSArray();
        try {
            android.content.pm.PackageManager pm = context.getPackageManager();
            java.util.List<android.content.pm.ApplicationInfo> list = pm.getInstalledApplications(0);
            java.util.List<JSObject> items = new java.util.ArrayList<>();
            for (android.content.pm.ApplicationInfo info : list) {
                if (info.packageName.equals(context.getPackageName())) continue;
                boolean isLaunchable = pm.getLaunchIntentForPackage(info.packageName) != null;
                if (!isLaunchable) continue;
                JSObject obj = new JSObject();
                obj.put("packageName", info.packageName);
                CharSequence lbl = pm.getApplicationLabel(info);
                obj.put("label", lbl != null ? lbl.toString() : info.packageName);
                obj.put("excluded", excluded.contains(info.packageName));
                items.add(obj);
            }
            java.util.Collections.sort(items, (a, b) ->
                    String.valueOf(a.getString("label")).compareToIgnoreCase(String.valueOf(b.getString("label"))));
            for (JSObject item : items) {
                appsArr.put(item);
            }
        } catch (Exception ignored) {}

        JSObject ret = new JSObject();
        ret.put("excluded", excludedArr);
        ret.put("apps", appsArr);
        call.resolve(ret);
    }

    @PluginMethod
    public void setExcludedApps(PluginCall call) {
        try {
            JSArray arr = call.getArray("packages", new JSArray());
            java.util.Set<String> next = new java.util.HashSet<>();
            for (int i = 0; i < arr.length(); i++) {
                String pkg = arr.getString(i);
                if (pkg != null && !pkg.trim().isEmpty()) {
                    next.add(pkg.trim());
                }
            }
            FufVpnService.setExcludedApps(getContext(), next);
            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("count", next.size());
            ret.put("requiresRestart", FufVpnService.isRunning);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to save excluded apps: " + e.getMessage());
        }
    }

    @PluginMethod
    public void probeDomain(PluginCall call) {
        String domain = call.getString("domain", "");
        if (domain == null || domain.trim().isEmpty()) {
            call.reject("Domain is required");
            return;
        }
        new Thread(() -> {
            JSONObject probeResult = FufVpnService.probeDomainReal(getContext(), domain.trim());
            try {
                JSObject ret = JSObject.fromJSONObject(probeResult);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Probe serialization error: " + e.getMessage());
            }
        }).start();
    }

    private void startServiceDirectly() {
        Context context = getContext();
        Intent intent = new Intent(context, FufVpnService.class);
        intent.setAction(FufVpnService.ACTION_START);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }
}

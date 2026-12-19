package com.fuf.sovereign;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.VpnService;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedDeque;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * FUF Real On-Device Android DNS Firewall & Tracker Sinkhole VPN.
 *
 * Uses a split-tunnel DNS-only TUN interface (10.111.0.1 / fd66:7566::1) so that:
 *  - 100% of app & system DNS queries are intercepted locally with 0 root required.
 *  - Known tracking/ad/attribution domains are sinkholed locally in <1ms (0.0.0.0 / ::).
 *  - Banking, UPI, and critical govt domains bypass filtering as ZONE A BANK_SAFE.
 *  - Allowed DNS queries are resolved via protected-socket DNS-over-HTTPS (DoH)
 *    with fast protected-UDP fallback so cellular handoffs never stall.
 *  - All normal HTTPS/video/UPI data streams stay on native Wi-Fi/4G/5G with zero slowdown.
 */
public class FufVpnService extends VpnService {
    private static final String TAG = "FufVpnService";
    private static final String CHANNEL_ID = "fuf_vpn_channel";
    private static final int NOTIFICATION_ID = 40401;
    private static final String PREFS_STATS = "fuf_vpn_stats";

    public static final String ACTION_START = "com.fuf.sovereign.START";
    public static final String ACTION_STOP = "com.fuf.sovereign.STOP";

    public static volatile boolean isRunning = false;
    private static volatile FufVpnService activeInstance = null;
    public static volatile long startedAtMs = 0L;
    public static volatile String upstreamMode = "cloudflare_doh";
    public static volatile String lastError = null;

    private static final AtomicLong totalQueries = new AtomicLong(0);
    private static final AtomicLong blockedQueries = new AtomicLong(0);
    private static final AtomicLong forwardedQueries = new AtomicLong(0);
    private static final AtomicLong cachedQueries = new AtomicLong(0);
    private static final AtomicLong bankSafeQueries = new AtomicLong(0);

    private static volatile TrackerBlocklist sharedBlocklist = null;
    private static final ConcurrentLinkedDeque<LogEntry> recentLogs = new ConcurrentLinkedDeque<>();
    private static final int MAX_LOG_ENTRIES = 120;

    private static final int CACHE_MAX_SIZE = 4096;
    private static final long CACHE_TTL_MS = 300_000L;
    private static final Map<String, CacheItem> dnsCache = Collections.synchronizedMap(
            new LinkedHashMap<String, CacheItem>(CACHE_MAX_SIZE, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, CacheItem> eldest) {
                    return size() > CACHE_MAX_SIZE;
                }
            }
    );

    public static class LogEntry {
        public final long timestamp;
        public final String domain;
        public final String action;   // BLOCKED | ALLOWED_DOH | CACHED | BANK_SAFE
        public final String category;
        public final long latencyMs;

        public LogEntry(long timestamp, String domain, String action, String category, long latencyMs) {
            this.timestamp = timestamp;
            this.domain = domain;
            this.action = action;
            this.category = category;
            this.latencyMs = latencyMs;
        }
    }

    private static class CacheItem {
        final byte[] dnsResponse;
        final long expiresAt;

        CacheItem(byte[] dnsResponse, long expiresAt) {
            this.dnsResponse = dnsResponse;
            this.expiresAt = expiresAt;
        }
    }

    private ParcelFileDescriptor vpnInterface = null;
    private Thread tunReaderThread = null;
    private ExecutorService queryExecutor = null;
    private final Object tunWriteLock = new Object();
    private volatile long lastNotificationUpdateMs = 0L;
    private volatile long lastStatsPersistMs = 0L;

    public static synchronized TrackerBlocklist getBlocklist(Context context) {
        if (sharedBlocklist == null) {
            sharedBlocklist = new TrackerBlocklist(context.getApplicationContext());
        }
        return sharedBlocklist;
    }

    public static void loadPersistedStats(Context context) {
        SharedPreferences p = context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE);
        if (totalQueries.get() == 0 && p.getLong("totalQueries", 0) > 0) {
            totalQueries.set(p.getLong("totalQueries", 0));
            blockedQueries.set(p.getLong("blockedQueries", 0));
            forwardedQueries.set(p.getLong("forwardedQueries", 0));
            cachedQueries.set(p.getLong("cachedQueries", 0));
            bankSafeQueries.set(p.getLong("bankSafeQueries", 0));
        }
        String savedMode = p.getString("upstreamMode", "cloudflare_doh");
        if (savedMode != null && !savedMode.isEmpty()) {
            upstreamMode = savedMode;
        }
    }

    private void persistStats() {
        SharedPreferences p = getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE);
        p.edit()
                .putLong("totalQueries", totalQueries.get())
                .putLong("blockedQueries", blockedQueries.get())
                .putLong("forwardedQueries", forwardedQueries.get())
                .putLong("cachedQueries", cachedQueries.get())
                .putLong("bankSafeQueries", bankSafeQueries.get())
                .putString("upstreamMode", upstreamMode)
                .apply();
    }

    public static void resetStats(Context context) {
        totalQueries.set(0);
        blockedQueries.set(0);
        forwardedQueries.set(0);
        cachedQueries.set(0);
        bankSafeQueries.set(0);
        recentLogs.clear();
        dnsCache.clear();
        context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE)
                .edit()
                .putLong("totalQueries", 0)
                .putLong("blockedQueries", 0)
                .putLong("forwardedQueries", 0)
                .putLong("cachedQueries", 0)
                .putLong("bankSafeQueries", 0)
                .apply();
    }

    public static void clearLogs() {
        recentLogs.clear();
    }

    public static void clearDnsCache() {
        dnsCache.clear();
    }

    public static void setDesiredActive(Context context, boolean desired) {
        context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE)
                .edit().putBoolean("vpnDesiredActive", desired).apply();
    }

    public static boolean isDesiredActive(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE)
                .getBoolean("vpnDesiredActive", false);
    }

    public static void setUpstreamMode(Context context, String mode) {
        if ("cloudflare_doh".equals(mode) || "quad9_doh".equals(mode) || "google_doh".equals(mode) || "udp_direct".equals(mode)) {
            upstreamMode = mode;
            dnsCache.clear();
            context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE)
                    .edit().putString("upstreamMode", mode).apply();
        }
    }

    public static java.util.Set<String> getExcludedApps(Context context) {
        SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE);
        java.util.Set<String> stored = prefs.getStringSet("excludedApps", null);
        if (stored == null) {
            return new java.util.HashSet<>();
        }
        return new java.util.HashSet<>(stored);
    }

    public static void setExcludedApps(Context context, java.util.Set<String> packages) {
        java.util.Set<String> clean = new java.util.HashSet<>();
        if (packages != null) {
            for (String pkg : packages) {
                if (pkg != null) {
                    String trimmed = pkg.trim();
                    if (!trimmed.isEmpty() && !trimmed.equals(context.getPackageName())) {
                        clean.add(trimmed);
                    }
                }
            }
        }
        context.getApplicationContext().getSharedPreferences(PREFS_STATS, Context.MODE_PRIVATE)
                .edit().putStringSet("excludedApps", clean).apply();
    }

    public static JSONObject getStatsJson(Context context) {
        loadPersistedStats(context);
        TrackerBlocklist bl = getBlocklist(context);
        JSONObject obj = new JSONObject();
        try {
            obj.put("active", isRunning);
            obj.put("uptimeSeconds", isRunning && startedAtMs > 0 ? (System.currentTimeMillis() - startedAtMs) / 1000 : 0);
            obj.put("totalQueries", totalQueries.get());
            obj.put("blockedQueries", blockedQueries.get());
            obj.put("forwardedQueries", forwardedQueries.get());
            obj.put("cachedQueries", cachedQueries.get());
            obj.put("bankSafeQueries", bankSafeQueries.get());
            obj.put("blocklistRuleCount", bl.getTotalRuleCount());
            obj.put("upstreamMode", upstreamMode);
            obj.put("lastError", lastError != null ? lastError : JSONObject.NULL);

            JSONArray logs = new JSONArray();
            int count = 0;
            for (LogEntry entry : recentLogs) {
                if (count >= 60) break;
                JSONObject item = new JSONObject();
                item.put("timestamp", entry.timestamp);
                item.put("domain", entry.domain);
                item.put("action", entry.action);
                item.put("category", entry.category);
                item.put("latencyMs", entry.latencyMs);
                logs.put(item);
                count++;
            }
            obj.put("recentLogs", logs);
        } catch (Exception ignored) {}
        return obj;
    }

    /**
     * Evaluates a domain through the exact blocklist and performs a real live resolution check.
     */
    public static JSONObject probeDomainReal(Context context, String domain) {
        long start = System.currentTimeMillis();
        TrackerBlocklist bl = getBlocklist(context);
        TrackerBlocklist.Evaluation eval = bl.evaluate(domain);
        JSONObject res = new JSONObject();
        try {
            res.put("domain", domain);
            res.put("blocked", eval.isBlocked());
            res.put("decision", eval.decision.name());
            res.put("category", eval.category);
            res.put("matchedRule", eval.matchedRule);

            if (bl.isCanaryBypassDomain(domain)) {
                res.put("blocked", true);
                res.put("decision", "CANARY_NXDOMAIN");
                res.put("category", "Browser DoH Canary");
                res.put("matchedRule", domain);
                res.put("resolvedIp", "NXDOMAIN (RFC 8698 Canary Suppressed)");
                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
            } else if (eval.isBlocked() && isRunning) {
                res.put("resolvedIp", "0.0.0.0 (Sinkholed by active VPN)");
                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
            } else if (eval.isBlocked()) {
                res.put("resolvedIp", "Would sinkhole (0.0.0.0) when VPN is ON");
                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
            } else {
                byte[] queryBytes = DnsPacketUtils.buildDnsQuery(domain, DnsPacketUtils.QTYPE_A);
                if (queryBytes != null) {
                    byte[] dohResp = executeDohQuery(activeInstance, "1.1.1.1", queryBytes);
                    if (dohResp != null) {
                        for (String cname : DnsPacketUtils.extractCnameTargets(dohResp, 0, dohResp.length)) {
                            TrackerBlocklist.Evaluation cnameEval = bl.evaluate(cname);
                            if (cnameEval.isBlocked()) {
                                res.put("blocked", true);
                                res.put("decision", "BLOCKED_CNAME_CLOAK");
                                res.put("category", cnameEval.category);
                                res.put("matchedRule", "CNAME -> " + cname);
                                res.put("resolvedIp", isRunning
                                        ? "0.0.0.0 (CNAME Uncloaked & Sinkholed)"
                                        : "Would sinkhole (CNAME -> " + cname + ")");
                                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
                                return res;
                            }
                        }
                    }
                }
                InetAddress addr = InetAddress.getByName(domain);
                res.put("resolvedIp", addr.getHostAddress());
                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
            }
        } catch (Exception e) {
            try {
                res.put("resolvedIp", "Lookup failed: " + e.getMessage());
                res.put("latencyMs", Math.max(1, System.currentTimeMillis() - start));
            } catch (Exception ignored) {}
        }
        return res;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopVpn();
            return START_NOT_STICKY;
        }
        startVpn();
        return START_STICKY;
    }

    private ParcelFileDescriptor establishTunInterface(boolean includeIpv6) {
        Builder builder = new Builder();
        builder.setSession("FUF Sovereign DNS Shield");
        builder.setMtu(1500);

        // Virtual IPv4 DNS route (only DNS packets to 10.111.0.1 enter TUN; normal data stays native)
        builder.addAddress("10.111.0.2", 32);
        builder.addDnsServer("10.111.0.1");
        builder.addRoute("10.111.0.1", 32);

        if (includeIpv6) {
            // Virtual IPv6 DNS route for Jio/Airtel 5G dual-stack networks
            builder.addAddress("fd66:7566::2", 128);
            builder.addDnsServer("fd66:7566::1");
            builder.addRoute("fd66:7566::1", 128);
        }

        // Per-app split-tunnel bypass (user-excluded banking/work apps stay completely outside VPN)
        java.util.Set<String> excluded = getExcludedApps(this);
        for (String pkg : excluded) {
            try {
                builder.addDisallowedApplication(pkg);
            } catch (android.content.pm.PackageManager.NameNotFoundException ignored) {
                // App was uninstalled since selection
            }
        }

        // Blocking mode = kernel sleeps cleanly with 0% CPU until a DNS packet arrives
        builder.setBlocking(true);
        return builder.establish();
    }

    private void startVpn() {
        if (isRunning && vpnInterface != null) {
            Log.d(TAG, "FUF VPN is already running.");
            lastError = null;
            return;
        }

        lastError = null;
        try {
            loadPersistedStats(this);

            // Call startForeground() immediately before heavy work to avoid Android 12+ foreground timeouts
            createNotificationChannel();
            Notification notification = buildForegroundNotification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }

            getBlocklist(this);

            ParcelFileDescriptor established = null;
            try {
                established = establishTunInterface(true);
            } catch (Exception ipv6Ex) {
                Log.w(TAG, "Dual-stack TUN establish failed, retrying IPv4-only: " + ipv6Ex.getMessage());
            }
            if (established == null) {
                established = establishTunInterface(false);
            }

            vpnInterface = established;
            if (vpnInterface == null) {
                lastError = "Android blocked TUN interface (check if another VPN or Always-on VPN is active).";
                Log.e(TAG, "VpnService.Builder.establish() returned null (permission missing or another VPN active).");
                stopVpn();
                return;
            }

            activeInstance = this;
            isRunning = true;
            lastError = null;
            startedAtMs = System.currentTimeMillis();
            setDesiredActive(this, true);
            queryExecutor = Executors.newFixedThreadPool(8);

            tunReaderThread = new Thread(this::runPacketLoop, "FufVpnTunLoop");
            tunReaderThread.setDaemon(true);
            tunReaderThread.start();

            Log.i(TAG, "FUF Local DNS Firewall VPN started. Rules loaded: " + getBlocklist(this).getTotalRuleCount());
        } catch (Exception e) {
            lastError = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            Log.e(TAG, "Failed to establish VPN interface: " + lastError, e);
            stopVpn();
        }
    }

    private void runPacketLoop() {
        ParcelFileDescriptor pfd = vpnInterface;
        if (pfd == null) return;

        byte[] buffer = new byte[4096];
        try (FileInputStream in = new FileInputStream(pfd.getFileDescriptor());
             FileOutputStream out = new FileOutputStream(pfd.getFileDescriptor())) {

            while (isRunning && !Thread.currentThread().isInterrupted()) {
                int length = in.read(buffer);
                if (length < 0) {
                    break;
                }
                if (length < 28) {
                    continue;
                }

                byte[] packetCopy = new byte[length];
                System.arraycopy(buffer, 0, packetCopy, 0, length);

                ExecutorService exec = queryExecutor;
                if (exec != null && !exec.isShutdown()) {
                    exec.execute(() -> handleTunPacket(packetCopy, out));
                }
            }
        } catch (IOException e) {
            if (isRunning) {
                Log.w(TAG, "TUN packet loop ended: " + e.getMessage());
            }
        }
    }

    private void handleTunPacket(byte[] pkt, FileOutputStream tunOut) {
        int version = (pkt[0] >> 4) & 0x0F;
        if (version == 4) {
            handleIPv4Packet(pkt, tunOut);
        } else if (version == 6) {
            handleIPv6Packet(pkt, tunOut);
        }
    }

    private void handleIPv4Packet(byte[] pkt, FileOutputStream tunOut) {
        int ihl = (pkt[0] & 0x0F) * 4;
        if (ihl < 20 || pkt.length < ihl + 8 + 12) return;
        int protocol = pkt[9] & 0xFF;
        if (protocol != 17) return;

        int dstPort = ((pkt[ihl + 2] & 0xFF) << 8) | (pkt[ihl + 3] & 0xFF);
        if (dstPort != 53) return;

        int udpPayloadOffset = ihl + 8;
        int udpPayloadLen = pkt.length - udpPayloadOffset;

        byte[] dnsResponse = processDnsWireQuery(pkt, udpPayloadOffset, udpPayloadLen);
        if (dnsResponse == null || dnsResponse.length < 12) return;

        byte[] replyPacket = DnsPacketUtils.wrapUdpResponseIPv4(pkt, ihl, dnsResponse);
        writeTunPacket(tunOut, replyPacket);
    }

    private void handleIPv6Packet(byte[] pkt, FileOutputStream tunOut) {
        if (pkt.length < 40 + 8 + 12) return;
        int nextHeader = pkt[6] & 0xFF;
        if (nextHeader != 17) return;

        int dstPort = ((pkt[42] & 0xFF) << 8) | (pkt[43] & 0xFF);
        if (dstPort != 53) return;

        int udpPayloadOffset = 48;
        int udpPayloadLen = pkt.length - udpPayloadOffset;

        byte[] dnsResponse = processDnsWireQuery(pkt, udpPayloadOffset, udpPayloadLen);
        if (dnsResponse == null || dnsResponse.length < 12) return;

        byte[] replyPacket = DnsPacketUtils.wrapUdpResponseIPv6(pkt, dnsResponse);
        writeTunPacket(tunOut, replyPacket);
    }

    private void writeTunPacket(FileOutputStream tunOut, byte[] packet) {
        synchronized (tunWriteLock) {
            try {
                if (isRunning && vpnInterface != null) {
                    tunOut.write(packet);
                }
            } catch (IOException e) {
                if (isRunning) {
                    Log.w(TAG, "Error writing packet to TUN: " + e.getMessage());
                }
            }
        }
    }

    private byte[] processDnsWireQuery(byte[] pkt, int dnsOffset, int dnsLen) {
        long startMs = System.currentTimeMillis();
        totalQueries.incrementAndGet();

        DnsPacketUtils.DnsQuestion q = DnsPacketUtils.parseQuestion(pkt, dnsOffset, dnsLen);
        String domain = (q != null && !q.qName.isEmpty()) ? q.qName : "unknown";
        int qType = q != null ? q.qType : DnsPacketUtils.QTYPE_A;

        TrackerBlocklist bl = getBlocklist(this);

        // 0. RFC 8698 DoH & Private Relay Canary Suppression -> strict NXDOMAIN
        if (bl.isCanaryBypassDomain(domain)) {
            blockedQueries.incrementAndGet();
            long elapsed = Math.max(1, System.currentTimeMillis() - startMs);
            appendLog(domain, "BLOCKED", "DoH Canary (NXDOMAIN)", elapsed);
            maybeUpdateNotificationAndStats();
            return DnsPacketUtils.buildNxdomainResponse(pkt, dnsOffset, dnsLen, q);
        }

        TrackerBlocklist.Evaluation eval = bl.evaluate(domain);

        // 1. Block / Sinkhole Trackers locally
        if (eval.isBlocked()) {
            blockedQueries.incrementAndGet();
            long elapsed = Math.max(1, System.currentTimeMillis() - startMs);
            appendLog(domain, "BLOCKED", eval.category, elapsed);
            maybeUpdateNotificationAndStats();
            return DnsPacketUtils.buildSinkholeResponse(pkt, dnsOffset, dnsLen, q);
        }

        // 2. Check In-Memory DNS Cache
        String cacheKey = domain + "|" + qType;
        CacheItem cached = dnsCache.get(cacheKey);
        if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
            cachedQueries.incrementAndGet();
            if (eval.decision == TrackerBlocklist.Decision.BANK_SAFE) {
                bankSafeQueries.incrementAndGet();
                appendLog(domain, "BANK_SAFE", "Zone A Safe (Cached)", 0);
            } else {
                appendLog(domain, "CACHED", "In-Memory Cache", 0);
            }
            byte[] copy = new byte[cached.dnsResponse.length];
            System.arraycopy(cached.dnsResponse, 0, copy, 0, copy.length);
            copy[0] = pkt[dnsOffset];
            copy[1] = pkt[dnsOffset + 1];
            maybeUpdateNotificationAndStats();
            return copy;
        }

        // 3. Forward Clean / Bank-Safe query upstream via Protected DoH + Protected UDP fallback
        byte[] dnsQuery = new byte[dnsLen];
        System.arraycopy(pkt, dnsOffset, dnsQuery, 0, dnsLen);

        byte[] upstreamResp = resolveUpstream(dnsQuery);
        long elapsed = Math.max(1, System.currentTimeMillis() - startMs);

        // 3b. Wire-level CNAME Uncloaking: inspect canonical targets returned by upstream DNS
        if (eval.decision != TrackerBlocklist.Decision.BANK_SAFE
                && upstreamResp != null && upstreamResp.length >= 12) {
            List<String> cnames = DnsPacketUtils.extractCnameTargets(upstreamResp, 0, upstreamResp.length);
            for (String cnameTarget : cnames) {
                TrackerBlocklist.Evaluation cnameEval = bl.evaluate(cnameTarget);
                if (cnameEval.isBlocked()) {
                    blockedQueries.incrementAndGet();
                    appendLog(domain + " -> " + cnameTarget, "BLOCKED", "CNAME Uncloaked", elapsed);
                    maybeUpdateNotificationAndStats();
                    return DnsPacketUtils.buildSinkholeResponse(pkt, dnsOffset, dnsLen, q);
                }
            }
        }

        if (upstreamResp != null && upstreamResp.length >= 12) {
            dnsCache.put(cacheKey, new CacheItem(upstreamResp, System.currentTimeMillis() + CACHE_TTL_MS));
        }

        if (eval.decision == TrackerBlocklist.Decision.BANK_SAFE) {
            bankSafeQueries.incrementAndGet();
            appendLog(domain, "BANK_SAFE", "Zone A Banking/Govt", elapsed);
        } else {
            forwardedQueries.incrementAndGet();
            String label = "udp_direct".equals(upstreamMode) ? "UDP 1.1.1.1" : "Encrypted DoH";
            appendLog(domain, "ALLOWED_DOH", label, elapsed);
        }

        maybeUpdateNotificationAndStats();
        return upstreamResp;
    }

    private byte[] resolveUpstream(byte[] dnsQuery) {
        if (!"udp_direct".equals(upstreamMode)) {
            byte[] dohResp = resolveViaProtectedDoh(dnsQuery);
            if (dohResp != null && dohResp.length >= 12) {
                return dohResp;
            }
        }
        byte[] udpResp = resolveViaProtectedUdp(dnsQuery, "1.1.1.1", 53);
        if (udpResp != null && udpResp.length >= 12) {
            return udpResp;
        }
        return resolveViaProtectedUdp(dnsQuery, "8.8.8.8", 53);
    }

    /**
     * Performs RFC 8484 DNS-over-HTTPS over an explicitly VpnService-protected TLS socket
     * directly to resolver IP (1.1.1.1 / 9.9.9.9 / 8.8.8.8) with zero circular DNS dependency.
     */
    private byte[] resolveViaProtectedDoh(byte[] dnsQuery) {
        String hostIp = "1.1.1.1";
        if ("quad9_doh".equals(upstreamMode)) {
            hostIp = "9.9.9.9";
        } else if ("google_doh".equals(upstreamMode)) {
            hostIp = "8.8.8.8";
        }
        return executeDohQuery(this, hostIp, dnsQuery);
    }

    private static boolean matchesTransactionId(byte[] reply, byte[] query) {
        return reply != null && query != null && reply.length >= 12 && query.length >= 2
                && reply[0] == query[0] && reply[1] == query[1];
    }

    private static byte[] executeDohQuery(FufVpnService vpnService, String hostIp, byte[] dnsQuery) {
        Socket rawSocket = null;
        SSLSocket sslSocket = null;
        try {
            rawSocket = new Socket();
            rawSocket.bind(new InetSocketAddress(0));
            if (vpnService != null && !vpnService.protect(rawSocket)) {
                Log.w(TAG, "VpnService.protect() returned false for DoH socket");
                return null;
            }
            rawSocket.connect(new InetSocketAddress(hostIp, 443), 2500);
            rawSocket.setSoTimeout(2500);

            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            sslSocket = (SSLSocket) factory.createSocket(rawSocket, hostIp, 443, true);
            sslSocket.startHandshake();

            String headers = "POST /dns-query HTTP/1.1\r\n"
                    + "Host: " + hostIp + "\r\n"
                    + "Content-Type: application/dns-message\r\n"
                    + "Accept: application/dns-message\r\n"
                    + "Content-Length: " + dnsQuery.length + "\r\n"
                    + "Connection: close\r\n\r\n";

            OutputStream os = sslSocket.getOutputStream();
            os.write(headers.getBytes(StandardCharsets.US_ASCII));
            os.write(dnsQuery);
            os.flush();

            InputStream is = sslSocket.getInputStream();
            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int b;
            int prev3 = -1, prev2 = -1, prev1 = -1;
            int headerBytesRead = 0;
            while (headerBytesRead < 4096 && (b = is.read()) != -1) {
                headerBuf.write(b);
                headerBytesRead++;
                if (prev3 == '\r' && prev2 == '\n' && prev1 == '\r' && b == '\n') {
                    break;
                }
                prev3 = prev2;
                prev2 = prev1;
                prev1 = b;
            }

            String headerStr = new String(headerBuf.toByteArray(), StandardCharsets.US_ASCII);
            if (!headerStr.contains(" 200 ")) return null;

            int contentLength = -1;
            boolean isChunked = false;
            for (String line : headerStr.split("\r\n")) {
                String lower = line.toLowerCase();
                if (lower.startsWith("content-length:")) {
                    try {
                        contentLength = Integer.parseInt(line.substring(15).trim());
                    } catch (NumberFormatException ignored) {}
                } else if (lower.startsWith("transfer-encoding:") && lower.contains("chunked")) {
                    isChunked = true;
                }
            }

            if (contentLength > 0 && contentLength <= 8192) {
                byte[] body = new byte[contentLength];
                int read = 0;
                while (read < contentLength) {
                    int r = is.read(body, read, contentLength - read);
                    if (r == -1) break;
                    read += r;
                }
                if (read == contentLength && matchesTransactionId(body, dnsQuery)) {
                    return body;
                }
                return null;
            }

            ByteArrayOutputStream bodyBuf = new ByteArrayOutputStream();
            byte[] buf = new byte[2048];
            int n;
            while ((n = is.read(buf)) != -1) {
                bodyBuf.write(buf, 0, n);
                if (isChunked) {
                    byte[] cur = bodyBuf.toByteArray();
                    byte[] decoded = decodeChunked(cur);
                    if (decoded != null) {
                        return matchesTransactionId(decoded, dnsQuery) ? decoded : null;
                    }
                }
            }
            byte[] fullBody = bodyBuf.toByteArray();
            byte[] result = isChunked ? decodeChunked(fullBody) : fullBody;
            return matchesTransactionId(result, dnsQuery) ? result : null;
        } catch (Exception e) {
            Log.d(TAG, "Protected DoH fallback (" + hostIp + "): " + e.getMessage());
            return null;
        } finally {
            try { if (sslSocket != null) sslSocket.close(); } catch (Exception ignored) {}
            try { if (rawSocket != null) rawSocket.close(); } catch (Exception ignored) {}
        }
    }

    private static byte[] decodeChunked(byte[] body) {
        try {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            int pos = 0;
            while (pos < body.length) {
                int lineEnd = -1;
                for (int i = pos; i < body.length - 1; i++) {
                    if (body[i] == '\r' && body[i + 1] == '\n') {
                        lineEnd = i;
                        break;
                    }
                }
                if (lineEnd == -1) break;
                String hex = new String(body, pos, lineEnd - pos, StandardCharsets.US_ASCII).trim();
                int semi = hex.indexOf(';');
                if (semi != -1) hex = hex.substring(0, semi).trim();
                int chunkLen = Integer.parseInt(hex, 16);
                if (chunkLen == 0) {
                    return out.toByteArray();
                }
                if (chunkLen < 0) break;
                int dataStart = lineEnd + 2;
                if (dataStart + chunkLen + 2 > body.length) return null;
                out.write(body, dataStart, chunkLen);
                pos = dataStart + chunkLen + 2;
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    private byte[] resolveViaProtectedUdp(byte[] dnsQuery, String serverIp, int port) {
        try (DatagramSocket socket = new DatagramSocket()) {
            protect(socket);
            socket.setSoTimeout(1500);
            InetAddress addr = InetAddress.getByName(serverIp);
            DatagramPacket req = new DatagramPacket(dnsQuery, dnsQuery.length, addr, port);
            socket.send(req);

            byte[] buf = new byte[2048];
            DatagramPacket resp = new DatagramPacket(buf, buf.length);
            socket.receive(resp);
            byte[] out = new byte[resp.getLength()];
            System.arraycopy(buf, 0, out, 0, resp.getLength());
            return out;
        } catch (Exception e) {
            Log.d(TAG, "UDP DNS fallback failed (" + serverIp + "): " + e.getMessage());
            return null;
        }
    }

    private void appendLog(String domain, String action, String category, long latencyMs) {
        recentLogs.addFirst(new LogEntry(System.currentTimeMillis(), domain, action, category, latencyMs));
        while (recentLogs.size() > MAX_LOG_ENTRIES) {
            recentLogs.pollLast();
        }
    }

    private void maybeUpdateNotificationAndStats() {
        if (!isRunning) return;
        long now = System.currentTimeMillis();
        if (now - lastNotificationUpdateMs > 2500) {
            lastNotificationUpdateMs = now;
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, buildForegroundNotification());
            }
        }
        if (now - lastStatsPersistMs > 5000) {
            lastStatsPersistMs = now;
            persistStats();
        }
    }

    private void stopVpn() {
        isRunning = false;
        activeInstance = null;
        persistStats();

        if (tunReaderThread != null) {
            tunReaderThread.interrupt();
            tunReaderThread = null;
        }
        if (queryExecutor != null) {
            queryExecutor.shutdownNow();
            queryExecutor = null;
        }
        if (vpnInterface != null) {
            try {
                vpnInterface.close();
            } catch (IOException e) {
                Log.e(TAG, "Error closing VPN interface: " + e.getMessage());
            }
            vpnInterface = null;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
        Log.i(TAG, "FUF On-Device DNS Firewall VPN stopped cleanly.");
    }

    @Override
    public void onRevoke() {
        stopVpn();
        super.onRevoke();
    }

    @Override
    public void onDestroy() {
        stopVpn();
        super.onDestroy();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "FUF DNS Firewall",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("On-device local DNS tracker sinkhole and status notification");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildForegroundNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        String summary = String.format(
                "Blocked: %d trackers • Total DNS: %d",
                blockedQueries.get(),
                totalQueries.get()
        );

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setContentTitle("FUF DNS Firewall Active")
                .setContentText(summary)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setContentIntent(pendingIntent)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
    }
}

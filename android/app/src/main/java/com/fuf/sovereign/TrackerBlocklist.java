package com.fuf.sovereign;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Thread-safe, on-device Domain Blocklist & Zone-A Financial Safe-List Engine.
 * Performs O(labels) parent-suffix lookups across ~65,000+ verified ad/tracker domains.
 */
public class TrackerBlocklist {
    private static final String TAG = "TrackerBlocklist";
    private static final String PREFS_NAME = "fuf_vpn_rules";
    private static final String KEY_CUSTOM_BLOCK = "custom_block";
    private static final String KEY_CUSTOM_ALLOW = "custom_allow";
    private static final String DYNAMIC_FEED_FILE = "dynamic_blocklist.txt";

    // Strict non-false-positive prefixes for first-party cloaked telemetry subdomains
    private static final List<String> CLOAKED_TRACKER_PREFIXES = Arrays.asList(
            "pixel.", "adservice.", "adsdk.", "adreq.", "adlog.",
            "app-measurement.", "clickstream.", "telemetry.", "adtrack."
    );

    // Browser / OS DoH bypass canary domains that MUST receive NXDOMAIN (RFC 8698)
    // so clients use the active local FUF DNS shield instead of silently bypassing it.
    private static final Set<String> DOH_CANARY_DOMAINS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "use-application-dns.net",
            "mask.icloud.com",
            "mask-h2.icloud.com"
    )));

    // OEM, e-commerce first-party telemetry, & CNAME tracker targets even when offline
    private static final List<String> SUPPLEMENTAL_MOBILE_TRACKERS = Arrays.asList(
            "adsdk.vivo.com", "adreq.vivo.com", "adlog.vivo.com", "st-sdk.vivo.com",
            "analytics.flipkart.com", "telemetry.flipkart.com", "metrics.flipkart.com",
            "t.meesho.com", "analytics.meesho.com", "logs.meesho.com",
            "collect.myntra.com", "analytics.myntra.com", "track.swiggy.com",
            "data.zomato.com", "telemetry.amazon.in", "device-metrics.amazon.in",
            "telemetry.tatacliq.com", "analytics.jiomart.com", "logs.paytm.com",
            "omtrdc.net", "2o7.net", "demdex.net", "eulerian.net",
            "wizaly.com", "wt-eu02.net", "keywee.co", "act-on.com", "affex.org"
    );

    public enum Decision {
        BANK_SAFE,
        CUSTOM_ALLOW,
        CUSTOM_BLOCK,
        BLOCKED,
        ALLOWED
    }

    public static class Evaluation {
        public final Decision decision;
        public final String matchedRule;
        public final String category;

        public Evaluation(Decision decision, String matchedRule, String category) {
            this.decision = decision;
            this.matchedRule = matchedRule;
            this.category = category;
        }

        public boolean isBlocked() {
            return decision == Decision.BLOCKED || decision == Decision.CUSTOM_BLOCK;
        }
    }

    // Zone A Financial, Payment, UPI & Critical Government infrastructure (never blocked)
    private static final Set<String> ZONE_A_SAFE_DOMAINS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
            "onlinesbi.sbi", "sbi.co.in", "retail.onlinesbi.sbi",
            "hdfcbank.com", "icicibank.com", "axisbank.com", "axisbank.co.in",
            "kotak.com", "pnbindia.in", "bankofbaroda.in", "canarabank.com",
            "unionbankofindia.co.in", "indusind.com", "yesbank.in", "idfcfirstbank.com",
            "razorpay.com", "paytm.com", "paytm.in", "phonepe.com",
            "npci.org.in", "bhimupi.org.in", "stripe.com", "paypal.com",
            "billdesk.com", "ccavenue.com", "cashfree.com",
            "uidai.gov.in", "incometax.gov.in", "epfindia.gov.in",
            "passportindia.gov.in", "digilocker.gov.in", "parivahan.gov.in",
            "irctc.co.in", "gov.in", "nic.in",
            // Upstream DoH / DNS bootstrap servers must never be sinkholed
            "cloudflare-dns.com", "dns.google", "dns.quad9.net"
    )));

    private volatile Set<String> baseBlocklist = Collections.emptySet();
    private volatile Set<String> dynamicFeedRules = Collections.emptySet();
    private volatile int cachedCombinedCount = 0;
    private final Set<String> customBlock = ConcurrentHashMap.newKeySet();
    private final Set<String> customAllow = ConcurrentHashMap.newKeySet();
    private final SharedPreferences prefs;
    private final Context appContext;

    public TrackerBlocklist(Context context) {
        this.appContext = context.getApplicationContext();
        this.prefs = this.appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        loadCustomRules();
        loadAssetBlocklist(this.appContext);
        loadDynamicBlocklistFromDisk();
    }

    private void loadCustomRules() {
        Set<String> blocks = prefs.getStringSet(KEY_CUSTOM_BLOCK, null);
        if (blocks != null) {
            for (String d : blocks) {
                String clean = normalize(d);
                if (!clean.isEmpty()) customBlock.add(clean);
            }
        }
        Set<String> allows = prefs.getStringSet(KEY_CUSTOM_ALLOW, null);
        if (allows != null) {
            for (String d : allows) {
                String clean = normalize(d);
                if (!clean.isEmpty()) customAllow.add(clean);
            }
        }
    }

    private void saveCustomRules() {
        prefs.edit()
                .putStringSet(KEY_CUSTOM_BLOCK, new HashSet<>(customBlock))
                .putStringSet(KEY_CUSTOM_ALLOW, new HashSet<>(customAllow))
                .apply();
    }

    private void loadAssetBlocklist(Context context) {
        Set<String> loaded = new HashSet<>(70000);
        try (InputStream is = context.getAssets().open("blocklist.txt");
             BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String d = normalize(line);
                if (!d.isEmpty() && !d.startsWith("#")) {
                    loaded.add(d);
                }
            }
            Log.i(TAG, "Loaded " + loaded.size() + " verified tracker/ad domains from assets/blocklist.txt");
        } catch (Exception e) {
            Log.w(TAG, "Falling back to built-in minimal tracker set: " + e.getMessage());
            loaded.addAll(Arrays.asList(
                    "doubleclick.net", "pagead2.googlesyndication.com", "adservice.google.com",
                    "google-analytics.com", "googletagmanager.com", "app-measurement.com",
                    "criteo.com", "criteo.net", "taboola.com", "outbrain.com",
                    "pixel.facebook.com", "an.facebook.com", "connect.facebook.net",
                    "analytics.tiktok.com", "ads.tiktok.com", "appsflyer.com",
                    "adjust.com", "branch.io", "clevertap-prod.com", "moengage.com",
                    "hotjar.com", "clarity.ms", "mixpanel.com", "amplitude.com"
            ));
        }
        loaded.addAll(SUPPLEMENTAL_MOBILE_TRACKERS);
        this.baseBlocklist = Collections.unmodifiableSet(loaded);
        recomputeRuleCount();
    }

    private void recomputeRuleCount() {
        int extra = 0;
        for (String d : dynamicFeedRules) {
            if (!baseBlocklist.contains(d)) {
                extra++;
            }
        }
        this.cachedCombinedCount = this.baseBlocklist.size() + extra;
    }

    private void loadDynamicBlocklistFromDisk() {
        File file = new File(appContext.getFilesDir(), DYNAMIC_FEED_FILE);
        if (!file.exists()) return;
        Set<String> dynamic = new HashSet<>();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String d = normalize(line);
                if (!d.isEmpty() && !d.startsWith("#") && findSuffixMatch(d, ZONE_A_SAFE_DOMAINS) == null) {
                    dynamic.add(d);
                }
            }
            if (!dynamic.isEmpty()) {
                this.dynamicFeedRules = Collections.unmodifiableSet(dynamic);
                recomputeRuleCount();
                Log.i(TAG, "Loaded " + dynamic.size() + " dynamic synced tracker domains from disk");
            }
        } catch (Exception e) {
            Log.w(TAG, "Dynamic feed cache read skipped: " + e.getMessage());
        }
    }

    public static class SyncResult {
        public final boolean success;
        public final int totalRules;
        public final int downloadedRules;
        public final String source;
        public final String error;

        public SyncResult(boolean success, int totalRules, int downloadedRules, String source, String error) {
            this.success = success;
            this.totalRules = totalRules;
            this.downloadedRules = downloadedRules;
            this.source = source;
            this.error = error;
        }
    }

    /**
     * Fetches verified public tracker blocklists over HTTPS and atomically updates active rules,
     * preserving Zone-A Banking & Critical Service protections.
     */
    public SyncResult syncFromRemoteFeeds() {
        Set<String> fetched = new HashSet<>(5000);
        String sourceLabel = "Peter Lowe + StevenBlack Threat Mesh";
        try {
            fetchPlainDomains("https://pgl.yoyo.org/adservers/serverlist.php?hostformat=plain&showintro=0&mimetype=plaintext", fetched, false);
        } catch (Exception e) {
            Log.w(TAG, "Primary feed fetch warning: " + e.getMessage());
        }
        try {
            fetchPlainDomains("https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts", fetched, true);
        } catch (Exception e) {
            Log.w(TAG, "Secondary feed fetch warning: " + e.getMessage());
        }

        if (fetched.size() < 200) {
            return new SyncResult(false, getTotalRuleCount(), fetched.size(), sourceLabel,
                    "Could not reach threat feed servers (offline or insufficient rules: " + fetched.size() + ")");
        }

        try {
            File target = new File(appContext.getFilesDir(), DYNAMIC_FEED_FILE);
            File tempFile = new File(appContext.getFilesDir(), DYNAMIC_FEED_FILE + ".tmp");
            try (OutputStreamWriter writer = new OutputStreamWriter(new FileOutputStream(tempFile, false), StandardCharsets.UTF_8)) {
                for (String d : fetched) {
                    writer.write(d);
                    writer.write('\n');
                }
                writer.flush();
            }
            if (target.exists() && !tempFile.renameTo(target)) {
                if (!target.delete() || !tempFile.renameTo(target)) {
                    throw new java.io.IOException("Atomic rename failed for " + DYNAMIC_FEED_FILE);
                }
            } else if (!target.exists() && !tempFile.renameTo(target)) {
                throw new java.io.IOException("Atomic rename failed for new " + DYNAMIC_FEED_FILE);
            }
            this.dynamicFeedRules = Collections.unmodifiableSet(fetched);
            recomputeRuleCount();
            return new SyncResult(true, getTotalRuleCount(), fetched.size(), sourceLabel, null);
        } catch (Exception e) {
            return new SyncResult(false, getTotalRuleCount(), fetched.size(), sourceLabel,
                    "Failed writing feed cache: " + e.getMessage());
        }
    }

    private void fetchPlainDomains(String feedUrl, Set<String> out, boolean hostsFormat) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(feedUrl).openConnection();
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("User-Agent", "FUF-Sovereign-Shield/1.0");
        try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                String trimmed = line.trim();
                if (trimmed.isEmpty() || trimmed.startsWith("#")) continue;
                String candidate = trimmed;
                if (hostsFormat) {
                    int hashIdx = trimmed.indexOf('#');
                    if (hashIdx >= 0) trimmed = trimmed.substring(0, hashIdx).trim();
                    String[] parts = trimmed.split("\\s+");
                    if (parts.length < 2) continue;
                    if (!"0.0.0.0".equals(parts[0]) && !"127.0.0.1".equals(parts[0])) continue;
                    candidate = parts[1];
                }
                String clean = normalize(candidate);
                if (clean.isEmpty() || !clean.contains(".") || "localhost".equals(clean)) continue;
                if (findSuffixMatch(clean, ZONE_A_SAFE_DOMAINS) != null) continue;
                out.add(clean);
            }
        } finally {
            conn.disconnect();
        }
    }

    public int getTotalRuleCount() {
        return cachedCombinedCount + customBlock.size();
    }

    public void addCustomBlock(String domain) {
        String clean = normalize(domain);
        if (clean.isEmpty()) return;
        customAllow.remove(clean);
        customBlock.add(clean);
        saveCustomRules();
    }

    public void addCustomAllow(String domain) {
        String clean = normalize(domain);
        if (clean.isEmpty()) return;
        customBlock.remove(clean);
        customAllow.add(clean);
        saveCustomRules();
    }

    public void removeCustomRule(String domain) {
        String clean = normalize(domain);
        customBlock.remove(clean);
        customAllow.remove(clean);
        saveCustomRules();
    }

    public List<String> getCustomBlocks() {
        List<String> list = new ArrayList<>(customBlock);
        Collections.sort(list);
        return list;
    }

    public List<String> getCustomAllows() {
        List<String> list = new ArrayList<>(customAllow);
        Collections.sort(list);
        return list;
    }

    /**
     * Evaluates a domain against Zone-A Safe-List, Custom Rules, and the verified Blocklist.
     * Uses parent-suffix traversal (e.g. a.b.c.com -> a.b.c.com, b.c.com, c.com).
     */
    public boolean isCanaryBypassDomain(String rawDomain) {
        String domain = normalize(rawDomain);
        if (domain.isEmpty()) return false;
        if (findSuffixMatch(domain, customAllow) != null) return false;
        return findSuffixMatch(domain, DOH_CANARY_DOMAINS) != null;
    }

    public Evaluation evaluate(String rawDomain) {
        String domain = normalize(rawDomain);
        if (domain.isEmpty()) {
            return new Evaluation(Decision.ALLOWED, "", "Clean");
        }

        // 1. User Custom Allow takes highest override priority
        String allowMatch = findSuffixMatch(domain, customAllow);
        if (allowMatch != null) {
            return new Evaluation(Decision.CUSTOM_ALLOW, allowMatch, "Custom Whitelist");
        }

        // 2. User Custom Block takes priority over general defaults
        String customBlockMatch = findSuffixMatch(domain, customBlock);
        if (customBlockMatch != null) {
            return new Evaluation(Decision.CUSTOM_BLOCK, customBlockMatch, "Custom Block Rule");
        }

        // 3. Zone A Financial, Payment, UPI & Govt safe-list
        String bankMatch = findSuffixMatch(domain, ZONE_A_SAFE_DOMAINS);
        if (bankMatch != null) {
            return new Evaluation(Decision.BANK_SAFE, bankMatch, "Zone A Banking/Govt Safe");
        }

        // 4. Verified AdTech, Telemetry & Fingerprinting Blocklist (bundled + live synced feeds)
        String blockMatch = findSuffixMatch(domain, baseBlocklist);
        if (blockMatch != null) {
            return new Evaluation(Decision.BLOCKED, blockMatch, categorizeTracker(blockMatch));
        }

        String dynamicMatch = findSuffixMatch(domain, dynamicFeedRules);
        if (dynamicMatch != null) {
            return new Evaluation(Decision.BLOCKED, dynamicMatch, categorizeTracker(dynamicMatch));
        }

        // 5. Strict Cloaked First-Party Tracker Subdomain Heuristic (zero banking risk since Zone A ran above)
        for (String prefix : CLOAKED_TRACKER_PREFIXES) {
            if (domain.startsWith(prefix)) {
                return new Evaluation(Decision.BLOCKED, prefix + "*", "Cloaked Telemetry Prefix");
            }
        }

        return new Evaluation(Decision.ALLOWED, "", "Organic Traffic");
    }

    private static String findSuffixMatch(String domain, Set<String> set) {
        if (set.isEmpty()) return null;
        String current = domain;
        while (!current.isEmpty()) {
            if (set.contains(current)) {
                return current;
            }
            int dot = current.indexOf('.');
            if (dot < 0 || dot + 1 >= current.length()) {
                break;
            }
            current = current.substring(dot + 1);
        }
        return null;
    }

    private static String categorizeTracker(String matched) {
        if (matched.contains("appsflyer") || matched.contains("adjust") || matched.contains("branch")
                || matched.contains("clevertap") || matched.contains("moengage") || matched.contains("kochava")
                || matched.contains("singular") || matched.contains("app-measurement")) {
            return "Cross-App SDK";
        }
        if (matched.contains("criteo") || matched.contains("doubleclick") || matched.contains("googlesyndication")
                || matched.contains("adservice") || matched.contains("taboola") || matched.contains("outbrain")
                || matched.contains("adnxs") || matched.contains("pubmatic") || matched.contains("applovin")
                || matched.contains("unityads") || matched.contains("inmobi") || matched.contains("adroll")) {
            return "AdTech / Bidding";
        }
        if (matched.contains("fpjs") || matched.contains("hotjar") || matched.contains("clarity.ms")
                || matched.contains("fullstory") || matched.contains("mouseflow")) {
            return "Fingerprinting / Session";
        }
        if (matched.contains("xiaomi") || matched.contains("miui") || matched.contains("telemetry.microsoft")
                || matched.contains("data.microsoft") || matched.contains("metrics.icloud")) {
            return "OS / OEM Telemetry";
        }
        if (matched.contains("facebook") || matched.contains("tiktok") || matched.contains("snapchat")
                || matched.contains("google-analytics") || matched.contains("googletagmanager")
                || matched.contains("mixpanel") || matched.contains("amplitude") || matched.contains("segment")) {
            return "Analytics / Pixel";
        }
        if (matched.contains("omtrdc") || matched.contains("2o7.net") || matched.contains("demdex")) {
            return "CNAME / Attribution";
        }
        return "Tracker Blocklist";
    }

    public static String normalize(String domain) {
        if (domain == null) return "";
        String d = domain.trim().toLowerCase(Locale.ROOT);
        while (d.endsWith(".")) {
            d = d.substring(0, d.length() - 1);
        }
        if (d.startsWith("*.")) {
            d = d.substring(2);
        }
        return d;
    }
}

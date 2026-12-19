import React, { useEffect, useState, useCallback } from 'react';
import {
  Shield,
  Activity,
  FlaskConical,
  SlidersHorizontal,
  Trash2,
  RotateCcw,
  Check,
  ChevronRight,
  RefreshCw,
  Globe,
  Plus,
  Minus,
  Landmark,
  AlertCircle,
  Smartphone,
  Search,
} from 'lucide-react';
import {
  NativeVpnBridge,
  NativeVpnStats,
  DomainProbeResult,
  CustomRulesResult,
  InstalledAppEntry,
} from '../core/native_vpn_bridge';

interface LiveVerifyRow {
  domain: string;
  role: string;
  probe: DomainProbeResult | null;
  fetchResult: 'BLOCKED_AT_SOCKET' | 'REACHABLE' | 'TESTING';
}

const TEST_TARGETS: Array<{ domain: string; role: string }> = [
  { domain: 'pagead2.googlesyndication.com', role: 'Google AdSense / AdMob' },
  { domain: 'googleads.g.doubleclick.net', role: 'DoubleClick Ad Exchange' },
  { domain: 'analytics.flipkart.com', role: 'E-Commerce First-Party Cloak' },
  { domain: 'events.appsflyer.com', role: 'Cross-App Attribution SDK' },
  { domain: 'static.criteo.net', role: 'Criteo Shopping Retargeter' },
  { domain: 'onlinesbi.sbi', role: 'Zone A Banking Safe-Pass' },
  { domain: 'example.com', role: 'Clean Organic Web' },
];

type MobileTab = 'OVERVIEW' | 'TRAFFIC' | 'VERIFY' | 'RULES';
type LogFilter = 'ALL' | 'BLOCKED' | 'BANK_SAFE' | 'ALLOWED';

const UPSTREAM_LABELS: Record<NativeVpnStats['upstreamMode'], { short: string; name: string; ip: string }> = {
  cloudflare_doh: { short: 'Cloudflare DoH', name: 'Cloudflare DNS-over-HTTPS', ip: '1.1.1.1' },
  quad9_doh: { short: 'Quad9 DoH', name: 'Quad9 Malware-Block DoH', ip: '9.9.9.9' },
  google_doh: { short: 'Google DoH', name: 'Google Public DoH', ip: '8.8.8.8' },
  udp_direct: { short: 'Direct UDP', name: 'Low-Latency Direct UDP', ip: '1.1.1.1' },
};

export const MobileShieldApp: React.FC = () => {
  const [stats, setStats] = useState<NativeVpnStats>({
    active: false,
    uptimeSeconds: 0,
    totalQueries: 0,
    blockedQueries: 0,
    forwardedQueries: 0,
    cachedQueries: 0,
    bankSafeQueries: 0,
    blocklistRuleCount: 0,
    upstreamMode: 'cloudflare_doh',
    recentLogs: [],
  });
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');
  const [customDomain, setCustomDomain] = useState('');
  const [customRules, setCustomRules] = useState<CustomRulesResult>({
    blocked: [],
    allowed: [],
    totalRules: 0,
  });
  const [verifyRows, setVerifyRows] = useState<LiveVerifyRow[]>([]);
  const [verifying, setVerifying] = useState(false);
  const [syncingFeed, setSyncingFeed] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<MobileTab>('OVERVIEW');
  const [installedApps, setInstalledApps] = useState<InstalledAppEntry[]>([]);
  const [appSearch, setAppSearch] = useState('');
  const [appBypassNotice, setAppBypassNotice] = useState<string | null>(null);
  const [loadingApps, setLoadingApps] = useState(false);

  const refreshData = useCallback(async () => {
    const s = await NativeVpnBridge.getStats();
    if (s) {
      setStats(s);
      if (!s.active && s.lastError) {
        setErrorMsg(s.lastError);
      } else if (s.active) {
        setErrorMsg(null);
      }
    }
  }, []);

  const refreshRules = useCallback(async () => {
    const r = await NativeVpnBridge.getCustomRules();
    if (r) {
      setCustomRules(r);
    }
  }, []);

  const refreshAppBypass = useCallback(async () => {
    if (!NativeVpnBridge.isNativeAndroid()) return;
    setLoadingApps(true);
    try {
      const policy = await NativeVpnBridge.getAppBypassPolicy();
      if (policy) {
        setInstalledApps(policy.apps || []);
      }
    } finally {
      setLoadingApps(false);
    }
  }, []);

  useEffect(() => {
    refreshData();
    refreshRules();
    refreshAppBypass();
    const timer = setInterval(refreshData, 1200);
    return () => clearInterval(timer);
  }, [refreshData, refreshRules, refreshAppBypass]);

  const handleToggleAppExclusion = async (packageName: string) => {
    const nextApps = installedApps.map((app) =>
      app.packageName === packageName ? { ...app, excluded: !app.excluded } : app
    );
    setInstalledApps(nextApps);
    const nextExcluded = nextApps.filter((a) => a.excluded).map((a) => a.packageName);
    const res = await NativeVpnBridge.setExcludedApps(nextExcluded);
    if (res?.success) {
      setAppBypassNotice(
        res.requiresRestart
          ? `Saved ${res.count} bypassed app(s). Toggle VPN Off and On to apply.`
          : `Saved ${res.count} bypassed app(s).`
      );
    } else {
      setAppBypassNotice('Could not update app bypass policy.');
    }
  };

  const handleToggleVpn = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      if (stats.active) {
        await NativeVpnBridge.stop();
      } else {
        const res = await NativeVpnBridge.start();
        if (!res.success) {
          setErrorMsg(res.error || 'Could not start Android VpnService.');
        }
      }
      await refreshData();
    } finally {
      setBusy(false);
    }
  };

  const handleUpstreamChange = async (mode: NativeVpnStats['upstreamMode']) => {
    await NativeVpnBridge.setUpstreamMode(mode);
    refreshData();
  };

  const handleAddRule = async (action: 'block' | 'allow') => {
    const clean = customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!clean || !clean.includes('.')) {
      setErrorMsg('Enter a valid domain such as metrics.example.com');
      return;
    }
    setErrorMsg(null);
    await NativeVpnBridge.addCustomRule(clean, action);
    setCustomDomain('');
    await Promise.all([refreshRules(), refreshData()]);
  };

  const handleRemoveRule = async (domain: string) => {
    await NativeVpnBridge.removeCustomRule(domain);
    await Promise.all([refreshRules(), refreshData()]);
  };

  const handleSyncThreatFeed = async () => {
    setSyncingFeed(true);
    setSyncStatus(null);
    const res = await NativeVpnBridge.syncThreatFeed();
    setSyncingFeed(false);
    if (res?.success) {
      setSyncStatus(
        `Synced ${res.downloadedRules.toLocaleString()} rules · ${res.totalRules.toLocaleString()} total active`
      );
      refreshData();
      refreshRules();
    } else {
      setSyncStatus(res?.error || 'Feed sync failed — verify connectivity');
    }
  };

  const runLiveProof = async () => {
    setVerifying(true);
    setVerifyRows(
      TEST_TARGETS.map((t) => ({
        domain: t.domain,
        role: t.role,
        probe: null,
        fetchResult: 'TESTING',
      }))
    );

    const updated: LiveVerifyRow[] = [];
    for (const target of TEST_TARGETS) {
      const probe = await NativeVpnBridge.probeDomain(target.domain);

      let fetchResult: LiveVerifyRow['fetchResult'] = 'REACHABLE';
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        await fetch(`https://${target.domain}/`, {
          mode: 'no-cors',
          cache: 'no-store',
          signal: controller.signal,
        });
        fetchResult = 'REACHABLE';
      } catch {
        fetchResult = 'BLOCKED_AT_SOCKET';
      } finally {
        clearTimeout(timeout);
      }

      updated.push({
        domain: target.domain,
        role: target.role,
        probe,
        fetchResult,
      });
      setVerifyRows([...updated]);
    }
    setVerifying(false);
    setTimeout(refreshData, 400);
  };

  const formatUptime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
    return `${s}s`;
  };

  const recentLogs = stats.recentLogs || [];
  const filteredLogs = recentLogs.filter((log) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'BLOCKED') return log.action === 'BLOCKED';
    if (logFilter === 'BANK_SAFE') return log.action === 'BANK_SAFE';
    return log.action === 'ALLOWED_DOH' || log.action === 'CACHED';
  });

  const blockRateNum =
    stats.totalQueries > 0 ? (stats.blockedQueries / stats.totalQueries) * 100 : 0;
  const blockRate = blockRateNum.toFixed(1);
  const safeOrCacheRatio =
    stats.totalQueries > 0
      ? ((stats.cachedQueries + stats.bankSafeQueries) / stats.totalQueries) * 100
      : 0;
  const latestBlockedPreview = recentLogs.filter((l) => l.action === 'BLOCKED').slice(0, 4);
  const activeUpstream = UPSTREAM_LABELS[stats.upstreamMode] || UPSTREAM_LABELS.cloudflare_doh;

  return (
    <div className="fuf-mobile-shell min-h-screen bg-[#000000] text-zinc-100 relative overflow-x-hidden pb-24 antialiased selection:bg-amber-500/30 selection:text-amber-200">
      {/* Subtle APEX Grid + Warm Amber/Gold Top Light (Matches Website & Desktop) */}
      <div className="fixed inset-0 fuf-apex-grid pointer-events-none opacity-80" />
      <div
        className="fixed inset-x-0 top-0 h-72 pointer-events-none transition-opacity duration-700"
        style={{
          background: stats.active
            ? 'radial-gradient(ellipse 85% 60% at 50% -10%, rgba(245, 158, 11, 0.24), rgba(234, 88, 12, 0.08) 45%, transparent 72%)'
            : 'radial-gradient(ellipse 85% 60% at 50% -10%, rgba(245, 158, 11, 0.08), transparent 72%)',
        }}
      />
      <div className="fixed inset-0 fuf-mobile-noise opacity-[0.022] pointer-events-none" />

      {/* Precision Sticky Top Navigation Header */}
      <header className="sticky top-0 z-30 bg-[#000000]/85 backdrop-blur-2xl border-b border-amber-500/15 px-4 py-3">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Shield className="w-3.5 h-3.5 text-amber-400 stroke-[1.8]" />
            </div>
            <div className="flex items-baseline gap-2 min-w-0">
              <h1 className="font-display text-[15px] font-semibold text-white tracking-tight truncate">
                FUF-404
              </h1>
              <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/25">
                APEX
              </span>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/[0.035] border border-white/[0.08] shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full transition-colors ${
                stats.active ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.95)]' : 'bg-zinc-500'
              }`}
            />
            <span className="text-[11px] font-mono font-medium text-zinc-300 tabular-nums">
              {stats.active ? `ACTIVE · ${formatUptime(stats.uptimeSeconds)}` : 'DISARMED'}
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4 relative z-10">
        {/* ============================================================ */}
        {/* TAB 1: OVERVIEW (Tailscale / Cloudflare WARP / Apple Control) */}
        {/* ============================================================ */}
        {activeTab === 'OVERVIEW' && (
          <>
            {/* Primary Hardware Control Surface */}
            <section className="fuf-mobile-card rounded-2xl p-5 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-500">
                    On-Device Packet &amp; DNS Filter
                  </p>
                  <h2 className="font-display text-[21px] font-semibold text-white leading-tight">
                    {stats.active ? 'Protection Enabled' : 'Protection Paused'}
                  </h2>
                  <p className="text-[12px] text-zinc-400 leading-relaxed">
                    {stats.active
                      ? `Routing DNS via 10.111.0.1 · ${stats.blocklistRuleCount.toLocaleString()} rules enforced`
                      : 'Enable local VpnService to sinkhole trackers, CNAME cloaks, and SDK beacons'}
                  </p>
                </div>

                {/* Apple-Style Anodized Hardware Switch */}
                <button
                  onClick={handleToggleVpn}
                  disabled={busy}
                  role="switch"
                  aria-checked={stats.active}
                  aria-label={stats.active ? 'Disable Protection' : 'Enable Protection'}
                  className={`fuf-switch-track relative inline-flex h-9 w-[62px] shrink-0 cursor-pointer items-center rounded-full border p-1 ${
                    stats.active
                      ? 'bg-amber-500 border-amber-400/70 shadow-[0_0_24px_-4px_rgba(245,158,11,0.55)]'
                      : 'bg-zinc-800/90 border-white/[0.12]'
                  } ${busy ? 'opacity-60' : ''}`}
                >
                  <span
                    className={`fuf-switch-thumb inline-block h-7 w-7 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.45)] ${
                      stats.active ? 'translate-x-[24px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Segmented Filter Distribution Bar */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-zinc-400">Filter Ratio</span>
                  <span className="text-zinc-200 tabular-nums">{blockRate}% intercepted</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden flex">
                  <div
                    className="h-full bg-amber-400/90 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(stats.blockedQueries > 0 ? 4 : 0, blockRateNum))}%` }}
                  />
                  <div
                    className="h-full bg-zinc-400/45 transition-all duration-500"
                    style={{ width: `${Math.min(100 - blockRateNum, safeOrCacheRatio)}%` }}
                  />
                </div>
              </div>

              {/* Clean Single-Row Metadata Footer */}
              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px]">
                <button
                  onClick={() => setActiveTab('RULES')}
                  className="flex items-center gap-1.5 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <span className="text-zinc-500">Upstream:</span>
                  <span className="font-mono text-zinc-200">{activeUpstream.short}</span>
                  <ChevronRight className="w-3 h-3 text-zinc-600" />
                </button>
                <span className="font-mono text-zinc-500">NO ROOT · SPLIT-TUNNEL</span>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 flex items-start gap-2 text-[12px] text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {stats.active && stats.totalQueries === 0 && (
                <div className="p-3 rounded-xl fuf-mobile-surface text-[11px] text-zinc-400 leading-relaxed">
                  Firewall armed. Keep Android <span className="text-zinc-200">Settings → Private DNS</span> on{' '}
                  <span className="text-zinc-200">Automatic</span> or <span className="text-zinc-200">Off</span>, then browse any app.
                </div>
              )}
            </section>

            {/* Primary Telemetry Readout (Swiss 2-Column Editorial Metric Grid) */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="grid grid-cols-2 divide-x divide-white/[0.06]">
                <div className="p-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Blocked
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400/80" />
                  </div>
                  <div className="font-display text-[26px] font-semibold text-white tabular-nums tracking-tight">
                    {stats.blockedQueries.toLocaleString()}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    {blockRate}% tracker drop
                  </p>
                </div>

                <div className="p-4 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Inspected
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-zinc-400/70" />
                  </div>
                  <div className="font-display text-[26px] font-semibold text-white tabular-nums tracking-tight">
                    {stats.totalQueries.toLocaleString()}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    {stats.cachedQueries} cached · {stats.forwardedQueries} DoH
                  </p>
                </div>
              </div>

              {/* Lower Compact Spec Strip */}
              <div className="grid grid-cols-2 divide-x divide-white/[0.06] border-t border-white/[0.06] bg-white/[0.015]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Zone-A Bypass
                    </p>
                    <p className="text-[12px] font-medium text-zinc-200 truncate mt-0.5">
                      Banks &amp; UPI
                    </p>
                  </div>
                  <span className="font-mono text-[13px] font-semibold text-emerald-400 tabular-nums shrink-0">
                    {stats.bankSafeQueries.toLocaleString()}
                  </span>
                </div>

                <button
                  onClick={() => setActiveTab('RULES')}
                  className="px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-white/[0.025] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Filter Corpus
                    </p>
                    <p className="text-[12px] font-medium text-zinc-200 font-mono tabular-nums mt-0.5">
                      {stats.blocklistRuleCount.toLocaleString()} rules
                    </p>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                </button>
              </div>
            </section>

            {/* Recent Intercepted Domains (Hairline Grouped List) */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                  Recent Intercepts
                </span>
                <button
                  onClick={() => {
                    setLogFilter('BLOCKED');
                    setActiveTab('TRAFFIC');
                  }}
                  className="text-[11px] font-medium text-zinc-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Full Log</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {latestBlockedPreview.length === 0 ? (
                <div className="px-4 py-6 text-[12px] text-zinc-500 leading-relaxed">
                  {stats.active
                    ? 'Monitoring DNS lookups. Blocked ad servers, SDKs, and CNAME cloaks will stream here.'
                    : 'No captured telemetry yet. Turn on Protection above to begin auditing apps.'}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {latestBlockedPreview.map((log, idx) => (
                    <div
                      key={`${log.timestamp}-${log.domain}-${idx}`}
                      className="px-4 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[12px] font-mono text-zinc-100 truncate">
                          {log.domain}
                        </p>
                        <p className="text-[10px] text-zinc-500 mt-0.5">{log.category}</p>
                      </div>
                      <span className="text-[10px] font-mono text-rose-300/90 bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 rounded-md shrink-0">
                        0.0.0.0
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* ============================================================ */}
        {/* TAB 2: TRAFFIC LOGS (Segmented Linear Inspection Stream)     */}
        {/* ============================================================ */}
        {activeTab === 'TRAFFIC' && (
          <section className="fuf-mobile-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-white/[0.06] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[16px] font-semibold text-white">
                    Live DNS Stream
                  </h2>
                  <p className="text-[11px] text-zinc-500">
                    System-wide queries filtered on-device
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => NativeVpnBridge.clearLogs().then(refreshData)}
                    className="h-8 px-2.5 rounded-lg fuf-mobile-surface text-[11px] font-medium text-zinc-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                  <button
                    onClick={() => NativeVpnBridge.resetStats().then(refreshData)}
                    className="h-8 px-2.5 rounded-lg fuf-mobile-surface text-[11px] font-medium text-zinc-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              {/* iOS Segmented Filter Bar */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-black/50 border border-white/[0.06]">
                {(['ALL', 'BLOCKED', 'BANK_SAFE', 'ALLOWED'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setLogFilter(f)}
                    className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer truncate ${
                      logFilter === f
                        ? 'bg-white/[0.12] text-white shadow-sm'
                        : 'text-zinc-500 hover:text-zinc-300'
                    }`}
                  >
                    {f === 'BANK_SAFE'
                      ? 'Banking'
                      : f === 'ALL'
                      ? 'All'
                      : f.charAt(0) + f.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[64vh] overflow-y-auto divide-y divide-white/[0.05]">
              {filteredLogs.length === 0 ? (
                <div className="py-14 px-6 text-center text-[12px] text-zinc-500 leading-relaxed">
                  {stats.active
                    ? 'No matching DNS lookups recorded yet. Open a browser or social app to populate this stream.'
                    : 'Protection is paused. Enable the firewall in Overview to capture live traffic.'}
                </div>
              ) : (
                filteredLogs.map((log, i) => (
                  <div
                    key={`${log.timestamp}-${log.domain}-${i}`}
                    className="px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-mono font-semibold uppercase tracking-wide ${
                            log.action === 'BLOCKED'
                              ? 'text-rose-400'
                              : log.action === 'BANK_SAFE'
                              ? 'text-emerald-400'
                              : log.action === 'CACHED'
                              ? 'text-zinc-300'
                              : 'text-zinc-400'
                          }`}
                        >
                          {log.action}
                        </span>
                        <span className="text-[10px] text-zinc-600">·</span>
                        <span className="text-[11px] text-zinc-400 truncate">{log.category}</span>
                      </div>
                      <p className="text-[12px] font-mono text-zinc-100 truncate">{log.domain}</p>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <span className="text-[10px] font-mono text-zinc-500 tabular-nums whitespace-nowrap">
                        {log.latencyMs}ms ·{' '}
                        {new Date(log.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {log.action === 'BLOCKED' ? (
                        <button
                          onClick={() =>
                            NativeVpnBridge.addCustomRule(log.domain, 'allow').then(() =>
                              Promise.all([refreshRules(), refreshData()])
                            )
                          }
                          className="text-[10px] font-mono text-emerald-400/90 hover:text-emerald-300 cursor-pointer"
                        >
                          Allow domain
                        </button>
                      ) : log.action !== 'BANK_SAFE' ? (
                        <button
                          onClick={() =>
                            NativeVpnBridge.addCustomRule(log.domain, 'block').then(() =>
                              Promise.all([refreshRules(), refreshData()])
                            )
                          }
                          className="text-[10px] font-mono text-rose-400/90 hover:text-rose-300 cursor-pointer"
                        >
                          Block domain
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* ============================================================ */}
        {/* TAB 3: LIVE VERIFICATION PROOF & TECHNICAL SPEC               */}
        {/* ============================================================ */}
        {activeTab === 'VERIFY' && (
          <div className="space-y-4">
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="p-4 space-y-3 border-b border-white/[0.06]">
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-500">
                    Self-Diagnostic Harness
                  </p>
                  <h2 className="font-display text-[17px] font-semibold text-white mt-0.5">
                    Live Socket Blocking Proof
                  </h2>
                  <p className="text-[12px] text-zinc-400 mt-1 leading-relaxed">
                    Dispatches live HTTPS probes from Android WebView through the active DNS firewall.
                  </p>
                </div>

                <button
                  onClick={runLiveProof}
                  disabled={verifying}
                  className="w-full h-10 rounded-xl bg-white text-black text-[12px] font-semibold flex items-center justify-center gap-2 cursor-pointer hover:bg-zinc-200 active:scale-[0.99] transition-all disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
                  <span>{verifying ? 'Running Live Probes...' : 'Run Verification Suite'}</span>
                </button>
              </div>

              {verifyRows.length > 0 && (
                <div className="divide-y divide-white/[0.05]">
                  {verifyRows.map((row) => (
                    <div
                      key={row.domain}
                      className="px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[12px] font-mono font-medium text-zinc-100 truncate">
                          {row.domain}
                        </p>
                        <p className="text-[11px] text-zinc-500 mt-0.5 truncate">
                          {row.role} ·{' '}
                          {row.probe
                            ? `${row.probe.resolvedIp} (${row.probe.latencyMs}ms)`
                            : 'probing...'}
                        </p>
                      </div>

                      {row.fetchResult === 'TESTING' ? (
                        <span className="text-[10px] font-mono text-zinc-400 shrink-0">WAIT</span>
                      ) : row.fetchResult === 'BLOCKED_AT_SOCKET' ? (
                        <span className="text-[10px] font-mono font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 rounded-md shrink-0">
                          SINKHOLED
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md shrink-0">
                          REACHABLE
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="p-4 bg-white/[0.018] border-t border-white/[0.06] space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-200">
                  <Globe className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Independent Browser Audit</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Test in mobile Chrome via{' '}
                  <span className="font-mono text-zinc-200">adblock-tester.com</span> or{' '}
                  <span className="font-mono text-zinc-200">1.1.1.1/help</span> with{' '}
                  <span className="text-zinc-300">Chrome → Privacy → Secure DNS</span> off.
                </p>
              </div>
            </section>

            {/* Minimal Numbered Architecture Spec */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                  Defense Stack Overview
                </span>
              </div>
              <div className="divide-y divide-white/[0.05]">
                {[
                  {
                    n: '01',
                    title: 'Split-Tunnel VpnService',
                    body: 'Captures DNS lookups on 10.111.0.1 without intercepting encrypted HTTPS streams.',
                  },
                  {
                    n: '02',
                    title: 'CNAME, Canary & SDK Sinkhole',
                    body: 'Resolves trackers, first-party CNAMEs, and DoH bypass probes to 0.0.0.0 or NXDOMAIN.',
                  },
                  {
                    n: '03',
                    title: 'Zone-A Safe Bypass',
                    body: 'Short-circuits banking, UPI, and government portals before rule filtering with zero delay.',
                  },
                ].map((item) => (
                  <div key={item.n} className="px-4 py-3 flex items-start gap-3">
                    <span className="font-mono text-[11px] text-zinc-500 mt-0.5 shrink-0">
                      {item.n}
                    </span>
                    <div className="space-y-0.5">
                      <h3 className="text-[12px] font-semibold text-zinc-100">{item.title}</h3>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">{item.body}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 4: RULES & UPSTREAM RESOLVER CONFIGURATION              */}
        {/* ============================================================ */}
        {activeTab === 'RULES' && (
          <div className="space-y-4">
            {/* Threat Feed Sync */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-500">
                    Blocklist Engine
                  </p>
                  <h3 className="text-[14px] font-semibold text-white mt-0.5">
                    {stats.blocklistRuleCount.toLocaleString()} Active Domains
                  </h3>
                </div>
                <button
                  onClick={handleSyncThreatFeed}
                  disabled={syncingFeed}
                  className="h-9 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.13] border border-white/[0.1] text-zinc-100 text-[12px] font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingFeed ? 'animate-spin' : ''}`} />
                  <span>{syncingFeed ? 'Syncing' : 'Sync Feed'}</span>
                </button>
              </div>
              {syncStatus && (
                <div className="px-3 py-2 rounded-xl fuf-mobile-surface text-[11px] font-mono text-zinc-300">
                  {syncStatus}
                </div>
              )}
            </section>

            {/* Upstream DNS Resolver Picker */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                  Upstream Encrypted Resolver
                </span>
              </div>
              <div className="divide-y divide-white/[0.05]">
                {(Object.keys(UPSTREAM_LABELS) as Array<NativeVpnStats['upstreamMode']>).map(
                  (mode) => {
                    const opt = UPSTREAM_LABELS[mode];
                    const selected = stats.upstreamMode === mode;
                    return (
                      <button
                        key={mode}
                        onClick={() => handleUpstreamChange(mode)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.025] transition-colors"
                      >
                        <div className="min-w-0">
                          <p
                            className={`text-[13px] font-medium ${
                              selected ? 'text-white' : 'text-zinc-300'
                            }`}
                          >
                            {opt.name}
                          </p>
                          <p className="text-[11px] font-mono text-zinc-500 mt-0.5">{opt.ip}</p>
                        </div>
                        <div
                          className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 ${
                            selected
                              ? 'bg-emerald-500 border-emerald-400 text-black'
                              : 'border-white/[0.15] bg-transparent'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3 stroke-[2.6]" />}
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            </section>

            {/* Custom Domain Override Rules */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div>
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                  Custom Overrides
                </span>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Explicitly block or allow specific hostnames locally
                </p>
              </div>

              <input
                type="text"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                placeholder="metrics.example.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-black/60 border border-white/[0.1] text-[12px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleAddRule('block')}
                  className="h-9 rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-200 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-rose-500/20"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Block Domain</span>
                </button>
                <button
                  onClick={() => handleAddRule('allow')}
                  className="h-9 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-emerald-200 text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer hover:bg-emerald-500/20"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Allow Domain</span>
                </button>
              </div>

              {(customRules.blocked.length > 0 || customRules.allowed.length > 0) && (
                <div className="rounded-xl border border-white/[0.06] divide-y divide-white/[0.05] overflow-hidden">
                  {customRules.blocked.map((d) => (
                    <div
                      key={`b-${d}`}
                      className="px-3 py-2 bg-white/[0.02] flex items-center justify-between gap-2 text-[11px] font-mono"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-rose-400 shrink-0">BLOCK</span>
                        <span className="text-zinc-200 truncate">{d}</span>
                      </div>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-zinc-500 hover:text-white cursor-pointer p-1 shrink-0"
                        aria-label={`Remove ${d}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  {customRules.allowed.map((d) => (
                    <div
                      key={`a-${d}`}
                      className="px-3 py-2 bg-white/[0.02] flex items-center justify-between gap-2 text-[11px] font-mono"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-emerald-400 shrink-0">ALLOW</span>
                        <span className="text-zinc-200 truncate">{d}</span>
                      </div>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-zinc-500 hover:text-white cursor-pointer p-1 shrink-0"
                        aria-label={`Remove ${d}`}
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Per-App VPN Split-Tunnel Exclusion Firewall */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                      Per-App VPN Bypass
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-0.5">
                    Exclude specific banking/UPI or system apps via Android split-tunneling
                  </p>
                </div>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/25 shrink-0">
                  {installedApps.filter((a) => a.excluded).length} bypassed
                </span>
              </div>

              {appBypassNotice && (
                <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] font-mono text-amber-200">
                  {appBypassNotice}
                </div>
              )}

              {!NativeVpnBridge.isNativeAndroid() ? (
                <div className="px-3 py-2.5 rounded-xl fuf-mobile-surface text-[11px] text-zinc-400">
                  Available inside the installed Android APK. Lists launchable apps using non-privileged package visibility.
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={appSearch}
                      onChange={(e) => setAppSearch(e.target.value)}
                      placeholder="Search apps (e.g., GPay, PhonePe, SBI)"
                      className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-black/60 border border-white/[0.1] text-[12px] text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
                    />
                  </div>
                  {loadingApps ? (
                    <p className="text-[11px] font-mono text-zinc-500 py-2">Loading installed apps...</p>
                  ) : (
                    <div className="rounded-xl border border-white/[0.06] divide-y divide-white/[0.05] max-h-60 overflow-y-auto">
                      {installedApps
                        .filter((a) => {
                          const q = appSearch.trim().toLowerCase();
                          if (!q) return true;
                          return a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q);
                        })
                        .map((app) => (
                          <button
                            key={app.packageName}
                            onClick={() => handleToggleAppExclusion(app.packageName)}
                            className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.025] cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-[12px] font-medium text-zinc-100 truncate">{app.label}</p>
                              <p className="text-[10px] font-mono text-zinc-500 truncate">{app.packageName}</p>
                            </div>
                            <span
                              className={`text-[10px] font-mono px-2 py-0.5 rounded-md border shrink-0 ${
                                app.excluded
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                                  : 'bg-white/[0.04] text-zinc-400 border-white/[0.08]'
                              }`}
                            >
                              {app.excluded ? 'BYPASS' : 'SHIELDED'}
                            </span>
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Edge-to-Edge Apple/iOS Precision Tab Bar */}
      <nav className="fixed bottom-0 inset-x-0 z-40 fuf-mobile-dock">
        <div className="max-w-md mx-auto grid grid-cols-4 pt-1.5 px-2">
          {[
            { id: 'OVERVIEW' as MobileTab, label: 'Overview', icon: Shield },
            { id: 'TRAFFIC' as MobileTab, label: 'Traffic', icon: Activity },
            { id: 'VERIFY' as MobileTab, label: 'Verify', icon: FlaskConical },
            { id: 'RULES' as MobileTab, label: 'Rules', icon: SlidersHorizontal },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-1.5 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  isActive ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                <div className="relative">
                  <tab.icon className={`w-[18px] h-[18px] ${isActive ? 'stroke-[2]' : 'stroke-[1.5]'}`} />
                  {isActive && stats.active && tab.id === 'OVERVIEW' && (
                    <span className="absolute -top-0.5 -right-1 w-1.5 h-1.5 rounded-full bg-amber-400" />
                  )}
                </div>
                <span className={`text-[10px] tracking-tight ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

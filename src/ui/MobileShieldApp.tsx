import React, { useEffect, useState, useCallback } from 'react';
import {
  Shield,
  ShieldAlert,
  ShieldCheck,
  Power,
  Activity,
  Lock,
  Landmark,
  Trash2,
  Plus,
  CheckCircle2,
  XCircle,
  RefreshCw,
  FlaskConical,
  Sliders,
  Globe,
  RotateCcw,
  ChevronRight,
  Zap,
  Sparkles,
} from 'lucide-react';
import {
  NativeVpnBridge,
  NativeVpnStats,
  DomainProbeResult,
  CustomRulesResult,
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
  { domain: 'static.criteo.net', role: 'Criteo Shopping Retargeter' },
  { domain: 'events.appsflyer.com', role: 'Cross-App Attribution SDK' },
  { domain: 'onlinesbi.sbi', role: 'Zone A Banking Safe-Pass' },
  { domain: 'example.com', role: 'Clean Organic Web' },
];

type MobileTab = 'SHIELD' | 'LOGS' | 'VERIFY' | 'RULES';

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
  const [logFilter, setLogFilter] = useState<'ALL' | 'BLOCKED' | 'BANK_SAFE' | 'ALLOWED'>('ALL');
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
  const [activeTab, setActiveTab] = useState<MobileTab>('SHIELD');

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

  useEffect(() => {
    refreshData();
    refreshRules();
    const timer = setInterval(refreshData, 1200);
    return () => clearInterval(timer);
  }, [refreshData, refreshRules]);

  const handleToggleVpn = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (stats.active) {
        await NativeVpnBridge.stop();
      } else {
        const res = await NativeVpnBridge.start();
        if (!res.success) {
          setErrorMsg(res.error || 'Could not start Android VPN');
        }
      }
      await refreshData();
    } finally {
      setBusy(false);
    }
  };

  const handleUpstreamChange = async (
    mode: 'cloudflare_doh' | 'quad9_doh' | 'google_doh' | 'udp_direct'
  ) => {
    await NativeVpnBridge.setUpstreamMode(mode);
    refreshData();
  };

  const handleAddRule = async (action: 'block' | 'allow') => {
    const clean = customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!clean || !clean.includes('.')) {
      setErrorMsg('Enter a valid domain like ads.example.com');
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
        `Synced ${res.downloadedRules.toLocaleString()} live rules • ${res.totalRules.toLocaleString()} total active`
      );
      refreshData();
      refreshRules();
    } else {
      setSyncStatus(res?.error || 'Sync failed (check internet connection)');
    }
  };

  const runLiveProof = async () => {
    setVerifying(true);
    const initial: LiveVerifyRow[] = TEST_TARGETS.map((t) => ({
      domain: t.domain,
      role: t.role,
      probe: null,
      fetchResult: 'TESTING',
    }));
    setVerifyRows(initial);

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
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const recentLogs = stats.recentLogs || [];
  const filteredLogs = recentLogs.filter((log) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'BLOCKED') return log.action === 'BLOCKED';
    if (logFilter === 'BANK_SAFE') return log.action === 'BANK_SAFE';
    return log.action === 'ALLOWED_DOH' || log.action === 'CACHED';
  });

  const blockRate =
    stats.totalQueries > 0
      ? ((stats.blockedQueries / stats.totalQueries) * 100).toFixed(1)
      : '0.0';

  const latestBlockedPreview = recentLogs.filter((l) => l.action === 'BLOCKED').slice(0, 3);

  return (
    <div className="fuf-mobile-shell min-h-screen bg-[#050507] text-white relative overflow-x-hidden pb-28">
      {/* Ambient Depth Glow */}
      <div
        className="fixed -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[280px] rounded-full pointer-events-none blur-[90px] transition-colors duration-700"
        style={{
          background: stats.active
            ? 'radial-gradient(circle, rgba(16,185,129,0.28) 0%, rgba(5,150,105,0.06) 60%, transparent 100%)'
            : 'radial-gradient(circle, rgba(245,158,11,0.22) 0%, rgba(217,119,6,0.05) 60%, transparent 100%)',
        }}
      />

      {/* Sleek Non-Wrapping Top Header */}
      <header className="sticky top-0 z-30 bg-[#050507]/90 backdrop-blur-xl border-b border-white/[0.06] px-4 py-3">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center border shrink-0 transition-colors ${
                stats.active
                  ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-400'
                  : 'bg-amber-500/15 border-amber-400/35 text-amber-400'
              }`}
            >
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] font-bold text-white leading-tight truncate">
                FUF Sovereign
              </h1>
              <p className="text-[11px] text-zinc-400 leading-tight truncate">
                On-Device DNS Firewall
              </p>
            </div>
          </div>

          <div
            className={`px-3 py-1.5 rounded-full text-[11px] font-mono font-semibold border flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              stats.active
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-zinc-900 text-zinc-400 border-white/10'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                stats.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
              }`}
            />
            <span>{stats.active ? `ON • ${formatUptime(stats.uptimeSeconds)}` : 'VPN OFF'}</span>
          </div>
        </div>
      </header>

      <main className="max-w-lg mx-auto px-4 pt-4 space-y-4 relative z-10">
        {/* TAB 1: SHIELD HOME */}
        {activeTab === 'SHIELD' && (
          <>
            {/* Apple-Style Centered Power Core Hero */}
            <section
              className={`fuf-mobile-card rounded-3xl p-6 text-center relative overflow-hidden transition-all ${
                stats.active ? 'border-emerald-500/30' : 'border-amber-500/20'
              }`}
            >
              <div className="flex flex-col items-center">
                <div className="relative w-36 h-36 flex items-center justify-center my-1">
                  {/* Rotating Halo Ring */}
                  <div
                    className={`absolute inset-0 rounded-full p-[2px] ${
                      stats.active ? 'fuf-halo-spin opacity-90' : 'opacity-35'
                    }`}
                    style={{
                      background: stats.active
                        ? 'conic-gradient(from 0deg, #10b981, #34d399, transparent 45%, #059669, #10b981)'
                        : 'conic-gradient(from 0deg, #f59e0b, #fbbf24, transparent 55%, #b45309, #f59e0b)',
                    }}
                  >
                    <div className="w-full h-full rounded-full bg-[#090a0e]" />
                  </div>

                  {/* Ambient Pulse Ring */}
                  {stats.active && (
                    <div className="absolute inset-2 rounded-full bg-emerald-500/15 animate-ping opacity-25 pointer-events-none" />
                  )}

                  {/* Tactile Center Power Button */}
                  <button
                    onClick={handleToggleVpn}
                    disabled={busy}
                    aria-label={stats.active ? 'Stop VPN Shield' : 'Start VPN Shield'}
                    className={`relative z-10 w-28 h-28 rounded-full flex flex-col items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 cursor-pointer border shadow-2xl ${
                      stats.active
                        ? 'bg-gradient-to-b from-emerald-400 to-emerald-600 text-black border-emerald-300/60 shadow-[0_0_35px_rgba(16,185,129,0.45)]'
                        : 'bg-gradient-to-b from-amber-400 to-orange-500 text-black border-amber-300/60 shadow-[0_0_28px_rgba(245,158,11,0.35)]'
                    }`}
                  >
                    <Power className="w-8 h-8 stroke-[2.4]" />
                    <span className="text-[11px] font-mono font-bold tracking-wider">
                      {busy ? 'WAIT...' : stats.active ? 'ACTIVE' : 'START'}
                    </span>
                  </button>
                </div>

                <h2 className="text-lg font-bold text-white mt-3">
                  {stats.active ? 'System-Wide Shield Active' : 'Protection Paused'}
                </h2>
                <p className="text-xs text-zinc-400 mt-1 max-w-[280px] leading-relaxed">
                  {stats.active
                    ? `Blocking trackers locally across all apps (${stats.blocklistRuleCount.toLocaleString()} rules)`
                    : 'Tap the shield core above to route DNS through local zero-leak filtering'}
                </p>

                <div className="mt-3 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.07] text-[11px] font-mono text-zinc-300">
                  <Zap className="w-3 h-3 text-amber-400" />
                  <span>TUN 10.111.0.1 • {stats.upstreamMode.replace('_', ' ').toUpperCase()}</span>
                </div>
              </div>

              {errorMsg && (
                <div className="mt-4 p-3 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 text-left">
                  {errorMsg}
                </div>
              )}

              {stats.active && stats.totalQueries === 0 && (
                <div className="mt-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 text-left leading-relaxed">
                  Tunnel is ready. Open any browser/app, and keep Android Settings &rarr; Network &rarr; Private DNS on Automatic or Off.
                </div>
              )}
            </section>

            {/* 2x2 Bento Telemetry Cards */}
            <section className="grid grid-cols-2 gap-3">
              <div className="fuf-mobile-card rounded-2xl p-4">
                <div className="flex items-center justify-between text-zinc-400 mb-1.5">
                  <span className="text-[11px] font-medium">Trackers Blocked</span>
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-white">
                  {stats.blockedQueries.toLocaleString()}
                </div>
                <div className="text-[11px] text-red-400 font-medium mt-1">
                  {blockRate}% block rate
                </div>
              </div>

              <div className="fuf-mobile-card rounded-2xl p-4">
                <div className="flex items-center justify-between text-zinc-400 mb-1.5">
                  <span className="text-[11px] font-medium">DNS Queries</span>
                  <Activity className="w-4 h-4 text-amber-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-white">
                  {stats.totalQueries.toLocaleString()}
                </div>
                <div className="text-[11px] text-zinc-400 mt-1">
                  {stats.cachedQueries} cached • {stats.forwardedQueries} DoH
                </div>
              </div>

              <div className="fuf-mobile-card rounded-2xl p-4">
                <div className="flex items-center justify-between text-zinc-400 mb-1.5">
                  <span className="text-[11px] font-medium">Bank Safe-Pass</span>
                  <Landmark className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-white">
                  {stats.bankSafeQueries.toLocaleString()}
                </div>
                <div className="text-[11px] text-emerald-400 mt-1">
                  SBI • HDFC • UPI Safe
                </div>
              </div>

              <button
                onClick={() => setActiveTab('RULES')}
                className="fuf-mobile-card rounded-2xl p-4 text-left cursor-pointer active:scale-[0.98] transition-transform"
              >
                <div className="flex items-center justify-between text-zinc-400 mb-1.5">
                  <span className="text-[11px] font-medium">Blocklist Rules</span>
                  <Lock className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="text-2xl font-bold font-mono text-white">
                  {stats.blocklistRuleCount.toLocaleString()}
                </div>
                <div className="text-[11px] text-cyan-400 mt-1 flex items-center gap-1">
                  <span>Manage &amp; Sync</span>
                  <ChevronRight className="w-3 h-3" />
                </div>
              </button>
            </section>

            {/* Latest Blocked Trackers Preview */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <h3 className="text-xs font-semibold text-white">Latest Blocked Activity</h3>
                </div>
                <button
                  onClick={() => {
                    setLogFilter('BLOCKED');
                    setActiveTab('LOGS');
                  }}
                  className="text-[11px] font-medium text-amber-400 flex items-center gap-0.5 cursor-pointer"
                >
                  <span>View all</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {latestBlockedPreview.length === 0 ? (
                <p className="text-xs text-zinc-500 py-2">
                  {stats.active
                    ? 'Listening silently — blocked ads & SDK domains will appear here automatically.'
                    : 'Start the Shield to watch real tracker domains get blocked.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {latestBlockedPreview.map((log, idx) => (
                    <div
                      key={`${log.timestamp}-${log.domain}-${idx}`}
                      className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.05] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-mono text-white truncate">{log.domain}</p>
                        <p className="text-[10px] text-zinc-400">{log.category}</p>
                      </div>
                      <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md bg-red-500/15 text-red-300 border border-red-500/25 shrink-0">
                        0.0.0.0
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* TAB 2: LIVE DNS INTERCEPT LOGS */}
        {activeTab === 'LOGS' && (
          <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Live DNS Intercept Feed</h3>
                <p className="text-[11px] text-zinc-400">Real-time system queries on this phone</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => NativeVpnBridge.clearLogs().then(refreshData)}
                  className="text-[11px] px-2.5 py-1.5 rounded-xl bg-white/[0.05] text-zinc-300 border border-white/10 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
                <button
                  onClick={() => NativeVpnBridge.resetStats().then(refreshData)}
                  className="text-[11px] px-2.5 py-1.5 rounded-xl bg-white/[0.05] text-zinc-300 border border-white/10 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {(['ALL', 'BLOCKED', 'BANK_SAFE', 'ALLOWED'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setLogFilter(f)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-medium border cursor-pointer shrink-0 whitespace-nowrap transition-colors ${
                    logFilter === f
                      ? 'bg-white text-black border-white font-semibold'
                      : 'bg-white/[0.04] text-zinc-400 border-white/[0.07]'
                  }`}
                >
                  {f === 'BANK_SAFE' ? 'Bank Safe' : f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-0.5">
              {filteredLogs.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-500 leading-relaxed">
                  {stats.active
                    ? 'No matching DNS queries yet. Open Chrome, Instagram, or Flipkart to see live traffic here.'
                    : 'Turn ON the Shield on the Home tab to capture live device queries.'}
                </div>
              ) : (
                filteredLogs.map((log, i) => (
                  <div
                    key={`${log.timestamp}-${log.domain}-${i}`}
                    className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md border ${
                            log.action === 'BLOCKED'
                              ? 'bg-red-500/15 text-red-300 border-red-500/30'
                              : log.action === 'BANK_SAFE'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : log.action === 'CACHED'
                              ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                              : 'bg-zinc-800 text-zinc-300 border-zinc-700'
                          }`}
                        >
                          {log.action}
                        </span>
                        <span className="text-[11px] text-zinc-400">{log.category}</span>
                      </div>
                      <p className="text-xs font-mono text-white truncate mt-1">{log.domain}</p>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <span className="text-[10px] font-mono text-zinc-400 whitespace-nowrap">
                        {log.latencyMs}ms •{' '}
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
                          className="text-[10px] font-medium text-emerald-400 hover:underline cursor-pointer"
                        >
                          + Allow
                        </button>
                      ) : log.action !== 'BANK_SAFE' ? (
                        <button
                          onClick={() =>
                            NativeVpnBridge.addCustomRule(log.domain, 'block').then(() =>
                              Promise.all([refreshRules(), refreshData()])
                            )
                          }
                          className="text-[10px] font-medium text-red-400 hover:underline cursor-pointer"
                        >
                          + Block
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* TAB 3: REAL VERIFICATION PROOF & ARCHITECTURE */}
        {activeTab === 'VERIFY' && (
          <div className="space-y-4">
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Live Network Blocking Proof</h3>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  Runs real HTTPS <code className="text-amber-300">fetch()</code> checks from your
                  phone through Android VPN.
                </p>
              </div>

              <button
                onClick={runLiveProof}
                disabled={verifying}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-black text-xs font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition-transform"
              >
                <RefreshCw className={`w-4 h-4 ${verifying ? 'animate-spin' : ''}`} />
                <span>{verifying ? 'Testing Live Connections...' : 'Run Live Blocking Proof'}</span>
              </button>

              {verifyRows.length > 0 && (
                <div className="space-y-2 pt-1">
                  {verifyRows.map((row) => (
                    <div
                      key={row.domain}
                      className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-white truncate">
                          {row.domain}
                        </span>
                        {row.fetchResult === 'TESTING' ? (
                          <span className="text-[10px] font-mono text-amber-400 shrink-0">TESTING</span>
                        ) : row.fetchResult === 'BLOCKED_AT_SOCKET' ? (
                          <span className="text-[10px] font-mono font-bold text-red-400 flex items-center gap-1 shrink-0">
                            <XCircle className="w-3.5 h-3.5" />
                            BLOCKED
                          </span>
                        ) : (
                          <span className="text-[10px] font-mono font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            ALLOWED
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        {row.role} •{' '}
                        {row.probe ? `${row.probe.resolvedIp} (${row.probe.latencyMs}ms)` : '...'}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-amber-500/[0.07] border border-amber-500/20 text-xs text-zinc-300 space-y-1.5">
                <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5" />
                  <span>Independent Browser Test</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  Open Chrome on your phone and test <strong className="text-white">adblock-tester.com</strong> or{' '}
                  <strong className="text-white">1.1.1.1/help</strong>. Keep Chrome Settings &rarr; Privacy &rarr;
                  Use secure DNS set to <strong className="text-white">Off</strong>.
                </p>
              </div>
            </section>

            {/* Architecture Summary */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-2.5 text-xs text-zinc-300">
              <h3 className="text-sm font-semibold text-white">How FUF Protects This Device</h3>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
                <strong className="text-white block mb-0.5">1. Local Split-Tunnel VpnService</strong>
                Only DNS lookups route to <code className="text-amber-300">10.111.0.1</code> /{' '}
                <code className="text-amber-300">fd66:7566::1</code>; normal video &amp; web data
                stays fast on Wi-Fi/5G.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
                <strong className="text-white block mb-0.5">2. Instant 0.0.0.0 Sinkhole</strong>
                Trackers across {stats.blocklistRuleCount.toLocaleString()} rules + cloaked prefixes
                resolve to <code className="text-red-300">0.0.0.0</code> locally before packets leave.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
                <strong className="text-white block mb-0.5">3. Banking Safe-List &amp; Encrypted DoH</strong>
                Banks/UPI pass straight through; clean domains use TLS DNS-over-HTTPS so ISPs cannot snooze DNS.
              </div>
            </section>
          </div>
        )}

        {/* TAB 4: RULES, FEEDS & UPSTREAM DNS */}
        {activeTab === 'RULES' && (
          <div className="space-y-4">
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">Live Threat Feed Sync</h3>
                  <p className="text-[11px] text-zinc-400">
                    {stats.blocklistRuleCount.toLocaleString()} verified rules active
                  </p>
                </div>
                <button
                  onClick={handleSyncThreatFeed}
                  disabled={syncingFeed}
                  className="px-3.5 py-2 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingFeed ? 'animate-spin' : ''}`} />
                  <span>{syncingFeed ? 'Syncing...' : 'Update Rules'}</span>
                </button>
              </div>
              {syncStatus && (
                <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-[11px] font-mono text-cyan-300">
                  {syncStatus}
                </div>
              )}
            </section>

            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-white">Encrypted DNS Resolver</h3>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'cloudflare_doh', label: 'Cloudflare DoH (1.1.1.1)' },
                  { id: 'quad9_doh', label: 'Quad9 DoH (9.9.9.9)' },
                  { id: 'google_doh', label: 'Google DoH (8.8.8.8)' },
                  { id: 'udp_direct', label: 'Direct UDP (1.1.1.1)' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => handleUpstreamChange(opt.id as any)}
                    className={`p-3 rounded-xl text-xs font-medium border text-left cursor-pointer transition-colors ${
                      stats.upstreamMode === opt.id
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                        : 'bg-white/[0.03] text-zinc-400 border-white/[0.07]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </section>

            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-semibold text-white">Custom Domain Rules</h3>
              <input
                type="text"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                placeholder="e.g. ads.example.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0d] border border-white/10 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleAddRule('block')}
                  className="py-2.5 rounded-xl bg-red-500/20 border border-red-500/40 text-red-300 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Block Domain</span>
                </button>
                <button
                  onClick={() => handleAddRule('allow')}
                  className="py-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Whitelist</span>
                </button>
              </div>

              {(customRules.blocked.length > 0 || customRules.allowed.length > 0) && (
                <div className="space-y-1.5 pt-1">
                  {customRules.blocked.map((d) => (
                    <div
                      key={`b-${d}`}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] border border-red-500/25 text-xs font-mono"
                    >
                      <span className="text-red-300 truncate">BLOCK: {d}</span>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-[11px] text-zinc-400 hover:text-white cursor-pointer shrink-0 ml-2"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  {customRules.allowed.map((d) => (
                    <div
                      key={`a-${d}`}
                      className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.03] border border-emerald-500/25 text-xs font-mono"
                    >
                      <span className="text-emerald-300 truncate">ALLOW: {d}</span>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-[11px] text-zinc-400 hover:text-white cursor-pointer shrink-0 ml-2"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Fixed Bottom Native Glassmorphic Dock */}
      <nav className="fixed bottom-3 left-3 right-3 z-40 max-w-lg mx-auto">
        <div className="fuf-mobile-dock rounded-2xl p-1.5 grid grid-cols-4 gap-1">
          {[
            { id: 'SHIELD' as MobileTab, label: 'Shield', icon: Shield },
            { id: 'LOGS' as MobileTab, label: 'Logs', icon: Activity },
            { id: 'VERIFY' as MobileTab, label: 'Verify', icon: FlaskConical },
            { id: 'RULES' as MobileTab, label: 'Rules', icon: Sliders },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? stats.active
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 font-semibold'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/30 font-semibold'
                    : 'text-zinc-400 hover:text-white border border-transparent'
                }`}
              >
                <tab.icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};

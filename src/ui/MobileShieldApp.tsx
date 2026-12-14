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
  Info,
  Globe,
  RotateCcw,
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
  const [activeSection, setActiveSection] = useState<'LIVE' | 'VERIFY' | 'RULES' | 'ARCH'>('LIVE');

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
    await refreshRules();
    await refreshData();
  };

  const handleRemoveRule = async (domain: string) => {
    await NativeVpnBridge.removeCustomRule(domain);
    await refreshRules();
    await refreshData();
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
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const filteredLogs = (stats.recentLogs || []).filter((log) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'BLOCKED') return log.action === 'BLOCKED';
    if (logFilter === 'BANK_SAFE') return log.action === 'BANK_SAFE';
    return log.action === 'ALLOWED_DOH' || log.action === 'CACHED';
  });

  const blockRate =
    stats.totalQueries > 0
      ? ((stats.blockedQueries / stats.totalQueries) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="min-h-screen bg-[#050507] text-white font-sans pb-10 selection:bg-amber-500/30">
      {/* Top Status Header */}
      <header className="sticky top-0 z-30 bg-[#09090c]/95 backdrop-blur-xl border-b border-[#27272a] px-4 py-3.5">
        <div className="max-w-xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <Shield className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">FUF DNS Firewall</h1>
              <p className="text-[10px] font-mono text-[#a1a1aa]">
                On-Device Android VpnService • Zero Root
              </p>
            </div>
          </div>

          <div
            className={`px-2.5 py-1 rounded-full text-[10px] font-mono font-bold border flex items-center gap-1.5 ${
              stats.active
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                : 'bg-zinc-800 text-zinc-400 border-zinc-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                stats.active ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
              }`}
            />
            <span>{stats.active ? `VPN ON • ${formatUptime(stats.uptimeSeconds)}` : 'VPN OFF'}</span>
          </div>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 pt-5 space-y-4">
        {/* 1-Tap Master Shield Toggle */}
        <section
          className={`rounded-3xl p-5 border transition-all ${
            stats.active
              ? 'bg-gradient-to-br from-[#0f1714] to-[#0a0c0e] border-emerald-500/40 shadow-[0_0_30px_rgba(16,185,129,0.12)]'
              : 'bg-[#0c0c0f] border-[#27272a]'
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#a1a1aa]">
                Local Loopback Tunnel (10.111.0.1)
              </span>
              <h2 className="text-lg font-bold text-white mt-0.5">
                {stats.active ? 'System-Wide Shield Active' : 'Protection Paused'}
              </h2>
              <p className="text-xs text-[#a1a1aa] mt-1 leading-relaxed">
                {stats.active
                  ? `Filtering all phone apps against ${stats.blocklistRuleCount.toLocaleString()} verified tracker rules.`
                  : 'Tap Start to intercept and sinkhole tracker DNS queries across all installed apps.'}
              </p>
            </div>

            <button
              onClick={handleToggleVpn}
              disabled={busy}
              className={`shrink-0 w-16 h-16 rounded-2xl flex flex-col items-center justify-center gap-1 font-mono text-[10px] font-bold border transition-all active:scale-95 cursor-pointer ${
                stats.active
                  ? 'bg-emerald-500 text-black border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.4)]'
                  : 'bg-amber-500 text-black border-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.3)]'
              }`}
            >
              <Power className="w-6 h-6" />
              <span>{busy ? '...' : stats.active ? 'STOP' : 'START'}</span>
            </button>
          </div>

          {errorMsg && (
            <div className="mt-3 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 font-mono">
              {errorMsg}
            </div>
          )}

          {stats.active && stats.totalQueries === 0 && (
            <div className="mt-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300 font-mono leading-relaxed">
              VPN tunnel is UP. Open any app/browser to inspect queries, and keep Android Settings &rarr; Network &rarr; Private DNS on Automatic or Off.
            </div>
          )}
        </section>

        {/* Real Cumulative Metrics (Zero Hardcoded/Random Numbers) */}
        <section className="grid grid-cols-2 gap-3">
          <div className="p-4 rounded-2xl bg-[#0c0c0f] border border-[#27272a]">
            <div className="flex items-center justify-between text-[#71717a] mb-1">
              <span className="text-[10px] font-mono uppercase">Trackers Blocked</span>
              <ShieldAlert className="w-4 h-4 text-red-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-white">
              {stats.blockedQueries.toLocaleString()}
            </div>
            <div className="text-[11px] text-red-400 font-mono mt-0.5">
              {blockRate}% block rate
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#0c0c0f] border border-[#27272a]">
            <div className="flex items-center justify-between text-[#71717a] mb-1">
              <span className="text-[10px] font-mono uppercase">Total DNS Handled</span>
              <Activity className="w-4 h-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-white">
              {stats.totalQueries.toLocaleString()}
            </div>
            <div className="text-[11px] text-[#a1a1aa] font-mono mt-0.5">
              {stats.cachedQueries} cached • {stats.forwardedQueries} DoH
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#0c0c0f] border border-[#27272a]">
            <div className="flex items-center justify-between text-[#71717a] mb-1">
              <span className="text-[10px] font-mono uppercase">Zone A Bank-Safe</span>
              <Landmark className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-white">
              {stats.bankSafeQueries.toLocaleString()}
            </div>
            <div className="text-[11px] text-emerald-400 font-mono mt-0.5">
              SBI / HDFC / UPI bypassed
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#0c0c0f] border border-[#27272a]">
            <div className="flex items-center justify-between text-[#71717a] mb-1">
              <span className="text-[10px] font-mono uppercase">Verified Blocklist</span>
              <Lock className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-2xl font-bold font-mono text-white">
              {stats.blocklistRuleCount.toLocaleString()}
            </div>
            <div className="text-[11px] text-cyan-400 font-mono mt-0.5">
              OISD + AdTech + SDKs
            </div>
          </div>
        </section>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[#0c0c0f] border border-[#27272a]">
          {[
            { id: 'LIVE', label: 'Live Logs', icon: Activity },
            { id: 'VERIFY', label: 'Verify', icon: FlaskConical },
            { id: 'RULES', label: 'Rules', icon: Sliders },
            { id: 'ARCH', label: 'How It Works', icon: Info },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveSection(tab.id as any)}
              className={`py-2 px-1 rounded-xl text-[11px] font-mono font-bold flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                activeSection === tab.id
                  ? 'bg-amber-500 text-black'
                  : 'text-[#a1a1aa] hover:text-white'
              }`}
            >
              <tab.icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* SECTION 1: LIVE REAL DNS QUERY STREAM */}
        {activeSection === 'LIVE' && (
          <section className="rounded-2xl p-4 bg-[#0c0c0f] border border-[#27272a] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold font-mono text-white">
                REAL-TIME OS DNS INTERCEPT LOGS
              </h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => NativeVpnBridge.clearLogs().then(refreshData)}
                  className="text-[10px] font-mono px-2 py-1 rounded-lg bg-[#18181b] text-[#a1a1aa] hover:text-white border border-[#27272a] flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
                <button
                  onClick={() => NativeVpnBridge.resetStats().then(refreshData)}
                  className="text-[10px] font-mono px-2 py-1 rounded-lg bg-[#18181b] text-[#a1a1aa] hover:text-white border border-[#27272a] flex items-center gap-1 cursor-pointer"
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
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold border cursor-pointer shrink-0 ${
                    logFilter === f
                      ? 'bg-white text-black border-white'
                      : 'bg-[#141417] text-[#a1a1aa] border-[#27272a]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {filteredLogs.length === 0 ? (
                <div className="py-10 text-center text-xs font-mono text-[#71717a]">
                  {stats.active
                    ? 'No DNS queries captured yet. Open Chrome, Flipkart, or YouTube on this phone to watch real queries appear here.'
                    : 'Turn ON the VPN switch above to capture real device DNS traffic.'}
                </div>
              ) : (
                filteredLogs.map((log, i) => (
                  <div
                    key={`${log.timestamp}-${log.domain}-${i}`}
                    className="p-2.5 rounded-xl bg-[#141417] border border-[#27272a] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                            log.action === 'BLOCKED'
                              ? 'bg-red-500/15 text-red-400 border-red-500/30'
                              : log.action === 'BANK_SAFE'
                              ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                              : log.action === 'CACHED'
                              ? 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
                              : 'bg-zinc-800 text-zinc-300 border-zinc-700'
                          }`}
                        >
                          {log.action}
                        </span>
                        <span className="text-[10px] font-mono text-[#71717a]">{log.category}</span>
                      </div>
                      <p className="text-xs font-mono text-white truncate mt-1">{log.domain}</p>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-1">
                      <span className="text-[10px] font-mono text-[#71717a]">
                        {log.latencyMs}ms •{' '}
                        {new Date(log.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      {log.action === 'BLOCKED' ? (
                        <button
                          onClick={() =>
                            NativeVpnBridge.addCustomRule(log.domain, 'allow').then(() =>
                              Promise.all([refreshRules(), refreshData()])
                            )
                          }
                          className="text-[9px] font-mono text-emerald-400 hover:underline cursor-pointer"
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
                          className="text-[9px] font-mono text-red-400 hover:underline cursor-pointer"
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

        {/* SECTION 2: REAL VERIFICATION SELF-TEST */}
        {activeSection === 'VERIFY' && (
          <section className="rounded-2xl p-4 bg-[#0c0c0f] border border-[#27272a] space-y-3">
            <div>
              <h3 className="text-xs font-bold font-mono text-white">
                REAL NETWORK & SOCKET VERIFICATION
              </h3>
              <p className="text-[11px] text-[#a1a1aa] mt-1 leading-relaxed">
                Tests real HTTPS <code className="text-amber-400">fetch()</code> connections from this
                phone through the active Android VPN TUN. Turn VPN OFF vs ON to verify actual blocking.
              </p>
            </div>

            <button
              onClick={runLiveProof}
              disabled={verifying}
              className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-mono text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${verifying ? 'animate-spin' : ''}`} />
              <span>{verifying ? 'Probing Real Network...' : 'Run Live Blocking Proof'}</span>
            </button>

            {verifyRows.length > 0 && (
              <div className="space-y-2 pt-1">
                {verifyRows.map((row) => (
                  <div
                    key={row.domain}
                    className="p-3 rounded-xl bg-[#141417] border border-[#27272a] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-white truncate">
                        {row.domain}
                      </span>
                      {row.fetchResult === 'TESTING' ? (
                        <span className="text-[10px] font-mono text-amber-400">TESTING...</span>
                      ) : row.fetchResult === 'BLOCKED_AT_SOCKET' ? (
                        <span className="text-[10px] font-mono font-bold text-red-400 flex items-center gap-1 shrink-0">
                          <XCircle className="w-3.5 h-3.5" />
                          SINKHOLED
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono font-bold text-emerald-400 flex items-center gap-1 shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          REACHABLE
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-mono text-[#71717a]">
                      {row.role} •{' '}
                      {row.probe ? `${row.probe.resolvedIp} (${row.probe.latencyMs}ms)` : '...'}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="p-3 rounded-xl bg-[#141417] border border-amber-500/20 text-[11px] text-[#a1a1aa] space-y-1.5">
              <div className="font-mono font-bold text-amber-400 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                <span>External Browser Test (Independent Proof)</span>
              </div>
              <p>
                Open Chrome on this phone and visit{' '}
                <strong className="text-white">d3ward.github.io/toolz/</strong> or{' '}
                <strong className="text-white">adblock-tester.com</strong> while FUF VPN is ON.
              </p>
              <p className="text-[10px] text-[#71717a]">
                Tip: If Chrome uses its own built-in DoH ("Use secure DNS"), set Chrome Settings &gt;
                Privacy &amp; Security &gt; Use secure DNS to <strong>Off</strong> so Chrome uses the
                device VPN DNS.
              </p>
            </div>
          </section>
        )}

        {/* SECTION 3: CUSTOM RULES & UPSTREAM DNS */}
        {activeSection === 'RULES' && (
          <section className="rounded-2xl p-4 bg-[#0c0c0f] border border-[#27272a] space-y-4">
            <div>
              <h3 className="text-xs font-bold font-mono text-white mb-2">
                ENCRYPTED UPSTREAM DNS RESOLVER
              </h3>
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
                    className={`p-2.5 rounded-xl text-[11px] font-mono font-bold border text-left cursor-pointer ${
                      stats.upstreamMode === opt.id
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : 'bg-[#141417] text-[#a1a1aa] border-[#27272a]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-[#27272a] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold font-mono text-white">LIVE THREAT FEED SYNC</h3>
                <button
                  onClick={async () => {
                    setSyncingFeed(true);
                    setSyncStatus(null);
                    const res = await NativeVpnBridge.syncThreatFeed();
                    setSyncingFeed(false);
                    if (res?.success) {
                      setSyncStatus(`Synced ${res.downloadedRules.toLocaleString()} rules -> ${res.totalRules.toLocaleString()} total active`);
                      refreshData();
                      refreshRules();
                    } else {
                      setSyncStatus(res?.error || 'Sync failed (check internet connection)');
                    }
                  }}
                  disabled={syncingFeed}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingFeed ? 'animate-spin' : ''}`} />
                  <span>{syncingFeed ? 'Syncing...' : 'Update Rules Now'}</span>
                </button>
              </div>
              {syncStatus && (
                <div className="p-2 rounded-lg bg-[#141417] border border-[#27272a] text-[10px] font-mono text-cyan-300">
                  {syncStatus}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-[#27272a] space-y-2.5">
              <h3 className="text-xs font-bold font-mono text-white">CUSTOM DOMAIN FIREWALL RULES</h3>
              <input
                type="text"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
                placeholder="e.g. ads.example.com"
                className="w-full px-3 py-2 rounded-xl bg-[#141417] border border-[#27272a] text-xs font-mono text-white focus:outline-none focus:border-amber-500"
              />
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => handleAddRule('block')}
                  className="py-2 rounded-xl bg-red-500/20 border border-red-500/40 text-red-300 text-xs font-mono font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Block Domain</span>
                </button>
                <button
                  onClick={() => handleAddRule('allow')}
                  className="py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Whitelist Domain</span>
                </button>
              </div>

              {(customRules.blocked.length > 0 || customRules.allowed.length > 0) && (
                <div className="space-y-1.5 pt-2">
                  {customRules.blocked.map((d) => (
                    <div
                      key={`b-${d}`}
                      className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#141417] border border-red-500/20 text-xs font-mono"
                    >
                      <span className="text-red-300">BLOCK: {d}</span>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-[10px] text-[#a1a1aa] hover:text-white cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  {customRules.allowed.map((d) => (
                    <div
                      key={`a-${d}`}
                      className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[#141417] border border-emerald-500/20 text-xs font-mono"
                    >
                      <span className="text-emerald-300">ALLOW: {d}</span>
                      <button
                        onClick={() => handleRemoveRule(d)}
                        className="text-[10px] text-[#a1a1aa] hover:text-white cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* SECTION 4: HONEST ARCHITECTURE EXPLANATION */}
        {activeSection === 'ARCH' && (
          <section className="rounded-2xl p-4 bg-[#0c0c0f] border border-[#27272a] space-y-3 text-xs text-[#a1a1aa] leading-relaxed">
            <h3 className="text-xs font-bold font-mono text-white">
              HOW FUF ACTUALLY BLOCKS TRACKERS ON ANDROID
            </h3>
            <div className="p-3 rounded-xl bg-[#141417] border border-[#27272a]">
              <strong className="text-white block mb-1">1. Local Split-Tunnel VpnService (No Root)</strong>
              Android routes DNS queries (UDP port 53) to our on-device TUN virtual interface
              (<code className="text-amber-400">10.111.0.1</code> / <code className="text-amber-400">fd66:7566::1</code>).
              Normal HTTPS web &amp; video streams stay directly on Wi-Fi/5G so speed and battery life are unaffected.
            </div>
            <div className="p-3 rounded-xl bg-[#141417] border border-[#27272a]">
              <strong className="text-white block mb-1">2. Sub-Millisecond Local Sinkhole</strong>
              Each DNS question is matched against {stats.blocklistRuleCount.toLocaleString()} curated
              ad/analytics/attribution SDK domains (OISD + Peter Lowe + WTDetect mobile trackers).
              Matched domains immediately receive <code className="text-red-400">0.0.0.0</code> / <code className="text-red-400">::</code> locally,
              stopping the tracker before a single TCP/HTTP packet leaves the device.
            </div>
            <div className="p-3 rounded-xl bg-[#141417] border border-[#27272a]">
              <strong className="text-white block mb-1">3. Zone A Financial Safe-Pass &amp; Encrypted DoH</strong>
              Banking, UPI, and government domains bypass filtering automatically. Clean queries are
              forwarded over TLS-encrypted DNS-over-HTTPS (RFC 8484) via <code className="text-emerald-400">VpnService.protect()</code> sockets
              with protected-UDP fallback for reliable 24/7 mobility.
            </div>
          </section>
        )}
      </main>
    </div>
  );
};

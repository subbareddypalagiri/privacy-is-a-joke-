import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Shield,
  Activity,
  FlaskConical,
  SlidersHorizontal,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Lock,
  Landmark,
  FolderOpen,
  Smartphone,
  Download,
  Wifi,
  Terminal,
  ShieldCheck,
  ShieldAlert,
  Plus,
  Minus,
  FileJson,
  FileSpreadsheet,
  Mail,
  Copy,
  Check,
} from 'lucide-react';
import { generatePerSiteEmailAlias } from '../core/email_alias_helper';
import { CanvasTestBench } from './components/CanvasTestBench';
import { LiveEvasionTestBench } from './components/LiveEvasionTestBench';
import { StalkerDecouplerTestBench } from './components/StalkerDecouplerTestBench';
import { LiveThreatRadar } from './components/LiveThreatRadar';
import { LiveEntropyWaveform } from './components/LiveEntropyWaveform';
import {
  downloadIosMobileconfig,
  downloadAndroidApk,
  downloadExtensionZip,
  ANDROID_RECOMMENDED_DOT,
} from './download_helpers';

type DesktopTab = 'OVERVIEW' | 'TRAFFIC' | 'VERIFY' | 'RULES';
type LogFilter = 'ALL' | 'BLOCKED' | 'BANK_SAFE' | 'ALLOWED';

interface SecurityEventItem {
  id?: string;
  domain: string;
  action: string;
  zone: string;
  timestamp: number;
  latencyMs?: number;
  metadata?: string;
}

interface DaemonStats {
  running: boolean;
  uptimeSeconds: number;
  memoryUsageMb: number;
  cacheHitRatio: number;
  totalQueries: number;
  blockedQueries: number;
  forwardedQueries: number;
  cachedQueries: number;
  cnameUncloaked: number;
  shannonEntropyBits: number;
  entropyPercentage: number;
  activePersona: string;
  fastestUpstream: string;
  lastError?: string | null;
  recentSecurityEvents: SecurityEventItem[];
}

interface NativeSystemStatus {
  isElectron: boolean;
  isAdmin: boolean;
  adapters: Array<{ name: string; ipv4Dns: string[]; ipv6Dns: string[] }>;
  daemonConnected: boolean;
  port53Active: boolean;
  dnsRoutedToFuf: boolean;
  firewallRulesActive: boolean;
  dotBlockActive?: boolean;
  staleRecoveryNeeded?: boolean;
  extensionDir: string;
  extensionReady: boolean;
  preferences: {
    onboardingComplete: boolean;
    allowDnsRouting: boolean;
    allowRing3Firewall: boolean;
    allowDotPort853Block?: boolean;
  };
}

interface FufNativeBridge {
  isElectron: boolean;
  platform: string;
  getApiToken?: () => Promise<string>;
  getSystemStatus: () => Promise<NativeSystemStatus>;
  enableProtection: (options?: {
    allowRing3Firewall?: boolean;
    allowDotPort853Block?: boolean;
  }) => Promise<{ ok: boolean; needsAdmin?: boolean; error?: string; status?: NativeSystemStatus }>;
  disableProtection: () => Promise<{ ok: boolean; status?: NativeSystemStatus }>;
  quitAndRestore?: () => Promise<{ ok: boolean }>;
  relaunchAsAdmin: () => Promise<{ ok: boolean }>;
  openExtensionFolder: () => Promise<{ ok: boolean; path?: string; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean }>;
  resetOnboarding: () => Promise<NativeSystemStatus>;
}

declare global {
  interface Window {
    fufNative?: FufNativeBridge;
  }
}

interface ProbeRow {
  domain: string;
  role: string;
  decision?: string;
  reason?: string;
  zone?: string;
  blocked?: boolean;
  mlRiskProbability?: number;
  mlLabel?: string;
  status: 'IDLE' | 'TESTING' | 'DONE';
}

const DEFAULT_TEST_TARGETS: Array<{ domain: string; role: string }> = [
  { domain: 'doubleclick.net', role: 'Ad Exchange Tracker' },
  { domain: 'google-analytics.com', role: 'Analytics Collector' },
  { domain: 'static.criteo.net', role: 'Retargeting Network' },
  { domain: 'analytics.flipkart.com', role: 'First-Party App Proxy' },
  { domain: 'appsflyer.com', role: 'Mobile Attribution SDK' },
  { domain: 'use-application-dns.net', role: 'DoH Bypass Canary' },
  { domain: 'onlinesbi.sbi', role: 'Zone-A Banking Safe' },
  { domain: 'wikipedia.org', role: 'Clean Web (DoH)' },
];

const API_BASE = 'http://127.0.0.1:5354';

export const Dashboard: React.FC = () => {
  const nativeBridge = typeof window !== 'undefined' ? window.fufNative : undefined;
  const isElectronApp = Boolean(nativeBridge?.isElectron);

  const [activeTab, setActiveTab] = useState<DesktopTab>('OVERVIEW');
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');

  const [stats, setStats] = useState<DaemonStats>({
    running: false,
    uptimeSeconds: 0,
    memoryUsageMb: 0,
    cacheHitRatio: 0,
    totalQueries: 0,
    blockedQueries: 0,
    forwardedQueries: 0,
    cachedQueries: 0,
    cnameUncloaked: 0,
    shannonEntropyBits: 0,
    entropyPercentage: 0,
    activePersona: 'Standby',
    fastestUpstream: 'Not Connected',
    lastError: null,
    recentSecurityEvents: [],
  });
  const [daemonConnected, setDaemonConnected] = useState(false);
  const [daemonChecked, setDaemonChecked] = useState(false);
  const [filterRuleCount, setFilterRuleCount] = useState(0);
  const [lanInfo, setLanInfo] = useState<{ lanIp: string; dohUrl: string; appleProfileUrl: string } | null>(null);
  const [quantumInfo, setQuantumInfo] = useState<{
    algorithm?: string;
    publicKeyBytes?: number;
    ciphertextBytes?: number;
    standardsCompliant?: boolean;
  } | null>(null);

  const [sysStatus, setSysStatus] = useState<NativeSystemStatus | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [allowDnsConsent, setAllowDnsConsent] = useState(true);
  const [allowRing3Consent, setAllowRing3Consent] = useState(false);
  const [allowDotConsent, setAllowDotConsent] = useState(false);

  const apiTokenRef = useRef<string>('');
  const [customDomain, setCustomDomain] = useState('');
  const [customRules, setCustomRules] = useState<{ blocked: string[]; allowed: string[] }>({
    blocked: [],
    allowed: [],
  });
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const [aliasBaseEmail, setAliasBaseEmail] = useState('');
  const [aliasSite, setAliasSite] = useState('');
  const [aliasResult, setAliasResult] = useState<string | null>(null);
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [aliasCopied, setAliasCopied] = useState(false);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [showAdvancedBenches, setShowAdvancedBenches] = useState(false);

  const [verifying, setVerifying] = useState(false);
  const [probeRows, setProbeRows] = useState<ProbeRow[]>(
    DEFAULT_TEST_TARGETS.map((t) => ({ ...t, status: 'IDLE' }))
  );

  const getAuthHeaders = useCallback(async (includeJson = true): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (includeJson) headers['Content-Type'] = 'application/json';
    if (!apiTokenRef.current && nativeBridge?.getApiToken) {
      try {
        const tok = await nativeBridge.getApiToken();
        if (tok) apiTokenRef.current = tok;
      } catch {
        // Non-fatal
      }
    }
    if (apiTokenRef.current) {
      headers['X-FUF-Token'] = apiTokenRef.current;
    }
    return headers;
  }, [nativeBridge]);

  const refreshRules = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/rules`);
      if (res.ok) {
        const data = await res.json();
        setCustomRules({
          blocked: Array.isArray(data.blocked) ? data.blocked : [],
          allowed: Array.isArray(data.allowed) ? data.allowed : [],
        });
      }
    } catch {
      // Daemon offline
    }
  }, []);

  const refreshDaemon = useCallback(async () => {
    try {
      const [statsRes, filterRes] = await Promise.all([
        fetch(`${API_BASE}/api/stats`),
        fetch(`${API_BASE}/api/filter/stats`),
      ]);
      if (statsRes.ok) {
        const data = await statsRes.json();
        setDaemonConnected(true);
        setStats(data);
        if (data.lastError && !busy) {
          setErrorMsg(data.lastError);
        }
      }
      if (filterRes.ok) {
        const f = await filterRes.json();
        if (typeof f.totalActiveRules === 'number') {
          setFilterRuleCount(f.totalActiveRules);
        }
      }
    } catch {
      setDaemonConnected(false);
      setStats((prev) => ({ ...prev, running: false, fastestUpstream: 'Daemon Offline (:5354)' }));
    } finally {
      setDaemonChecked(true);
    }
  }, [busy]);

  const refreshNativeStatus = useCallback(async (isInitial = false) => {
    if (!nativeBridge) return;
    try {
      const st = await nativeBridge.getSystemStatus();
      setSysStatus(st);
      setAllowRing3Consent(Boolean(st.preferences?.allowRing3Firewall));
      setAllowDotConsent(Boolean(st.preferences?.allowDotPort853Block));
      if (isInitial && !st.preferences?.onboardingComplete && !st.port53Active) {
        setShowOnboarding(true);
      }
    } catch {
      // Non-fatal
    }
  }, [nativeBridge]);

  const refreshExtras = useCallback(async () => {
    try {
      const [lanRes, qRes] = await Promise.all([
        fetch(`${API_BASE}/api/mobile/lan-status`),
        fetch(`${API_BASE}/api/quantum/stats`),
      ]);
      if (lanRes.ok) setLanInfo(await lanRes.json());
      if (qRes.ok) {
        const q = await qRes.json();
        setQuantumInfo({
          algorithm: q?.keyPair?.algorithm || 'ML-KEM-768',
          publicKeyBytes: q?.keyPair?.publicKeyBytes || 1184,
          ciphertextBytes: q?.keyPair?.ciphertextBytes || 1088,
          standardsCompliant: Boolean(q?.keyPair?.standardsCompliant ?? q?.metrics?.standardsCompliant),
        });
      }
    } catch {
      // Daemon offline
    }
  }, []);

  useEffect(() => {
    getAuthHeaders(false).catch(() => {});
    refreshDaemon();
    refreshNativeStatus(true);
    refreshExtras();
    refreshRules();
    const timer = setInterval(() => {
      refreshDaemon();
      if (nativeBridge) refreshNativeStatus(false);
    }, 2000);
    return () => clearInterval(timer);
  }, [refreshDaemon, refreshNativeStatus, refreshExtras, refreshRules, getAuthHeaders, nativeBridge]);

  const shieldActive = isElectronApp && sysStatus
    ? Boolean(stats.running && sysStatus.dnsRoutedToFuf)
    : Boolean(stats.running);

  const handleEnableProtection = async (ring3Flag = allowRing3Consent, dotFlag = allowDotConsent) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (nativeBridge) {
        const res = await nativeBridge.enableProtection({
          allowRing3Firewall: ring3Flag,
          allowDotPort853Block: dotFlag,
        });
        if (!res.ok) {
          setErrorMsg(res.error || 'Could not enable local protection.');
        } else {
          setShowOnboarding(false);
          if (res.status) setSysStatus(res.status);
          await refreshDaemon();
        }
      } else {
        const headers = await getAuthHeaders(true);
        const res = await fetch(`${API_BASE}/api/toggle`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ enabled: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        await refreshDaemon();
      }
    } catch (err: any) {
      setErrorMsg(
        err?.message && !String(err.message).includes('Failed to fetch')
          ? err.message
          : 'Local daemon (:5354) is offline. Launch the FUF-404 Desktop App (FUF.exe) or run FUF-ULTRA-LAUNCHER.bat as Administrator.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisableProtection = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (nativeBridge) {
        const res = await nativeBridge.disableProtection();
        if (res.status) setSysStatus(res.status);
        await refreshDaemon();
      } else {
        const headers = await getAuthHeaders(true);
        await fetch(`${API_BASE}/api/toggle`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ enabled: false }),
        });
        await refreshDaemon();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not pause protection.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShield = async () => {
    if (shieldActive) {
      await handleDisableProtection();
    } else if (isElectronApp && !sysStatus?.preferences?.onboardingComplete) {
      setShowOnboarding(true);
    } else {
      await handleEnableProtection(allowRing3Consent, allowDotConsent);
    }
  };

  const handleSyncFeeds = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const headers = await getAuthHeaders(false);
      const res = await fetch(`${API_BASE}/api/filter/sync`, { method: 'POST', headers });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        setSyncMsg(data.message || `Synced ${Number(data.totalRules || filterRuleCount).toLocaleString()} rules.`);
        refreshDaemon();
      } else {
        setSyncMsg(data.error || 'Feed sync failed — check connectivity.');
      }
    } catch {
      setSyncMsg('Start daemon (:5354) to sync threat feeds.');
    } finally {
      setSyncing(false);
    }
  };

  const handleAddRule = async (action: 'block' | 'allow') => {
    const clean = customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    if (!clean || !clean.includes('.')) {
      setRuleMsg('Enter a valid domain such as metrics.example.com');
      return;
    }
    setRuleMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const res = await fetch(`${API_BASE}/api/rules/add`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ domain: clean, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        setRuleMsg(data.error || `Could not save rule (HTTP ${res.status})`);
        return;
      }
      setCustomRules({
        blocked: Array.isArray(data.blocked) ? data.blocked : [],
        allowed: Array.isArray(data.allowed) ? data.allowed : [],
      });
      setCustomDomain('');
      setRuleMsg(`Saved ${action.toUpperCase()} override for ${clean}.`);
      refreshDaemon();
    } catch {
      setRuleMsg('Daemon (:5354) offline — start FUF-404 to save custom rules.');
    }
  };

  const handleRemoveRule = async (domain: string) => {
    setRuleMsg(null);
    try {
      const headers = await getAuthHeaders(true);
      const res = await fetch(`${API_BASE}/api/rules/remove`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ domain }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        setCustomRules({
          blocked: Array.isArray(data.blocked) ? data.blocked : [],
          allowed: Array.isArray(data.allowed) ? data.allowed : [],
        });
        setRuleMsg(`Removed custom rule for ${domain}.`);
        refreshDaemon();
      }
    } catch {
      setRuleMsg('Daemon (:5354) offline.');
    }
  };

  const handleExportReport = async (format: 'json' | 'csv') => {
    setExportMsg(null);
    try {
      const res = await fetch(`${API_BASE}/api/report/export?format=${format}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const mime = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8';
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fuf-404-privacy-report.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportMsg(`Exported fuf-404-privacy-report.${format} (Laplace DP noise applied).`);
    } catch {
      setExportMsg('Start daemon (:5354) to export privacy report.');
    }
  };

  const handleGenerateAlias = () => {
    setAliasError(null);
    setAliasCopied(false);
    try {
      setAliasResult(generatePerSiteEmailAlias(aliasBaseEmail, aliasSite));
    } catch (e: any) {
      setAliasResult(null);
      setAliasError(e?.message || 'Enter a valid email and site domain.');
    }
  };

  const handleCopyAlias = async () => {
    if (!aliasResult) return;
    try {
      await navigator.clipboard.writeText(aliasResult);
      setAliasCopied(true);
      setTimeout(() => setAliasCopied(false), 1800);
    } catch {
      setAliasCopied(false);
    }
  };

  const runVerificationSuite = async () => {
    setVerifying(true);
    const initial: ProbeRow[] = DEFAULT_TEST_TARGETS.map((t) => ({ ...t, status: 'TESTING' }));
    setProbeRows(initial);

    const updated = [...initial];
    for (let i = 0; i < DEFAULT_TEST_TARGETS.length; i++) {
      const target = DEFAULT_TEST_TARGETS[i];
      try {
        const res = await fetch(`${API_BASE}/api/probe?domain=${encodeURIComponent(target.domain)}`);
        if (res.ok) {
          const data = await res.json();
          updated[i] = {
            ...target,
            decision: data.decision,
            reason: data.reason,
            zone: data.zone,
            blocked: Boolean(data.blocked),
            mlRiskProbability: typeof data.mlRiskProbability === 'number' ? data.mlRiskProbability : undefined,
            mlLabel: typeof data.mlLabel === 'string' ? data.mlLabel : undefined,
            status: 'DONE',
          };
        } else {
          updated[i] = { ...target, decision: 'ERROR', reason: `HTTP ${res.status}`, status: 'DONE' };
        }
      } catch {
        updated[i] = { ...target, decision: 'OFFLINE', reason: 'Daemon (:5354) offline', status: 'DONE' };
      }
      setProbeRows([...updated]);
    }
    setVerifying(false);
  };

  const formatUptime = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (h > 0) return `${h}h ${m.toString().padStart(2, '0')}m`;
    if (m > 0) return `${m}m ${s.toString().padStart(2, '0')}s`;
    return `${s}s`;
  };

  const events = stats.recentSecurityEvents || [];
  const filteredEvents = events.filter((ev) => {
    if (logFilter === 'ALL') return true;
    if (logFilter === 'BLOCKED') return ev.action.includes('BLOCKED') || ev.zone === 'ZONE_SINKHOLE';
    if (logFilter === 'BANK_SAFE') return ev.zone === 'ZONE_A_FINANCIAL' || ev.action.includes('BANKING');
    return ev.zone === 'ZONE_B_ENCRYPTED';
  });

  const blockRateNum = stats.totalQueries > 0 ? (stats.blockedQueries / stats.totalQueries) * 100 : 0;
  const blockRate = blockRateNum.toFixed(1);
  const safeOrCacheRatio =
    stats.totalQueries > 0
      ? ((stats.cachedQueries + stats.forwardedQueries) / stats.totalQueries) * 100
      : 0;
  const bankEventsCount = events.filter((e) => e.zone === 'ZONE_A_FINANCIAL').length;
  const latestBlockedPreview = events
    .filter((e) => e.action.includes('BLOCKED') || e.zone === 'ZONE_SINKHOLE')
    .slice(0, 5);

  const primaryAdapter = sysStatus?.adapters?.[0];

  // =====================================================================
  // FIRST-RUN PERMISSIONS & CONSENT ONBOARDING (Native Desktop App Flow)
  // =====================================================================
  if (showOnboarding && isElectronApp) {
    return (
      <div className="fuf-mobile-shell min-h-screen bg-[#000000] text-zinc-100 relative overflow-x-hidden antialiased flex flex-col items-center justify-center p-6 selection:bg-amber-500/30 selection:text-amber-200">
        <div className="fixed inset-0 fuf-apex-grid pointer-events-none opacity-80" />
        <div
          className="fixed inset-x-0 top-0 h-80 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 80% 55% at 50% -10%, rgba(245, 158, 11, 0.24), rgba(234, 88, 12, 0.08) 45%, transparent 72%)',
          }}
        />
        <div className="fixed inset-0 fuf-mobile-noise opacity-[0.022] pointer-events-none" />

        <div className="w-full max-w-xl relative z-10 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-11 h-11 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
              <Shield className="w-5 h-5 text-amber-400 stroke-[1.8]" />
            </div>
            <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-amber-400/90">
              FUF-404 APEX Desktop Setup · Permissions Required
            </p>
            <h1 className="font-display text-[26px] font-semibold text-white tracking-tight">
              Enable On-Device Protection
            </h1>
            <p className="text-[13px] text-zinc-400 max-w-md mx-auto leading-relaxed">
              Unlike a browser tab, FUF-404 runs natively on Windows. Review and grant the permissions below before any network setting changes.
            </p>
          </div>

          <section className="fuf-mobile-card rounded-2xl divide-y divide-white/[0.06] overflow-hidden">
            {/* Permission 1: Administrator Access */}
            <div className="p-4 flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span className="text-[13px] font-semibold text-white">1. Windows Administrator Privilege</span>
                </div>
                <p className="text-[12px] text-zinc-400 leading-relaxed pl-6">
                  Required to listen on DNS Port 53 and switch active adapters to loopback (<code className="text-zinc-200">127.0.0.1</code>).
                </p>
              </div>
              {sysStatus?.isAdmin ? (
                <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                  GRANTED
                </span>
              ) : (
                <button
                  onClick={() => nativeBridge?.relaunchAsAdmin()}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-amber-500/15 text-amber-200 border border-amber-500/30 hover:bg-amber-500/25 cursor-pointer shrink-0"
                >
                  Relaunch as Admin
                </button>
              )}
            </div>

            {/* Permission 2: Local DNS Routing */}
            <label className="p-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-white/[0.015] transition-colors">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span className="text-[13px] font-semibold text-white">2. Local DNS Firewall Routing</span>
                </div>
                <p className="text-[12px] text-zinc-400 leading-relaxed pl-6">
                  Routes system DNS lookups to your local engine so trackers sinkhole to <code className="text-zinc-200">0.0.0.0</code>. Automatically restores DHCP on Pause or Exit.
                </p>
              </div>
              <input
                type="checkbox"
                checked={allowDnsConsent}
                onChange={(e) => setAllowDnsConsent(e.target.checked)}
                className="mt-1 h-4 w-4 accent-amber-500 shrink-0 cursor-pointer"
              />
            </label>

            {/* Permission 3: Optional Ring-3 Firewall */}
            <label className="p-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-white/[0.015] transition-colors">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span className="text-[13px] font-semibold text-white">3. Out-of-Band Hardware Firewall (Optional)</span>
                </div>
                <p className="text-[12px] text-zinc-400 leading-relaxed pl-6">
                  Blocks outbound Intel ME / IPMI ports (<code className="text-zinc-200">16992–16995, 623, 664</code>) via Windows Firewall. Removed on exit.
                </p>
              </div>
              <input
                type="checkbox"
                checked={allowRing3Consent}
                onChange={(e) => setAllowRing3Consent(e.target.checked)}
                className="mt-1 h-4 w-4 accent-amber-500 shrink-0 cursor-pointer"
              />
            </label>

            {/* Permission 4: Optional Port-853 DoT Bypass Blocker */}
            <label className="p-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-white/[0.015] transition-colors">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-[13px] font-semibold text-white">4. DoT Port-853 Bypass Blocker (Optional)</span>
                </div>
                <p className="text-[12px] text-zinc-400 leading-relaxed pl-6">
                  Prevents apps from bypassing FUF-404 over hardcoded DNS-over-TLS (<code className="text-zinc-200">TCP/UDP 853</code>). Automatically removed on Pause or Exit.
                </p>
              </div>
              <input
                type="checkbox"
                checked={allowDotConsent}
                onChange={(e) => setAllowDotConsent(e.target.checked)}
                className="mt-1 h-4 w-4 accent-amber-500 shrink-0 cursor-pointer"
              />
            </label>

            {/* Optional Browser Extension */}
            <div className="p-4 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span className="text-[13px] font-semibold text-white">Browser DOM Shield (Optional)</span>
                </div>
                <p className="text-[12px] text-zinc-400 leading-relaxed pl-6">
                  Adds Canvas noise, URL param stripping &amp; 52 MV3 rules inside Chrome / Edge.
                </p>
              </div>
              <button
                onClick={() => nativeBridge?.openExtensionFolder()}
                className="px-3 py-1.5 rounded-lg text-[11px] font-medium bg-white/[0.05] text-zinc-200 border border-white/[0.1] hover:bg-white/[0.1] cursor-pointer shrink-0"
              >
                Open Folder
              </button>
            </div>
          </section>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 flex items-start gap-2 text-[12px] text-red-200">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setShowOnboarding(false);
                setErrorMsg(null);
              }}
              className="px-4 py-3 rounded-xl text-[12px] font-medium text-zinc-300 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] cursor-pointer"
            >
              Stay in Standby
            </button>
            <button
              disabled={busy || !allowDnsConsent}
              onClick={() => handleEnableProtection(allowRing3Consent, allowDotConsent)}
              className="flex-1 py-3 px-4 rounded-xl text-[13px] font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {busy
                ? 'Enabling Protection...'
                : sysStatus?.isAdmin
                  ? 'Grant Permissions & Enable Shield'
                  : 'Admin Required — Relaunch First'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =====================================================================
  // UNIFIED FUF-404 CONTROL CENTER (Matches MobileShieldApp.tsx 1-to-1)
  // =====================================================================
  return (
    <div className="fuf-mobile-shell min-h-screen bg-[#000000] text-zinc-100 relative overflow-x-hidden pb-20 antialiased selection:bg-amber-500/30 selection:text-amber-200">
      {/* Subtle APEX Matrix Grid + Warm Amber/Gold Top Light (Matches Website & Mobile) */}
      <div className="fixed inset-0 fuf-apex-grid pointer-events-none opacity-80" />
      <div
        className="fixed inset-x-0 top-0 h-80 pointer-events-none transition-opacity duration-700"
        style={{
          background: shieldActive
            ? 'radial-gradient(ellipse 85% 60% at 50% -10%, rgba(245, 158, 11, 0.28), rgba(234, 88, 12, 0.10) 45%, transparent 72%)'
            : 'radial-gradient(ellipse 85% 60% at 50% -10%, rgba(245, 158, 11, 0.08), transparent 72%)',
        }}
      />
      <div className="fixed inset-0 fuf-mobile-noise opacity-[0.022] pointer-events-none" />

      {/* Precision Sticky Top Navigation Header (Unified APEX Brand & Pill) */}
      <header className="sticky top-0 z-30 bg-[#000000]/85 backdrop-blur-2xl border-b border-amber-500/15 px-5 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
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
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-zinc-400">
                {isElectronApp ? 'DESKTOP APP' : 'WEB CONSOLE'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isElectronApp && (
              <>
                <button
                  onClick={() => setShowOnboarding(true)}
                  className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  Permissions
                </button>
                <button
                  onClick={() => nativeBridge?.quitAndRestore?.()}
                  className="px-2.5 py-1 rounded-full bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  title="Restore Wi-Fi DHCP DNS and quit FUF-404"
                >
                  Quit &amp; Restore
                </button>
              </>
            )}

            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/[0.035] border border-white/[0.08] shrink-0">
              <span
                className={`w-1.5 h-1.5 rounded-full transition-colors ${
                  shieldActive
                    ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.95)]'
                    : daemonConnected
                      ? 'bg-amber-500/60'
                      : 'bg-zinc-500'
                }`}
              />
              <span className="text-[11px] font-mono font-medium text-zinc-300 tabular-nums">
                {shieldActive
                  ? `ACTIVE · ${formatUptime(stats.uptimeSeconds)}`
                  : daemonConnected
                    ? 'STANDBY'
                    : 'DISARMED'}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-5 pt-5 space-y-4 relative z-10">
        {/* Leftover Loopback DNS Recovery Banner (Protects Clients After Forced Exit / Power Loss) */}
        {isElectronApp && sysStatus?.staleRecoveryNeeded && !shieldActive && (
          <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-[12px] text-red-100 leading-relaxed">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>
                A previous session exited with loopback DNS (<code className="text-white">127.0.0.1</code> / <code className="text-white">::1</code>) still set on an adapter. Relaunch as Admin to auto-restore clean Wi-Fi DHCP.
              </span>
            </div>
            <button
              onClick={() => nativeBridge?.relaunchAsAdmin()}
              className="px-3 py-1.5 rounded-lg bg-red-500 text-white text-[11px] font-semibold hover:bg-red-400 cursor-pointer shrink-0"
            >
              Relaunch Admin &amp; Repair
            </button>
          </div>
        )}

        {/* Top Banner if Opened in Browser Tab Instead of Native Desktop App */}
        {!isElectronApp && daemonChecked && !daemonConnected && (
          <div className="p-3.5 rounded-2xl fuf-mobile-card border border-amber-500/25 flex items-start gap-3">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-[12px] text-zinc-300 leading-relaxed">
              You are viewing the console in a browser tab with no local daemon connected. Launch the standalone{' '}
              <span className="text-white font-medium">FUF-404 Desktop App (FUF.exe)</span> for native permission prompts and automatic Windows DNS routing.
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 1: OVERVIEW (Matches MobileShieldApp.tsx Structure)      */}
        {/* ============================================================ */}
        {activeTab === 'OVERVIEW' && (
          <>
            <section className="fuf-mobile-card rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-500">
                    On-Device Packet &amp; DNS Filter
                  </p>
                  <h2 className="font-display text-[22px] font-semibold text-white leading-tight">
                    {shieldActive ? 'Protection Enabled' : 'Protection Paused'}
                  </h2>
                  <p className="text-[12.5px] text-zinc-400 leading-relaxed">
                    {shieldActive
                      ? `Routing Windows DNS via 127.0.0.1 · ${filterRuleCount.toLocaleString()} rules active`
                      : daemonConnected
                        ? 'Daemon is ready in standby. Flip the switch to route system DNS and enable sinkholing.'
                        : 'Enable local DNS shield to sinkhole trackers, CNAME cloaks, DGA hosts, and SDK beacons.'}
                  </p>
                </div>

                {/* Exact Same Apple-Style Anodized Hardware Switch as Mobile */}
                <button
                  onClick={handleToggleShield}
                  disabled={busy}
                  role="switch"
                  aria-checked={shieldActive}
                  aria-label={shieldActive ? 'Disable Protection' : 'Enable Protection'}
                  className={`fuf-switch-track relative inline-flex h-9 w-[62px] shrink-0 cursor-pointer items-center rounded-full border p-1 ${
                    shieldActive
                      ? 'bg-amber-500 border-amber-400/70 shadow-[0_0_24px_-4px_rgba(245,158,11,0.55)]'
                      : 'bg-zinc-800/90 border-white/[0.12]'
                  } ${busy ? 'opacity-60' : ''}`}
                >
                  <span
                    className={`fuf-switch-thumb inline-block h-7 w-7 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.45)] ${
                      shieldActive ? 'translate-x-[24px]' : 'translate-x-0'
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
              <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <button
                  onClick={() => setActiveTab('RULES')}
                  className="flex items-center gap-1.5 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <span className="text-zinc-500">Upstream:</span>
                  <span className="font-mono text-zinc-200">{stats.fastestUpstream}</span>
                  <ChevronRight className="w-3 h-3 text-zinc-600" />
                </button>
                <span className="font-mono text-zinc-500">
                  48-VECTOR SHIELD · {primaryAdapter ? `${primaryAdapter.name} (${primaryAdapter.ipv4Dns.join(', ') || 'DHCP'})` : `RAM ${stats.memoryUsageMb} MB`}
                </span>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 flex items-start justify-between gap-3 text-[12px] text-red-200">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                  {isElectronApp && !sysStatus?.isAdmin && (
                    <button
                      onClick={() => nativeBridge?.relaunchAsAdmin()}
                      className="px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-400/30 text-red-100 text-[11px] font-medium shrink-0 cursor-pointer"
                    >
                      Relaunch Admin
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Primary Telemetry Readout (Matches Mobile Swiss 2-Column Grid) */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-white/[0.06]">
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

                <div className="p-4 space-y-1 border-t sm:border-t-0 border-white/[0.06]">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      CNAME Dropped
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400/80" />
                  </div>
                  <div className="font-display text-[26px] font-semibold text-white tabular-nums tracking-tight">
                    {stats.cnameUncloaked.toLocaleString()}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    RFC 1035 wire check
                  </p>
                </div>

                <div className="p-4 space-y-1 border-t sm:border-t-0 border-white/[0.06]">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      AI Entropy
                    </span>
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400/90" />
                  </div>
                  <div className="font-display text-[26px] font-semibold text-white tabular-nums tracking-tight">
                    {(stats.shannonEntropyBits || 0).toFixed(2)}
                  </div>
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    bits / {stats.entropyPercentage}% balance
                  </p>
                </div>
              </div>

              {/* Lower Compact Spec Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] border-t border-white/[0.06] bg-white/[0.015]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Zone-A Bypass
                    </p>
                    <p className="text-[12px] font-medium text-zinc-200 truncate mt-0.5">
                      57 Banks, UPI &amp; Govt Portals
                    </p>
                  </div>
                  <span className="font-mono text-[13px] font-semibold text-emerald-400 tabular-nums shrink-0">
                    {bankEventsCount} recent
                  </span>
                </div>

                <button
                  onClick={() => setActiveTab('RULES')}
                  className="px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-white/[0.025] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono uppercase tracking-[0.08em] text-zinc-500">
                      Filter Corpus &amp; Permissions
                    </p>
                    <p className="text-[12px] font-medium text-zinc-200 font-mono tabular-nums mt-0.5">
                      {filterRuleCount.toLocaleString()} rules · {isElectronApp ? (sysStatus?.isAdmin ? 'Admin Ready' : 'Needs Admin') : 'Browser Mode'}
                    </p>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                </button>
              </div>
            </section>

            {/* Live Threat Radar & Shannon Entropy Waveform (Matches Website APEX HUD) */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="fuf-mobile-card rounded-2xl p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-400">
                    Threat Radar
                  </span>
                  <span className={`text-[10px] font-mono font-semibold ${shieldActive ? 'text-amber-400' : 'text-zinc-500'}`}>
                    {shieldActive ? '360° SWEEP' : 'STANDBY'}
                  </span>
                </div>
                <LiveThreatRadar blockedCount={stats.blockedQueries} events={events} active={shieldActive} />
              </section>

              <section className="fuf-mobile-card rounded-2xl p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-400">
                    Shannon Entropy Generator
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/25">
                    {(stats.shannonEntropyBits || 0).toFixed(2)} / 2.58 BITS
                  </span>
                </div>
                <div className="my-auto py-3">
                  <LiveEntropyWaveform
                    entropyBits={stats.shannonEntropyBits || 2.58}
                    persona={stats.activePersona || 'Standby'}
                  />
                </div>
              </section>
            </div>

            {/* Recent Intercepted Domains (Identical Hairline Grouped List) */}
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
                  {shieldActive
                    ? 'Monitoring Windows DNS lookups. Blocked ad servers, SDKs, and CNAME cloaks will stream here.'
                    : 'No captured telemetry yet. Turn on Protection above to begin auditing your laptop traffic.'}
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {latestBlockedPreview.map((ev, idx) => (
                    <div
                      key={`${ev.id || idx}-${ev.timestamp}`}
                      className="px-4 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[12px] font-mono text-zinc-100 truncate">{ev.domain}</p>
                        <p className="text-[10px] text-zinc-500 mt-0.5">{ev.metadata || ev.action}</p>
                      </div>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20 shrink-0">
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
        {/* TAB 2: TRAFFIC (Live Event Stream, Matches Mobile)           */}
        {/* ============================================================ */}
        {activeTab === 'TRAFFIC' && (
          <section className="fuf-mobile-card rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                Live DNS Stream ({filteredEvents.length})
              </span>
              <div className="flex items-center gap-1.5">
                {(['ALL', 'BLOCKED', 'BANK_SAFE', 'ALLOWED'] as LogFilter[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => setLogFilter(f)}
                    className={`px-2.5 py-1 rounded-full text-[10px] font-mono cursor-pointer transition-colors ${
                      logFilter === f
                        ? 'bg-white text-zinc-950 font-semibold'
                        : 'bg-white/[0.04] text-zinc-400 hover:text-white border border-white/[0.08]'
                    }`}
                  >
                    {f.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-zinc-500">
                No matching DNS events recorded yet. Enable Protection and browse any website or run Verify probes.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.05] max-h-[520px] overflow-y-auto">
                {filteredEvents.map((ev, idx) => {
                  const isBlocked = ev.action.includes('BLOCKED') || ev.zone === 'ZONE_SINKHOLE';
                  const isBank = ev.zone === 'ZONE_A_FINANCIAL';
                  return (
                    <div
                      key={`${ev.id || idx}-${ev.timestamp}`}
                      className="px-4 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-[12px] font-mono text-zinc-100 truncate">{ev.domain}</p>
                        <p className="text-[10px] text-zinc-500 font-mono mt-0.5">
                          {ev.metadata || ev.action} · {ev.latencyMs ?? 0} ms
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded shrink-0 border ${
                          isBlocked
                            ? 'bg-rose-500/10 text-rose-300 border-rose-500/20'
                            : isBank
                              ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                              : 'bg-sky-500/10 text-sky-300 border-sky-500/20'
                        }`}
                      >
                        {isBlocked ? 'SINKHOLE' : isBank ? 'ZONE A' : 'DoH'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ============================================================ */}
        {/* TAB 3: VERIFY (Live Domain Probe + Real Canvas Test Bench)   */}
        {/* ============================================================ */}
        {activeTab === 'VERIFY' && (
          <div className="space-y-4">
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-white">Live Policy Probe</h3>
                  <p className="text-[11px] text-zinc-400">
                    Tests exact FUF-404 classifier rules (trackers, first-party proxies, canary, Zone-A bank safe).
                  </p>
                </div>
                <button
                  onClick={runVerificationSuite}
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-zinc-950 text-[11px] font-semibold hover:bg-amber-400 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${verifying ? 'animate-spin' : ''}`} />
                  <span>{verifying ? 'Testing...' : 'Run Proof'}</span>
                </button>
              </div>
              <div className="divide-y divide-white/[0.05]">
                {probeRows.map((row) => (
                  <div key={row.domain} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[12px] font-mono text-zinc-100 truncate">{row.domain}</p>
                      <p className="text-[10px] text-zinc-500">{row.reason || row.role}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {row.status === 'DONE' && typeof row.mlRiskProbability === 'number' && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          ML {Math.round(row.mlRiskProbability * 100)}%
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                          row.status !== 'DONE'
                            ? 'bg-white/[0.04] text-zinc-400 border-white/[0.08]'
                            : row.blocked
                              ? 'bg-rose-500/10 text-rose-300 border-rose-500/20'
                              : row.decision === 'BANK_SAFE'
                                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                                : row.decision === 'ALLOWED'
                                  ? 'bg-sky-500/10 text-sky-300 border-sky-500/20'
                                  : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                        }`}
                      >
                        {row.status === 'TESTING' ? 'CHECKING' : row.decision || 'READY'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <CanvasTestBench />

            <div className="fuf-mobile-card rounded-2xl p-4">
              <button
                onClick={() => setShowAdvancedBenches((prev) => !prev)}
                className="w-full flex items-center justify-between text-[12px] font-medium text-zinc-300 hover:text-white cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Advanced Evasion &amp; Decoupler Benches</span>
                </span>
                <ChevronRight
                  className={`w-4 h-4 text-zinc-500 transition-transform ${showAdvancedBenches ? 'rotate-90' : ''}`}
                />
              </button>
              {showAdvancedBenches && (
                <div className="pt-4 space-y-4">
                  <LiveEvasionTestBench />
                  <StalkerDecouplerTestBench />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 4: RULES, PERMISSIONS, MOBILE PAIRING & PQC STATUS       */}
        {/* ============================================================ */}
        {activeTab === 'RULES' && (
          <div className="space-y-4">
            {/* Permissions & System Status */}
            <section className="fuf-mobile-card rounded-2xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase tracking-[0.1em] text-zinc-400">
                  Desktop Permissions &amp; System State
                </span>
                {isElectronApp && (
                  <button
                    onClick={() => setShowOnboarding(true)}
                    className="text-[11px] font-medium text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Open Setup Wizard
                  </button>
                )}
              </div>
              <div className="divide-y divide-white/[0.05] text-[12px]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">Runtime Mode</span>
                  <span className="font-mono text-zinc-100">
                    {isElectronApp ? 'Standalone Electron App' : 'Browser Fallback Console'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">Administrator Access</span>
                  <span className={`font-mono ${sysStatus?.isAdmin ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {isElectronApp ? (sysStatus?.isAdmin ? 'Granted' : 'Not Elevated') : 'Managed by Launcher'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">Windows DNS Routing</span>
                  <span className={`font-mono ${sysStatus?.dnsRoutedToFuf ? 'text-emerald-400' : 'text-zinc-400'}`}>
                    {sysStatus?.dnsRoutedToFuf ? '127.0.0.1 (Active)' : 'DHCP / ISP Default'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">Intel ME / IPMI Firewall</span>
                  <span className={`font-mono ${sysStatus?.firewallRulesActive ? 'text-emerald-400' : 'text-zinc-400'}`}>
                    {sysStatus?.firewallRulesActive ? 'Active (6 Rules)' : 'Off (Optional)'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">DoT Port-853 Blocker</span>
                  <span className={`font-mono ${sysStatus?.dotBlockActive ? 'text-emerald-400' : 'text-zinc-400'}`}>
                    {sysStatus?.dotBlockActive ? 'Active (TCP/UDP 853)' : 'Off (Optional)'}
                  </span>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-zinc-300">Chrome / Edge MV3 Extension</span>
                  <button
                    onClick={() => (nativeBridge ? nativeBridge.openExtensionFolder() : downloadExtensionZip())}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.1] text-zinc-200 hover:bg-white/[0.1] text-[11px] cursor-pointer"
                  >
                    {nativeBridge ? <FolderOpen className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                    <span>{nativeBridge ? 'Open dist/' : 'Download ZIP'}</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Filter Corpus Sync */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-white">Filter Corpus &amp; Atomic Hot-Swap</h3>
                  <p className="text-[11px] text-zinc-400 font-mono">
                    {filterRuleCount.toLocaleString()} active rules · 256 KB Bloom + O(L) Radix Trie
                  </p>
                </div>
                <button
                  onClick={handleSyncFeeds}
                  disabled={syncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/[0.12] text-zinc-100 text-[11px] font-medium hover:bg-white/[0.12] cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? 'Syncing...' : 'Sync Feeds'}</span>
                </button>
              </div>
              {syncMsg && (
                <p className="text-[11px] font-mono text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{syncMsg}</span>
                </p>
              )}
            </section>

            {/* Custom Domain Override Rules (Matches Mobile) */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div>
                <h3 className="text-[13px] font-semibold text-white">Custom Domain Overrides</h3>
                <p className="text-[11px] text-zinc-400">
                  Explicitly block or allow hostnames locally (Zone-A banking domains cannot be blocked).
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="metrics.example.com"
                  className="flex-1 px-3.5 py-2 rounded-xl bg-black/60 border border-white/[0.1] text-[12px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
                />
                <div className="flex gap-2">
                  <button
                    onClick={() => handleAddRule('block')}
                    className="h-9 px-3 rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer hover:bg-rose-500/20"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Block</span>
                  </button>
                  <button
                    onClick={() => handleAddRule('allow')}
                    className="h-9 px-3 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-emerald-200 text-[11px] font-medium flex items-center gap-1.5 cursor-pointer hover:bg-emerald-500/20"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>Allow</span>
                  </button>
                </div>
              </div>
              {ruleMsg && (
                <p className="text-[11px] font-mono text-amber-200">{ruleMsg}</p>
              )}
              {(customRules.blocked.length > 0 || customRules.allowed.length > 0) && (
                <div className="rounded-xl border border-white/[0.06] divide-y divide-white/[0.05] overflow-hidden">
                  {customRules.blocked.map((d) => (
                    <div key={`db-${d}`} className="px-3 py-2 bg-white/[0.02] flex items-center justify-between gap-2 text-[11px] font-mono">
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
                    <div key={`da-${d}`} className="px-3 py-2 bg-white/[0.02] flex items-center justify-between gap-2 text-[11px] font-mono">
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

            {/* Privacy Report Export (Differential Privacy) */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[13px] font-semibold text-white">Export Privacy Report</h3>
                  <p className="text-[11px] text-zinc-400">
                    Downloads session counts with calibrated Laplace differential privacy noise (ε = 0.5/metric).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleExportReport('json')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/[0.12] text-zinc-100 text-[11px] font-medium hover:bg-white/[0.12] cursor-pointer"
                  >
                    <FileJson className="w-3.5 h-3.5 text-amber-400" />
                    <span>JSON</span>
                  </button>
                  <button
                    onClick={() => handleExportReport('csv')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/[0.12] text-zinc-100 text-[11px] font-medium hover:bg-white/[0.12] cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>
              {exportMsg && (
                <p className="text-[11px] font-mono text-emerald-300">{exportMsg}</p>
              )}
            </section>

            {/* Per-Site Masked Email Alias Helper */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-[13px] font-semibold text-white">Per-Site Email Alias Helper</h3>
                  <p className="text-[11px] text-zinc-400">
                    Zero-server deterministic alias so shopping and social logins stop sharing one email identity.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="email"
                  value={aliasBaseEmail}
                  onChange={(e) => setAliasBaseEmail(e.target.value)}
                  placeholder="you@gmail.com"
                  className="px-3.5 py-2 rounded-xl bg-black/60 border border-white/[0.1] text-[12px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
                />
                <input
                  type="text"
                  value={aliasSite}
                  onChange={(e) => setAliasSite(e.target.value)}
                  placeholder="flipkart.com"
                  className="px-3.5 py-2 rounded-xl bg-black/60 border border-white/[0.1] text-[12px] font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
                />
                <button
                  onClick={handleGenerateAlias}
                  className="h-9 rounded-xl bg-amber-500 text-zinc-950 text-[12px] font-semibold hover:bg-amber-400 cursor-pointer"
                >
                  Generate Alias
                </button>
              </div>
              {aliasError && <p className="text-[11px] font-mono text-rose-300">{aliasError}</p>}
              {aliasResult && (
                <div className="px-3 py-2 rounded-xl fuf-mobile-surface flex items-center justify-between gap-2">
                  <code className="text-[11.5px] font-mono text-amber-200 truncate">{aliasResult}</code>
                  <button
                    onClick={handleCopyAlias}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] text-[10px] font-mono text-zinc-200 hover:bg-white/[0.12] cursor-pointer shrink-0"
                  >
                    {aliasCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{aliasCopied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              )}
            </section>

            {/* Mobile Pairing */}
            <section className="fuf-mobile-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-zinc-300" />
                <h3 className="text-[13px] font-semibold text-white">Same Protection on Mobile</h3>
              </div>
              <p className="text-[12px] text-zinc-400 leading-relaxed">
                Your Android app shares this exact same obsidian interface and blocks direct-app SDKs via non-root split-tunnel <code className="text-zinc-200">VpnService</code>.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  onClick={() => downloadAndroidApk()}
                  className="p-3 rounded-xl fuf-mobile-surface hover:bg-white/[0.05] text-left cursor-pointer flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-[12px] font-medium text-white">Android APK</p>
                    <p className="text-[10px] font-mono text-zinc-500">Private DNS: {ANDROID_RECOMMENDED_DOT}</p>
                  </div>
                  <Download className="w-4 h-4 text-zinc-400 shrink-0" />
                </button>
                <button
                  onClick={() => (lanInfo?.appleProfileUrl ? window.open(lanInfo.appleProfileUrl, '_blank') : downloadIosMobileconfig())}
                  className="p-3 rounded-xl fuf-mobile-surface hover:bg-white/[0.05] text-left cursor-pointer flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-[12px] font-medium text-white">iOS .mobileconfig</p>
                    <p className="text-[10px] font-mono text-zinc-500 truncate">
                      {lanInfo?.dohUrl || 'RFC 8484 LAN DoH'}
                    </p>
                  </div>
                  <Download className="w-4 h-4 text-zinc-400 shrink-0" />
                </button>
              </div>
            </section>

            {/* Zone-A & PQC Summary */}
            <section className="fuf-mobile-card rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
              <div className="p-3 rounded-xl fuf-mobile-surface space-y-1">
                <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Zone-A Safe Bypass</span>
                </div>
                <p className="text-[11px] text-zinc-400">
                  57 banking, UPI &amp; govt hosts bypass all heuristics so OTPs and checkouts never drop.
                </p>
              </div>
              <div className="p-3 rounded-xl fuf-mobile-surface space-y-1">
                <div className="flex items-center gap-1.5 text-zinc-200 font-medium">
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Post-Quantum Audit Spec</span>
                </div>
                <p className="text-[11px] text-zinc-400 font-mono">
                  {quantumInfo?.algorithm || 'ML-KEM-768'} ({quantumInfo?.publicKeyBytes || 1184}B pk / {quantumInfo?.ciphertextBytes || 1088}B ct) + ML-DSA-87 ·{' '}
                  {quantumInfo?.standardsCompliant === false ? 'Initializing' : 'NIST FIPS 203/204 (@noble/post-quantum)'}
                </p>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Edge-to-Edge Unified Precision Dock (Exact Same 4 Tabs as Mobile) */}
      <nav className="fixed bottom-0 inset-x-0 z-40 fuf-mobile-dock">
        <div className="max-w-4xl mx-auto grid grid-cols-4 pt-1.5 px-2">
          {[
            { id: 'OVERVIEW' as DesktopTab, label: 'Overview', icon: Shield },
            { id: 'TRAFFIC' as DesktopTab, label: 'Traffic', icon: Activity },
            { id: 'VERIFY' as DesktopTab, label: 'Verify', icon: FlaskConical },
            { id: 'RULES' as DesktopTab, label: 'Rules', icon: SlidersHorizontal },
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
                  {isActive && shieldActive && tab.id === 'OVERVIEW' && (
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

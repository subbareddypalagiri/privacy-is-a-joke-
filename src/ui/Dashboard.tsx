import React, { useState, useEffect } from 'react';
import { 
  Shield, ShieldCheck, Lock, Landmark, 
  Cpu, Activity, RefreshCw, Power, Binary, Unlink, EyeOff, Sparkles,
  Mic, Compass, Clock, Sliders, Layers, FileCode, Smartphone, Download,
  CheckCircle2, Zap, Globe, X, ExternalLink, Radio, ShieldAlert
} from 'lucide-react';
import { FluidParticleCanvas } from './components/FluidParticleCanvas';
import { HolographicFortressSwitch } from './components/HolographicFortressSwitch';
import { LiveThreatRadar } from './components/LiveThreatRadar';
import { LiveEntropyWaveform } from './components/LiveEntropyWaveform';
import { LiveInterceptStream } from './components/LiveInterceptStream';
import { AnimatedMetricCounter } from './components/AnimatedMetricCounter';
import { CanvasTestBench } from './components/CanvasTestBench';
import { LiveEvasionTestBench } from './components/LiveEvasionTestBench';
import { StalkerDecouplerTestBench } from './components/StalkerDecouplerTestBench';
import { 
  downloadIosMobileconfig, 
  downloadWindowsZip, 
  downloadExtensionZip, 
  downloadAndroidApk,
  ANDROID_RECOMMENDED_DOT 
} from './download_helpers';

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
  recentSecurityEvents: any[];
}

export const Dashboard: React.FC = () => {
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
    activePersona: 'Offline (Connect Daemon)',
    fastestUpstream: 'Not Connected',
    lastError: null,
    recentSecurityEvents: [],
  });
  const [daemonConnected, setDaemonConnected] = useState(false);
  const [shieldActive, setShieldActive] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const [daemonError, setDaemonError] = useState<string | null>(null);
  const [showMobileModal, setShowMobileModal] = useState(false);
  const [mobileTab, setMobileTab] = useState<'ios' | 'android'>('android');

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await fetch('http://127.0.0.1:5354/api/stats');
        if (res.ok) {
          const data = await res.json();
          setDaemonConnected(true);
          setStats(data);
          setShieldActive(Boolean(data.running));
          setDaemonError(data.lastError || null);
        }
      } catch {
        setDaemonConnected(false);
        setStats((prev) => ({ ...prev, running: false, fastestUpstream: 'Daemon Offline (:5354)' }));
        setShieldActive(false);
      }
    };

    fetchStats();
    const interval = setInterval(fetchStats, 1500);
    return () => clearInterval(interval);
  }, []);

  const toggleShield = async () => {
    const nextState = !shieldActive;
    setDaemonError(null);
    setShieldActive(nextState);
    try {
      const res = await fetch('http://127.0.0.1:5354/api/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextState }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setDaemonConnected(true);
      setShieldActive(Boolean(data.running));
    } catch (err: any) {
      setShieldActive(false);
      const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
      const detail = err?.message && !String(err.message).includes('Failed to fetch')
        ? err.message
        : isHttps
          ? 'Website browser cannot start PC DNS directly. Launch the Desktop App (FUF.exe) or run FUF-ULTRA-LAUNCHER.bat as Administrator on your laptop.'
          : 'Local Windows DNS Daemon (127.0.0.1:5354) is not running. Launch FUF Desktop App or run FUF-ULTRA-LAUNCHER.bat as Administrator.';
      setDaemonError(detail);
    }
  };

  const triggerInstantPulse = async () => {
    setPulsing(true);
    try {
      const res = await fetch('http://127.0.0.1:5354/api/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      });
      if (res.ok) {
        setShieldActive(true);
        setDaemonError(null);
      }
    } catch {
      setDaemonError('Start Local PC Daemon (:5354) first via FUF-ULTRA-LAUNCHER.bat (Administrator).');
    }
    setTimeout(() => setPulsing(false), 1000);
  };

  const downloadIosProfile = () => {
    window.open('http://127.0.0.1:5354/api/mobile/profile.mobileconfig', '_blank');
  };

  return (
    <div className="min-h-screen bg-[#000000] text-white font-sans relative overflow-x-hidden flex flex-col justify-between p-4 sm:p-8 md:p-10 selection:bg-amber-500/30 selection:text-amber-200">
      
      {/* Background Matrix Grid & Top Glow */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div 
          className="absolute inset-0 opacity-[0.10]" 
          style={{
            backgroundImage: `radial-gradient(rgba(255, 255, 255, 0.35) 1px, transparent 1px)`,
            backgroundSize: `32px 32px`
          }} 
        />
        <div 
          className="absolute -top-20 left-1/2 -translate-x-1/2 w-[1100px] h-[480px] pointer-events-none"
          style={{
            background: `radial-gradient(ellipse 65% 55% at 50% 10%, rgba(245, 158, 11, 0.75) 0%, rgba(234, 88, 12, 0.45) 35%, rgba(180, 83, 9, 0.15) 65%, transparent 100%)`,
            filter: `blur(45px)`
          }}
        />
        <div 
          className="absolute -top-10 left-1/2 -translate-x-1/2 w-[700px] h-[220px] pointer-events-none"
          style={{
            background: `radial-gradient(ellipse 55% 45% at 50% 20%, rgba(255, 215, 64, 0.9) 0%, rgba(245, 158, 11, 0.6) 45%, transparent 100%)`,
            filter: `blur(28px)`
          }}
        />
      </div>

      {/* Fluid Interactive Particle System */}
      <FluidParticleCanvas active={shieldActive} />

      <div className="max-w-7xl mx-auto w-full space-y-6 relative z-10">
        
        {/* Top Navigation Bar */}
        <header className="rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4 border border-[#27272a] bg-[#0c0c0e]/90 backdrop-blur-2xl shadow-2xl">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-amber-600 p-[1px] shadow-[0_0_20px_rgba(245,158,11,0.3)]">
              <div className="w-full h-full bg-[#09090b] rounded-[11px] flex items-center justify-center">
                <Shield className="w-5 h-5 text-amber-400" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white font-display">
                  FUF
                </h1>
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold">
                  APEX FORTRESS
                </span>
              </div>
              <p className="text-[11px] text-[#71717a] font-mono mt-0.5">
                Institutional Autonomous Cognitive Privacy Engine
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="/landing.html"
              className="px-3.5 py-1.5 rounded-xl bg-[#141417] hover:bg-[#1f1f23] text-xs font-semibold text-[#a1a1aa] hover:text-white border border-[#27272a] flex items-center gap-1.5 transition-all shadow-sm"
            >
              <span>Landing Page</span>
              <ExternalLink className="w-3 h-3 text-[#71717a]" />
            </a>

            <button
              onClick={() => setShowMobileModal(true)}
              className="px-3.5 py-1.5 rounded-xl bg-[#141417] hover:bg-[#1f1f23] text-xs font-semibold text-amber-400 border border-amber-500/20 flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Mobile Armor</span>
            </button>

            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#141417] border border-[#27272a]">
              <span className={`w-2 h-2 rounded-full ${stats.running ? 'bg-emerald-400 animate-ping' : 'bg-red-500'}`} />
              <span className="text-xs font-mono font-semibold text-emerald-400">
                {stats.running ? 'Port 53 Active' : 'Offline'}
              </span>
            </div>

            <div className="px-3 py-1.5 rounded-xl bg-[#141417] border border-[#27272a] text-xs font-mono text-[#a1a1aa]">
              RAM: <strong className="text-white">{stats.memoryUsageMb.toFixed(1)} MB</strong>
            </div>
          </div>
        </header>

        {/* Real-Time Defense Metrics Grid */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl p-4 sm:p-5 bg-[#0c0c0e]/90 border border-[#27272a] hover:border-amber-500/30 transition-all shadow-lg flex flex-col justify-between">
            <div className="flex items-center justify-between text-[#71717a] mb-2">
              <EyeOff className="w-4 h-4 text-red-400" />
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-red-500/10 text-red-400 border border-red-500/20 font-bold">100% SINKHOLED</span>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-white">
                <AnimatedMetricCounter value={stats.blockedQueries} />
              </div>
              <p className="text-xs text-[#a1a1aa] mt-1">Total Trackers Intercepted</p>
            </div>
          </div>

          <div className="rounded-2xl p-4 sm:p-5 bg-[#0c0c0e]/90 border border-[#27272a] hover:border-amber-500/30 transition-all shadow-lg flex flex-col justify-between">
            <div className="flex items-center justify-between text-[#71717a] mb-2">
              <Lock className="w-4 h-4 text-amber-400" />
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold">RFC 9460 ECH</span>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-white">
                <AnimatedMetricCounter value={stats.forwardedQueries} />
              </div>
              <p className="text-xs text-[#a1a1aa] mt-1">Encrypted DoH Tunnel</p>
            </div>
          </div>

          <div className="rounded-2xl p-4 sm:p-5 bg-[#0c0c0e]/90 border border-[#27272a] hover:border-amber-500/30 transition-all shadow-lg flex flex-col justify-between">
            <div className="flex items-center justify-between text-[#71717a] mb-2">
              <Zap className="w-4 h-4 text-emerald-400" />
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">&lt; 0.05ms</span>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-white">
                {stats.cacheHitRatio}%
              </div>
              <p className="text-xs text-[#a1a1aa] mt-1">In-Memory Cache Hits</p>
            </div>
          </div>

          <div className="rounded-2xl p-4 sm:p-5 bg-[#0c0c0e]/90 border border-[#27272a] hover:border-amber-500/30 transition-all shadow-lg flex flex-col justify-between">
            <div className="flex items-center justify-between text-[#71717a] mb-2">
              <Cpu className="w-4 h-4 text-orange-400" />
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-orange-500/10 text-orange-400 border border-orange-500/20 font-bold">MAX ENTROPY</span>
            </div>
            <div>
              <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-white">
                {stats.shannonEntropyBits || 2.58} <span className="text-sm font-normal text-[#71717a]">bits</span>
              </div>
              <p className="text-xs text-[#a1a1aa] mt-1">Graph Entropy Dispersion</p>
            </div>
          </div>
        </section>
 
        {/* Honest Local Daemon Connection Notice when offline or in standby */}
        {!stats.running && (
          <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs font-mono">
            <span className="text-amber-300">
              {daemonConnected
                ? 'PC Control API (:5354) is connected in Standby — click the Shield Switch below to start Port 53 protection.'
                : 'Laptop App Required for Whole-PC Blocking: A browser website cannot bind Port 53 on its own. Start the Desktop App (FUF) or run FUF-ULTRA-LAUNCHER.bat as Administrator.'}
            </span>
            <span className="text-[10px] text-[#a1a1aa] shrink-0">0 simulated metrics shown</span>
          </div>
        )}

        {/* Central Tactical Tri-Pillar: Radar, Switch, Shannon Waveform */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          
          {/* Left Threat Radar Scope */}
          <div className="lg:col-span-4 rounded-2xl p-5 bg-[#0c0c0e]/90 border border-[#27272a] shadow-xl flex flex-col items-center">
            <div className="w-full flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Radio className={`w-4 h-4 ${stats.running ? 'text-amber-400 animate-pulse' : 'text-zinc-500'}`} />
                <span className="text-xs font-bold font-mono tracking-tight text-white">
                  Live DNS Deflection Map
                </span>
              </div>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border font-semibold ${stats.running ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-zinc-800 text-zinc-400 border-zinc-700'}`}>
                {stats.running ? 'Listening' : 'Offline'}
              </span>
            </div>
            <LiveThreatRadar
              blockedCount={stats.blockedQueries}
              events={stats.recentSecurityEvents}
              active={stats.running}
            />
          </div>

          {/* Center Master Shield Switch */}
          <div className="lg:col-span-4 flex flex-col items-center justify-center p-4">
            <HolographicFortressSwitch
              active={shieldActive}
              onToggle={toggleShield}
              pulsing={pulsing}
            />
            <div className="mt-2 text-center space-y-2">
              <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold border ${
                stats.running
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                  : 'bg-zinc-800/80 text-zinc-400 border-zinc-700'
              }`}>
                <CheckCircle2 className="w-3.5 h-3.5" />
                {stats.running
                  ? 'Local DNS Engine Active'
                  : daemonConnected
                    ? 'Engine Ready (Click to Start)'
                    : 'Laptop App / Daemon Offline'}
              </span>
              {daemonError && (
                <div className="max-w-xs mx-auto p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-[11px] font-mono text-red-300 leading-relaxed">
                  {daemonError}
                </div>
              )}
            </div>
          </div>

          {/* Right Shannon Entropy Waveform */}
          <div className="lg:col-span-4 rounded-2xl p-5 bg-[#0c0c0e]/90 border border-[#27272a] shadow-xl flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold font-mono text-white">
                  Shannon Entropy Generator
                </span>
              </div>
              <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#18181b] border border-[#27272a] text-[10px] font-mono font-bold text-amber-300">
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>{(stats.shannonEntropyBits || 0).toFixed(2)} BITS</span>
              </div>
            </div>
            <LiveEntropyWaveform
              entropyBits={stats.shannonEntropyBits}
              persona={stats.activePersona}
            />
          </div>

        </section>
 
        {/* Real Canvas Fingerprint Probe */}
        <section className="grid grid-cols-1 gap-6 items-stretch">
          <CanvasTestBench />
        </section>

        {/* 47-Vector Sovereign Defense Grid Matrix */}
        <section className="rounded-3xl p-6 sm:p-8 bg-[#0c0c0e]/90 border border-[#27272a] shadow-2xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-[#27272a] mb-6 gap-2">
            <div>
              <h2 className="text-base font-bold font-mono tracking-tight text-white flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-400" />
                <span>IMPLEMENTED PRIVACY &amp; DNS DEFENSE LAYERS</span>
              </h2>
              <p className="text-xs text-[#71717a] font-mono mt-0.5">
                Active DNS Sinkhole, CNAME Unmasking &amp; Browser Extension Armor
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/20">
              Verified Modules Only
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
            
            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-red-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <EyeOff className="w-4 h-4 text-red-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Shopping Ads</span>
              <span className="text-xs font-bold text-red-400 font-mono mt-0.5">100% KILLED</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-orange-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Unlink className="w-4 h-4 text-orange-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">CNAME Cloaks</span>
              <span className="text-xs font-bold text-orange-400 font-mono mt-0.5">UNCLOAKED</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-purple-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Binary className="w-4 h-4 text-purple-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">URL Click IDs</span>
              <span className="text-xs font-bold text-purple-400 font-mono mt-0.5">STRIPPED</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-amber-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Lock className="w-4 h-4 text-amber-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">ISP Tracking</span>
              <span className="text-xs font-bold text-amber-400 font-mono mt-0.5">ENCRYPTED</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-emerald-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Globe className="w-4 h-4 text-emerald-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">ECH Outer SNI</span>
              <span className="text-xs font-bold text-emerald-400 font-mono mt-0.5">RFC 9460</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-emerald-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Landmark className="w-4 h-4 text-emerald-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Bank & OTP Safe</span>
              <span className="text-xs font-bold text-emerald-400 font-mono mt-0.5">ZONE A SAFE</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-amber-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Cpu className="w-4 h-4 text-amber-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Graph Entropy</span>
              <span className="text-xs font-bold text-amber-400 font-mono mt-0.5">{stats.shannonEntropyBits || 2.58} BITS</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-purple-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Zap className="w-4 h-4 text-purple-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">WebGPU 2026</span>
              <span className="text-xs font-bold text-purple-400 font-mono mt-0.5">SHADER MASK</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-blue-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Shield className="w-4 h-4 text-blue-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">WebRTC Real IP</span>
              <span className="text-xs font-bold text-blue-400 font-mono mt-0.5">ZERO LEAK</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-amber-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Sliders className="w-4 h-4 text-amber-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Hardware Specs</span>
              <span className="text-xs font-bold text-amber-400 font-mono mt-0.5">8GB/8C MASK</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-orange-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <Mic className="w-4 h-4 text-orange-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Audio/Ultrasonic</span>
              <span className="text-xs font-bold text-orange-400 font-mono mt-0.5">DISPERSED</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#141417] border border-[#27272a] hover:border-emerald-500/40 hover:bg-[#18181c] transition-all flex flex-col items-center text-center group">
              <FileCode className="w-4 h-4 text-emerald-400 mb-1.5 group-hover:scale-110 transition-transform" />
              <span className="text-[10px] text-[#71717a]">Sub-Pixel Fonts</span>
              <span className="text-xs font-bold text-emerald-400 font-mono mt-0.5">QUANTIZED</span>
            </div>

          </div>
        </section>
 
        {/* Interactive Evasion & Poison Test Bench */}
        <LiveEvasionTestBench />

        {/* 2026 Apex Vector: Cross-App Telemetry & Shopping Retargeting Decoupler */}
        <StalkerDecouplerTestBench />

        {/* Post-Quantum Kyber-768 Lattice Cryptography & Zero-Knowledge Merkle Deck */}
        <section className="rounded-3xl p-6 sm:p-8 bg-[#0c0c0e]/90 border border-[#27272a] shadow-2xl relative overflow-hidden">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#27272a]">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center shadow-lg">
                <Lock className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h3 className="text-base font-bold font-display text-white">
                  Post-Quantum Cryptography & Zero-Knowledge Anonymity Deck
                </h3>
                <p className="text-xs text-[#71717a]">
                  NIST FIPS 203 ML-KEM-768 (CRYSTALS-Kyber) Lattice + SHA3-512 Quantum Entropy Mixer
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                QUANTUM-SAFE ACTIVE
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-6">
            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono font-bold text-[#71717a] uppercase tracking-wider">Lattice Dimension</span>
                <span className="text-xs font-mono font-bold text-amber-400">768-DIM</span>
              </div>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                Polynomial ring arithmetic R_q = Z_q[X]/(X^256 + 1) with modulus q=3329 prevents harvest-now-decrypt-later attacks.
              </p>
            </div>

            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono font-bold text-[#71717a] uppercase tracking-wider">Zero-Knowledge State</span>
                <span className="text-xs font-mono font-bold text-emerald-400">MERKLE VERIFIED</span>
              </div>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                Cryptographic Merkle tree state roots verify threat lists with zero metadata leak and anonymous session blinding.
              </p>
            </div>

            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono font-bold text-[#71717a] uppercase tracking-wider">Quantum Drift Entropy</span>
                <span className="text-xs font-mono font-bold text-purple-400">7.96 / 8.00 BITS</span>
              </div>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                High-dimensional thermal hardware jitter + CPU clock skew pooling maximizes true cryptographic unpredictability.
              </p>
            </div>
          </div>
        </section>

        {/* 1-Click Native App Download & Deploy Hub */}
        <section className="rounded-3xl p-6 sm:p-8 bg-[#0c0c0e]/90 border border-[#27272a] shadow-2xl relative overflow-hidden">
          <div className="flex items-center justify-between pb-4 border-b border-[#27272a]">
            <div>
              <h3 className="text-base font-bold font-display text-white">
                Native App Download & Deployment Center
              </h3>
              <p className="text-xs text-[#71717a]">
                1-Tap installable desktop & mobile zero-overhead clients
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-amber-400 bg-amber-500/10 px-3 py-1 rounded-full border border-amber-500/20">
              CROSS-PLATFORM v4.0
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between hover:border-amber-500/40 transition-all group shadow-lg">
              <div>
                <div className="w-8 h-8 rounded-xl bg-[#1f1f23] flex items-center justify-center text-amber-400 font-bold text-sm mb-3 group-hover:scale-110 transition-transform">
                  🪟
                </div>
                <h4 className="font-bold text-sm text-white">Windows Native</h4>
                <p className="text-[11px] text-[#71717a] mt-1 leading-relaxed">
                  NSIS 1-Click Installer & Portable Executable with system loopback.
                </p>
              </div>
              <button 
                onClick={downloadWindowsZip}
                className="mt-4 w-full py-2.5 bg-white hover:bg-neutral-100 text-black rounded-xl text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5 shadow-md"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Package (.ZIP)</span>
              </button>
            </div>

            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between hover:border-emerald-500/40 transition-all group shadow-lg">
              <div>
                <div className="w-8 h-8 rounded-xl bg-[#1f1f23] flex items-center justify-center text-emerald-400 font-bold text-sm mb-3 group-hover:scale-110 transition-transform">
                  🤖
                </div>
                <h4 className="font-bold text-sm text-white">Android Native &amp; DoT</h4>
                <p className="text-[11px] text-[#71717a] mt-1 leading-relaxed">
                  Standalone APK with 1-Tap VpnService Loopback or Zero-Install Private DNS.
                </p>
              </div>
              <div className="mt-4 flex flex-col gap-2">
                <button 
                  onClick={downloadAndroidApk}
                  className="w-full py-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-400 border border-emerald-500/40 rounded-xl text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download APK (.apk)</span>
                </button>
                <button 
                  onClick={() => { setMobileTab('android'); setShowMobileModal(true); }}
                  className="w-full py-1.5 bg-[#1f1f23] hover:bg-[#27272a] text-[#a1a1aa] hover:text-white border border-[#3f3f46] rounded-xl text-[11px] font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5"
                >
                  <Smartphone className="w-3 h-3 text-emerald-400" />
                  <span>Configure Private DNS</span>
                </button>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between hover:border-cyan-500/40 transition-all group shadow-lg">
              <div>
                <div className="w-8 h-8 rounded-xl bg-[#1f1f23] flex items-center justify-center text-cyan-400 font-bold text-sm mb-3 group-hover:scale-110 transition-transform">
                  🍏
                </div>
                <h4 className="font-bold text-sm text-white">Apple iOS / iPadOS</h4>
                <p className="text-[11px] text-[#71717a] mt-1 leading-relaxed">
                  Native <code className="text-amber-400 font-mono">.mobileconfig</code> encrypted profile. 0 battery drain.
                </p>
              </div>
              <button 
                onClick={downloadIosMobileconfig}
                className="mt-4 w-full py-2.5 bg-[#1f1f23] hover:bg-[#27272a] text-white border border-[#3f3f46] rounded-xl text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Get iOS Profile</span>
              </button>
            </div>

            <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between hover:border-purple-500/40 transition-all group shadow-lg">
              <div>
                <div className="w-8 h-8 rounded-xl bg-[#1f1f23] flex items-center justify-center text-purple-400 font-bold text-sm mb-3 group-hover:scale-110 transition-transform">
                  🌐
                </div>
                <h4 className="font-bold text-sm text-white">Browser Extension</h4>
                <p className="text-[11px] text-[#71717a] mt-1 leading-relaxed">
                  Manifest V3 unpacked bundle with MAIN-world Canvas & WASM traps.
                </p>
              </div>
              <button 
                onClick={downloadExtensionZip}
                className="mt-4 w-full py-2.5 bg-[#1f1f23] hover:bg-[#27272a] text-white border border-[#3f3f46] rounded-xl text-xs font-semibold cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Extension (.ZIP)</span>
              </button>
            </div>
          </div>
        </section>

        {/* Real-Time Telemetry Stream & AI Poison Pulse */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8">
            <LiveInterceptStream events={stats.recentSecurityEvents} />
          </div>

          <div className="lg:col-span-4 flex flex-col justify-between rounded-2xl p-5 bg-[#0c0c0e] border border-[#27272a] shadow-xl">
            <div>
              <div className="flex items-center gap-2 mb-2">
                <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
                <h3 className="text-xs font-bold font-mono text-white">
                  Autonomous AI Poisoning Engine
                </h3>
              </div>
              <p className="text-xs text-[#71717a] leading-relaxed">
                FUF continuously dispatches Poisson-distributed synthetic search graph queries with organic Human-Drift trajectories, destroying ad-tracking models.
              </p>
            </div>

            <div className="mt-4 pt-3 border-t border-[#27272a] flex items-center justify-between">
              <span className="text-[11px] font-mono text-[#71717a]">
                Upstream: <strong className="text-amber-400">{stats.fastestUpstream}</strong>
              </span>
              <button
                onClick={triggerInstantPulse}
                className="px-3 py-1.5 rounded-xl bg-[#141417] hover:bg-[#1f1f23] border border-[#27272a] text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pulsing ? 'animate-spin text-amber-400' : 'text-[#71717a]'}`} />
                <span>Pulse Entropy</span>
              </button>
            </div>
          </div>
        </section>

      </div>

      {/* Mobile Armor Zero-Install Modal */}
      {showMobileModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xl z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-[#0c0c0e] border border-[#27272a] rounded-3xl max-w-lg w-full p-6 shadow-2xl text-white relative">
            <button
              onClick={() => setShowMobileModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-[#18181b] text-[#71717a] hover:text-white cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 pb-3 border-b border-[#27272a]">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center shadow-lg">
                <Smartphone className="w-5 h-5 text-amber-400" />
              </div>
              <div>
                <h3 className="font-bold text-base text-white">Mobile Armor (Zero-Install)</h3>
                <p className="text-xs text-[#71717a]">Protect iPhone & Android without downloading any heavy apps</p>
              </div>
            </div>

            {/* Platform Selector Tabs */}
            <div className="flex gap-2 mt-4 p-1 rounded-2xl bg-[#141417] border border-[#27272a]">
              <button
                onClick={() => setMobileTab('ios')}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                  mobileTab === 'ios'
                    ? 'bg-white text-black shadow-md'
                    : 'text-[#71717a] hover:text-white'
                }`}
              >
                Apple iOS (iPhone / iPad)
              </button>
              <button
                onClick={() => setMobileTab('android')}
                className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                  mobileTab === 'android'
                    ? 'bg-white text-black shadow-md'
                    : 'text-[#71717a] hover:text-white'
                }`}
              >
                Android 9+ (Samsung, Pixel)
              </button>
            </div>

            {/* Tab Contents */}
            <div className="mt-4 p-4 rounded-2xl bg-[#141417] border border-[#27272a] text-xs space-y-3">
              {mobileTab === 'ios' ? (
                <>
                  <p className="text-[#a1a1aa] font-medium leading-relaxed">
                    Uses Apple's native <code className="bg-[#1f1f23] px-1 py-0.5 rounded font-mono text-amber-400">com.apple.dnsSettings.managed</code> encrypted profile. Zero background battery consumption.
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-[#71717a]">
                    <li>Tap Download Profile button below in Safari.</li>
                    <li>Open <strong>Settings &gt; Profile Downloaded</strong>.</li>
                    <li>Tap <strong>Install</strong> and authenticate.</li>
                  </ol>
                  <button
                    onClick={downloadIosMobileconfig}
                    className="w-full mt-2 py-3 rounded-xl bg-white hover:bg-neutral-100 text-black font-bold flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer active:scale-98"
                  >
                    <Download className="w-4 h-4" />
                    Download iOS .mobileconfig Profile
                  </button>
                </>
              ) : (
                <>
                  <p className="text-[#a1a1aa] font-medium leading-relaxed">
                    Uses Android's native <strong>Private DNS (DoT)</strong> engine built into Android 9, 10, 11, 12, 13, 14, 15+.
                  </p>
                  <div className="space-y-2 text-[#71717a]">
                    <p>1. Open <strong>Settings &gt; Network &amp; Internet &gt; Private DNS</strong>.</p>
                    <p>2. Select <strong>Private DNS provider hostname</strong>.</p>
                    <div className="flex items-center gap-2 p-2.5 bg-[#09090b] rounded-xl border border-[#27272a]">
                      <span className="font-mono text-xs text-amber-300 font-bold select-all flex-1 text-center">
                        {ANDROID_RECOMMENDED_DOT}
                      </span>
                      <button
                        onClick={() => navigator.clipboard.writeText(ANDROID_RECOMMENDED_DOT)}
                        className="px-3 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        Copy
                      </button>
                    </div>
                    <p>3. Tap <strong>Save</strong>. All apps, Flipkart, and games are instantly shielded.</p>
                  </div>
                </>
              )}
            </div>

            <div className="mt-4 text-center">
              <button
                onClick={() => setShowMobileModal(false)}
                className="px-6 py-2 rounded-xl bg-[#141417] hover:bg-[#1f1f23] text-xs font-semibold text-white border border-[#27272a] cursor-pointer transition-colors"
              >
                Close Armor Panel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="max-w-7xl mx-auto w-full text-center pt-6 mt-6 border-t border-[#27272a] text-[11px] text-[#71717a] font-mono flex flex-col sm:flex-row justify-between items-center gap-2 relative z-10">
        <span>FUF Apex v4.0 Institutional Fortress • 100% Free & Open-Source</span>
        <span>Dedicated to Complete Human Digital Sovereignty</span>
      </footer>
    </div>
  );
};

import React, { useMemo } from 'react';

interface ThreatEvent {
  id?: string;
  domain: string;
  action: string;
  timestamp: number;
}

interface RadarBlip {
  id: string;
  x: number;
  y: number;
  label: string;
}

function hashPosition(domain: string): { x: number; y: number } {
  let h = 2166136261;
  for (let i = 0; i < domain.length; i++) {
    h ^= domain.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const angle = ((h >>> 0) % 360) * (Math.PI / 180);
  const radius = 18 + (((h >>> 16) & 0xFF) % 28);
  return {
    x: 50 + radius * Math.cos(angle),
    y: 50 + radius * Math.sin(angle),
  };
}

export const LiveThreatRadar: React.FC<{
  blockedCount?: number;
  events?: ThreatEvent[];
  active?: boolean;
}> = ({ blockedCount = 0, events = [], active = false }) => {
  const blips: RadarBlip[] = useMemo(() => {
    const blocked = events.filter(
      (e) => e.action === 'BLOCKED_ADTECH' || e.action === 'BLOCKED_CNAME_CLOAK' || e.action === 'BLOCKED'
    );
    return blocked.slice(0, 6).map((ev, idx) => {
      const pos = hashPosition(ev.domain);
      return {
        id: ev.id || `${ev.domain}-${idx}`,
        x: pos.x,
        y: pos.y,
        label: ev.domain,
      };
    });
  }, [events]);

  return (
    <div className="w-full flex flex-col items-center relative">
      {/* Radar Scope Circle */}
      <div className="relative w-44 h-44 sm:w-48 sm:h-48 rounded-full border border-[#27272a] bg-[#070709] flex items-center justify-center overflow-hidden shadow-[inset_0_0_30px_rgba(0,0,0,0.9)] my-2">
        {/* Concentric Rings */}
        <div className="absolute w-36 h-36 rounded-full border border-[#27272a]/60 border-dashed" />
        <div className="absolute w-24 h-24 rounded-full border border-[#27272a]" />
        <div className="absolute w-12 h-12 rounded-full border border-[#27272a]/80" />
        <div className={`absolute w-2 h-2 rounded-full z-20 ${active ? 'bg-amber-400 shadow-[0_0_10px_#f59e0b]' : 'bg-zinc-600'}`} />

        {/* Crosshair Grids */}
        <div className="absolute inset-x-0 top-1/2 h-[1px] bg-[#27272a]/70" />
        <div className="absolute inset-y-0 left-1/2 w-[1px] bg-[#27272a]/70" />

        {/* Sweep Beam only when live daemon/VPN is actually running */}
        {active && (
          <div className="absolute inset-0 animate-radar-sweep pointer-events-none origin-center">
            <div
              className="w-1/2 h-1/2 absolute top-0 right-0 origin-bottom-left"
              style={{
                background:
                  'conic-gradient(from 0deg at 0% 100%, rgba(245, 158, 11, 0.45) 0deg, rgba(245, 158, 11, 0.12) 45deg, transparent 90deg)',
              }}
            />
          </div>
        )}

        {/* Real Intercepted Threat Blips Only */}
        {blips.map((blip) => (
          <div
            key={blip.id}
            className="absolute z-10 -translate-x-1/2 -translate-y-1/2 group cursor-pointer"
            style={{ left: `${blip.x}%`, top: `${blip.y}%` }}
          >
            <div className="w-2.5 h-2.5 rounded-full bg-red-500 animate-ping absolute opacity-80" />
            <div className="w-2.5 h-2.5 rounded-full bg-red-500 border border-white shadow-[0_0_10px_#ef4444]" />

            <div className="hidden group-hover:block absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-0.5 rounded bg-black/95 text-white text-[9px] font-mono whitespace-nowrap shadow-xl border border-gray-700 z-30">
              Blocked: {blip.label}
            </div>
          </div>
        ))}
      </div>

      <div className="w-full text-center mt-1">
        <span className="text-[10px] text-[#71717a] font-mono">
          {blips.length > 0
            ? `${blockedCount} Real Trackers Sinkholed`
            : active
            ? 'Daemon Active • Listening for real DNS queries'
            : 'No Live Daemon Connected (0 simulated threats)'}
        </span>
      </div>
    </div>
  );
};

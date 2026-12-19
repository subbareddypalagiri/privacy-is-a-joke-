import React from 'react';
import { Power, Shield, ShieldCheck, Zap } from 'lucide-react';

interface HolographicFortressSwitchProps {
  active: boolean;
  onToggle: () => void;
  pulsing?: boolean;
}

export const HolographicFortressSwitch: React.FC<HolographicFortressSwitchProps> = ({
  active,
  onToggle,
  pulsing = false,
}) => {
  return (
    <div className="relative flex flex-col items-center justify-center my-6 select-none">
      {/* Expanding Ripple Halo Waves when active */}
      {active && (
        <>
          <div className="absolute w-48 h-48 sm:w-60 sm:h-60 rounded-full border border-amber-500/25 animate-ripple-1 pointer-events-none" />
          <div className="absolute w-48 h-48 sm:w-60 sm:h-60 rounded-full border border-orange-500/20 animate-ripple-2 pointer-events-none" />
          <div className="absolute w-48 h-48 sm:w-60 sm:h-60 rounded-full border border-yellow-500/15 animate-ripple-3 pointer-events-none" />
        </>
      )}

      {/* Rotating Conic Gradient Rings Behind Static Upright Button */}
      <div className="relative p-2 rounded-full">
        <div
          className={`absolute inset-0 rounded-full transition-all duration-700 pointer-events-none ${
            active
              ? 'bg-gradient-to-tr from-emerald-500 via-teal-400 to-emerald-300 animate-spin-slow shadow-[0_0_40px_rgba(16,185,129,0.28)]'
              : 'bg-[#27272a]'
          }`}
        />
        <div
          className={`absolute inset-1.5 rounded-full transition-all duration-500 pointer-events-none ${
            active ? 'bg-gradient-to-br from-emerald-400 via-teal-500 to-emerald-600 animate-spin-reverse opacity-75' : 'bg-[#18181b]'
          }`}
        />
        {/* Upright Master Button Surface (Text Never Rotates) */}
        <button
          onClick={onToggle}
          className={`relative z-10 w-36 h-36 sm:w-44 sm:h-44 rounded-full flex flex-col items-center justify-center transition-all duration-500 cursor-pointer active:scale-95 ${
            active
              ? 'bg-gradient-to-b from-[#0b1512] via-[#090c0b] to-[#050607] border border-emerald-400/40 shadow-[inset_0_4px_20px_rgba(16,185,129,0.2),0_10px_35px_rgba(0,0,0,0.8)] hover:border-emerald-300'
              : 'bg-[#121215] border border-[#27272a] hover:border-[#3f3f46] shadow-inner opacity-90'
          }`}
        >
          <div className="relative">
            {active && (
              <div className="absolute inset-0 bg-emerald-500 blur-xl opacity-45 animate-pulse-glow" />
            )}
            <Power
              className={`w-12 h-12 sm:w-14 sm:h-14 transition-all duration-500 relative z-10 ${
                active
                  ? 'text-emerald-400 drop-shadow-[0_0_16px_rgba(16,185,129,0.75)] scale-105'
                  : 'text-[#71717a] scale-95'
              }`}
            />
          </div>

          <span
            className={`mt-2 text-[11px] sm:text-xs font-bold tracking-widest font-mono uppercase transition-colors ${
              active ? 'text-white' : 'text-[#71717a]'
            }`}
          >
            {active ? 'SHIELD ACTIVE' : 'SHIELD PAUSED'}
          </span>

          <div className="flex items-center gap-1.5 mt-1">
            <span
              className={`w-2 h-2 rounded-full transition-all ${
                active
                  ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]'
                  : 'bg-[#52525b]'
              }`}
            />
            <span className="text-[9px] font-mono font-bold tracking-tight text-[#a1a1aa]">
              {active ? '48-VECTOR SHIELD' : 'STANDBY'}
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};

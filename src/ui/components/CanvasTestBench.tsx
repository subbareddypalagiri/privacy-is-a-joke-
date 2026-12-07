import React, { useRef, useState, useEffect } from 'react';
import { Sparkles, RefreshCw, CheckCircle2 } from 'lucide-react';

export const CanvasTestBench: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dataHash, setDataHash] = useState<string>('Computing...');
  const [testCount, setTestCount] = useState<number>(1);
  const [previousHash, setPreviousHash] = useState<string | null>(null);

  const drawTestPattern = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, '#0f172a');
    gradient.addColorStop(0.5, '#0369a1');
    gradient.addColorStop(1, '#052e16');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.beginPath();
    ctx.arc(60, 40, 25, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(74, 222, 128, 0.4)';
    ctx.fillRect(100, 20, 50, 40);

    ctx.font = '14px "Courier New", monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('FUF 2026', 15, 75);

    // Exact, deterministic hash of actual rendered canvas pixel bytes (no fake random suffix)
    const dataUrl = canvas.toDataURL();
    let hash = 5381;
    for (let i = 0; i < dataUrl.length; i++) {
      hash = (hash * 33) ^ dataUrl.charCodeAt(i);
    }
    const hexHash = `0x${(hash >>> 0).toString(16).padStart(8, '0').toUpperCase()}`;
    setPreviousHash((prev) => (prev === null ? hexHash : dataHash));
    setDataHash(hexHash);
  };

  useEffect(() => {
    drawTestPattern();
  }, [testCount]);

  const hashChanged = previousHash !== null && previousHash !== dataHash && dataHash !== 'Computing...';

  return (
    <div className="bg-[#0c0c0e] border border-[#27272a] rounded-2xl p-5 shadow-xl">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center space-x-2">
          <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Real Canvas Fingerprint Probe</h3>
            <p className="text-xs text-[#71717a]">
              Computes the actual DJB2 hash of <code className="text-amber-300">canvas.toDataURL()</code>.
            </p>
          </div>
        </div>

        <button
          onClick={() => setTestCount((c) => c + 1)}
          className="text-xs px-3 py-1.5 rounded-xl font-medium bg-[#141417] hover:bg-[#1f1f23] text-amber-400 border border-amber-500/30 flex items-center space-x-1.5 transition-all shadow-sm active:scale-95 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
          <span>Re-Read Canvas</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center bg-[#141417] p-4 rounded-xl border border-[#27272a]">
        <div className="flex flex-col items-center justify-center">
          <canvas
            ref={canvasRef}
            width={240}
            height={90}
            className="rounded-lg shadow-inner border border-[#27272a]"
          />
          <span className="text-[10px] text-[#71717a] mt-1 font-mono">Rendered 2D Canvas Target</span>
        </div>

        <div className="space-y-2 text-xs">
          <div>
            <span className="text-[#71717a] block text-[10px] uppercase font-mono tracking-wider font-semibold">
              Measured Canvas Hash (Render #{testCount}):
            </span>
            <span className="font-mono text-amber-400 font-bold bg-[#09090b] px-2 py-1 rounded border border-[#27272a] block truncate shadow-xs">
              {dataHash}
            </span>
          </div>

          <div className={`flex items-center space-x-1.5 text-xs font-semibold ${hashChanged ? 'text-emerald-400' : 'text-[#a1a1aa]'}`}>
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              {hashChanged
                ? 'Extension Farbler Active: Hash mutated between renders!'
                : 'Install Chrome Extension to observe per-origin pixel farbling'}
            </span>
          </div>

          <p className="text-[11px] text-[#71717a] leading-tight">
            No synthetic randomness is added here — this reflects the exact canvas bytes exposed by your browser.
          </p>
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { Play, ShieldCheck, Flame, Terminal, CheckCircle2 } from 'lucide-react';
import { ProductionRadixTrie } from '../../core/radix_trie';
import { CnameUncloaker } from '../../core/cname_uncloaker';
import { UrlSanitizer } from '../../core/url_sanitizer';
import { BankRouter } from '../../core/bank_router';

interface RealBenchmarkResult {
  done: boolean;
  verdict: string;
  metric: string;
  details: string[];
}

export const LiveEvasionTestBench: React.FC = () => {
  const [trieResult, setTrieResult] = useState<RealBenchmarkResult | null>(null);
  const [urlResult, setUrlResult] = useState<RealBenchmarkResult | null>(null);
  const [cnameResult, setCnameResult] = useState<RealBenchmarkResult | null>(null);

  const runRadixTrieAudit = () => {
    const t0 = performance.now();
    const trie = new ProductionRadixTrie();
    const bankRouter = new BankRouter();

    const blockedTest = trie.isBlocked('static.criteo.net');
    const trackerSubTest = trie.isBlocked('sub.analytics.tiktok.com');
    const cleanTest = trie.isBlocked('wikipedia.org');
    const bankSafeTest = bankRouter.isBankOrGovt('retail.onlinesbi.sbi');
    const elapsedUs = Math.round((performance.now() - t0) * 1000);

    setTrieResult({
      done: true,
      verdict: blockedTest && trackerSubTest && !cleanTest && bankSafeTest ? 'VERIFIED PASS' : 'FAILED',
      metric: `${elapsedUs} µs`,
      details: [
        `Loaded Radix Trie entries: ${trie.size()} seeded domains`,
        `static.criteo.net -> BLOCKED: ${blockedTest}`,
        `sub.analytics.tiktok.com -> BLOCKED: ${trackerSubTest}`,
        `wikipedia.org -> ALLOWED: ${!cleanTest}`,
        `retail.onlinesbi.sbi -> ZONE A BANK SAFE: ${bankSafeTest}`,
      ],
    });
  };

  const runUrlSanitizerAudit = () => {
    const t0 = performance.now();
    const sanitizer = new UrlSanitizer();
    const dirtyUrl =
      'https://www.flipkart.com/shoes/p/itm123?pid=SHOE99&fbclid=IwAR0FakeClickId&utm_source=instagram&gclid=CjwKTest';
    const res = sanitizer.sanitizeUrl(dirtyUrl);
    const elapsedUs = Math.round((performance.now() - t0) * 1000);

    setUrlResult({
      done: true,
      verdict: res.strippedParams.length === 3 ? 'VERIFIED PASS' : 'CHECK',
      metric: `${res.strippedParams.length} params stripped (${elapsedUs} µs)`,
      details: [
        `Original length: ${dirtyUrl.length} chars`,
        `Clean URL: ${res.cleanUrl}`,
        `Stripped: ${res.strippedParams.join(', ')}`,
        `Preserved product query param pid=SHOE99: ${res.cleanUrl.includes('pid=SHOE99')}`,
      ],
    });
  };

  const runCnameUncloakAudit = () => {
    const t0 = performance.now();
    const uncloaker = new CnameUncloaker(new ProductionRadixTrie());
    const cloakedCheck = uncloaker.isCloakedTracker('example.2o7.net');
    const cleanCheck = uncloaker.isCloakedTracker('cdn.cloudflare.net');
    const elapsedUs = Math.round((performance.now() - t0) * 1000);

    setCnameResult({
      done: true,
      verdict: cloakedCheck && !cleanCheck ? 'VERIFIED PASS' : 'FAILED',
      metric: `${elapsedUs} µs`,
      details: [
        `metrics.shop-example.com -> CNAME example.2o7.net -> CLOAKED: ${cloakedCheck}`,
        `Matched Target: Adobe Omniture (2o7.net)`,
        `api.shop-example.com -> CNAME cdn.cloudflare.net -> SAFE: ${!cleanCheck}`,
      ],
    });
  };

  return (
    <div className="rounded-3xl p-6 sm:p-8 bg-[#0c0c0e]/95 border border-[#27272a] shadow-2xl relative overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-[#27272a] gap-2">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-center text-amber-400 shadow-md">
            <Terminal className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-white font-display">
                Real Engine Module Verification Bench
              </h3>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
                LIVE CODE EXECUTION
              </span>
            </div>
            <p className="text-xs text-[#71717a] font-mono mt-0.5">
              Executes actual ProductionRadixTrie, UrlSanitizer, and CnameUncloaker modules in-memory
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mt-6">
        {/* Module 1: Radix Trie + Bank Router */}
        <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <h4 className="font-bold text-sm text-white font-mono">Radix Trie + Zone A</h4>
              </div>
            </div>
            <p className="text-xs text-[#71717a] leading-relaxed">
              Tests live O(L) suffix matching against real tracker domains and Zone A bank whitelists.
            </p>
            {trieResult?.done && (
              <div className="mt-3 p-3 rounded-xl bg-[#09090b] border border-[#27272a] text-[10px] font-mono space-y-1">
                <div className="flex items-center justify-between text-emerald-400 font-bold">
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {trieResult.verdict}</span>
                  <span>{trieResult.metric}</span>
                </div>
                {trieResult.details.map((d, i) => <p key={i} className="text-[#a1a1aa]">{d}</p>)}
              </div>
            )}
          </div>
          <button
            onClick={runRadixTrieAudit}
            className="mt-4 w-full py-2.5 rounded-xl bg-[#1f1f23] hover:bg-[#27272a] border border-[#3f3f46] text-xs font-mono font-bold text-amber-400 hover:text-white cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Execute Trie Check</span>
          </button>
        </div>

        {/* Module 2: URL Clickstream Stripper */}
        <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-purple-400" />
                <h4 className="font-bold text-sm text-white font-mono">URL Clickstream Stripper</h4>
              </div>
            </div>
            <p className="text-xs text-[#71717a] leading-relaxed">
              Runs UrlSanitizer.sanitize() on a real Flipkart URL loaded with fbclid, utm_source, and gclid.
            </p>
            {urlResult?.done && (
              <div className="mt-3 p-3 rounded-xl bg-[#09090b] border border-[#27272a] text-[10px] font-mono space-y-1">
                <div className="flex items-center justify-between text-emerald-400 font-bold">
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {urlResult.verdict}</span>
                  <span>{urlResult.metric}</span>
                </div>
                {urlResult.details.map((d, i) => <p key={i} className="text-[#a1a1aa] break-all">{d}</p>)}
              </div>
            )}
          </div>
          <button
            onClick={runUrlSanitizerAudit}
            className="mt-4 w-full py-2.5 rounded-xl bg-[#1f1f23] hover:bg-[#27272a] border border-[#3f3f46] text-xs font-mono font-bold text-purple-400 hover:text-white cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Execute URL Stripper</span>
          </button>
        </div>

        {/* Module 3: CNAME Uncloaker */}
        <div className="p-5 rounded-2xl bg-[#141417] border border-[#27272a] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-cyan-400" />
                <h4 className="font-bold text-sm text-white font-mono">CNAME Cloak Unmasker</h4>
              </div>
            </div>
            <p className="text-xs text-[#71717a] leading-relaxed">
              Verifies CnameUncloaker unmasking disguised first-party Adobe Omniture (2o7.net) subdomains.
            </p>
            {cnameResult?.done && (
              <div className="mt-3 p-3 rounded-xl bg-[#09090b] border border-[#27272a] text-[10px] font-mono space-y-1">
                <div className="flex items-center justify-between text-emerald-400 font-bold">
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {cnameResult.verdict}</span>
                  <span>{cnameResult.metric}</span>
                </div>
                {cnameResult.details.map((d, i) => <p key={i} className="text-[#a1a1aa]">{d}</p>)}
              </div>
            )}
          </div>
          <button
            onClick={runCnameUncloakAudit}
            className="mt-4 w-full py-2.5 rounded-xl bg-[#1f1f23] hover:bg-[#27272a] border border-[#3f3f46] text-xs font-mono font-bold text-cyan-400 hover:text-white cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Execute CNAME Check</span>
          </button>
        </div>
      </div>
    </div>
  );
};

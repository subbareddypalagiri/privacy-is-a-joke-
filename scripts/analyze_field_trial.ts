/**
 * FUF 48-Hour Live Field Trial Analyzer
 * Reads anonymized field_trial.jsonl recorded by the desktop daemon or exported from Android
 * and outputs IEEE-paper-ready Markdown summary tables (P50/P95/P99 latency, suppression %,
 * Zone-A pass count, category breakdown).
 *
 * Usage: npx tsx scripts/analyze_field_trial.ts [path/to/field_trial.jsonl]
 */

import fs from 'fs';
import path from 'path';

interface TrialRow {
  ts: number;
  zone: string;
  action: string;
  latencyMs: number;
  category?: string;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

const inputPath = process.argv[2] || path.join(process.env.FUF_DATA_DIR || process.cwd(), 'field_trial.jsonl');
if (!fs.existsSync(inputPath)) {
  console.error(`No field trial log found at: ${inputPath}`);
  console.error('Run the FUF daemon during your 48-hour test first, or pass a JSONL file path.');
  process.exit(1);
}

const lines = fs.readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
const rows: TrialRow[] = [];
for (const line of lines) {
  try {
    const parsed = JSON.parse(line);
    if (typeof parsed.ts === 'number' && typeof parsed.latencyMs === 'number') {
      rows.push(parsed);
    }
  } catch {
    // Skip malformed lines
  }
}

if (rows.length === 0) {
  console.error('No valid records found in log.');
  process.exit(1);
}

const startTs = Math.min(...rows.map((r) => r.ts));
const endTs = Math.max(...rows.map((r) => r.ts));
const durationHrs = Math.max(0.01, (endTs - startTs) / 3600000);

const total = rows.length;
const blocked = rows.filter((r) => r.zone === 'ZONE_SINKHOLE' || String(r.action).includes('BLOCKED')).length;
const bankSafe = rows.filter((r) => r.zone === 'ZONE_A_FINANCIAL').length;
const cached = rows.filter((r) => r.action === 'FORWARDED_CACHE_HIT').length;
const doh = rows.filter((r) => r.action === 'FORWARDED_DOH').length;

const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
const blockedLatencies = rows.filter((r) => r.zone === 'ZONE_SINKHOLE').map((r) => r.latencyMs).sort((a, b) => a - b);

const categories: Record<string, number> = {};
for (const r of rows) {
  if (r.zone === 'ZONE_SINKHOLE') {
    const key = r.category || 'general';
    categories[key] = (categories[key] || 0) + 1;
  }
}

console.log('## FUF-404 Field Trial Summary (Reproducible Output)');
console.log(`- Source: ${inputPath}`);
console.log(`- Records: ${total.toLocaleString()} | Span: ${durationHrs.toFixed(2)} hours`);
console.log(`- Blocked (Zone S): ${blocked.toLocaleString()} (${((blocked / total) * 100).toFixed(2)}%)`);
console.log(`- Zone-A Bank/UPI Safe: ${bankSafe.toLocaleString()}`);
console.log(`- Cache Hits: ${cached.toLocaleString()} | DoH Forwarded: ${doh.toLocaleString()}`);
console.log('');
console.log('| Latency Metric | P50 (ms) | P95 (ms) | P99 (ms) |');
console.log('| :--- | ---: | ---: | ---: |');
console.log(`| All Queries | ${percentile(latencies, 50).toFixed(2)} | ${percentile(latencies, 95).toFixed(2)} | ${percentile(latencies, 99).toFixed(2)} |`);
console.log(`| Blocked Sinkholes | ${percentile(blockedLatencies, 50).toFixed(2)} | ${percentile(blockedLatencies, 95).toFixed(2)} | ${percentile(blockedLatencies, 99).toFixed(2)} |`);
console.log('');
console.log('| Blocked Category | Count |');
console.log('| :--- | ---: |');
for (const [k, v] of Object.entries(categories).sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`| ${k} | ${v} |`);
}

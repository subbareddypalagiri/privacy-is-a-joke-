/**
 * FUF On-Device Lightweight Traffic Metadata Classifier
 * Inspired by Alorainy (IEEE Access 2025) blackhole DNS features + lexical entropy.
 * Pure deterministic TypeScript inference (< 0.01 ms per query, zero cloud upload).
 */

export interface TrafficMetadataSample {
  domain: string;
  interArrivalMs?: number[];
  recentSinkholeRatio?: number;
  queriesPerMinute?: number;
}

export interface TrafficFeatureVector {
  primaryLabelLen: number;
  shannonEntropy: number;
  consonantVowelRatio: number;
  digitRatio: number;
  maxConsonantRun: number;
  subdomainDepth: number;
  jitterCv: number;
  sinkholeRatio: number;
  burstRateNorm: number;
}

export interface TrafficMlVerdict {
  domain: string;
  riskProbability: number;
  label: 'MALICIOUS_OR_TRACKER' | 'SUSPICIOUS' | 'BENIGN';
  threshold: number;
  features: TrafficFeatureVector;
  topSignals: string[];
}

const WEIGHTS = {
  bias: -5.4,
  primaryLabelLen: 0.14,
  shannonEntropy: 1.05,
  consonantVowelRatio: 0.36,
  digitRatio: 3.2,
  maxConsonantRun: 0.42,
  subdomainDepth: 0.35,
  lowJitterBeacon: 2.1,
  sinkholeRatio: 1.85,
  burstRateNorm: 0.9,
};

function computeShannon(text: string): number {
  if (!text) return 0;
  const counts: Record<string, number> = {};
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    counts[ch] = (counts[ch] || 0) + 1;
  }
  let h = 0;
  const len = text.length;
  for (const c of Object.values(counts)) {
    const p = c / len;
    h -= p * Math.log2(p);
  }
  return Math.round(h * 1000) / 1000;
}

function sigmoid(z: number): number {
  if (z > 20) return 1;
  if (z < -20) return 0;
  return 1 / (1 + Math.exp(-z));
}

export class OnDeviceTrafficMlClassifier {
  public readonly threshold: number;

  constructor(threshold: number = 0.65) {
    this.threshold = threshold;
  }

  public extractFeatures(sample: TrafficMetadataSample): TrafficFeatureVector {
    const clean = (sample.domain || '').toLowerCase().trim().replace(/\.$/, '');
    const parts = clean.split('.').filter(Boolean);
    const primary = parts.length >= 2 ? parts[parts.length - 2] : parts[0] || '';
    const letters = primary.replace(/[^a-z]/g, '');
    const vowels = (letters.match(/[aeiou]/g) || []).length;
    const consonants = Math.max(0, letters.length - vowels);
    const digits = (primary.match(/[0-9]/g) || []).length;

    let maxRun = 0;
    let curRun = 0;
    for (let i = 0; i < primary.length; i++) {
      if (/[bcdfghjklmnpqrstvwxyz]/.test(primary[i])) {
        curRun++;
        if (curRun > maxRun) maxRun = curRun;
      } else {
        curRun = 0;
      }
    }

    let jitterCv = 1.0;
    const intervals = sample.interArrivalMs;
    if (intervals && intervals.length >= 4) {
      const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      if (mean > 0) {
        const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
        jitterCv = Math.sqrt(variance) / mean;
      }
    }

    return {
      primaryLabelLen: primary.length,
      shannonEntropy: computeShannon(primary),
      consonantVowelRatio: vowels > 0 ? Math.round((consonants / vowels) * 100) / 100 : consonants,
      digitRatio: primary.length > 0 ? Math.round((digits / primary.length) * 1000) / 1000 : 0,
      maxConsonantRun: maxRun,
      subdomainDepth: Math.max(0, parts.length - 2),
      jitterCv: Math.round(jitterCv * 1000) / 1000,
      sinkholeRatio: Math.max(0, Math.min(1, sample.recentSinkholeRatio ?? 0)),
      burstRateNorm: Math.max(0, Math.min(1, (sample.queriesPerMinute ?? 0) / 60)),
    };
  }

  public classify(sample: TrafficMetadataSample): TrafficMlVerdict {
    const f = this.extractFeatures(sample);
    const isBeacon = f.jitterCv < 0.08 ? 1 : 0;

    const logit =
      WEIGHTS.bias +
      WEIGHTS.primaryLabelLen * Math.min(f.primaryLabelLen, 28) * 0.4 +
      WEIGHTS.shannonEntropy * f.shannonEntropy +
      WEIGHTS.consonantVowelRatio * Math.min(f.consonantVowelRatio, 8) +
      WEIGHTS.digitRatio * f.digitRatio +
      WEIGHTS.maxConsonantRun * Math.min(f.maxConsonantRun, 8) +
      WEIGHTS.subdomainDepth * Math.min(f.subdomainDepth, 4) +
      WEIGHTS.lowJitterBeacon * isBeacon +
      WEIGHTS.sinkholeRatio * f.sinkholeRatio +
      WEIGHTS.burstRateNorm * f.burstRateNorm;

    const probability = Math.round(sigmoid(logit) * 1000) / 1000;
    const topSignals: string[] = [];
    if (f.shannonEntropy >= 3.35) topSignals.push(`high_entropy(${f.shannonEntropy})`);
    if (f.consonantVowelRatio >= 3.0) topSignals.push(`cv_ratio(${f.consonantVowelRatio})`);
    if (f.digitRatio >= 0.2) topSignals.push(`digits(${Math.round(f.digitRatio * 100)}%)`);
    if (f.maxConsonantRun >= 4) topSignals.push(`cons_run(${f.maxConsonantRun})`);
    if (isBeacon) topSignals.push(`periodic_beacon(cv=${f.jitterCv})`);
    if (f.sinkholeRatio >= 0.4) topSignals.push(`blackhole_ratio(${Math.round(f.sinkholeRatio * 100)}%)`);

    const label: TrafficMlVerdict['label'] =
      probability >= this.threshold ? 'MALICIOUS_OR_TRACKER' : probability >= 0.42 ? 'SUSPICIOUS' : 'BENIGN';

    return {
      domain: sample.domain,
      riskProbability: probability,
      label,
      threshold: this.threshold,
      features: f,
      topSignals,
    };
  }
}

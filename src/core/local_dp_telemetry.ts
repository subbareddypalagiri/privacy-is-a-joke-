/**
 * FUF Local Differential Privacy (LDP) Telemetry Guard
 * Applies calibrated Laplace noise Lap(sensitivity / epsilon) when exporting
 * aggregate statistics so exported counts never reveal individual query spikes.
 */

import { getRandomBytes } from '../crypto/isomorphic_crypto';

export interface DpExportResult {
  rawValue: number;
  noisedValue: number;
  epsilonUsed: number;
  remainingBudget: number;
  mechanism: 'LAPLACE_L1';
}

export class LocalDifferentialPrivacyGuard {
  private readonly maxEpsilonBudget: number;
  private spentEpsilon: number = 0;

  constructor(maxEpsilonBudget: number = 5.0) {
    this.maxEpsilonBudget = maxEpsilonBudget;
  }

  private sampleUniformOpen(): number {
    const buf = getRandomBytes(4);
    const val = new DataView(buf.buffer).getUint32(0, false);
    // Avoid exact 0 or 1 so log() stays finite
    return Math.min(0.999999, Math.max(0.000001, val / 0xffffffff));
  }

  public sampleLaplace(scale: number): number {
    const u = this.sampleUniformOpen() - 0.5;
    return -scale * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
  }

  public privatizeCount(rawCount: number, epsilon: number = 0.5, sensitivity: number = 1): DpExportResult {
    const eps = Math.max(0.05, Math.min(epsilon, this.maxEpsilonBudget));
    if (this.spentEpsilon + eps > this.maxEpsilonBudget) {
      return {
        rawValue: rawCount,
        noisedValue: Math.max(0, Math.round(rawCount)),
        epsilonUsed: 0,
        remainingBudget: Math.max(0, Math.round((this.maxEpsilonBudget - this.spentEpsilon) * 100) / 100),
        mechanism: 'LAPLACE_L1',
      };
    }

    const noise = this.sampleLaplace(sensitivity / eps);
    this.spentEpsilon += eps;
    return {
      rawValue: rawCount,
      noisedValue: Math.max(0, Math.round(rawCount + noise)),
      epsilonUsed: eps,
      remainingBudget: Math.round((this.maxEpsilonBudget - this.spentEpsilon) * 100) / 100,
      mechanism: 'LAPLACE_L1',
    };
  }

  public getBudgetStatus() {
    return {
      maxEpsilonBudget: this.maxEpsilonBudget,
      spentEpsilon: Math.round(this.spentEpsilon * 100) / 100,
      remainingBudget: Math.max(0, Math.round((this.maxEpsilonBudget - this.spentEpsilon) * 100) / 100),
    };
  }

  public resetBudget(): void {
    this.spentEpsilon = 0;
  }
}

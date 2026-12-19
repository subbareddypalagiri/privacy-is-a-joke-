/**
 * FUF 48-Hour Field Trial Telemetry Logger
 * Appends privacy-preserving JSONL query event summaries to FUF_DATA_DIR/field_trial.jsonl
 * for reproducible real-device latency percentiles and IEEE journal evaluation.
 */

import fs from 'fs';
import path from 'path';

export interface FieldTrialRecord {
  ts: number;
  zone: string;
  action: string;
  latencyMs: number;
  category?: string;
}

export class FieldTrialLogger {
  private readonly logPath: string;
  private enabled: boolean;

  constructor(dataDir: string = process.env.FUF_DATA_DIR || process.cwd(), enabled: boolean = process.env.FUF_FIELD_TRIAL_LOG !== '0') {
    this.logPath = path.join(dataDir, 'field_trial.jsonl');
    this.enabled = enabled;
  }

  public getFilePath(): string {
    return this.logPath;
  }

  public setEnabled(flag: boolean): void {
    this.enabled = flag;
  }

  public record(entry: FieldTrialRecord): void {
    if (!this.enabled) return;
    try {
      const line = JSON.stringify({
        ts: entry.ts,
        zone: entry.zone,
        action: entry.action,
        latencyMs: Math.round(entry.latencyMs * 100) / 100,
        category: entry.category || 'general',
      }) + '\n';
      fs.appendFile(this.logPath, line, 'utf8', () => {});
    } catch {
      // Non-fatal on read-only file systems
    }
  }
}

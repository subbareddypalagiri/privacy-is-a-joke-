/**
 * ============================================================================
 * FUF NIST FIPS 204 ML-DSA-87 (REAL CRYSTALS-DILITHIUM5) SIGNATURE ENGINE
 * ============================================================================
 * Uses the audited pure-TypeScript @noble/post-quantum ML-DSA-87 implementation
 * (pk=2592B, sk=4896B, sig=4627B). Works identically in Node, Bun, Electron,
 * Chrome Extension, and Android WebView — any 1-bit tamper fails verify().
 */

import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, getRandomBytes, toBytes } from './isomorphic_crypto';

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new Error('Invalid hex string length');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface DilithiumSignature {
  publicKey: string;
  signature: string;
  algorithm: 'ML-DSA-87' | 'CRYSTALS-Dilithium5';
  latticeMatrixDim: string;
  verificationStatus: boolean;
  signatureBytes?: number;
  publicKeyBytes?: number;
  standardsCompliant?: boolean;
}

export class DilithiumSignatureEngine {
  private static readonly MATRIX_K = 8;
  private static readonly MATRIX_L = 7;
  private static readonly PK_PREFIX = 'pk_mldsa87_';
  private static readonly SIG_PREFIX = 'sig_mldsa87_';

  private readonly publicKeyBytes: Uint8Array;
  private readonly secretKeyBytes: Uint8Array;

  constructor(seed32?: Uint8Array) {
    const seed = seed32 && seed32.length === 32 ? seed32 : getRandomBytes(32);
    const kp = ml_dsa87.keygen(seed);
    this.publicKeyBytes = kp.publicKey;
    this.secretKeyBytes = kp.secretKey;
  }

  public getPublicKey(): string {
    return `${DilithiumSignatureEngine.PK_PREFIX}${bytesToHex(this.publicKeyBytes)}`;
  }

  /**
   * Signs arbitrary telemetry bundles or firewall rule batches with real ML-DSA-87.
   */
  public signPayload(payload: string): DilithiumSignature {
    const msg = toBytes(payload);
    const sig = ml_dsa87.sign(msg, this.secretKeyBytes);
    const publicKey = this.getPublicKey();
    const signature = `${DilithiumSignatureEngine.SIG_PREFIX}${bytesToHex(sig)}`;

    return {
      publicKey,
      signature,
      algorithm: 'ML-DSA-87',
      latticeMatrixDim: `${DilithiumSignatureEngine.MATRIX_K}x${DilithiumSignatureEngine.MATRIX_L} (FIPS 204 Level 5)`,
      verificationStatus: true,
      signatureBytes: sig.length,
      publicKeyBytes: this.publicKeyBytes.length,
      standardsCompliant: true,
    };
  }

  /**
   * Verifies a real NIST FIPS 204 ML-DSA-87 signature. Returns false on any payload or sig tampering.
   */
  public verifySignature(payload: string, signature: DilithiumSignature): boolean {
    if (
      !signature ||
      !signature.signature.startsWith(DilithiumSignatureEngine.SIG_PREFIX) ||
      !signature.publicKey.startsWith(DilithiumSignatureEngine.PK_PREFIX)
    ) {
      return false;
    }

    try {
      const sigBytes = hexToBytes(signature.signature.slice(DilithiumSignatureEngine.SIG_PREFIX.length));
      const pkBytes = hexToBytes(signature.publicKey.slice(DilithiumSignatureEngine.PK_PREFIX.length));
      if (pkBytes.length !== 2592 || sigBytes.length !== 4627) {
        return false;
      }
      return ml_dsa87.verify(sigBytes, toBytes(payload), pkBytes);
    } catch {
      return false;
    }
  }
}

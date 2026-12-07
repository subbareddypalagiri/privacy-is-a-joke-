/**
 * ============================================================================
 * FUF ISOMORPHIC CRYPTOGRAPHIC PRIMITIVES (BROWSER + NODE + BUN)
 * ============================================================================
 * Zero-Node-dependency synchronous CSPRNG and FIPS 180-4 / FIPS 202 digest
 * primitives so security engines run identically in browsers, Capacitor WebView,
 * Chrome Extensions, Node.js, and Bun without externalizing `crypto` or `Buffer`.
 */

const MASK64 = 0xffffffffffffffffn;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const KECCAK_RC: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const KECCAK_PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

const KECCAK_ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
  27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const textEncoder = new TextEncoder();

export function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === 'string' ? textEncoder.encode(input) : input;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Cryptographically strong random byte generator via WebCrypto / globalThis.crypto.
 * Chunks requests to respect WebCrypto's 65,536-byte per-call quota.
 */
export function getRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('Cryptographic PRNG (globalThis.crypto.getRandomValues) is unavailable.');
  }
  for (let offset = 0; offset < length; offset += 65536) {
    const chunkLen = Math.min(65536, length - offset);
    webCrypto.getRandomValues(out.subarray(offset, offset + chunkLen));
  }
  return out;
}

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function rotl64(x: bigint, n: number): bigint {
  return n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK64;
}

/**
 * Synchronous FIPS 180-4 SHA-256 digest.
 */
export function sha256(input: Uint8Array | string): Uint8Array {
  const msg = toBytes(input);
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const digest = new Uint8Array(32);
  const outView = new DataView(digest.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return digest;
}

function keccakF1600(state: bigint[]): void {
  const bc = new Array<bigint>(5);

  for (let round = 0; round < 24; round++) {
    // Theta
    for (let x = 0; x < 5; x++) {
      bc[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
    }
    for (let x = 0; x < 5; x++) {
      const t = bc[(x + 4) % 5] ^ rotl64(bc[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) {
        state[y + x] ^= t;
      }
    }

    // Rho & Pi
    let t = state[1];
    for (let i = 0; i < 24; i++) {
      const j = KECCAK_PILN[i];
      bc[0] = state[j];
      state[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }

    // Chi
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) bc[x] = state[y + x];
      for (let x = 0; x < 5; x++) {
        state[y + x] ^= (~bc[(x + 1) % 5] & MASK64) & bc[(x + 2) % 5];
      }
    }

    // Iota
    state[0] ^= KECCAK_RC[round];
  }
}

function sha3Sponge(input: Uint8Array | string, rateBytes: number, outputBytes: number): Uint8Array {
  const msg = toBytes(input);
  const state = new Array<bigint>(25).fill(0n);
  const rateLanes = rateBytes >> 3;

  const absorbBlock = (block: Uint8Array, blockOffset: number): void => {
    const view = new DataView(block.buffer, block.byteOffset + blockOffset, rateBytes);
    for (let i = 0; i < rateLanes; i++) {
      state[i] ^= view.getBigUint64(i * 8, true);
    }
    keccakF1600(state);
  };

  let offset = 0;
  while (offset + rateBytes <= msg.length) {
    absorbBlock(msg, offset);
    offset += rateBytes;
  }

  const finalBlock = new Uint8Array(rateBytes);
  const rem = msg.length - offset;
  if (rem > 0) {
    finalBlock.set(msg.subarray(offset));
  }
  // FIPS 202 domain separation suffix (0x06) + pad10*1
  finalBlock[rem] ^= 0x06;
  finalBlock[rateBytes - 1] ^= 0x80;
  absorbBlock(finalBlock, 0);

  const out = new Uint8Array(outputBytes);
  let outOffset = 0;
  while (outOffset < outputBytes) {
    const blockBytes = new Uint8Array(rateBytes);
    const blockView = new DataView(blockBytes.buffer);
    for (let i = 0; i < rateLanes; i++) {
      blockView.setBigUint64(i * 8, state[i], true);
    }
    const copyLen = Math.min(rateBytes, outputBytes - outOffset);
    out.set(blockBytes.subarray(0, copyLen), outOffset);
    outOffset += copyLen;
    if (outOffset < outputBytes) {
      keccakF1600(state);
    }
  }

  return out;
}

/**
 * Synchronous FIPS 202 SHA3-256 digest (rate = 136 bytes / 1088 bits).
 */
export function sha3_256(input: Uint8Array | string): Uint8Array {
  return sha3Sponge(input, 136, 32);
}

/**
 * Synchronous FIPS 202 SHA3-512 digest (rate = 72 bytes / 576 bits).
 */
export function sha3_512(input: Uint8Array | string): Uint8Array {
  return sha3Sponge(input, 72, 64);
}

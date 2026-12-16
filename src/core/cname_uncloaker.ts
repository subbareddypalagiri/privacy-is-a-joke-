/**
 * FUF CNAME Uncloaking Engine
 * Detects and unmasks third-party trackers disguised as first-party subdomains (CNAME Cloaking).
 * Recursively inspects DNS alias chains to block hidden Criteo, Adobe, and Keywee beacons.
 */

import { ProductionRadixTrie } from './radix_trie';

export const KNOWN_CNAME_TRACKER_TARGETS = new Set([
  'criteo.net',
  'criteo.com',
  'omtrdc.net',      // Adobe Experience Cloud Tracking
  '2o7.net',         // Adobe Omniture
  'adobedtm.com',
  'demdex.net',
  'sc.omtrdc.net',
  'wt-eu02.net',     // Webtrekk
  'wl.spotify.com',
  'branch.io',       // Mobile deep link & attribution tracker
  'app.link',
  'appsflyer.com',
  'adjust.com',
  'singular.net',
  'keywee.co',
  'wizaly.com',      // Multi-touch attribution tracker
  'eulerian.net',
  'affex.org',
  'act-on.com',
  'pardot.com',
  'marketo.com',
  'bouncex.net',
  'lytics.io',
  'dotomi.com'
]);

/**
 * Decodes an RFC 1035 domain name from a DNS wire packet, supporting compression pointers (0xC0).
 */
export function readDnsWireName(
  packet: Buffer,
  startOffset: number
): { name: string; nextOffset: number } | null {
  if (!packet || startOffset < 0 || startOffset >= packet.length) {
    return null;
  }

  let offset = startOffset;
  const labels: string[] = [];
  let nextOffset = -1;
  let jumps = 0;
  const visitedPointers = new Set<number>();

  while (offset < packet.length && jumps < 16) {
    const len = packet[offset];
    if (len === 0) {
      offset += 1;
      break;
    }

    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= packet.length) return null;
      const pointer = ((len & 0x3f) << 8) | packet[offset + 1];
      if (pointer >= packet.length || visitedPointers.has(pointer)) {
        return null;
      }
      visitedPointers.add(pointer);
      if (nextOffset === -1) {
        nextOffset = offset + 2;
      }
      offset = pointer;
      jumps += 1;
      continue;
    }

    if (len > 63 || offset + 1 + len > packet.length) {
      return null;
    }
    offset += 1;
    labels.push(packet.subarray(offset, offset + len).toString('ascii'));
    offset += len;
  }

  if (jumps >= 16) {
    return null;
  }

  return {
    name: labels.join('.').toLowerCase(),
    nextOffset: nextOffset !== -1 ? nextOffset : offset
  };
}

/**
 * Extracts all canonical CNAME (QTYPE=5) targets from an upstream DNS response packet's Answer section.
 */
export function extractCnameTargetsFromWire(packet: Buffer): string[] {
  const cnames: string[] = [];
  if (!packet || packet.length < 12) return cnames;

  const qdCount = packet.readUInt16BE(4);
  const anCount = packet.readUInt16BE(6);
  if (anCount === 0) return cnames;

  let offset = 12;
  for (let i = 0; i < qdCount; i++) {
    const qRead = readDnsWireName(packet, offset);
    if (!qRead || qRead.nextOffset + 4 > packet.length) {
      return cnames;
    }
    offset = qRead.nextOffset + 4;
  }

  for (let i = 0; i < anCount && offset < packet.length; i++) {
    const rrName = readDnsWireName(packet, offset);
    if (!rrName || rrName.nextOffset + 10 > packet.length) {
      break;
    }
    offset = rrName.nextOffset;
    const rrType = packet.readUInt16BE(offset);
    const rdLength = packet.readUInt16BE(offset + 8);
    const rdataStart = offset + 10;
    const rdataEnd = rdataStart + rdLength;
    if (rdataEnd > packet.length) {
      break;
    }
    if (rrType === 5) {
      const target = readDnsWireName(packet, rdataStart);
      if (target && target.name) {
        cnames.push(target.name);
      }
    }
    offset = rdataEnd;
  }

  return cnames;
}

export class CnameUncloaker {
  private trie: ProductionRadixTrie;

  constructor(trie: ProductionRadixTrie) {
    this.trie = trie;
  }

  public isCloakedTracker(canonicalName: string): boolean {
    const cname = canonicalName.toLowerCase().trim();
    if (this.trie.isBlocked(cname)) return true;
    for (const target of KNOWN_CNAME_TRACKER_TARGETS) {
      if (cname === target || cname.endsWith('.' + target)) {
        return true;
      }
    }
    return false;
  }
}

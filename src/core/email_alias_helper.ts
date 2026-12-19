/**
 * FUF Per-Site Masked Email Alias Helper (Zero External Servers)
 * Mitigates first-party server-to-server account-identity linkage when users
 * otherwise reuse the exact same email address across shopping and social apps.
 */

import { bytesToHex, sha3_256, toBytes } from '../crypto/isomorphic_crypto';

export function generatePerSiteEmailAlias(baseEmail: string, siteDomain: string, salt: string = 'fuf-alias-v1'): string {
  const cleanEmail = (baseEmail || '').trim().toLowerCase();
  const atIdx = cleanEmail.indexOf('@');
  if (atIdx <= 0 || atIdx === cleanEmail.length - 1) {
    throw new Error('Enter a valid base email address such as name@gmail.com');
  }
  const local = cleanEmail.slice(0, atIdx).split('+')[0].replace(/[^a-z0-9._-]/g, '');
  const mailDomain = cleanEmail.slice(atIdx + 1);
  const cleanSite = (siteDomain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/^www\./, '');
  if (!cleanSite || !cleanSite.includes('.')) {
    throw new Error('Enter a valid site domain such as flipkart.com');
  }

  const label = cleanSite.split('.')[0].replace(/[^a-z0-9]/g, '').slice(0, 10) || 'site';
  const digest = bytesToHex(sha3_256(toBytes(`${salt}|${cleanEmail}|${cleanSite}`))).slice(0, 6);
  return `${local}+fuf-${label}-${digest}@${mailDomain}`;
}

/**
 * FUF Local Control API Server (Hardened)
 * - Control routes (/api/stats, /api/toggle, /api/rules/*, /api/report/*, /api/filter/*, /api/probe, /api/ml/*)
 *   are restricted strictly to loopback callers (127.0.0.1 / ::1) with allowlisted Origin CORS headers.
 * - Mutating POST routes enforce constant-time X-FUF-Token verification whenever FUF_API_TOKEN is set.
 * - LAN-safe routes (/dns-query, /api/mobile/lan-status, /api/mobile/profile.mobileconfig, /api/mobile/android)
 *   remain reachable for paired mobile phones on the local network.
 */

import crypto from 'crypto';
import http from 'http';
import os from 'os';
import { exec } from 'child_process';
import { MobileProfileGenerator } from '../core/mobile_profile_generator';
import { QuantumArmorEngine } from '../crypto/quantum_armor';
import { ZkAnonymityEngine } from '../crypto/zk_anonymity';

function syncWindowsSystemDns(enable: boolean): Promise<void> {
  if (process.platform !== 'win32' || process.env.FUF_MANAGE_SYSTEM_DNS !== '1') {
    return Promise.resolve();
  }
  const psScript = enable
    ? `$adapters = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | Select-Object -ExpandProperty Name; foreach ($a in $adapters) { netsh interface ip set dns name="$a" static 127.0.0.1 | Out-Null; netsh interface ip add dns name="$a" 1.1.1.1 index=2 | Out-Null; netsh interface ipv6 set dns name="$a" static ::1 | Out-Null }; ipconfig /flushdns | Out-Null`
    : `$adapters = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | Select-Object -ExpandProperty Name; foreach ($a in $adapters) { netsh interface ip set dns name="$a" source=dhcp | Out-Null; netsh interface ipv6 set dns name="$a" source=dhcp | Out-Null }; ipconfig /flushdns | Out-Null`;

  return new Promise((resolve) => {
    exec(`powershell -NoProfile -Command "${psScript.replace(/"/g, '\\"')}"`, { timeout: 5000 }, () => resolve());
  });
}

function getLocalLanIp(): string {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return '127.0.0.1';
}

function isLoopbackRemote(req: http.IncomingMessage): boolean {
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function isAllowedControlOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  if (origin === 'null' || origin.startsWith('file://')) return origin;
  try {
    const parsed = new URL(origin);
    if (
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function hasValidApiToken(req: http.IncomingMessage): boolean {
  const expected = process.env.FUF_API_TOKEN || '';
  if (!expected) return true; // Backward-compatible for local CLI/test runs (still loopback-only)
  const suppliedHeader = req.headers['x-fuf-token'];
  const supplied = Array.isArray(suppliedHeader) ? suppliedHeader[0] : suppliedHeader || '';
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

const quantumEngine = new QuantumArmorEngine();
const zkEngine = new ZkAnonymityEngine([
  'criteo.com',
  'facebook.com',
  'doubleclick.net',
  'appsflyer.com',
  'branch.io',
  'adjust.com'
]);

const LAN_ALLOWED_PATHS = new Set([
  '/dns-query',
  '/api/mobile/lan-status',
  '/api/mobile/profile.mobileconfig',
  '/api/mobile/android',
]);

const TOKEN_PROTECTED_MUTATIONS = new Set([
  '/api/toggle',
  '/api/filter/sync',
  '/api/rules/add',
  '/api/rules/remove',
]);

export function startControlApi(engine: any, port: number = 5354): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const isLanRoute = LAN_ALLOWED_PATHS.has(url.pathname);
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

    if (isLanRoute) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    } else {
      const allowedOrigin = isAllowedControlOrigin(originHeader);
      if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-FUF-Token');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Security Gate 1: Reject non-loopback LAN callers on all control/admin routes
    if (!isLanRoute && !isLoopbackRemote(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden: control API accepts loopback callers only.' }));
      return;
    }

    // Security Gate 2: Require per-session X-FUF-Token on mutating endpoints when configured
    if (TOKEN_PROTECTED_MUTATIONS.has(url.pathname) && req.method === 'POST' && !hasValidApiToken(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: missing or invalid X-FUF-Token.' }));
      return;
    }

    // RFC 8484 DNS-over-HTTPS (DoH) Wire-Format Handler for Mobile Devices
    if (url.pathname === '/dns-query') {
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', async () => {
          try {
            const queryBuf = Buffer.concat(chunks);
            const responseBuf = await engine.resolveWireQuery(queryBuf);
            res.writeHead(200, {
              'Content-Type': 'application/dns-message',
              'Cache-Control': 'max-age=300',
            });
            res.end(responseBuf);
          } catch {
            res.writeHead(500);
            res.end('DNS Resolution Error');
          }
        });
        return;
      } else if (req.method === 'GET') {
        const dnsParam = url.searchParams.get('dns');
        if (dnsParam) {
          try {
            const queryBuf = Buffer.from(dnsParam, 'base64url');
            const responseBuf = await engine.resolveWireQuery(queryBuf);
            res.writeHead(200, {
              'Content-Type': 'application/dns-message',
              'Cache-Control': 'max-age=300',
            });
            res.end(responseBuf);
          } catch {
            res.writeHead(400);
            res.end('Invalid Base64url DNS Query');
          }
          return;
        }
      }
    }

    if (url.pathname === '/api/stats' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(engine.stats));
      return;
    }

    if (url.pathname === '/api/mobile/lan-status' && req.method === 'GET') {
      const lanIp = getLocalLanIp();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          lanIp,
          dnsPort: 53,
          apiPort: port,
          dohUrl: `http://${lanIp}:${port}/dns-query`,
          appleProfileUrl: `http://${lanIp}:${port}/api/mobile/profile.mobileconfig`,
          wifiInstructions: {
            android: `Settings -> Wi-Fi -> Advanced -> IP Settings: Static -> DNS 1: ${lanIp}`,
            ios: `Settings -> Wi-Fi -> (i) icon -> Configure DNS -> Manual -> Add Server: ${lanIp}`
          }
        })
      );
      return;
    }

    if (url.pathname === '/api/mobile/profile.mobileconfig' && req.method === 'GET') {
      const mobileGen = new MobileProfileGenerator();
      const lanIp = getLocalLanIp();
      const host = req.headers.host || `${lanIp}:${port}`;
      const serverUrl = `https://${host.split(':')[0]}/dns-query`;
      const profile = mobileGen.generateAppleProfile(serverUrl);
      res.writeHead(200, {
        'Content-Type': 'application/x-apple-aspen-config',
        'Content-Disposition': 'attachment; filename="FUF.mobileconfig"',
      });
      res.end(profile);
      return;
    }

    if (url.pathname === '/api/mobile/android' && req.method === 'GET') {
      const mobileGen = new MobileProfileGenerator();
      const config = mobileGen.generateAndroidPrivateDnsConfig();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(config));
      return;
    }

    if (url.pathname === '/api/filter/stats' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(engine.dynamicFilter ? engine.dynamicFilter.getStats() : {}));
      return;
    }

    if (url.pathname === '/api/rules' && req.method === 'GET') {
      const rules = typeof engine.getCustomRules === 'function'
        ? engine.getCustomRules()
        : { blocked: [], allowed: [] };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rules));
      return;
    }

    if (url.pathname === '/api/rules/add' && req.method === 'POST') {
      try {
        const { domain, action } = await readJsonBody(req);
        const mode = action === 'allow' ? 'allow' : 'block';
        const rules = engine.addCustomRule(String(domain || ''), mode);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, ...rules }));
      } catch (e: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: e?.message || 'Failed to add rule' }));
      }
      return;
    }

    if (url.pathname === '/api/rules/remove' && req.method === 'POST') {
      try {
        const { domain } = await readJsonBody(req);
        const rules = engine.removeCustomRule(String(domain || ''));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, ...rules }));
      } catch (e: any) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: e?.message || 'Failed to remove rule' }));
      }
      return;
    }

    if (url.pathname === '/api/report/export' && req.method === 'GET') {
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
      const report = engine.exportPrivacyReport(format);
      res.writeHead(200, {
        'Content-Type': report.contentType,
        'Content-Disposition': `attachment; filename="fuf-404-privacy-report.${format}"`,
      });
      res.end(report.body);
      return;
    }

    if (url.pathname === '/api/probe' && req.method === 'GET') {
      const targetDomain = (url.searchParams.get('domain') || '').trim().toLowerCase();
      if (!targetDomain || !targetDomain.includes('.')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Provide a valid ?domain= parameter' }));
        return;
      }
      const evaluation = typeof engine.evaluateDomainDecision === 'function'
        ? engine.evaluateDomainDecision(targetDomain)
        : { domain: targetDomain, blocked: false, decision: 'ALLOWED', reason: 'Standby', zone: 'ZONE_B_ENCRYPTED' };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...evaluation, daemonRunning: Boolean(engine.stats?.running) }));
      return;
    }

    if (url.pathname === '/api/ml/classify' && req.method === 'GET') {
      const targetDomain = (url.searchParams.get('domain') || '').trim().toLowerCase();
      if (!targetDomain || !targetDomain.includes('.')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Provide a valid ?domain= parameter' }));
        return;
      }
      const sinkholeRatio = engine.stats?.totalQueries > 0
        ? engine.stats.blockedQueries / engine.stats.totalQueries
        : 0;
      const verdict = engine.mlClassifier.classify({ domain: targetDomain, recentSinkholeRatio: sinkholeRatio });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(verdict));
      return;
    }

    if (url.pathname === '/api/quantum/stats' && req.method === 'GET') {
      const kp = quantumEngine.getKeyPair();
      const metrics = quantumEngine.getQuantumMetrics();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          metrics,
          keyPair: {
            algorithm: kp?.algorithm || 'ML-KEM-768',
            publicKey: kp?.publicKey,
            publicKeyBytes: kp?.publicKeyBytes || metrics.publicKeyBytes || 1184,
            ciphertextBytes: metrics.ciphertextBytes || 1088,
            latticeDimension: kp?.latticeDimension || 768,
            standardsCompliant: Boolean(metrics.standardsCompliant),
            createdTimestamp: kp?.createdTimestamp
          }
        })
      );
      return;
    }

    if (url.pathname === '/api/zk/proof' && req.method === 'GET') {
      const domain = url.searchParams.get('domain') || 'criteo.com';
      const proof = zkEngine.generateProof(domain);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          merkleRoot: zkEngine.getRoot(),
          proof,
          blindedToken: zkEngine.generateBlindedSessionToken('FUF_session_alpha')
        })
      );
      return;
    }

    if (url.pathname === '/api/filter/sync' && req.method === 'POST') {
      if (engine.threatSyncer) {
        engine.threatSyncer.syncNow().then((result: any) => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        });
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, message: 'Filter active' }));
      }
      return;
    }

    if (url.pathname === '/api/toggle' && req.method === 'POST') {
      try {
        const { enabled } = await readJsonBody(req);
        if (enabled) {
          if (!engine.stats.running) {
            await engine.start();
          }
          await syncWindowsSystemDns(true);
        } else {
          await syncWindowsSystemDns(false);
          if (engine.stats.running) {
            engine.stop();
          }
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, running: engine.stats.running }));
      } catch (e: any) {
        const errMsg = e?.message || 'Failed to toggle DNS engine (run as Administrator if Port 53 is blocked).';
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, running: engine.stats.running, error: errMsg }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`[FUF Control API] Port ${port} active, reusing endpoint.`);
    } else {
      console.error('[FUF Control API] Server error:', err);
    }
  });

  const bindHost = process.env.FUF_LAN_DOH === '0' ? '127.0.0.1' : '0.0.0.0';
  server.listen(port, bindHost, () => {
    console.log(`[FUF Control API] ⚡ Active on http://${bindHost}:${port} (Control routes locked to loopback)`);
  });

  return server;
}

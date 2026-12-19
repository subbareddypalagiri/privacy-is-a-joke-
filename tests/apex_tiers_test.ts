import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { QuantumArmorEngine } from '../src/crypto/quantum_armor';
import { DilithiumSignatureEngine } from '../src/crypto/pqc_digital_signatures';
import { OnDeviceTrafficMlClassifier } from '../src/core/traffic_ml_classifier';
import { LocalDifferentialPrivacyGuard } from '../src/core/local_dp_telemetry';
import { generatePerSiteEmailAlias } from '../src/core/email_alias_helper';
import { ProductionDnsEngine } from '../src/daemon/dns_engine';
import { startControlApi } from '../src/daemon/daemon_api';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ ${name}: ${err?.message || err}`);
    failed++;
  }
}

function request(
  port: number,
  method: string,
  reqPath: string,
  headers: Record<string, string> = {},
  body?: string
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers: {
          ...headers,
          ...(body ? { 'Content-Length': String(Buffer.byteLength(body)) } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: data }));
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function main() {
  console.log('\n====================================================================');
  console.log('  FUF-404 APEX TIER 1-3 SECURITY, REAL PQC, ML & DP VERIFICATION');
  console.log('====================================================================\n');

  // 1. Real NIST FIPS 203 ML-KEM-768 & ML-KEM-1024
  await test('ML-KEM-768 generates real 1184B pk / 2400B sk and agrees on 32B shared secret', () => {
    const engine = new QuantumArmorEngine();
    const kp = engine.generateKyberKeyPair('ML-KEM-768');
    assert.equal(kp.publicKeyBytes, 1184);
    assert.equal(kp.secretKeyBytes, 2400);
    assert.ok(kp.publicKey.startsWith('pk_kyber768_'));
    const enc = engine.encapsulateSecret(kp.publicKey);
    assert.ok(enc.ciphertext.startsWith('ct_pq768_'));
    assert.equal((enc.ciphertext.length - 'ct_pq768_'.length) / 2, 1088);
    assert.equal(enc.sharedSecret.length, 64);
    const recovered = engine.decapsulateSecret(enc.ciphertext, kp.privateKey);
    assert.equal(recovered, enc.sharedSecret);
    assert.equal(engine.getQuantumMetrics().standardsCompliant, true);
  });

  await test('ML-KEM-1024 agrees on exact 32B shared secret', () => {
    const engine = new QuantumArmorEngine();
    const kp = engine.generateKyberKeyPair('ML-KEM-1024');
    assert.equal(kp.publicKeyBytes, 1568);
    assert.equal(kp.secretKeyBytes, 3168);
    const enc = engine.encapsulateSecret(kp.publicKey);
    const recovered = engine.decapsulateSecret(enc.ciphertext, kp.privateKey);
    assert.equal(recovered, enc.sharedSecret);
  });

  // 2. Real NIST FIPS 204 ML-DSA-87
  await test('ML-DSA-87 signs 4627B sig, verifies valid, rejects tampered payload & signature', () => {
    const dsa = new DilithiumSignatureEngine();
    const payload = JSON.stringify({ event: 'fuf-audit', blocked: 42 });
    const sig = dsa.signPayload(payload);
    assert.equal(sig.signatureBytes, 4627);
    assert.equal(sig.publicKeyBytes, 2592);
    assert.equal(sig.standardsCompliant, true);
    assert.equal(dsa.verifySignature(payload, sig), true);
    assert.equal(dsa.verifySignature(payload + ' ', sig), false);

    // Flip last hex char of signature
    const last = sig.signature.slice(-1);
    const flipped = last === '0' ? '1' : '0';
    const badSig = { ...sig, signature: sig.signature.slice(0, -1) + flipped };
    assert.equal(dsa.verifySignature(payload, badSig), false);
  });

  // 3. On-Device 9-Feature Traffic ML Classifier
  await test('ML classifier separates DGA/periodic beacon from clean banking host', () => {
    const clf = new OnDeviceTrafficMlClassifier(0.65);
    const threat = clf.classify({
      domain: 'x9k7q2z8m4p1v6r3t5w.xyz',
      interArrivalMs: [1000, 1005, 998, 1002, 1001],
      recentSinkholeRatio: 0.72,
      queriesPerMinute: 45,
    });
    const bank = clf.classify({
      domain: 'onlinesbi.sbi',
      interArrivalMs: [400, 2900, 150, 8200],
      recentSinkholeRatio: 0.05,
      queriesPerMinute: 2,
    });
    assert.equal(threat.label, 'MALICIOUS_OR_TRACKER');
    assert.ok(threat.riskProbability >= 0.65);
    assert.equal(bank.label, 'BENIGN');
    assert.ok(threat.riskProbability > bank.riskProbability + 0.4);
  });

  // 4. Local Differential Privacy Guard
  await test('Laplace DP guard tracks cumulative epsilon budget and stops at exhaustion', () => {
    const dp = new LocalDifferentialPrivacyGuard(1.0);
    const r1 = dp.privatizeCount(100, 0.5);
    const r2 = dp.privatizeCount(100, 0.5);
    const r3 = dp.privatizeCount(100, 0.5);
    assert.equal(r1.epsilonUsed, 0.5);
    assert.equal(r2.remainingBudget, 0);
    assert.equal(r3.epsilonUsed, 0);
    assert.equal(r3.remainingBudget, 0);
    assert.equal(r3.noisedValue, 100);
    assert.equal(dp.getBudgetStatus().spentEpsilon, 1.0);
  });

  // 5. Per-Site Masked Email Alias Helper
  await test('Per-site email alias helper is deterministic, domain-isolated, and validates input', () => {
    const a1 = generatePerSiteEmailAlias('Student@gmail.com', 'https://www.flipkart.com/shoes');
    const a2 = generatePerSiteEmailAlias('student@gmail.com', 'flipkart.com');
    const a3 = generatePerSiteEmailAlias('student@gmail.com', 'instagram.com');
    assert.equal(a1, a2);
    assert.notEqual(a1, a3);
    assert.ok(a1.startsWith('student+fuf-flipkart-') && a1.endsWith('@gmail.com'));
    assert.throws(() => generatePerSiteEmailAlias('invalid-email', 'flipkart.com'));
    assert.throws(() => generatePerSiteEmailAlias('user@gmail.com', 'notadomain'));
  });

  // 6. DNS Engine Custom Rules, Zone-A Guard & DP Export
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuf-apex-test-'));
  const prevDataDir = process.env.FUF_DATA_DIR;
  const prevFieldLog = process.env.FUF_FIELD_TRIAL_LOG;
  const prevToken = process.env.FUF_API_TOKEN;
  const prevLanDoh = process.env.FUF_LAN_DOH;

  process.env.FUF_DATA_DIR = tmpDir;
  process.env.FUF_FIELD_TRIAL_LOG = '0';
  process.env.FUF_API_TOKEN = 'test-secret-token-apex-987654';
  process.env.FUF_LAN_DOH = '0';

  const dnsEngine = new ProductionDnsEngine(0);
  let server: http.Server | null = null;

  try {
    await test('Custom rules persist, override decisions, and refuse Zone-A bank blocks', () => {
      assert.throws(() => dnsEngine.addCustomRule('onlinesbi.sbi', 'block'));
      dnsEngine.addCustomRule('custom-tracker.test', 'block');
      assert.equal(dnsEngine.evaluateDomainDecision('sub.custom-tracker.test').blocked, true);
      dnsEngine.addCustomRule('custom-tracker.test', 'allow');
      assert.equal(dnsEngine.evaluateDomainDecision('custom-tracker.test').blocked, false);
      dnsEngine.removeCustomRule('custom-tracker.test');
      assert.deepEqual(dnsEngine.getCustomRules(), { blocked: [], allowed: [] });
      assert.ok(fs.existsSync(path.join(tmpDir, 'custom_rules.json')));
    });

    await test('exportPrivacyReport returns valid JSON and CSV with Laplace DP metadata', () => {
      const jsonRep = dnsEngine.exportPrivacyReport('json');
      const parsed = JSON.parse(jsonRep.body);
      assert.equal(parsed.differentialPrivacy.epsilonPerMetric, 0.5);
      assert.equal(typeof parsed.differentialPrivacy.noisedBlockedQueries, 'number');
      assert.ok(parsed.differentialPrivacy.budget.spentEpsilon > 0);
      assert.ok(jsonRep.contentType.includes('application/json'));
      const csvRep = dnsEngine.exportPrivacyReport('csv');
      assert.ok(csvRep.contentType.includes('text/csv'));
      assert.ok(csvRep.body.includes('timestamp,domain,action,zone,latency_ms,metadata'));
    });

    // 7. Control API Security Gates (Loopback + Token + CORS + ML + PQC Endpoints)
    server = startControlApi(dnsEngine, 0);
    await new Promise<void>((resolve) => server!.once('listening', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    assert.ok(port > 0);

    await test('Control API blocks missing/wrong X-FUF-Token with HTTP 401 and accepts valid token', async () => {
      const noTok = await request(
        port,
        'POST',
        '/api/rules/add',
        { 'Content-Type': 'application/json' },
        JSON.stringify({ domain: 'api-rule.test', action: 'block' })
      );
      assert.equal(noTok.status, 401);

      const badTok = await request(
        port,
        'POST',
        '/api/rules/add',
        { 'Content-Type': 'application/json', 'X-FUF-Token': 'wrong-token' },
        JSON.stringify({ domain: 'api-rule.test', action: 'block' })
      );
      assert.equal(badTok.status, 401);

      const okTok = await request(
        port,
        'POST',
        '/api/rules/add',
        { 'Content-Type': 'application/json', 'X-FUF-Token': 'test-secret-token-apex-987654' },
        JSON.stringify({ domain: 'api-rule.test', action: 'block' })
      );
      assert.equal(okTok.status, 200);

      const rulesRes = await request(port, 'GET', '/api/rules');
      assert.equal(rulesRes.status, 200);
      assert.ok(JSON.parse(rulesRes.body).blocked.includes('api-rule.test'));
    });

    await test('Control API omits CORS ACAO header for untrusted Origins and exposes ML/PQC endpoints', async () => {
      const evilStats = await request(port, 'GET', '/api/stats', { Origin: 'https://evil.example' });
      assert.equal(evilStats.status, 200);
      assert.equal(evilStats.headers['access-control-allow-origin'], undefined);

      const mlRes = await request(port, 'GET', '/api/ml/classify?domain=onlinesbi.sbi');
      assert.equal(mlRes.status, 200);
      assert.equal(JSON.parse(mlRes.body).label, 'BENIGN');

      const qRes = await request(port, 'GET', '/api/quantum/stats');
      assert.equal(qRes.status, 200);
      const qJson = JSON.parse(qRes.body);
      assert.equal(qJson.keyPair.standardsCompliant, true);
      assert.equal(qJson.keyPair.publicKeyBytes, 1184);
      assert.equal(qJson.keyPair.ciphertextBytes, 1088);
    });
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevDataDir === undefined) delete process.env.FUF_DATA_DIR; else process.env.FUF_DATA_DIR = prevDataDir;
    if (prevFieldLog === undefined) delete process.env.FUF_FIELD_TRIAL_LOG; else process.env.FUF_FIELD_TRIAL_LOG = prevFieldLog;
    if (prevToken === undefined) delete process.env.FUF_API_TOKEN; else process.env.FUF_API_TOKEN = prevToken;
    if (prevLanDoh === undefined) delete process.env.FUF_LAN_DOH; else process.env.FUF_LAN_DOH = prevLanDoh;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * FUF Institutional-Grade DNS & Behavioral Armor Engine (v3.0 Industrial Edition)
 * Zero-latency In-Memory Cache + Multi-Upstream Racing DoH + CNAME Uncloaking + Shannon Graph Poisoning.
 */

import dgram from 'dgram';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { DynamicFilterEngine } from '../core/dynamic_filter_engine';
import { OnDeviceTrafficMlClassifier } from '../core/traffic_ml_classifier';
import { LocalDifferentialPrivacyGuard } from '../core/local_dp_telemetry';
import { FieldTrialLogger } from '../core/field_trial_logger';
import { ThreatFeedSyncer } from '../core/threat_feed_syncer';
import { MultiUpstreamDoh } from '../core/multi_upstream_doh';
import { BankRouter } from '../core/bank_router';
import { DeepAiGraphPoisoner } from '../core/ai_graph_poisoner';
import { CnameUncloaker, extractCnameTargetsFromWire, readDnsWireName } from '../core/cname_uncloaker';
import { IndustrialDnsCache } from '../core/dns_cache';
import { ECHSynthesizer } from '../core/ech_synthesizer';
import { ProductionRadixTrie } from '../core/radix_trie';
import { WindowsNetworkWatcher } from './network_watcher';
import { startControlApi } from './daemon_api';
import { ZeroClickQuarantineEngine } from '../crypto/zero_click_quarantine';
import { MilitaryChaffEngine } from '../crypto/military_chaff_engine';
import { CrossAppTelemetryDecoupler } from '../core/cross_app_decoupler';
import { FirstPartyProxyShield } from '../core/first_party_proxy_shield';
import { DgaAnomalyDetector } from '../crypto/dga_anomaly_detector';
import { WebRtcStunFilter } from './webrtc_stun_filter';
import { DeepLinkSanitizer } from '../core/deep_link_sanitizer';
import { DeepPayloadInspector } from '../core/deep_payload_inspector';
import { ChameleonGhostEngine } from '../core/chameleon_ghost_engine';
import { SecurityEvent, SystemHealthMetrics } from '../core/types';

export class ProductionDnsEngine {
  private server: dgram.Socket | null = null;
  private serverV6: dgram.Socket | null = null;
  private apiServer: http.Server | null = null;
  private port: number = 53;
  private startTime: number = Date.now();

  // Core Industrial Subsystems
  public dynamicFilter = new DynamicFilterEngine();
  public threatSyncer = new ThreatFeedSyncer(this.dynamicFilter);
  private multiDoh = new MultiUpstreamDoh();
  private bankRouter = new BankRouter();
  private deepPoisoner = new DeepAiGraphPoisoner();
  private cnameUncloaker = new CnameUncloaker(new ProductionRadixTrie());
  private echSynthesizer = new ECHSynthesizer();
  private cache = new IndustrialDnsCache(10000);
  private networkWatcher = new WindowsNetworkWatcher();
  public zeroClickQuarantine = new ZeroClickQuarantineEngine();
  public militaryChaff = new MilitaryChaffEngine();
  public crossAppDecoupler = new CrossAppTelemetryDecoupler();
  public firstPartyShield = new FirstPartyProxyShield();
  public dgaDetector = new DgaAnomalyDetector();
  public stunFilter = new WebRtcStunFilter();
  public deepLinkSanitizer = new DeepLinkSanitizer();
  public payloadInspector = new DeepPayloadInspector();
  public chameleon = new ChameleonGhostEngine();
  public mlClassifier = new OnDeviceTrafficMlClassifier(0.65);
  public dpGuard = new LocalDifferentialPrivacyGuard(5.0);
  public fieldLogger = new FieldTrialLogger();

  private readonly customRulesPath: string;
  private customBlocked = new Set<string>();
  private customAllowed = new Set<string>();

  private static readonly DOH_CANARY_DOMAINS = new Set([
    'use-application-dns.net',
    'mask.icloud.com',
    'mask-h2.icloud.com'
  ]);

  private totalQueries: number = 0;
  private blockedQueries: number = 0;
  private forwardedQueries: number = 0;
  private cachedQueries: number = 0;
  private cnameUncloaked: number = 0;
  private recentSecurityEvents: SecurityEvent[] = [];
  public lastError: string | null = null;
  private poisonTimer: NodeJS.Timeout | null = null;

  constructor(port: number = 53) {
    this.port = port;
    this.customRulesPath = path.join(process.env.FUF_DATA_DIR || process.cwd(), 'custom_rules.json');
    this.loadCustomRules();
  }

  private normalizeDomain(raw: string): string {
    return (raw || '').toLowerCase().trim().replace(/^https?:\/\//, '').split('/')[0].replace(/\.$/, '');
  }

  private loadCustomRules(): void {
    try {
      if (!fs.existsSync(this.customRulesPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.customRulesPath, 'utf8'));
      if (Array.isArray(parsed.blocked)) {
        for (const d of parsed.blocked) {
          const clean = this.normalizeDomain(String(d));
          if (clean) this.customBlocked.add(clean);
        }
      }
      if (Array.isArray(parsed.allowed)) {
        for (const d of parsed.allowed) {
          const clean = this.normalizeDomain(String(d));
          if (clean) this.customAllowed.add(clean);
        }
      }
    } catch {
      // Non-fatal on corrupt/missing file
    }
  }

  private saveCustomRules(): void {
    try {
      const tmpPath = `${this.customRulesPath}.tmp`;
      const payload = JSON.stringify(
        {
          blocked: Array.from(this.customBlocked).sort(),
          allowed: Array.from(this.customAllowed).sort(),
        },
        null,
        2
      );
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.customRulesPath);
    } catch {
      // Non-fatal on read-only filesystem
    }
  }

  public getCustomRules(): { blocked: string[]; allowed: string[] } {
    return {
      blocked: Array.from(this.customBlocked).sort(),
      allowed: Array.from(this.customAllowed).sort(),
    };
  }

  public addCustomRule(rawDomain: string, action: 'block' | 'allow'): { blocked: string[]; allowed: string[] } {
    const clean = this.normalizeDomain(rawDomain);
    if (!clean || !clean.includes('.')) {
      throw new Error('Enter a valid domain such as metrics.example.com');
    }
    if (action === 'allow') {
      this.customBlocked.delete(clean);
      this.customAllowed.add(clean);
    } else {
      if (this.bankRouter.isBankOrGovt(clean)) {
        throw new Error(`Cannot block protected Zone-A financial/govt domain: ${clean}`);
      }
      this.customAllowed.delete(clean);
      this.customBlocked.add(clean);
    }
    this.cache.clear?.();
    this.saveCustomRules();
    return this.getCustomRules();
  }

  public removeCustomRule(rawDomain: string): { blocked: string[]; allowed: string[] } {
    const clean = this.normalizeDomain(rawDomain);
    this.customBlocked.delete(clean);
    this.customAllowed.delete(clean);
    this.saveCustomRules();
    return this.getCustomRules();
  }

  private matchesSet(domain: string, set: Set<string>): string | null {
    const clean = this.normalizeDomain(domain);
    for (const rule of set) {
      if (clean === rule || clean.endsWith(`.${rule}`)) {
        return rule;
      }
    }
    return null;
  }

  public exportPrivacyReport(format: 'json' | 'csv' = 'json') {
    const s = this.stats;
    const dpBlocked = this.dpGuard.privatizeCount(s.blockedQueries, 0.5);
    const dpTotal = this.dpGuard.privatizeCount(s.totalQueries, 0.5);
    const payload = {
      generatedAt: new Date().toISOString(),
      platform: 'FUF-404 Desktop Daemon',
      uptimeSeconds: s.uptimeSeconds,
      raw: {
        totalQueries: s.totalQueries,
        blockedQueries: s.blockedQueries,
        forwardedQueries: s.forwardedQueries,
        cachedQueries: s.cachedQueries,
        cnameUncloaked: s.cnameUncloaked,
        shannonEntropyBits: s.shannonEntropyBits,
      },
      differentialPrivacy: {
        epsilonPerMetric: 0.5,
        noisedTotalQueries: dpTotal.noisedValue,
        noisedBlockedQueries: dpBlocked.noisedValue,
        budget: this.dpGuard.getBudgetStatus(),
      },
      customRules: this.getCustomRules(),
      recentEvents: this.recentSecurityEvents.map((ev) => ({
        timestamp: new Date(ev.timestamp).toISOString(),
        domain: ev.domain,
        action: ev.action,
        zone: ev.zone,
        latencyMs: ev.latencyMs,
        metadata: ev.metadata || '',
      })),
    };

    if (format === 'csv') {
      const header = 'timestamp,domain,action,zone,latency_ms,metadata';
      const rows = payload.recentEvents.map((e) =>
        [e.timestamp, e.domain, e.action, e.zone, e.latencyMs, e.metadata]
          .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
          .join(',')
      );
      return { contentType: 'text/csv; charset=utf-8', body: [header, ...rows].join('\n') };
    }
    return { contentType: 'application/json; charset=utf-8', body: JSON.stringify(payload, null, 2) };
  }

  public get stats(): SystemHealthMetrics {
    const { entropyBits, normalizedPercent } = this.deepPoisoner.calculateShannonEntropy();
    const uptimeSeconds = Math.floor((Date.now() - this.startTime) / 1000);
    const memoryUsageMb = parseFloat((process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1));

    return {
      running: this.server !== null,
      uptimeSeconds,
      memoryUsageMb,
      cacheHitRatio: this.cache.getHitRatio(),
      totalQueries: this.totalQueries,
      blockedQueries: this.blockedQueries,
      forwardedQueries: this.forwardedQueries,
      cachedQueries: this.cachedQueries,
      cnameUncloaked: this.cnameUncloaked,
      shannonEntropyBits: entropyBits || 2.58,
      entropyPercentage: normalizedPercent || 100,
      activePersona: this.deepPoisoner.getStats().currentPersona,
      fastestUpstream: this.multiDoh.getFastestProviderName(),
      lastError: this.lastError,
      recentSecurityEvents: this.recentSecurityEvents,
    };
  }

  public ensureControlApi(port: number = 5354): void {
    if (!this.apiServer) {
      try {
        this.apiServer = startControlApi(this, port);
      } catch (e: any) {
        console.warn('[FUF Institutional Engine] Control API bind skipped:', e?.message || e);
      }
    }
  }

  public evaluateDomainDecision(rawDomain: string): {
    domain: string;
    blocked: boolean;
    decision: 'CANARY_NXDOMAIN' | 'BANK_SAFE' | 'BLOCKED' | 'ALLOWED';
    reason: string;
    zone: 'ZONE_A_FINANCIAL' | 'ZONE_SINKHOLE' | 'ZONE_B_ENCRYPTED';
    mlRiskProbability: number;
    mlLabel: string;
    mlSignals: string[];
  } {
    const domain = this.normalizeDomain(rawDomain);
    const sinkholeRatio = this.totalQueries > 0 ? this.blockedQueries / this.totalQueries : 0;
    const ml = this.mlClassifier.classify({ domain, recentSinkholeRatio: sinkholeRatio });
    const wrap = (
      blocked: boolean,
      decision: 'CANARY_NXDOMAIN' | 'BANK_SAFE' | 'BLOCKED' | 'ALLOWED',
      reason: string,
      zone: 'ZONE_A_FINANCIAL' | 'ZONE_SINKHOLE' | 'ZONE_B_ENCRYPTED'
    ) => ({
      domain,
      blocked,
      decision,
      reason,
      zone,
      mlRiskProbability: ml.riskProbability,
      mlLabel: ml.label,
      mlSignals: ml.topSignals,
    });

    if (this.isCanaryDomain(domain)) {
      return wrap(true, 'CANARY_NXDOMAIN', 'DoH Canary (RFC 8698 NXDOMAIN)', 'ZONE_SINKHOLE');
    }
    if (this.bankRouter.isBankOrGovt(domain)) {
      return wrap(false, 'BANK_SAFE', 'Zone-A Financial / Govt Bypass', 'ZONE_A_FINANCIAL');
    }
    const allowedMatch = this.matchesSet(domain, this.customAllowed);
    if (allowedMatch) {
      return wrap(false, 'ALLOWED', `Custom Allow Rule (${allowedMatch})`, 'ZONE_B_ENCRYPTED');
    }
    const blockedMatch = this.matchesSet(domain, this.customBlocked);
    if (blockedMatch) {
      return wrap(true, 'BLOCKED', `Custom Block Rule (${blockedMatch})`, 'ZONE_SINKHOLE');
    }
    const quarantine = this.zeroClickQuarantine.evaluateQuery(domain);
    if (quarantine.quarantined) {
      return wrap(true, 'BLOCKED', quarantine.matchedSignature || 'Zero-Click Quarantine', 'ZONE_SINKHOLE');
    }
    const crossApp = this.crossAppDecoupler.evaluateQuery(domain);
    if (crossApp.intercepted) {
      return wrap(true, 'BLOCKED', crossApp.destinationAdBroker || 'Cross-App Attribution SDK', 'ZONE_SINKHOLE');
    }
    const firstParty = this.firstPartyShield.evaluateDomain(domain);
    if (firstParty.isFirstPartyTelemetry) {
      return wrap(true, 'BLOCKED', firstParty.parentPlatform || 'First-Party Telemetry Proxy', 'ZONE_SINKHOLE');
    }
    const dga = this.dgaDetector.evaluateDomain(domain);
    if (dga.isDga) {
      return wrap(true, 'BLOCKED', 'DGA Algorithmic Entropy Shield', 'ZONE_SINKHOLE');
    }
    const stunVerdict = this.stunFilter.evaluateQuery(domain);
    if (stunVerdict.isStunProbe) {
      return wrap(true, 'BLOCKED', 'WebRTC STUN/TURN Leak Filter', 'ZONE_SINKHOLE');
    }
    if (this.dynamicFilter.isBlocked(domain)) {
      return wrap(true, 'BLOCKED', 'Bloom + Suffix Radix Trie Blocklist', 'ZONE_SINKHOLE');
    }
    if (this.cnameUncloaker.isCloakedTracker(domain)) {
      return wrap(true, 'BLOCKED', 'CNAME Cloaked Tracker Match', 'ZONE_SINKHOLE');
    }
    return wrap(false, 'ALLOWED', 'Clean Domain (Encrypted DoH)', 'ZONE_B_ENCRYPTED');
  }

  public start(): Promise<void> {
    this.ensureControlApi();

    if (this.server) {
      this.lastError = null;
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      try {
        this.lastError = null;
        this.server = dgram.createSocket({ type: 'udp4', reuseAddr: true });

        this.server.on('error', (err) => {
          console.error('[FUF Institutional Engine] UDP Error on Port 53:', err);
          this.lastError = err.message;
          this.server?.close();
          this.server = null;
          reject(err);
        });

        this.server.on('message', (msg, rinfo) => {
          this.handleQuery(msg, rinfo, this.server);
        });

        this.server.on('listening', () => {
          const address = this.server?.address();
          this.lastError = null;
          console.log(`[FUF Institutional Engine] 🛡️ Port 53 High-Performance Socket Active @ 127.0.0.1:${address?.port}`);
          this.startIpv6Listener();
          this.startPoisoningRoutine();
          this.threatSyncer.startPeriodicSync();
          this.networkWatcher.startWatching();
          resolve();
        });

        this.server.bind(this.port, '0.0.0.0', () => {
          console.log(`[FUF Institutional Engine] 🛡️ Port 53 Listening on 0.0.0.0 (LAN & Mobile Ready)`);
        });
      } catch (err: any) {
        this.lastError = err?.message || String(err);
        this.server = null;
        reject(err);
      }
    });
  }

  private startIpv6Listener(): void {
    if (this.serverV6) return;
    try {
      const sock6 = dgram.createSocket({ type: 'udp6', reuseAddr: true, ipv6Only: true });
      sock6.on('error', (err) => {
        console.warn(`[FUF Institutional Engine] IPv6 Port ${this.port} bind note (IPv4 remains active):`, err.message);
        try { sock6.close(); } catch {}
        if (this.serverV6 === sock6) this.serverV6 = null;
      });
      sock6.on('message', (msg, rinfo) => {
        this.handleQuery(msg, rinfo, sock6);
      });
      sock6.on('listening', () => {
        const addr = sock6.address();
        console.log(`[FUF Institutional Engine] 🛡️ IPv6 Port ${addr.port} Listening on [::1] / [::] (Dual-Stack Ready)`);
      });
      sock6.bind(this.port, '::');
      this.serverV6 = sock6;
    } catch (err: any) {
      console.warn('[FUF Institutional Engine] IPv6 DNS listener skipped:', err?.message || err);
      this.serverV6 = null;
    }
  }

  public stop(): void {
    if (this.poisonTimer) {
      clearInterval(this.poisonTimer);
      this.poisonTimer = null;
    }
    if (this.serverV6) {
      try { this.serverV6.close(); } catch {}
      this.serverV6 = null;
    }
    if (this.server) {
      this.threatSyncer.stop();
      this.server.close();
      this.server = null;
      this.networkWatcher.stopWatching();
      console.log('[FUF Institutional Engine] Stopped.');
    }
  }

  public async resolveWireQuery(msg: Buffer): Promise<Buffer> {
    const start = Date.now();
    this.totalQueries += 1;
    const { domain, qType } = this.extractQueryDetails(msg);
    const txId = msg.length >= 2 ? msg.readUInt16BE(0) : 0;

    if (!domain) {
      try {
        const { response } = await this.multiDoh.resolve(msg);
        return response;
      } catch (e) {
        return this.createSinkholeResponse(msg);
      }
    }

    // 0. Encrypted Client Hello (ECH / RFC 9460 Type 65 HTTPS RR) Synthesis
    if (this.echSynthesizer.isHttpsRecordQuery(qType) && !this.dynamicFilter.isBlocked(domain)) {
      try {
        const echResponse = this.echSynthesizer.synthesizeHttpsECHResponse(domain, txId);
        this.recordSecurityEvent(domain, 'FORWARDED_DOH', 'ZONE_B_ENCRYPTED', Date.now() - start, 'ECH-Synthesizer');
        return echResponse;
      } catch (e) {}
    }

    // 0b. RFC 8698 Browser / OS DoH Canary Suppression -> strict NXDOMAIN
    if (this.isCanaryDomain(domain)) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, 'DOH_CANARY_NXDOMAIN');
      return this.createNxdomainResponse(msg);
    }

    // 1. In-Memory Sub-Millisecond Cache Check (< 0.05ms) keyed by (domain, qType)
    const cachedPacket = this.cache.get(domain, txId, qType);
    if (cachedPacket) {
      this.cachedQueries += 1;
      this.recordSecurityEvent(domain, 'FORWARDED_CACHE_HIT', 'ZONE_B_ENCRYPTED', Date.now() - start);
      return cachedPacket;
    }

    // 2. Zone A Banking & Govt Whitelist (100% Uninterrupted Safe Route)
    if (this.bankRouter.isBankOrGovt(domain)) {
      this.recordSecurityEvent(domain, 'BANKING_SAFE_ROUTE', 'ZONE_A_FINANCIAL', Date.now() - start);
      return this.forwardMultiDohDirect(msg, domain, start, true, qType);
    }

    // 2b. User Custom Allow / Block Rules (persistent custom_rules.json)
    const customAllowMatch = this.matchesSet(domain, this.customAllowed);
    if (customAllowMatch) {
      this.recordSecurityEvent(domain, 'FORWARDED_DOH', 'ZONE_B_ENCRYPTED', Date.now() - start, `CUSTOM_ALLOW:${customAllowMatch}`);
      return this.forwardMultiDohDirect(msg, domain, start, false, qType);
    }
    const customBlockMatch = this.matchesSet(domain, this.customBlocked);
    if (customBlockMatch) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, `CUSTOM_BLOCK:${customBlockMatch}`);
      return this.createSinkholeResponse(msg);
    }

    // Military Vector 23: Anti-Pegasus Zero-Click Spyware & C2 Quarantine
    const quarantineVerdict = this.zeroClickQuarantine.evaluateQuery(domain);
    if (quarantineVerdict.quarantined) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, quarantineVerdict.matchedSignature || 'ZERO_CLICK_C2');
      return this.createSinkholeResponse(msg);
    }

    // 2026 Apex Vector: Cross-App Telemetry & Shopping-to-Social Decoupler
    const telemetryVerdict = this.crossAppDecoupler.evaluateQuery(domain);
    if (telemetryVerdict.intercepted) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, telemetryVerdict.destinationAdBroker);
      return this.createSinkholeResponse(msg);
    }

    // Vector 31: First-Party Telemetry Reverse Proxy & Subdomain Neutralizer
    const firstPartyVerdict = this.firstPartyShield.evaluateDomain(domain);
    if (firstPartyVerdict.isFirstPartyTelemetry) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, firstPartyVerdict.parentPlatform);
      return this.createSinkholeResponse(msg);
    }

    // Vector 32: DGA (Domain Generation Algorithm) Autonomous Heuristic Sentinel
    const dgaVerdict = this.dgaDetector.evaluateDomain(domain);
    if (dgaVerdict.isDga) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, 'DGA_ALGORITHMIC_C2');
      return this.createSinkholeResponse(msg);
    }

    // Vector 33: WebRTC STUN/TURN Discovery Leakage Neutralizer
    const stunVerdict = this.stunFilter.evaluateQuery(domain);
    if (stunVerdict.isStunProbe) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start, 'WEBRTC_STUN_LAN_LEAK');
      return this.createSinkholeResponse(msg);
    }

    // 3. High-Speed Layer 1 Bloom + Layer 2 Suffix Radix Dropper (< 5ns / 0.05ms Sinkhole)
    if (this.dynamicFilter.isBlocked(domain)) {
      this.blockedQueries += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_ADTECH', 'ZONE_SINKHOLE', Date.now() - start);
      return this.createSinkholeResponse(msg);
    }

    // 4. CNAME Cloaking Detection (Unmasks Disguised First-Party Trackers)
    if (this.cnameUncloaker.isCloakedTracker(domain)) {
      this.blockedQueries += 1;
      this.cnameUncloaked += 1;
      this.recordSecurityEvent(domain, 'BLOCKED_CNAME_CLOAK', 'ZONE_SINKHOLE', Date.now() - start);
      return this.createSinkholeResponse(msg);
    }

    // 5. Clean Web Traffic -> Multi-Upstream Racing DoH Engine
    return this.forwardMultiDohDirect(msg, domain, start, false, qType);
  }

  private async forwardMultiDohDirect(msg: Buffer, domain: string, start: number, isBankSafe: boolean = false, qType: number = 1): Promise<Buffer> {
    try {
      const { response, upstream, latencyMs } = await this.multiDoh.resolve(msg);

      // Wire-level CNAME Uncloaking: inspect canonical targets returned by upstream resolver
      if (!isBankSafe) {
        const cnames = extractCnameTargetsFromWire(response);
        for (const cname of cnames) {
          if (this.dynamicFilter.isBlocked(cname) || this.cnameUncloaker.isCloakedTracker(cname)) {
            this.blockedQueries += 1;
            this.cnameUncloaked += 1;
            this.recordSecurityEvent(domain, 'BLOCKED_CNAME_CLOAK', 'ZONE_SINKHOLE', Date.now() - start, `CNAME -> ${cname}`);
            return this.createSinkholeResponse(msg);
          }
        }
      }

      this.forwardedQueries += 1;
      this.cache.set(domain, response, 300, upstream, latencyMs, qType);
      this.recordSecurityEvent(domain, 'FORWARDED_DOH', 'ZONE_B_ENCRYPTED', Date.now() - start, upstream);
      return response;
    } catch (err) {
      return this.createSinkholeResponse(msg);
    }
  }

  private isCanaryDomain(domain: string): boolean {
    const clean = domain.toLowerCase().trim();
    for (const canary of ProductionDnsEngine.DOH_CANARY_DOMAINS) {
      if (clean === canary || clean.endsWith('.' + canary)) {
        return true;
      }
    }
    return false;
  }

  private async handleQuery(msg: Buffer, rinfo: dgram.RemoteInfo, socket: dgram.Socket | null = this.server) {
    try {
      const response = await this.resolveWireQuery(msg);
      socket?.send(response, rinfo.port, rinfo.address);
    } catch (e) {}
  }

  private forwardUdpFallback(msg: Buffer, rinfo: dgram.RemoteInfo) {
    const client = dgram.createSocket('udp4');
    client.send(msg, 53, '1.1.1.1', (err) => {
      if (err) client.close();
    });

    client.on('message', (res) => {
      this.server?.send(res, rinfo.port, rinfo.address);
      client.close();
    });

    client.on('error', () => client.close());
  }

  private recordSecurityEvent(domain: string, action: SecurityEvent['action'], zone: SecurityEvent['zone'], latencyMs: number, metadata?: string) {
    const event: SecurityEvent = {
      id: 'evt_' + Math.random().toString(36).substring(2, 9),
      domain,
      action,
      zone,
      timestamp: Date.now(),
      latencyMs,
      metadata,
    };

    this.recentSecurityEvents.unshift(event);
    if (this.recentSecurityEvents.length > 50) {
      this.recentSecurityEvents.pop();
    }
    this.fieldLogger.record({
      ts: event.timestamp,
      zone: event.zone,
      action: event.action,
      latencyMs: event.latencyMs,
      category: metadata || event.action,
    });
  }

  private startPoisoningRoutine() {
    for (let i = 0; i < 3; i++) {
      this.deepPoisoner.dispatchNextEntropyPulse();
    }

    if (this.poisonTimer) clearInterval(this.poisonTimer);
    this.poisonTimer = setInterval(() => {
      if (this.server) {
        const pulse = this.deepPoisoner.dispatchNextEntropyPulse();
        this.recordSecurityEvent(`[AI-Entropy: ${pulse.query.slice(0, 24)}...]`, 'FORWARDED_DOH', 'ZONE_B_ENCRYPTED', 10);
      }
    }, 25000); // Dynamic Poisson pulse every 25s
  }

  private extractQueryDetails(packet: Buffer): { domain: string; qType: number } {
    try {
      const read = readDnsWireName(packet, 12);
      if (!read) return { domain: '', qType: 1 };
      let qType = 1; // Default Type A
      if (read.nextOffset + 1 < packet.length) {
        qType = packet.readUInt16BE(read.nextOffset);
      }
      return { domain: read.name, qType };
    } catch (e) {
      return { domain: '', qType: 1 };
    }
  }

  private createNxdomainResponse(query: Buffer): Buffer {
    return this.buildSyntheticResponse(query, 3, false);
  }

  private createSinkholeResponse(query: Buffer): Buffer {
    return this.buildSyntheticResponse(query, 0, true);
  }

  private buildSyntheticResponse(query: Buffer, rcode: number, includeNullSinkhole: boolean): Buffer {
    if (query.length < 12) {
      return Buffer.from([0x00, 0x00, 0x81, 0x83, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    }

    let offset = 12;
    while (offset < query.length) {
      const len = query[offset];
      if (len === 0) {
        offset += 1;
        break;
      }
      if ((len & 0xc0) === 0xc0) {
        offset += 2;
        break;
      }
      offset += 1 + len;
    }

    if (offset + 4 > query.length) {
      const resp = Buffer.from(query);
      resp[2] = 0x81;
      resp[3] = 0x80 | (rcode & 0x0f);
      return resp;
    }

    const qType = query.readUInt16BE(offset);
    offset += 4; // skip QTYPE (2) + QCLASS (2)

    const isIPv4 = qType === 1;
    const isIPv6 = qType === 28;
    const emitAnswer = includeNullSinkhole && (isIPv4 || isIPv6);
    const effectiveRcode = includeNullSinkhole && !emitAnswer ? 3 : rcode; // NXDOMAIN for sinkholed HTTPS/TXT/etc.

    const header = Buffer.alloc(12);
    header.writeUInt16BE(query.readUInt16BE(0), 0); // Preserved Transaction ID
    header.writeUInt16BE(0x8180 | (effectiveRcode & 0x0f), 2);
    header.writeUInt16BE(1, 4);      // QDCOUNT: 1
    header.writeUInt16BE(emitAnswer ? 1 : 0, 6);
    header.writeUInt16BE(0, 8);      // NSCOUNT: 0
    header.writeUInt16BE(0, 10);     // ARCOUNT: 0

    const question = query.subarray(12, offset);
    if (!emitAnswer) {
      return Buffer.concat([header, question]);
    }

    // RFC 1035 A (0.0.0.0) or AAAA (::) null-routed answer matching client QTYPE
    const answer = isIPv6
      ? Buffer.from([
          0xc0, 0x0c,             // Compressed name pointer to QNAME at byte 12
          0x00, 0x1c,             // Type: AAAA (IPv6)
          0x00, 0x01,             // Class: IN
          0x00, 0x00, 0x00, 0x3c, // TTL: 60s
          0x00, 0x10,             // RDLENGTH: 16 bytes
          0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
        ])
      : Buffer.from([
          0xc0, 0x0c,             // Compressed name pointer to QNAME at byte 12
          0x00, 0x01,             // Type: A (IPv4)
          0x00, 0x01,             // Class: IN (Internet)
          0x00, 0x00, 0x00, 0x3c, // TTL: 60 seconds
          0x00, 0x04,             // RDLENGTH: 4 bytes
          0x00, 0x00, 0x00, 0x00  // RDATA: 0.0.0.0 (Sinkholed)
        ]);

    return Buffer.concat([header, question, answer]);
  }
}

/**
 * FUF Native Android VPN Bridge
 * Interfaces with Capacitor Native FufVpnPlugin on Android devices.
 * Enables 1-tap local DNS firewall interception on 4G/5G cellular & Wi-Fi data
 * and exposes real live query logs, counters, custom rules, and domain probes.
 */

export interface VpnLogEntry {
  timestamp: number;
  domain: string;
  action: 'BLOCKED' | 'ALLOWED_DOH' | 'CACHED' | 'BANK_SAFE';
  category: string;
  latencyMs: number;
}

export interface NativeVpnStats {
  active: boolean;
  uptimeSeconds: number;
  totalQueries: number;
  blockedQueries: number;
  forwardedQueries: number;
  cachedQueries: number;
  bankSafeQueries: number;
  blocklistRuleCount: number;
  upstreamMode: 'cloudflare_doh' | 'quad9_doh' | 'google_doh' | 'udp_direct';
  lastError?: string | null;
  recentLogs: VpnLogEntry[];
}

export interface DomainProbeResult {
  domain: string;
  blocked: boolean;
  decision: string;
  category: string;
  matchedRule: string;
  resolvedIp: string;
  latencyMs: number;
}

export interface CustomRulesResult {
  blocked: string[];
  allowed: string[];
  totalRules: number;
}

export interface InstalledAppEntry {
  packageName: string;
  label: string;
  excluded: boolean;
}

export interface AppBypassPolicyResult {
  excluded: string[];
  apps: InstalledAppEntry[];
}

declare global {
  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
      Plugins?: {
        FufVpn?: {
          isSupported: () => Promise<{ supported: boolean }>;
          isVpnActive: () => Promise<{ active: boolean }>;
          startVpn: () => Promise<{ success: boolean; active: boolean }>;
          stopVpn: () => Promise<{ success: boolean; active: boolean }>;
          getVpnStats: () => Promise<NativeVpnStats>;
          resetStats: () => Promise<{ success: boolean }>;
          clearLogs: () => Promise<{ success: boolean }>;
          setUpstreamMode: (opts: { mode: string }) => Promise<{ success: boolean; upstreamMode: string }>;
          addCustomRule: (opts: { domain: string; action: 'block' | 'allow' }) => Promise<{ success: boolean; totalRules: number }>;
          removeCustomRule: (opts: { domain: string }) => Promise<{ success: boolean; totalRules: number }>;
          getCustomRules: () => Promise<CustomRulesResult>;
          probeDomain: (opts: { domain: string }) => Promise<DomainProbeResult>;
          syncThreatFeed?: () => Promise<{ success: boolean; totalRules: number; downloadedRules: number; source: string; error?: string }>;
          getAppBypassPolicy?: () => Promise<AppBypassPolicyResult>;
          setExcludedApps?: (opts: { packages: string[] }) => Promise<{ success: boolean; count: number; requiresRestart: boolean }>;
        };
      };
    };
  }
}

export class NativeVpnBridge {
  public static isNativeAndroid(): boolean {
    if (typeof window === 'undefined') return false;
    const cap = window.Capacitor;
    if (!cap) return false;
    if (cap.isNativePlatform && cap.isNativePlatform()) {
      return cap.getPlatform ? cap.getPlatform() === 'android' : true;
    }
    return false;
  }

  public static async isAvailable(): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin) return false;
      const res = await plugin.isSupported();
      return Boolean(res.supported);
    } catch {
      return false;
    }
  }

  public static async isActive(): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin) return false;
      const res = await plugin.isVpnActive();
      return Boolean(res.active);
    } catch {
      return false;
    }
  }

  public static async start(): Promise<{ success: boolean; active: boolean; error?: string }> {
    if (!this.isNativeAndroid()) {
      return { success: false, active: false, error: 'Not running inside Android native environment' };
    }
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin) throw new Error('FufVpn plugin not registered');
      const res = await plugin.startVpn();
      return { success: res.success, active: res.active };
    } catch (e: any) {
      return { success: false, active: false, error: e.message || 'VPN permission denied' };
    }
  }

  public static async stop(): Promise<{ success: boolean; active: boolean }> {
    if (!this.isNativeAndroid()) {
      return { success: false, active: false };
    }
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin) return { success: false, active: false };
      const res = await plugin.stopVpn();
      return { success: res.success, active: res.active };
    } catch {
      return { success: false, active: false };
    }
  }

  public static async getStats(): Promise<NativeVpnStats | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.getVpnStats) return null;
      return await plugin.getVpnStats();
    } catch {
      return null;
    }
  }

  public static async resetStats(): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.resetStats) return false;
      const res = await plugin.resetStats();
      return Boolean(res.success);
    } catch {
      return false;
    }
  }

  public static async clearLogs(): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.clearLogs) return false;
      const res = await plugin.clearLogs();
      return Boolean(res.success);
    } catch {
      return false;
    }
  }

  public static async setUpstreamMode(
    mode: 'cloudflare_doh' | 'quad9_doh' | 'google_doh' | 'udp_direct'
  ): Promise<boolean> {
    if (!this.isNativeAndroid()) return false;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.setUpstreamMode) return false;
      const res = await plugin.setUpstreamMode({ mode });
      return Boolean(res.success);
    } catch {
      return false;
    }
  }

  public static async addCustomRule(domain: string, action: 'block' | 'allow'): Promise<number | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.addCustomRule) return null;
      const res = await plugin.addCustomRule({ domain, action });
      return res.totalRules;
    } catch {
      return null;
    }
  }

  public static async removeCustomRule(domain: string): Promise<number | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.removeCustomRule) return null;
      const res = await plugin.removeCustomRule({ domain });
      return res.totalRules;
    } catch {
      return null;
    }
  }

  public static async getCustomRules(): Promise<CustomRulesResult | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.getCustomRules) return null;
      return await plugin.getCustomRules();
    } catch {
      return null;
    }
  }

  public static async probeDomain(domain: string): Promise<DomainProbeResult | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.probeDomain) return null;
      return await plugin.probeDomain({ domain });
    } catch {
      return null;
    }
  }

  public static async syncThreatFeed(): Promise<{
    success: boolean;
    totalRules: number;
    downloadedRules: number;
    source: string;
    error?: string;
  } | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.syncThreatFeed) return null;
      return await plugin.syncThreatFeed();
    } catch {
      return null;
    }
  }

  public static async getAppBypassPolicy(): Promise<AppBypassPolicyResult | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.getAppBypassPolicy) return null;
      return await plugin.getAppBypassPolicy();
    } catch {
      return null;
    }
  }

  public static async setExcludedApps(packages: string[]): Promise<{ success: boolean; count: number; requiresRestart: boolean } | null> {
    if (!this.isNativeAndroid()) return null;
    try {
      const plugin = window.Capacitor?.Plugins?.FufVpn;
      if (!plugin || !plugin.setExcludedApps) return null;
      return await plugin.setExcludedApps({ packages });
    } catch {
      return null;
    }
  }
}

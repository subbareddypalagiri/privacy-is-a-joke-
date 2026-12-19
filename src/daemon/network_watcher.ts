/**
 * FUF Windows Network Adapter State Watcher
 * Detects sleep-wake transitions and Wi-Fi/Ethernet switches.
 * Only mutates Windows DNS when FUF_MANAGE_SYSTEM_DNS=1 (so Electron stays the
 * single authoritative DNS owner and never races with the daemon).
 */

import { exec } from 'child_process';

export class WindowsNetworkWatcher {
  private isWatching: boolean = false;
  private currentAdapter: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  public startWatching(): void {
    if (process.platform !== 'win32' || process.env.FUF_MANAGE_SYSTEM_DNS !== '1') {
      return;
    }
    if (this.isWatching) return;
    this.isWatching = true;

    this.timer = setInterval(() => {
      this.auditAdapterState();
    }, 10000);
    if (this.timer && typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    this.auditAdapterState();
  }

  public stopWatching(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.isWatching = false;
  }

  private auditAdapterState(): void {
    if (process.env.FUF_MANAGE_SYSTEM_DNS !== '1') {
      this.stopWatching();
      return;
    }
    exec(
      'powershell -NoProfile -Command "Get-NetAdapter | Where-Object { $_.Status -eq \'Up\' } | Select-Object -ExpandProperty Name -First 1"',
      (err, stdout) => {
        if (!err && stdout && stdout.trim()) {
          const activeName = stdout.trim();
          if (this.currentAdapter && activeName !== this.currentAdapter) {
            const previous = this.currentAdapter;
            console.log(`[FUF Network Watcher] Network switch detected: ${previous} -> ${activeName}. Restoring previous & rebinding active DNS...`);
            this.restoreAdapterDns(previous);
            this.currentAdapter = activeName;
            this.bindDnsToAdapter(activeName);
          } else if (!this.currentAdapter) {
            this.currentAdapter = activeName;
            this.bindDnsToAdapter(activeName);
          }
        }
      }
    );
  }

  private restoreAdapterDns(adapterName: string): void {
    const safeName = adapterName.replace(/"/g, '');
    exec(`netsh interface ip set dns name="${safeName}" source=dhcp && netsh interface ipv6 set dns name="${safeName}" source=dhcp && ipconfig /flushdns`, () => {});
  }

  private bindDnsToAdapter(adapterName: string): void {
    const safeName = adapterName.replace(/"/g, '');
    const cmd = `netsh interface ip set dns name="${safeName}" static 127.0.0.1 && netsh interface ip add dns name="${safeName}" 1.1.1.1 index=2 && netsh interface ipv6 set dns name="${safeName}" static ::1`;
    exec(cmd, (err) => {
      if (!err) {
        console.log(`[FUF Network Watcher] ✅ Auto-rebound DNS on ${safeName}`);
      }
    });
  }
}

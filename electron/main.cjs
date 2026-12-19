/**
 * FUF-404 Native Desktop Application (Electron)
 * Permission-gated startup: launches in safe standby inside its own native window,
 * requests explicit user consent for Administrator / DNS / optional firewall rules,
 * and automatically restores DHCP defaults on pause or exit.
 */

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog } = require('electron');
const crypto = require('crypto');
const path = require('path');
const { exec, execFile, execFileSync, fork } = require('child_process');
const fs = require('fs');
const http = require('http');

const SESSION_API_TOKEN = crypto.randomBytes(32).toString('hex');

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

let mainWindow = null;
let tray = null;
let daemonProcess = null;
let originalAdapterNames = [];
let protectionActive = false;
let staleRecoveryNeeded = false;
let cleanupCompleted = false;
let skipCleanupForRelaunch = false;

const JOURNAL_PATH = path.join(app.getPath('userData'), 'dns_rollback_journal.json');
const PREFS_PATH = path.join(app.getPath('userData'), 'fuf_preferences.json');
const LIFECYCLE_LOG_PATH = path.join(app.getPath('userData'), 'lifecycle.log');
const EXTENSION_DIR = path.join(__dirname, '../dist');

function lifecycleLog(msg) {
  try {
    fs.appendFileSync(LIFECYCLE_LOG_PATH, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {}
}

const FIREWALL_RULES = [
  { name: 'FUF_BLOCK_INTEL_ME_16992', proto: 'TCP', port: '16992' },
  { name: 'FUF_BLOCK_INTEL_ME_16993', proto: 'TCP', port: '16993' },
  { name: 'FUF_BLOCK_INTEL_ME_16994', proto: 'TCP', port: '16994' },
  { name: 'FUF_BLOCK_INTEL_ME_16995', proto: 'TCP', port: '16995' },
  { name: 'FUF_BLOCK_IPMI_623', proto: 'UDP', port: '623' },
  { name: 'FUF_BLOCK_IPMI_664', proto: 'UDP', port: '664' },
];

const DOT_BYPASS_RULES = [
  { name: 'FUF_BLOCK_DOT_TCP_853', proto: 'TCP', port: '853' },
  { name: 'FUF_BLOCK_DOT_UDP_853', proto: 'UDP', port: '853' },
];

function execAsync(cmd, timeout = 7000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '', error: err ? err.message : null });
    });
  });
}

function readPreferences() {
  try {
    if (fs.existsSync(PREFS_PATH)) {
      return {
        onboardingComplete: false,
        allowDnsRouting: true,
        allowRing3Firewall: false,
        allowDotPort853Block: false,
        ...JSON.parse(fs.readFileSync(PREFS_PATH, 'utf8')),
      };
    }
  } catch (e) {}
  return {
    onboardingComplete: false,
    allowDnsRouting: true,
    allowRing3Firewall: false,
    allowDotPort853Block: false,
  };
}

function savePreferences(patch) {
  const next = { ...readPreferences(), ...patch };
  try {
    fs.writeFileSync(PREFS_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch (e) {}
  return next;
}

async function checkIsAdmin() {
  if (process.platform !== 'win32') return true;
  const res = await execAsync('net session', 3000);
  return res.ok;
}

async function getAdaptersInfo() {
  if (process.platform !== 'win32') return [];
  const ps =
    "$list = Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object { " +
    "$idx = $_.ifIndex; $n = $_.Name; " +
    "$v4 = @(Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ServerAddresses); " +
    "$v6 = @(Get-DnsClientServerAddress -InterfaceIndex $idx -AddressFamily IPv6 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ServerAddresses); " +
    "[PSCustomObject]@{ name = $n; ipv4Dns = $v4; ipv6Dns = $v6 } }; " +
    "$list | ConvertTo-Json -Compress";
  const res = await execAsync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, 7000);
  if (!res.ok || !res.stdout.trim()) return [];
  try {
    const parsed = JSON.parse(res.stdout.trim());
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    originalAdapterNames = arr.map((a) => a.name).filter(Boolean);
    return arr;
  } catch {
    return [];
  }
}

function httpJson(method, pathname, bodyObj) {
  return new Promise((resolve) => {
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: 5354,
        path: pathname,
        method,
        timeout: 4500,
        headers: {
          'X-FUF-Token': SESSION_API_TOKEN,
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(data || '{}') });
          } catch {
            resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: {} });
          }
        });
      }
    );
    req.on('error', (err) => resolve({ ok: false, error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Daemon API timeout' });
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function applyRing3Firewall(enable) {
  if (process.platform !== 'win32') return false;
  for (const r of FIREWALL_RULES) {
    await execAsync(`netsh advfirewall firewall delete rule name="${r.name}"`, 3000);
    if (enable) {
      await execAsync(
        `netsh advfirewall firewall add rule name="${r.name}" dir=out action=block protocol=${r.proto} remoteport=${r.port}`,
        3000
      );
    }
  }
  return enable;
}

async function checkRing3Firewall() {
  if (process.platform !== 'win32') return false;
  const res = await execAsync('netsh advfirewall firewall show rule name="FUF_BLOCK_INTEL_ME_16992"', 3000);
  return res.ok && res.stdout.includes('FUF_BLOCK_INTEL_ME_16992');
}

function collectJournalAdapters() {
  try {
    if (!fs.existsSync(JOURNAL_PATH)) return [];
    const journal = JSON.parse(fs.readFileSync(JOURNAL_PATH, 'utf8'));
    return Array.isArray(journal.adapters) ? journal.adapters.filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function getAllLocalhostDnsAdapters() {
  if (process.platform !== 'win32') return [];
  const ps =
    "@(Get-DnsClientServerAddress -ErrorAction SilentlyContinue | " +
    "Where-Object { $_.ServerAddresses -contains '127.0.0.1' -or $_.ServerAddresses -contains '::1' } | " +
    "Select-Object -ExpandProperty InterfaceAlias -Unique) | ConvertTo-Json -Compress";
  const res = await execAsync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, 6000);
  if (!res.ok || !res.stdout.trim()) return [];
  try {
    const parsed = JSON.parse(res.stdout.trim());
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [parsed].filter(Boolean);
  } catch {
    return [];
  }
}

function getAllLocalhostDnsAdaptersSync() {
  if (process.platform !== 'win32') return [];
  try {
    const ps =
      "@(Get-DnsClientServerAddress -ErrorAction SilentlyContinue | " +
      "Where-Object { $_.ServerAddresses -contains '127.0.0.1' -or $_.ServerAddresses -contains '::1' } | " +
      "Select-Object -ExpandProperty InterfaceAlias -Unique) | ConvertTo-Json -Compress";
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
      timeout: 5000,
      windowsHide: true,
      encoding: 'utf8',
    });
    if (!out || !out.trim()) return [];
    const parsed = JSON.parse(out.trim());
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [parsed].filter(Boolean);
  } catch {
    return [];
  }
}

async function enableLocalDns() {
  if (process.platform !== 'win32') return { ok: true };
  const adapters = await getAdaptersInfo();
  const discovered = adapters.length > 0 ? adapters.map((a) => a.name) : ['Wi-Fi', 'Ethernet'];
  const merged = Array.from(new Set([...collectJournalAdapters(), ...originalAdapterNames, ...discovered]));
  originalAdapterNames = merged;

  // Write rollback journal BEFORE touching Windows DNS so crash recovery always knows every adapter
  try {
    fs.writeFileSync(
      JOURNAL_PATH,
      JSON.stringify({ timestamp: Date.now(), adapters: merged, status: 'ROUTED_TO_FUF' }),
      'utf8'
    );
  } catch (e) {}

  let boundCount = 0;
  for (const adapter of discovered) {
    const safe = String(adapter).replace(/"/g, '');
    const cmd = `netsh interface ip set dns name="${safe}" static 127.0.0.1 && netsh interface ip add dns name="${safe}" 1.1.1.1 index=2 && netsh interface ipv6 set dns name="${safe}" static ::1`;
    const r = await execAsync(cmd, 6000);
    if (r.ok) boundCount++;
  }
  await execAsync('ipconfig /flushdns', 3000);
  return { ok: boundCount > 0, adapters: discovered };
}

async function restoreDefaultDns() {
  if (process.platform !== 'win32') return true;
  const stuck = await getAllLocalhostDnsAdapters();
  const names = Array.from(new Set([...originalAdapterNames, ...collectJournalAdapters(), ...stuck, 'Wi-Fi']));

  let allOk = true;
  for (const adapter of names) {
    const safe = String(adapter).replace(/"/g, '');
    const r4 = await execAsync(`netsh interface ip set dns name="${safe}" source=dhcp`, 5000);
    const r6 = await execAsync(`netsh interface ipv6 set dns name="${safe}" source=dhcp`, 5000);
    if (!r4.ok && !r6.ok && stuck.includes(adapter)) {
      allOk = false;
    }
  }
  await execAsync('ipconfig /flushdns', 3000);

  const remaining = await getAllLocalhostDnsAdapters();
  if (allOk && remaining.length === 0) {
    try {
      if (fs.existsSync(JOURNAL_PATH)) fs.unlinkSync(JOURNAL_PATH);
    } catch (e) {}
    staleRecoveryNeeded = false;
    return true;
  }
  staleRecoveryNeeded = remaining.length > 0;
  return false;
}

async function applyDotBypassFirewall(enable) {
  if (process.platform !== 'win32') return false;
  for (const r of DOT_BYPASS_RULES) {
    await execAsync(`netsh advfirewall firewall delete rule name="${r.name}"`, 3000);
    if (enable) {
      await execAsync(
        `netsh advfirewall firewall add rule name="${r.name}" dir=out action=block protocol=${r.proto} remoteport=${r.port}`,
        3000
      );
    }
  }
  return enable;
}

async function checkDotBypassFirewall() {
  if (process.platform !== 'win32') return false;
  const res = await execAsync('netsh advfirewall firewall show rule name="FUF_BLOCK_DOT_TCP_853"', 3000);
  return res.ok && res.stdout.includes('FUF_BLOCK_DOT_TCP_853');
}

function removeFirewallRulesSync() {
  if (process.platform !== 'win32') return;
  let removed = 0;
  let failed = 0;
  for (const r of [...FIREWALL_RULES, ...DOT_BYPASS_RULES]) {
    try {
      execFileSync('netsh', ['advfirewall', 'firewall', 'delete', 'rule', `name=${r.name}`], {
        timeout: 3000,
        windowsHide: true,
        stdio: 'ignore',
      });
      removed++;
    } catch {
      failed++;
    }
  }
  lifecycleLog(`Firewall cleanup result: removed=${removed}, skipped_or_failed=${failed}`);
}

function restoreDefaultDnsSync(reason = 'cleanup') {
  if (process.platform !== 'win32') return true;
  const stuck = getAllLocalhostDnsAdaptersSync();
  const names = Array.from(new Set([...originalAdapterNames, ...collectJournalAdapters(), ...stuck, 'Wi-Fi']));
  lifecycleLog(`restoreDefaultDnsSync(${reason}) targets=${JSON.stringify(names)} stuck=${JSON.stringify(stuck)}`);

  for (const adapter of names) {
    const safe = String(adapter).replace(/"/g, '').replace(/'/g, "''");
    try {
      execFileSync('netsh', ['interface', 'ipv4', 'set', 'dnsservers', `name=${adapter}`, 'source=dhcp'], {
        timeout: 4000,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (e) {
      lifecycleLog(`netsh ipv4 reset note on ${adapter}: ${e.message}`);
    }
    try {
      execFileSync('netsh', ['interface', 'ipv6', 'set', 'dnsservers', `name=${adapter}`, 'source=dhcp'], {
        timeout: 4000,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (e) {
      lifecycleLog(`netsh ipv6 reset note on ${adapter}: ${e.message}`);
    }
    try {
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', `Set-DnsClientServerAddress -InterfaceAlias '${safe}' -ResetServerAddresses -ErrorAction SilentlyContinue`],
        { timeout: 5000, windowsHide: true, stdio: 'ignore' }
      );
    } catch (e) {
      lifecycleLog(`ResetServerAddresses note on ${adapter}: ${e.message}`);
    }
  }
  try {
    execFileSync('ipconfig', ['/flushdns'], { timeout: 3000, windowsHide: true, stdio: 'ignore' });
  } catch {}

  const remaining = getAllLocalhostDnsAdaptersSync();
  lifecycleLog(`restoreDefaultDnsSync(${reason}) remaining_loopback=${JSON.stringify(remaining)}`);
  if (remaining.length === 0) {
    try {
      if (fs.existsSync(JOURNAL_PATH)) fs.unlinkSync(JOURNAL_PATH);
    } catch {}
    staleRecoveryNeeded = false;
    return true;
  }
  staleRecoveryNeeded = true;
  return false;
}

async function recoverStaleDnsOnStartup() {
  if (process.platform !== 'win32') return;
  const hasJournal = fs.existsSync(JOURNAL_PATH);
  const stuckAdapters = await getAllLocalhostDnsAdapters();
  lifecycleLog(`startup recovery check: hasJournal=${hasJournal} stuck=${JSON.stringify(stuckAdapters)}`);
  if (!hasJournal && stuckAdapters.length === 0) {
    staleRecoveryNeeded = false;
    return;
  }

  const isAdmin = await checkIsAdmin();
  if (!isAdmin) {
    staleRecoveryNeeded = stuckAdapters.length > 0;
    lifecycleLog(`startup recovery skipped (not admin) stuck=${JSON.stringify(stuckAdapters)}`);
    console.warn('[FUF Recovery] Detected leftover loopback DNS from previous session; Admin privilege needed to restore DHCP:', stuckAdapters);
    return;
  }

  console.log('[FUF Recovery] Previous session exited without restoring DNS. Auto-recovering DHCP on:', stuckAdapters);
  const ok = restoreDefaultDnsSync('startup-recovery');
  removeFirewallRulesSync();
  lifecycleLog(`startup recovery finished ok=${ok}`);
  console.log(ok ? '[FUF Recovery] ✅ Clean DHCP recovery complete.' : '[FUF Recovery] ⚠️ Partial recovery; check adapter settings.');
}

function startDaemonStandby() {
  try {
    const rawDaemonPath = path.join(__dirname, '../dist/daemon.js');
    const unpackedDaemonPath = rawDaemonPath.replace('app.asar', 'app.asar.unpacked');
    const daemonPath = fs.existsSync(unpackedDaemonPath) ? unpackedDaemonPath : rawDaemonPath;
    if (!fs.existsSync(daemonPath)) {
      console.error('[FUF Desktop] Missing dist/daemon.js — run npm run build first.');
      return;
    }
    daemonProcess = fork(daemonPath, [], {
      cwd: app.getPath('userData'),
      env: {
        ...process.env,
        SHIELD_PORT: '53',
        FUF_DATA_DIR: app.getPath('userData'),
        FUF_MANAGE_SYSTEM_DNS: '0',
        FUF_START_STANDBY: '1',
        FUF_API_TOKEN: SESSION_API_TOKEN,
      },
      stdio: 'inherit',
    });
    daemonProcess.on('exit', (code) => {
      console.warn(`[FUF Desktop] Background daemon exited (code ${code}).`);
      daemonProcess = null;
    });
    console.log('[FUF Desktop] Daemon started in safe standby (awaiting user permission).');
  } catch (err) {
    console.error('[FUF Desktop] Daemon spawn error:', err);
  }
}

async function getSystemStatus() {
  const [isAdmin, adapters, daemonStats, firewallRulesActive, dotBlockActive] = await Promise.all([
    checkIsAdmin(),
    getAdaptersInfo(),
    httpJson('GET', '/api/stats'),
    checkRing3Firewall(),
    checkDotBypassFirewall(),
  ]);

  const dnsRoutedToFuf = adapters.some(
    (a) => Array.isArray(a.ipv4Dns) && a.ipv4Dns.includes('127.0.0.1')
  );
  const port53Active = Boolean(daemonStats.ok && daemonStats.data && daemonStats.data.running);
  protectionActive = port53Active && dnsRoutedToFuf;

  return {
    isElectron: true,
    isAdmin,
    adapters,
    daemonConnected: Boolean(daemonStats.ok),
    port53Active,
    dnsRoutedToFuf,
    firewallRulesActive,
    dotBlockActive,
    staleRecoveryNeeded: Boolean(staleRecoveryNeeded && !port53Active),
    extensionDir: EXTENSION_DIR,
    extensionReady: fs.existsSync(path.join(EXTENSION_DIR, 'manifest.json')),
    preferences: readPreferences(),
  };
}

function updateTrayMenu() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    { label: protectionActive ? 'FUF-404: Active (Protected)' : 'FUF-404: Standby (Paused)', enabled: false },
    { type: 'separator' },
    { label: 'Open FUF-404 App', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
    {
      label: protectionActive ? 'Pause Protection (Restore DHCP)' : 'Enable Protection',
      click: async () => {
        if (protectionActive) {
          await disableProtectionFlow();
        } else {
          await enableProtectionFlow({
            allowRing3Firewall: readPreferences().allowRing3Firewall,
            allowDotPort853Block: readPreferences().allowDotPort853Block,
          });
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit FUF-404 (Restore Network)',
      click: () => {
        quitAndRestore('tray-menu');
      },
    },
  ]);
  tray.setContextMenu(contextMenu);
}

async function enableProtectionFlow(options = {}) {
  const isAdmin = await checkIsAdmin();
  if (!isAdmin && process.platform === 'win32') {
    return {
      ok: false,
      needsAdmin: true,
      error: 'Administrator permission is required to bind Port 53 and route Windows DNS to 127.0.0.1.',
    };
  }

  const allowRing3Firewall = Boolean(options.allowRing3Firewall);
  const allowDotPort853Block = Boolean(options.allowDotPort853Block);
  savePreferences({ onboardingComplete: true, allowDnsRouting: true, allowRing3Firewall, allowDotPort853Block });

  const toggleRes = await httpJson('POST', '/api/toggle', { enabled: true });
  if (!toggleRes.ok || toggleRes.data?.success === false) {
    return {
      ok: false,
      error: toggleRes.data?.error || toggleRes.error || 'Could not start local DNS engine on Port 53.',
    };
  }

  const dnsRes = await enableLocalDns();
  if (allowRing3Firewall) {
    await applyRing3Firewall(true);
  }
  await applyDotBypassFirewall(allowDotPort853Block);
  protectionActive = Boolean(dnsRes.ok && toggleRes.data?.running);
  updateTrayMenu();
  const status = await getSystemStatus();
  return { ok: true, status };
}

async function disableProtectionFlow() {
  await restoreDefaultDns();
  await applyRing3Firewall(false);
  await applyDotBypassFirewall(false);
  await httpJson('POST', '/api/toggle', { enabled: false });
  protectionActive = false;
  updateTrayMenu();
  const status = await getSystemStatus();
  return { ok: true, status };
}

function registerIpcHandlers() {
  ipcMain.handle('fuf:get-api-token', async () => SESSION_API_TOKEN);
  ipcMain.handle('fuf:get-system-status', async () => getSystemStatus());
  ipcMain.handle('fuf:enable-protection', async (_event, options) => enableProtectionFlow(options));
  ipcMain.handle('fuf:disable-protection', async () => disableProtectionFlow());
  ipcMain.handle('fuf:quit-restore', async () => {
    setTimeout(() => quitAndRestore('header-button'), 50);
    return { ok: true };
  });
  ipcMain.handle('fuf:reset-onboarding', async () => {
    savePreferences({ onboardingComplete: false });
    return getSystemStatus();
  });
  ipcMain.handle('fuf:open-extension-folder', async () => {
    if (fs.existsSync(EXTENSION_DIR)) {
      await shell.openPath(EXTENSION_DIR);
      return { ok: true, path: EXTENSION_DIR };
    }
    return { ok: false, error: 'Extension dist folder not found.' };
  });
  ipcMain.handle('fuf:open-external', async (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('fuf:relaunch-admin', async () => {
    if (process.platform !== 'win32') return { ok: false, error: 'Only supported on Windows.' };
    const exe = process.execPath.replace(/'/g, "''");
    const appArg = app.isPackaged ? '' : `'${app.getAppPath().replace(/'/g, "''")}'`;
    const psCmd = appArg
      ? `Start-Process -FilePath '${exe}' -ArgumentList ${appArg} -Verb RunAs`
      : `Start-Process -FilePath '${exe}' -Verb RunAs`;
    lifecycleLog(`relaunch-admin requested: isPackaged=${app.isPackaged} exe=${process.execPath}`);

    // Release single-instance lock BEFORE spawning elevated instance so it never self-exits
    try { app.releaseSingleInstanceLock(); } catch {}

    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-Command', psCmd], { windowsHide: true }, (err, _stdout, stderr) => {
        if (!err) {
          lifecycleLog('relaunch-admin UAC launch succeeded; exiting old instance immediately.');
          skipCleanupForRelaunch = true;
          app.isQuitting = true;
          if (daemonProcess) {
            try { daemonProcess.kill(); } catch {}
            daemonProcess = null;
          }
          resolve({ ok: true });
          setTimeout(() => app.exit(0), 100);
        } else {
          const msg = (stderr && stderr.trim()) || err.message || 'UAC elevation was cancelled or failed.';
          lifecycleLog(`relaunch-admin failed: ${msg}`);
          resolve({ ok: false, error: msg });
        }
      });
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 920,
    minHeight: 660,
    title: 'FUF-404 — Privacy Shield',
    backgroundColor: '#000000',
    icon: path.join(__dirname, '../public/icons/icon128.png'),
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  const rendererLogPath = path.join(app.getPath('userData'), 'renderer.log');
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    try { fs.appendFileSync(rendererLogPath, `[FAIL-LOAD] ${new Date().toISOString()} ${code} ${desc} ${url}\n`); } catch {}
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    try { fs.appendFileSync(rendererLogPath, `[RENDER-GONE] ${new Date().toISOString()} ${JSON.stringify(details)}\n`); } catch {}
  });

  const localDashboard = path.join(__dirname, '../dist/dashboard.html');
  const devServerUrl = 'http://localhost:5173/dashboard.html';

  mainWindow.loadFile(localDashboard).catch(() => {
    mainWindow.loadURL(devServerUrl).catch((err) => {
      console.warn('[FUF Desktop] Dashboard load note:', err.message);
    });
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (app.isQuitting) return true;
    if (protectionActive || fs.existsSync(JOURNAL_PATH)) {
      event.preventDefault();
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['Quit & Restore Wi-Fi', 'Keep Running in Tray', 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        title: 'FUF-404 — Close Window',
        message: 'Protection is currently active on your Windows DNS.',
        detail: 'Choose "Quit & Restore Wi-Fi" to safely restore automatic DHCP DNS and exit, or keep FUF-404 running in the system tray.',
      });
      if (choice === 0) {
        quitAndRestore('window-close-dialog');
      } else if (choice === 1) {
        lifecycleLog('User chose Keep Running in Tray.');
        mainWindow.hide();
      }
      return false;
    }
    quitAndRestore('window-close-standby');
    return false;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, '../public/icons/icon16.png');
  tray = new Tray(iconPath);
  tray.setToolTip('FUF-404 — On-Device Privacy Shield');
  updateTrayMenu();
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  await recoverStaleDnsOnStartup();
  registerIpcHandlers();
  startDaemonStandby();
  createWindow();
  try {
    createTray();
  } catch (e) {}

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

function performSynchronousCleanup(reason = 'before-quit') {
  if (skipCleanupForRelaunch) {
    lifecycleLog(`performSynchronousCleanup(${reason}) skipped for admin relaunch.`);
    return;
  }
  if (cleanupCompleted) return;
  cleanupCompleted = true;
  lifecycleLog(`performSynchronousCleanup(${reason}) protectionActive=${protectionActive} hasJournal=${fs.existsSync(JOURNAL_PATH)}`);
  if (protectionActive || fs.existsSync(JOURNAL_PATH)) {
    restoreDefaultDnsSync(reason);
    removeFirewallRulesSync();
    protectionActive = false;
  } else {
    // Still verify no stray FUF firewall rules were left active
    removeFirewallRulesSync();
  }
  if (daemonProcess) {
    try { daemonProcess.kill(); } catch {}
    daemonProcess = null;
  }
  lifecycleLog(`performSynchronousCleanup(${reason}) completed.`);
}

function quitAndRestore(reason = 'explicit-quit') {
  if (app.isQuitting) return;
  app.isQuitting = true;
  lifecycleLog(`quitAndRestore(${reason}) triggered.`);
  performSynchronousCleanup(reason);
  app.quit();
}

app.on('before-quit', () => {
  performSynchronousCleanup('before-quit');
});

app.on('session-end', () => {
  performSynchronousCleanup('windows-session-end');
});

process.on('SIGINT', () => {
  quitAndRestore('SIGINT');
  process.exit(0);
});

process.on('SIGTERM', () => {
  quitAndRestore('SIGTERM');
  process.exit(0);
});

app.on('window-all-closed', () => {
  // Keep resident in system tray so users can resume or quit cleanly
});

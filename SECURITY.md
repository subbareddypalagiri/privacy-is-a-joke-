# Security Policy & Architecture Overview — FUF-404

## Supported Versions

| Component | Version | Status |
| --- | --- | --- |
| Windows Desktop (`FUF.exe` / Electron 34) | `v1.0.0` | Active |
| Android Split-Tunnel DNS Firewall (`VpnService`) | `v1.0.0` | Active |
| Chrome / Edge MV3 Browser Extension | `v1.0.0` | Active |
| Local Control Daemon (`:5354` + DNS `:53`) | `v1.0.0` | Active |

---

## Threat Model & Defenses

### 1. Local Control API Hardening (`src/daemon/daemon_api.ts`)
- **Loopback Isolation:** All control/admin routes (`/api/stats`, `/api/toggle`, `/api/filter/*`, `/api/rules/*`, `/api/report/export`, `/api/probe`, `/api/ml/classify`, `/api/quantum/stats`, `/api/zk/proof`) strictly reject non-loopback remote addresses with `HTTP 403`.
- **Origin Allowlist:** Control routes do not emit wildcard CORS (`Access-Control-Allow-Origin: *`); only `localhost`, `127.0.0.1`, `file://`, and `null` (Electron packaged renderer) are reflected.
- **Per-Session Token Auth:** Electron generates a fresh 256-bit CSPRNG token (`crypto.randomBytes(32)`) on every launch, passes it via `FUF_API_TOKEN` to the forked daemon, and exposes it through `contextBridge` (`window.fufNative.getApiToken()`). Mutating `POST` routes (`/api/toggle`, `/api/filter/sync`, `/api/rules/add`, `/api/rules/remove`) verify `X-FUF-Token` using `crypto.timingSafeEqual` and return `HTTP 401` on mismatch.
- **LAN-Safe Pairing Routes:** Only `/dns-query`, `/api/mobile/lan-status`, `/api/mobile/profile.mobileconfig`, and `/api/mobile/android` remain reachable on the LAN. Set `FUF_LAN_DOH=0` to bind `:5354` strictly to `127.0.0.1`.

### 2. Electron Packaging & Browser Hardening
- **`asar: true`** enabled in `package.json` with `asarUnpack` limited to `dist/daemon.js`, `dist/content_scripts/**`, and icons.
- **Strict Content Security Policy (CSP)** enforced on `dashboard.html` restricting script/style/connect targets.
- **`nodeIntegration: false`** and **`contextIsolation: true`** enforced in `BrowserWindow`.
- **Crash-Safe Network Rollback:** Before switching any adapter to `127.0.0.1` / `::1`, Electron writes `dns_rollback_journal.json`, restores DHCP on Pause / Quit / `SIGINT` / `SIGTERM` / `session-end`, removes optional firewall rules, and auto-recovers stale loopback adapters on next Admin launch.

### 3. Real Post-Quantum Cryptography (`@noble/post-quantum`)
- **Key Encapsulation:** Real **NIST FIPS 203 `ML-KEM-768`** (`pk=1184B`, `sk=2400B`, `ct=1088B`, `ss=32B`) and `ML-KEM-1024` via audited pure-TypeScript `@noble/post-quantum/ml-kem.js`.
- **Digital Signatures:** Real **NIST FIPS 204 `ML-DSA-87`** (`pk=2592B`, `sk=4896B`, `sig=4627B`) via `@noble/post-quantum/ml-dsa.js`, rejecting any single-bit message or signature tamper.
- No custom hand-rolled lattice math is used for cryptographic claims.

### 4. On-Device ML, Differential Privacy & Bypass Mitigations
- **9-Feature Logistic Metadata Classifier (`src/core/traffic_ml_classifier.ts`):** Evaluates Shannon entropy, digit/hyphen/label depth, tracker keywords, first-party proxy path patterns, and recent sinkhole ratio on-device without exporting DNS logs.
- **Local Differential Privacy Telemetry (`src/core/local_dp_telemetry.ts`):** Applies calibrated `Laplace(sensitivity / ε)` noise (`ε = 0.5` per exported metric, `ε_max = 5.0` budget) to `/api/report/export` JSON/CSV summaries.
- **Per-Site Email Alias Helper (`src/core/email_alias_helper.ts`):** Deterministic zero-server SHA3-256 alias builder helping users decouple account identities across e-commerce and social platforms.
- **Optional DoT Port-853 Blocker (Windows):** Consent-gated outbound `TCP/UDP 853` Windows Firewall rules (`FUF_BLOCK_DOT_TCP_853`, `FUF_BLOCK_DOT_UDP_853`) removed automatically on Pause or Exit.
- **Per-App VPN Bypass (Android):** Uses `<queries>` for `MAIN`/`LAUNCHER` intent visibility (no `QUERY_ALL_PACKAGES` permission) and `VpnService.Builder.addDisallowedApplication()`.

---

## Reproducible 48-Hour Field Trial Logging
The daemon writes anonymized latency/zone/action records (no raw browsing history URLs) to `<FUF_DATA_DIR>/field_trial.jsonl`. Generate summary Markdown tables (P50/P95/P99 latency, suppression %, Zone-A pass count, category breakdown) with:

```bash
npx tsx scripts/analyze_field_trial.ts path/to/field_trial.jsonl
```

---

## Optional Production Code Signing Secrets (CI/CD)
Unsigned builds continue to succeed automatically when secrets are unset. To ship OS-trusted signed releases via `.github/workflows/ci.yml`, configure:

- **Windows (`electron-builder`):** `CSC_LINK` (base64 `.pfx`/`.p12`), `CSC_KEY_PASSWORD`
- **Android (`Gradle`):** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

---

## Honest Architectural Boundaries
- **Server-Side Identity Linkage:** When two platforms share the same phone number or email on their backend servers (e.g., Flipkart ↔ Instagram via phone/OTP login), no client-side firewall can block server-to-server database joins. Use distinct aliases/emails where feasible.
- **Native iOS App:** Building a full on-device iOS `NEPacketTunnelProvider` / `NEDNSProxyProvider` app requires macOS, Xcode, and a paid Apple Developer Program account (USD 99/year). Non-macOS environments currently ship RFC 8484 `.mobileconfig` LAN DoH profiles.
- **Literal-IP Kernel Inspection (Windows):** Full packet-level interception of hardcoded literal-IP traffic bypassing DNS requires a signed C/C++ WFP / WinDivert kernel driver. Windows builds currently enforce dual-stack DNS sinkholing plus optional Port-853 DoT blocking.
- **48-Hour Multi-Carrier Evaluation:** The JSONL logger and analyzer script are shipped and verified; real-world 48-hour smartphone/laptop datasets must be recorded directly on physical hardware across target carriers (Wi-Fi / 4G / 5G).

---

## Reporting a Vulnerability
Please report security issues privately through GitHub Security Advisories on this repository rather than opening public issues with exploit details.

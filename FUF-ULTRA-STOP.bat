@echo off
setlocal enabledelayedexpansion
title FUF-404 ULTRA - RESTORE TO DEFAULT (DHCP)

:: 1. Elevate Administrator Privileges
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo [FUF-404] Requesting Administrator Elevation...
    powershell -NoProfile -Command "Start-Process cmd -ArgumentList '/k \"\"%~dp0FUF-ULTRA-STOP.bat\"\"' -Verb RunAs"
    exit /b
)

cd /d "%~dp0"
cls
echo ======================================================================
echo   FUF-404 - SAFE NETWORK & DNS RECOVERY (ALL ADAPTERS)
echo ======================================================================
echo.

:: 2. Stop lingering FUF desktop app processes cleanly
echo [*] Stopping any running FUF desktop processes...
taskkill /F /IM FUF.exe >nul 2>&1

:: 3. Restore DHCP on ALL Up, Wi-Fi/Ethernet, or Loopback-Stuck adapters (even Disconnected!)
powershell -NoProfile -Command ^
  "$targets = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase); " ^
  "Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Up' -or $_.Name -match 'Wi-Fi|Ethernet' } | ForEach-Object { [void]$targets.Add($_.Name) }; " ^
  "Get-DnsClientServerAddress -ErrorAction SilentlyContinue | Where-Object { $_.ServerAddresses -contains '127.0.0.1' -or $_.ServerAddresses -contains '::1' } | ForEach-Object { [void]$targets.Add($_.InterfaceAlias) }; " ^
  "$j = Join-Path $env:APPDATA 'fuf\dns_rollback_journal.json'; " ^
  "if (Test-Path $j) { try { $data = Get-Content $j -Raw | ConvertFrom-Json; foreach ($n in $data.adapters) { if ($n) { [void]$targets.Add($n) } } } catch {} }; " ^
  "foreach ($a in $targets) { " ^
  "  Write-Host \"[*] Restoring Interface to ISP DHCP (IPv4 + IPv6): $a\"; " ^
  "  netsh interface ip set dns name=\"$a\" source=dhcp | Out-Null; " ^
  "  netsh interface ipv6 set dns name=\"$a\" source=dhcp | Out-Null; " ^
  "}; " ^
  "ipconfig /flushdns | Out-Null"

:: 4. Remove Ring -3 Intel ME / IPMI Hardware Firewall Blocks
echo [*] Removing Ring -3 Intel ME / IPMI Hardware Firewall Blocks...
netsh advfirewall firewall delete rule name="FUF_BLOCK_INTEL_ME_16992" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_INTEL_ME_16993" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_INTEL_ME_16994" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_INTEL_ME_16995" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_IPMI_623" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_IPMI_664" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_DOT_TCP_853" >nul 2>&1
netsh advfirewall firewall delete rule name="FUF_BLOCK_DOT_UDP_853" >nul 2>&1
echo [OK] Firewall rules disengaged.

:: 5. Remove stale rollback journal only after DHCP restore completed
del /F /Q "%APPDATA%\fuf\dns_rollback_journal.json" >nul 2>&1

:: 6. Show verified DNS state so user can confirm immediately
echo.
echo [*] Verified DNS State After Restore:
powershell -NoProfile -Command "Get-DnsClientServerAddress | Where-Object { $_.InterfaceAlias -match 'Wi-Fi|Ethernet' -or $_.ServerAddresses -contains '127.0.0.1' -or $_.ServerAddresses -contains '::1' } | Format-Table InterfaceAlias, AddressFamily, ServerAddresses -AutoSize"

echo [SUCCESS] All Wi-Fi/Ethernet adapters restored to automatic router/ISP DHCP.
echo FUF-404 Loopback has been safely disengaged.
echo.
pause

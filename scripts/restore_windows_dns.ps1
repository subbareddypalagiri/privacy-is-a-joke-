# FUF Windows One-Click DNS Restore Script
# Safely restores ALL Up, Wi-Fi/Ethernet, and loopback-stuck (even Disconnected) adapters to DHCP.

Write-Host "FUF - Restoring Network DNS to Automatic DHCP (All Adapters)..." -ForegroundColor Cyan

$targets = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
Get-NetAdapter -ErrorAction SilentlyContinue |
    Where-Object { $_.Status -eq "Up" -or $_.Name -match "Wi-Fi|Ethernet" } |
    ForEach-Object { [void]$targets.Add($_.Name) }
Get-DnsClientServerAddress -ErrorAction SilentlyContinue |
    Where-Object { $_.ServerAddresses -contains "127.0.0.1" -or $_.ServerAddresses -contains "::1" } |
    ForEach-Object { [void]$targets.Add($_.InterfaceAlias) }

$journalPath = Join-Path $env:APPDATA "fuf\dns_rollback_journal.json"
if (Test-Path $journalPath) {
    try {
        $j = Get-Content $journalPath -Raw | ConvertFrom-Json
        foreach ($n in $j.adapters) { if ($n) { [void]$targets.Add($n) } }
    } catch {}
}

if ($targets.Count -eq 0) {
    Write-Host "No target adapters found." -ForegroundColor Yellow
    exit 1
}

foreach ($name in $targets) {
    try {
        Write-Host "  Restoring: $name" -ForegroundColor Gray
        netsh interface ip set dns name="$name" source=dhcp | Out-Null
        netsh interface ipv6 set dns name="$name" source=dhcp | Out-Null
    } catch {
        Write-Host "  Warning resetting $name : $_" -ForegroundColor Yellow
    }
}

ipconfig /flushdns | Out-Null

$remaining = Get-DnsClientServerAddress -ErrorAction SilentlyContinue |
    Where-Object { $_.ServerAddresses -contains "127.0.0.1" -or $_.ServerAddresses -contains "::1" }
if (-not $remaining) {
    Remove-Item $journalPath -Force -ErrorAction SilentlyContinue
    Write-Host "All network adapters restored cleanly to automatic DHCP defaults." -ForegroundColor Green
} else {
    Write-Host "Some adapters still show loopback DNS (run as Administrator):" -ForegroundColor Red
    $remaining | Format-Table InterfaceAlias, AddressFamily, ServerAddresses -AutoSize
    exit 1
}

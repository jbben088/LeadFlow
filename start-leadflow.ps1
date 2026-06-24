# LeadFlow Startup Script
# Starts the Node server on port 3031 and a Cloudflare tunnel for remote access.
# Usage: Right-click > "Run with PowerShell"  OR  powershell -File start-leadflow.ps1

$ProjectDir = $PSScriptRoot
$ServerScript = Join-Path $ProjectDir "server.js"
$NodeExe = (Get-Command node -ErrorAction SilentlyContinue)?.Source
$CloudflaredExe = (Get-Command cloudflared -ErrorAction SilentlyContinue)?.Source

if (-not $NodeExe) {
    Write-Host "ERROR: node.exe not found. Install Node.js and try again." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

# ── Start Node server ──────────────────────────────────────────────────────────
Write-Host ""
Write-Host "Starting LeadFlow server..." -ForegroundColor Cyan
$nodeProc = Start-Process -FilePath $NodeExe `
    -ArgumentList $ServerScript `
    -WorkingDirectory $ProjectDir `
    -PassThru `
    -NoNewWindow

Start-Sleep -Seconds 2

if ($nodeProc.HasExited) {
    Write-Host "ERROR: Node server failed to start. Check server.js for errors." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

Write-Host "  LeadFlow running at http://localhost:3031  (PID $($nodeProc.Id))" -ForegroundColor Green

# ── Start Cloudflare Tunnel ────────────────────────────────────────────────────
if (-not $CloudflaredExe) {
    Write-Host ""
    Write-Host "WARNING: cloudflared not found. Skipping tunnel." -ForegroundColor Yellow
    Write-Host "  Install with:  winget install --id Cloudflare.cloudflared" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "LeadFlow is running locally only. Press Ctrl+C to stop." -ForegroundColor Green
    Wait-Process -Id $nodeProc.Id
    exit 0
}

Write-Host ""
Write-Host "Starting Cloudflare tunnel to http://localhost:3031..." -ForegroundColor Cyan
Write-Host "  (The public URL will appear below in ~5 seconds)" -ForegroundColor DarkGray
Write-Host ""

# Quick tunnel — no config required; generates a *.trycloudflare.com URL
# To use a named tunnel instead, replace the line below with:
#   cloudflared tunnel run <your-tunnel-name>
$cfProc = Start-Process -FilePath $CloudflaredExe `
    -ArgumentList "tunnel", "--url", "http://localhost:3031" `
    -PassThru `
    -NoNewWindow

Write-Host "  Cloudflare tunnel running  (PID $($cfProc.Id))" -ForegroundColor Green
Write-Host ""
Write-Host "─────────────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host "  Share the trycloudflare.com URL above with colleagues." -ForegroundColor White
Write-Host "  Press Ctrl+C to stop both server and tunnel." -ForegroundColor DarkGray
Write-Host "─────────────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host ""

# Wait for either process to exit; stop the other when one stops
try {
    while (-not $nodeProc.HasExited -and -not $cfProc.HasExited) {
        Start-Sleep -Seconds 2
    }
} finally {
    Write-Host "Shutting down..." -ForegroundColor Yellow
    if (-not $nodeProc.HasExited) { Stop-Process -Id $nodeProc.Id -ErrorAction SilentlyContinue }
    if (-not $cfProc.HasExited)   { Stop-Process -Id $cfProc.Id   -ErrorAction SilentlyContinue }
    Write-Host "Done." -ForegroundColor Green
}

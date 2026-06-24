# LeadFlow Startup Script
# Starts the Node server on port 3031 and an ngrok tunnel for remote access.
# Usage: Double-click start-leadflow.bat  OR  powershell -File start-leadflow.ps1

$ProjectDir  = $PSScriptRoot
$ServerScript = Join-Path $ProjectDir "server.js"
$_nodeCmd  = Get-Command node  -ErrorAction SilentlyContinue; $NodeExe  = if ($_nodeCmd)  { $_nodeCmd.Source  } else { $null }
$_ngrokCmd = Get-Command ngrok -ErrorAction SilentlyContinue; $NgrokExe = if ($_ngrokCmd) { $_ngrokCmd.Source } else { $null }
$NgrokDomain = "villain-snowbound-busybody.ngrok-free.dev"

if (-not $NodeExe) {
    Write-Host "ERROR: node.exe not found. Install Node.js and try again." -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

# ── Start Node server ──────────────────────────────────────────────────────────
Write-Host ""
Write-Host "Starting LeadFlow server..." -ForegroundColor Cyan
$nodeProc = Start-Process -FilePath $NodeExe `
    -ArgumentList "`"$ServerScript`"" `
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

# ── Start ngrok tunnel ─────────────────────────────────────────────────────────
if (-not $NgrokExe) {
    Write-Host ""
    Write-Host "WARNING: ngrok not found. Skipping tunnel." -ForegroundColor Yellow
    Write-Host "  Install with:  winget install --id Ngrok.Ngrok" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "LeadFlow is running locally only. Press Ctrl+C to stop." -ForegroundColor Green
    Wait-Process -Id $nodeProc.Id
    exit 0
}

Write-Host ""
Write-Host "Starting ngrok tunnel..." -ForegroundColor Cyan
Write-Host ""

$ngrokProc = Start-Process -FilePath $NgrokExe `
    -ArgumentList "http", "--domain=$NgrokDomain", "3031" `
    -PassThru `
    -NoNewWindow

Start-Sleep -Seconds 3

Write-Host ""
Write-Host "─────────────────────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host "  Local:   http://localhost:3031" -ForegroundColor Green
Write-Host "  Remote:  https://$NgrokDomain" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Share this with colleagues:" -ForegroundColor White
Write-Host "  https://$NgrokDomain" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Press Ctrl+C to stop both server and tunnel." -ForegroundColor DarkGray
Write-Host "─────────────────────────────────────────────────────────────" -ForegroundColor DarkGray
Write-Host ""

# Keep running until either process exits, then stop both
try {
    while (-not $nodeProc.HasExited -and -not $ngrokProc.HasExited) {
        Start-Sleep -Seconds 2
    }
} finally {
    Write-Host "Shutting down..." -ForegroundColor Yellow
    if (-not $nodeProc.HasExited)  { Stop-Process -Id $nodeProc.Id  -ErrorAction SilentlyContinue }
    if (-not $ngrokProc.HasExited) { Stop-Process -Id $ngrokProc.Id -ErrorAction SilentlyContinue }
    Write-Host "Done." -ForegroundColor Green
}

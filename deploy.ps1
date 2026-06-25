# LeadFlow Deploy Script
# Run after any code change to push updates to the server
# Claude runs this automatically after editing leads.html or server.js

$ip  = "107.20.184.249"
$key = "C:\Users\BlairBass\.ssh\leadflow.pem"
$src = "C:\Users\BlairBass\Claude Leads"

Write-Host "Uploading files..." -ForegroundColor Cyan
scp -i $key "$src\server.js" ubuntu@${ip}:/opt/leadflow/
scp -i $key "$src\leads.html" ubuntu@${ip}:/opt/leadflow/

Write-Host "Restarting LeadFlow service..." -ForegroundColor Cyan
ssh -i $key ubuntu@${ip} "sudo systemctl restart leadflow && sudo systemctl status leadflow --no-pager"

Write-Host ""
Write-Host "Deploy complete. LeadFlow is live at http://100.84.177.46:3031" -ForegroundColor Green

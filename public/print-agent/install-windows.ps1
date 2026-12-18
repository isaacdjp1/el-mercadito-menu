# El Mercadito — Kitchen Print Agent installer for Windows 10/11.
# Run in PowerShell AS ADMINISTRATOR from the folder that contains el-mercadito-print-agent.mjs:
#   powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Code ABCD-EFGH
# It copies the agent to C:\Program Files\ElMercaditoPrintAgent, pairs it with the code from
# Admin -> Devices & Printers, and registers a scheduled task that starts it when Windows starts
# and restarts it if it stops. Nothing else on the PC is changed.
param(
  [Parameter(Mandatory = $true)][string]$Code,
  [string]$Server = "https://www.elmercaditomenu.com"
)
$ErrorActionPreference = "Stop"

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "Node.js is not installed. Install the LTS version from https://nodejs.org and run this again." }
$major = [int]((& $node -p "process.versions.node.split('.')[0]"))
if ($major -lt 18) { throw "Node.js 18 or newer is required (found $major)." }

$dir = Join-Path $env:ProgramFiles "ElMercaditoPrintAgent"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item -Force (Join-Path $PSScriptRoot "el-mercadito-print-agent.mjs") $dir
$agent = Join-Path $dir "el-mercadito-print-agent.mjs"

# Data folder (device token, journal): readable by Administrators and SYSTEM only.
$data = Join-Path $env:ProgramData "ElMercaditoPrintAgent"
New-Item -ItemType Directory -Force -Path $data | Out-Null
icacls $data /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F" | Out-Null

& $node $agent pair --server $Server --code $Code
if ($LASTEXITCODE -ne 0) { throw "Pairing failed. Create a new code in Admin -> Devices & Printers and try again." }

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$agent`" run" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName "El Mercadito Print Agent" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName "El Mercadito Print Agent"

Write-Host ""
Write-Host "Installed. The agent now runs in the background and starts with Windows." -ForegroundColor Green
Write-Host "Next: in Admin -> Devices & Printers choose the printer and press 'Test print'."

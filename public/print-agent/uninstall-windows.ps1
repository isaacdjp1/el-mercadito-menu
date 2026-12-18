# Removes the El Mercadito Print Agent from this PC (run as Administrator).
# Also remove the printer in Admin -> Devices & Printers so its token stops working.
$ErrorActionPreference = "SilentlyContinue"
Stop-ScheduledTask -TaskName "El Mercadito Print Agent"
Unregister-ScheduledTask -TaskName "El Mercadito Print Agent" -Confirm:$false
Remove-Item -Recurse -Force (Join-Path $env:ProgramFiles "ElMercaditoPrintAgent")
Remove-Item -Recurse -Force (Join-Path $env:ProgramData "ElMercaditoPrintAgent")
Write-Host "El Mercadito Print Agent removed."

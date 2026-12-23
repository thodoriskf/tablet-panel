# One-time admin setup for the tablet panel. Run elevated.
$ErrorActionPreference = 'Continue'
$dir  = $PSScriptRoot
$pyw  = Join-Path $dir '.venv\Scripts\pythonw.exe'
$user = "$env:USERDOMAIN\$env:USERNAME"
Start-Transcript -Path (Join-Path $dir 'setup_admin.log') -Force | Out-Null

# 1. Let the tablet in: home network = Private, port 8765 open only to devices on the local network
Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public' | ForEach-Object {
    Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private
    "network '$($_.Name)' on $($_.InterfaceAlias) -> Private"
}
Remove-NetFirewallRule -DisplayName 'Tablet Panel (8765)' -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName 'Tablet Panel (8765)' -Direction Inbound -Protocol TCP -LocalPort 8765 `
    -RemoteAddress LocalSubnet -Profile Private -Action Allow | Out-Null
"firewall rule added"

# 2. PawnIO: the signed driver LibreHardwareMonitor uses to read CPU temperature
winget install --id namazso.PawnIO -e --accept-source-agreements --accept-package-agreements --disable-interactivity

# 3. Scheduled tasks
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
# 3a. panel server at logon (normal rights)
$a = New-ScheduledTaskAction -Execute $pyw -Argument "`"$dir\server.py`"" -WorkingDirectory $dir
$t = New-ScheduledTaskTrigger -AtLogOn -User $user
$p = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'TabletPanel Server' -Action $a -Trigger $t -Principal $p -Settings $settings -Force | Out-Null
"task 'TabletPanel Server' registered"
# 3b. sensor helper, on demand, elevated (started by the server only while the tablet is watching)
$a = New-ScheduledTaskAction -Execute $pyw -Argument "`"$dir\sensors_helper.py`"" -WorkingDirectory $dir
$p = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
Register-ScheduledTask -TaskName 'TabletPanel Sensors' -Action $a -Principal $p -Settings $settings -Force | Out-Null
"task 'TabletPanel Sensors' registered"

Stop-Transcript | Out-Null

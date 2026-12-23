# Installs Panel.apk on the tablet over USB and grants what it needs, then opens it.
$ErrorActionPreference = 'Stop'
$adb = (Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Google.PlatformTools_*\platform-tools\adb.exe" | Select-Object -First 1).FullName
$pkg = 'com.tabletpanel.app'
& $adb -d wait-for-device
& $adb -d install -r "$PSScriptRoot\Panel.apk"
& $adb -d shell pm grant $pkg com.termux.permission.RUN_COMMAND          # start the Termux server
& $adb -d shell appops set $pkg SYSTEM_ALERT_WINDOW allow                # come to the front at boot
& $adb -d shell dumpsys deviceidle whitelist +$pkg | Out-Null            # no battery-saver kills
& $adb -d shell am start -n "$pkg/.MainActivity"
"installed and opened"

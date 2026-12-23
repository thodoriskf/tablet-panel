# Builds Panel.apk without Gradle.
# -Toolchain is a folder with a portable JDK 17 (jdk\) and the Android SDK 34 (sdk\).
# The signing password comes from the environment variable PANEL_KEY_PASSWORD.
param([string]$Toolchain = "$HOME\Android")
$ErrorActionPreference = 'Stop'
if (-not $env:PANEL_KEY_PASSWORD) { throw 'set PANEL_KEY_PASSWORD first' }
$tc   = $Toolchain
$bt   = "$tc\sdk\build-tools\34.0.0"
$jar  = "$tc\sdk\platforms\android-34\android.jar"
$env:JAVA_HOME = "$tc\jdk"; $env:Path = "$tc\jdk\bin;$env:Path"
$here = $PSScriptRoot
$out  = Join-Path $here 'build'
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$out\res", "$out\classes", "$out\gen", "$out\dex" | Out-Null
function Assert-Ok($what) { if ($LASTEXITCODE) { throw "$what failed ($LASTEXITCODE)" } }

& "$bt\aapt2.exe" compile --dir "$here\res" -o "$out\res.zip"; Assert-Ok 'aapt2 compile'
& "$bt\aapt2.exe" link -o "$out\unsigned.apk" -I $jar --manifest "$here\AndroidManifest.xml" `
    --java "$out\gen" "$out\res.zip"; Assert-Ok 'aapt2 link'

$src = Get-ChildItem -Recurse "$here\src", "$out\gen" -Filter *.java | ForEach-Object FullName
& javac --release 11 -classpath $jar -d "$out\classes" -Xlint:-options @src; Assert-Ok 'javac'

$classes = Get-ChildItem -Recurse "$out\classes" -Filter *.class | ForEach-Object FullName
& "$bt\d8.bat" --release --min-api 28 --lib $jar --output "$out\dex" @classes; Assert-Ok 'd8'

Push-Location "$out\dex"; & "$tc\jdk\bin\jar.exe" uf "$out\unsigned.apk" classes.dex; Pop-Location; Assert-Ok 'add dex'
& "$bt\zipalign.exe" -f -p 4 "$out\unsigned.apk" "$out\aligned.apk"; Assert-Ok 'zipalign'

# one fixed key, kept next to the toolchain: updates must be signed with the same key to install over the old app
$ks = "$tc\panel.keystore"
if (-not (Test-Path $ks)) {
    & keytool -genkeypair -keystore $ks -storepass:env PANEL_KEY_PASSWORD -keypass:env PANEL_KEY_PASSWORD -alias panel -keyalg RSA `
        -keysize 2048 -validity 10000 -dname 'CN=Panel'; Assert-Ok 'keytool'
}
& "$bt\apksigner.bat" sign --ks $ks --ks-pass env:PANEL_KEY_PASSWORD --key-pass env:PANEL_KEY_PASSWORD `
    --out "$here\Panel.apk" "$out\aligned.apk"; Assert-Ok 'apksigner'
& "$bt\apksigner.bat" verify "$here\Panel.apk"; Assert-Ok 'verify'
"built {0} ({1:N0} KB)" -f "$here\Panel.apk", ((Get-Item "$here\Panel.apk").Length / 1KB)

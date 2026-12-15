$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path "$PSScriptRoot\..\..").Path
$WebBuildDir = Join-Path $RootDir "build\web"
$TwaProjectDir = Join-Path $RootDir "build\twa-project"
$ManifestTemplate = Join-Path $RootDir "mobile\twa\twa-manifest.template.json"
$KeystorePath = Join-Path $RootDir "signing\keys\android.keystore"
$SigningInfoPath = Join-Path $RootDir "signing\keys\signing-info.txt"
$OutputAabDir = Join-Path $RootDir "build\releases\aab"

$DevToolsRoot = "C:\Users\CSS\AppData\Local\Programs\dev-tools"
$env:JAVA_HOME = "$DevToolsRoot\jdk17"
$env:ANDROID_HOME = "$DevToolsRoot\android-sdk"
$env:PATH = "$DevToolsRoot\node;$env:JAVA_HOME\bin;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:PATH"

if (-not (Get-Command bubblewrap.cmd -ErrorAction SilentlyContinue)) {
  throw "bubblewrap.cmd not found in PATH ($DevToolsRoot\node)."
}
if (-not (Test-Path $KeystorePath)) {
  throw "Signing keystore not found at: $KeystorePath"
}

Write-Host "==> 0. Building fresh Web PWA bundle..." -ForegroundColor Cyan
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "build-web.ps1")
if ($LASTEXITCODE -ne 0) { throw "build-web.ps1 failed." }

# Load signing passwords from environment or local gitignored signing-info.txt
if (-not $env:BUBBLEWRAP_KEYSTORE_PASSWORD -or -not $env:BUBBLEWRAP_KEY_PASSWORD) {
  if (-not (Test-Path $SigningInfoPath)) {
    throw "Set BUBBLEWRAP_KEYSTORE_PASSWORD/BUBBLEWRAP_KEY_PASSWORD or create $SigningInfoPath"
  }
  $infoRaw = Get-Content $SigningInfoPath -Raw
  $storePassMatch = [regex]::Match($infoRaw, 'Store Password:\s*(\S+)')
  $keyPassMatch = [regex]::Match($infoRaw, 'Key Password:\s*(\S+)')
  if (-not $storePassMatch.Success -or -not $keyPassMatch.Success) {
    throw "Could not parse Store Password / Key Password from $SigningInfoPath"
  }
  $env:BUBBLEWRAP_KEYSTORE_PASSWORD = $storePassMatch.Groups[1].Value
  $env:BUBBLEWRAP_KEY_PASSWORD = $keyPassMatch.Groups[1].Value
}

New-Item -ItemType Directory -Path $TwaProjectDir -Force | Out-Null
New-Item -ItemType Directory -Path $OutputAabDir -Force | Out-Null

$ManifestActive = Join-Path $TwaProjectDir "twa-manifest.json"
$TemplateJson = Get-Content $ManifestTemplate -Raw -Encoding UTF8 | ConvertFrom-Json
$ProdHost = $TemplateJson.host
$ProdStartUrl = $TemplateJson.startUrl
$ProdIconUrl = $TemplateJson.iconUrl
$ProdMaskableUrl = $TemplateJson.maskableIconUrl
$ProdWebManifestUrl = $TemplateJson.webManifestUrl
$ProdFullScopeUrl = $TemplateJson.fullScopeUrl

$TemplateJson.signingKey.path = $KeystorePath

# Serve build\web on a temporary local HTTP port so Bubblewrap fetches genuine PNG icons cleanly
$LocalServerScript = Join-Path $TwaProjectDir "_serve_icons.cjs"
$ServerCode = @'
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const mime = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
const srv = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  let filePath = path.join(root, cleanUrl === '/' ? 'index.html' : cleanUrl);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) { res.statusCode = 404; res.end('Not found'); return; }
  const ext = path.extname(filePath).toLowerCase();
  res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
  fs.createReadStream(filePath).pipe(res);
});
srv.listen(0, '127.0.0.1', () => {
  console.log('PORT=' + srv.address().port);
});
'@
[System.IO.File]::WriteAllText($LocalServerScript, $ServerCode, [System.Text.UTF8Encoding]::new($false))

$serverProc = Start-Process -FilePath "node" -ArgumentList "`"$LocalServerScript`" `"$WebBuildDir`"" -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $TwaProjectDir "_serve_port.txt")

try {
  $localPort = $null
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 200
    if (Test-Path (Join-Path $TwaProjectDir "_serve_port.txt")) {
      $portText = Get-Content (Join-Path $TwaProjectDir "_serve_port.txt") -Raw -ErrorAction SilentlyContinue
      $m = [regex]::Match($portText, 'PORT=(\d+)')
      if ($m.Success) { $localPort = $m.Groups[1].Value; break }
    }
  }
  if (-not $localPort) { throw "Failed to start temporary local static server for icons." }

  $LocalOrigin = "http://127.0.0.1:$localPort"
  $TemplateJson.iconUrl = "$LocalOrigin/icons/icon-512.png"
  $TemplateJson.maskableIconUrl = "$LocalOrigin/icons/icon-512-maskable.png"
  $TemplateJson.webManifestUrl = "$LocalOrigin/manifest.webmanifest"
  [System.IO.File]::WriteAllText($ManifestActive, ($TemplateJson | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))

  Push-Location $TwaProjectDir
  try {
    Write-Host "==> 1. Generating Android TWA project & bundling icons via Bubblewrap..." -ForegroundColor Cyan
    & bubblewrap.cmd update --skipVersionUpgrade
    if ($LASTEXITCODE -ne 0) { throw "bubblewrap update failed with exit $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
} finally {
  if ($serverProc -and -not $serverProc.HasExited) {
    Stop-Process -Id $serverProc.Id -Force -ErrorAction SilentlyContinue
  }
  Remove-Item $LocalServerScript -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $TwaProjectDir "_serve_port.txt") -Force -ErrorAction SilentlyContinue
}

# Restore production HTTPS host & URLs in twa-manifest.json and app/build.gradle
$TemplateJson.host = $ProdHost
$TemplateJson.startUrl = $ProdStartUrl
$TemplateJson.iconUrl = $ProdIconUrl
$TemplateJson.maskableIconUrl = $ProdMaskableUrl
$TemplateJson.webManifestUrl = $ProdWebManifestUrl
$TemplateJson.fullScopeUrl = $ProdFullScopeUrl
[System.IO.File]::WriteAllText($ManifestActive, ($TemplateJson | ConvertTo-Json -Depth 10), [System.Text.UTF8Encoding]::new($false))

$BuildGradlePath = Join-Path $TwaProjectDir "app\build.gradle"
if (Test-Path $BuildGradlePath) {
  $gradleText = [System.IO.File]::ReadAllText($BuildGradlePath, [System.Text.UTF8Encoding]::new($false))
  $gradleText = $gradleText.Replace("resValue `"string`", `"webManifestUrl`", '$LocalOrigin/manifest.webmanifest'", "resValue `"string`", `"webManifestUrl`", '$ProdWebManifestUrl'")
  [System.IO.File]::WriteAllText($BuildGradlePath, $gradleText, [System.Text.UTF8Encoding]::new($false))
}

# Recompute manifest-checksum.txt so bubblewrap build proceeds non-interactively
$SharedJs = "$DevToolsRoot\node\node_modules\@bubblewrap\cli\dist\lib\cmds\shared.js"
node -e "const shared=require(process.argv[1]); const fs=require('fs'); const path=require('path'); const dir=process.argv[2]; const m=path.join(dir,'twa-manifest.json'); const c=shared.computeChecksum(fs.readFileSync(m)); fs.writeFileSync(path.join(dir,'manifest-checksum.txt'), c);" "$SharedJs" "$TwaProjectDir"
if ($LASTEXITCODE -ne 0) { throw "Failed to update manifest-checksum.txt" }

Push-Location $TwaProjectDir
try {
  Write-Host "==> 2. Building & signing release AAB and APK via Bubblewrap..." -ForegroundColor Cyan
  & bubblewrap.cmd build --skipPwaValidation
  if ($LASTEXITCODE -ne 0) { throw "bubblewrap build failed with exit $LASTEXITCODE" }

  $SignedAab = Join-Path $TwaProjectDir "app-release-bundle.aab"
  $SignedApk = Join-Path $TwaProjectDir "app-release-signed.apk"

  if (-not (Test-Path $SignedAab)) {
    throw "Expected signed AAB not found at $SignedAab"
  }

  $DestAab = Join-Path $OutputAabDir "egypt-clinic-booking-release.aab"
  Copy-Item -Path $SignedAab -Destination $DestAab -Force

  if (Test-Path $SignedApk) {
    $DestApk = Join-Path $OutputAabDir "egypt-clinic-booking-release.apk"
    Copy-Item -Path $SignedApk -Destination $DestApk -Force
  }

  Write-Host "==> 3. Verifying AAB cryptographic signature..." -ForegroundColor Cyan
  $Jarsigner = "$env:JAVA_HOME\bin\jarsigner.exe"
  $verifyOut = (& $Jarsigner -verify -verbose -certs $DestAab 2>&1) | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Output $verifyOut
    throw "jarsigner verification failed on $DestAab"
  }
  Write-Host "AAB Signature Verified!" -ForegroundColor Green
  Get-Item $DestAab, (Join-Path $OutputAabDir "egypt-clinic-booking-release.apk") -ErrorAction SilentlyContinue | Select-Object FullName, Length
} finally {
  Pop-Location
}

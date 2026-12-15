$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path "$PSScriptRoot\..\..").Path
$AppDir = Join-Path $RootDir "app"
$AppDist = Join-Path $AppDir "dist"
$WebBuildDir = Join-Path $RootDir "build\web"

$DevToolsRoot = "C:\Users\CSS\AppData\Local\Programs\dev-tools"
$env:PATH = "$DevToolsRoot\node;$env:PATH"

Push-Location $AppDir
try {
  Write-Host "==> Building RTL Web & PWA bundle..." -ForegroundColor Cyan
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw "app build failed with exit $LASTEXITCODE" }
} finally {
  Pop-Location
}

if (Test-Path $WebBuildDir) {
  Remove-Item -Path $WebBuildDir -Recurse -Force
}
New-Item -ItemType Directory -Path $WebBuildDir -Force | Out-Null
Copy-Item -Path "$AppDist\*" -Destination $WebBuildDir -Recurse -Force

# Ensure .nojekyll and .well-known/assetlinks.json are explicitly present in build/web
$noJekyllSrc = Join-Path $AppDir "public\.nojekyll"
if (Test-Path $noJekyllSrc) {
  Copy-Item -Path $noJekyllSrc -Destination (Join-Path $WebBuildDir ".nojekyll") -Force
} else {
  [System.IO.File]::WriteAllText((Join-Path $WebBuildDir ".nojekyll"), "", [System.Text.UTF8Encoding]::new($false))
}

$wellKnownSrc = Join-Path $AppDir "public\.well-known"
$wellKnownDst = Join-Path $WebBuildDir ".well-known"
if (Test-Path $wellKnownSrc) {
  New-Item -ItemType Directory -Path $wellKnownDst -Force | Out-Null
  Copy-Item -Path "$wellKnownSrc\*" -Destination $wellKnownDst -Recurse -Force
}

Write-Host "==> Web build ready at: $WebBuildDir" -ForegroundColor Green
Get-ChildItem $WebBuildDir -Name

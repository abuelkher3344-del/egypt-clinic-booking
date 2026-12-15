$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path "$PSScriptRoot\..\..").Path
$WebBuildDir = Join-Path $RootDir "build\web"
$AabDir = Join-Path $RootDir "build\releases\aab"
$TwaDir = Join-Path $RootDir "build\twa-project"
$KeysDir = Join-Path $RootDir "signing\keys"
$ServerDir = Join-Path $RootDir "server"
$ConfigDir = Join-Path $RootDir "config"
$StoreDir = Join-Path $RootDir "assets\store"
$IconsDir = Join-Path $RootDir "assets\icons"

$ReleaseDir = Join-Path $RootDir "final-release-package"
$DataDir = Join-Path $RootDir "بيانات التطبيق الكاملة"
$SecretsBackupDir = Join-Path $DataDir "الكلمات السرية ومفاتيح التحديثات المستقبلية"

$AabFile = Join-Path $AabDir "egypt-clinic-booking-release.aab"
$ApkFile = Join-Path $AabDir "egypt-clinic-booking-release.apk"
if (-not (Test-Path $AabFile)) { throw "Signed AAB not found at $AabFile" }
if (-not (Test-Path (Join-Path $WebBuildDir "index.html"))) { throw "Web build not found at $WebBuildDir" }

# Clean & recreate release directories
foreach ($d in @($ReleaseDir, $DataDir)) {
  if (Test-Path $d) { Remove-Item -Path $d -Recurse -Force }
}
New-Item -ItemType Directory -Path (Join-Path $ReleaseDir "web") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $ReleaseDir "android") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $ReleaseDir "server") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $ReleaseDir "store-assets") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $ReleaseDir "well-known") -Force | Out-Null
New-Item -ItemType Directory -Path $SecretsBackupDir -Force | Out-Null

# 1. Web + .nojekyll + .well-known
Copy-Item -Path "$WebBuildDir\*" -Destination (Join-Path $ReleaseDir "web") -Recurse -Force
Copy-Item -Path (Join-Path $WebBuildDir ".nojekyll") -Destination (Join-Path $ReleaseDir "web\.nojekyll") -Force
$releaseWebWellKnown = Join-Path $ReleaseDir "web\.well-known"
if (Test-Path $releaseWebWellKnown) { Remove-Item $releaseWebWellKnown -Recurse -Force }
New-Item -ItemType Directory -Path $releaseWebWellKnown -Force | Out-Null
Copy-Item -Path (Join-Path $WebBuildDir ".well-known\assetlinks.json") -Destination (Join-Path $releaseWebWellKnown "assetlinks.json") -Force
Copy-Item -Path (Join-Path $WebBuildDir ".well-known\assetlinks.json") -Destination (Join-Path $ReleaseDir "well-known\assetlinks.json") -Force

# 2. Android signed AAB & APK (without copying keystore inside public release dir unless needed; keep keystore in signing/keys & SecretsBackupDir)
Copy-Item -Path $AabFile -Destination (Join-Path $ReleaseDir "android\egypt-clinic-booking-release.aab") -Force
if (Test-Path $ApkFile) {
  Copy-Item -Path $ApkFile -Destination (Join-Path $ReleaseDir "android\egypt-clinic-booking-release.apk") -Force
}

# 3. Server clean bundle (src, dist, config, package files, .env.example)
Copy-Item -Path (Join-Path $ServerDir "src") -Destination (Join-Path $ReleaseDir "server\src") -Recurse -Force
Copy-Item -Path (Join-Path $ServerDir "dist") -Destination (Join-Path $ReleaseDir "server\dist") -Recurse -Force
Copy-Item -Path (Join-Path $ServerDir "package.json") -Destination (Join-Path $ReleaseDir "server\package.json") -Force
Copy-Item -Path (Join-Path $ServerDir "tsconfig.json") -Destination (Join-Path $ReleaseDir "server\tsconfig.json") -Force
Copy-Item -Path (Join-Path $ServerDir ".env.example") -Destination (Join-Path $ReleaseDir "server\.env.example") -Force
Copy-Item -Path $ConfigDir -Destination (Join-Path $ReleaseDir "server\config") -Recurse -Force

# 4. Store assets
Copy-Item -Path "$StoreDir\*" -Destination (Join-Path $ReleaseDir "store-assets") -Recurse -Force
Copy-Item -Path (Join-Path $IconsDir "icon-512.png") -Destination (Join-Path $ReleaseDir "store-assets\icon-512.png") -Force
Copy-Item -Path (Join-Path $WebBuildDir "privacy.html") -Destination (Join-Path $ReleaseDir "store-assets\privacy.html") -Force

$sha256 = (Get-Content (Join-Path $KeysDir "sha256.txt") -Raw).Trim()

# 5. RELEASE-MANIFEST.json
$manifest = @{
  appName = "مركز الشفاء التخصصي — حجز العيادات الطبية والبيطرية"
  packageId = "io.github.abuelkher3344_del.egyptclinicbooking"
  versionName = "1.0.0"
  versionCode = 1
  country = "EG"
  currency = "EGP"
  timezone = "Africa/Cairo"
  liveUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/"
  assetLinksUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/.well-known/assetlinks.json"
  rootAssetLinksUrl = "https://abuelkher3344-del.github.io/.well-known/assetlinks.json"
  privacyUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/privacy.html"
  sha256Fingerprint = $sha256
  artifacts = @{
    aab = "android/egypt-clinic-booking-release.aab"
    apk = "android/egypt-clinic-booking-release.apk"
    web = "web/"
    server = "server/"
    wellKnown = "well-known/assetlinks.json"
  }
  generatedAt = (Get-Date -Format "o")
} | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText((Join-Path $ReleaseDir "RELEASE-MANIFEST.json"), $manifest, [System.Text.UTF8Encoding]::new($false))

# 6. Arabic Release Guide
$releaseGuide = @"
# دليل النشر والتشغيل النهائي — منظومة حجز العيادات (مصر)

## 1. رابط الويب المباشر (PWA)
- https://abuelkher3344-del.github.io/egypt-clinic-booking/

## 2. حزمة أندرويد الموقّعة (Google Play)
- ملف AAB: ``final-release-package\android\egypt-clinic-booking-release.aab``
- ملف APK: ``final-release-package\android\egypt-clinic-booking-release.apk``
- معرف الحزمة: ``io.github.abuelkher3344_del.egyptclinicbooking``
- بصمة SHA-256: ``$sha256``

## 3. تشغيل الخادم الخلفي (Node.js 22 + SQLite)
1. انسخ ``server\.env.example`` إلى ``server\.env`` (أو استخدم ``D:\Projects\EgyptClinicBooking\server\.env`` الجاهز).
2. شغّل: ``npm --prefix server run start``
"@
[System.IO.File]::WriteAllText((Join-Path $ReleaseDir "دليل_النشر_والتشغيل_النهائي.md"), $releaseGuide, [System.Text.UTF8Encoding]::new($false))

# 7. بيانات التطبيق الكاملة (per developer workspace standard)
Copy-Item -Path (Join-Path $KeysDir "android.keystore") -Destination (Join-Path $SecretsBackupDir "android.keystore") -Force
Copy-Item -Path (Join-Path $KeysDir "signing-info.txt") -Destination (Join-Path $SecretsBackupDir "signing-info.txt") -Force
if (Test-Path (Join-Path $TwaDir "twa-manifest.json")) {
  Copy-Item -Path (Join-Path $TwaDir "twa-manifest.json") -Destination (Join-Path $SecretsBackupDir "twa-manifest.json") -Force
}

$updateGuide = @"
# دليل التحديثات المستقبلية ومفاتيح التوقيع
- التطبيق: منظومة حجز العيادات الطبية والبيطرية (مصر)
- Package ID: ``io.github.abuelkher3344_del.egyptclinicbooking``
- Key Alias: ``egyptclinicbooking``
- بصمة SHA-256: ``$sha256``
- **تنبيه أمني:** لا ترفع هذا المجلد أو ملف ``android.keystore`` أو ``signing-info.txt`` إلى GitHub أبداً.
- عند إصدار تحديث مستقبلي: قم برفع ``appVersionCode`` و``appVersionName`` في ``mobile\twa\twa-manifest.template.json`` ثم نفّذ ``mobile\scripts\build-aab.ps1``.
"@
[System.IO.File]::WriteAllText((Join-Path $SecretsBackupDir "دليل_التحديثات_المستقبلية_والمفاتيح.md"), $updateGuide, [System.Text.UTF8Encoding]::new($false))

$appMeta = @{
  name = "حجز العيادات الطبية والبيطرية — مصر"
  packageId = "io.github.abuelkher3344_del.egyptclinicbooking"
  versionName = "1.0.0"
  versionCode = 1
  githubRepo = "https://github.com/abuelkher3344-del/egypt-clinic-booking"
  liveUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/"
  privacyUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/privacy.html"
  assetlinksUrl = "https://abuelkher3344-del.github.io/egypt-clinic-booking/.well-known/assetlinks.json"
  keyAlias = "egyptclinicbooking"
  sha256 = $sha256
  stack = @("React 19", "TypeScript", "Tailwind CSS", "Vite 6", "Express 5", "node:sqlite", "Bubblewrap TWA")
} | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText((Join-Path $DataDir "app-metadata.json"), $appMeta, [System.Text.UTF8Encoding]::new($false))

$fullDoc = @"
# ملف بيانات التطبيق الكاملة — مصر لحجز العيادات

- **الاسم:** مركز الشفاء التخصصي — حجز العيادات الطبية والبيطرية
- **Package ID:** ``io.github.abuelkher3344_del.egyptclinicbooking``
- **الإصدار:** ``v1.0.0`` (``versionCode: 1``)
- **المجلد المحلي:** ``D:\Projects\EgyptClinicBooking``
- **مستودع GitHub:** https://github.com/abuelkher3344-del/egypt-clinic-booking
- **الرابط المباشر:** https://abuelkher3344-del.github.io/egypt-clinic-booking/
- **رابط سياسة الخصوصية:** https://abuelkher3344-del.github.io/egypt-clinic-booking/privacy.html
- **رابط Digital Asset Links:** https://abuelkher3344-del.github.io/egypt-clinic-booking/.well-known/assetlinks.json
- **بصمة SHA-256:** ``$sha256``
"@
[System.IO.File]::WriteAllText((Join-Path $DataDir "ملف_بيانات_التطبيق_الكاملة.md"), $fullDoc, [System.Text.UTF8Encoding]::new($false))

Write-Host "==> Release package and app data folder assembled successfully." -ForegroundColor Green

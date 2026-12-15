$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$RootDir = (Resolve-Path "$PSScriptRoot\..\..").Path
$IconsDir = Join-Path $RootDir "assets\icons"
$StoreDir = Join-Path $RootDir "assets\store"
$AppIconsDir = Join-Path $RootDir "app\public\icons"

New-Item -ItemType Directory -Path $IconsDir -Force | Out-Null
New-Item -ItemType Directory -Path $StoreDir -Force | Out-Null
New-Item -ItemType Directory -Path $AppIconsDir -Force | Out-Null

function New-RoundedRectPath {
  param([float]$x, [float]$y, [float]$w, [float]$h, [float]$r)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc($x, $y, $d, $d, 180, 90)
  $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function Draw-ClinicIcon {
  param([int]$Size, [string]$OutPath, [bool]$Maskable = $false)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point($Size, $Size)),
    ([System.Drawing.Color]::FromArgb(255, 15, 118, 110)),
    ([System.Drawing.Color]::FromArgb(255, 17, 94, 89))
  )

  if ($Maskable) {
    $g.FillRectangle($bgBrush, 0, 0, $Size, $Size)
  } else {
    $g.Clear([System.Drawing.Color]::Transparent)
    $outerPath = New-RoundedRectPath -x 0 -y 0 -w $Size -h $Size -r ($Size * 0.22)
    $g.FillPath($bgBrush, $outerPath)
    $outerPath.Dispose()
  }

  $scale = if ($Maskable) { 0.68 } else { 1.0 }
  $offset = ($Size - ($Size * $scale)) / 2.0
  $s = $Size * $scale

  # Soft halo circle
  $haloBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(28, 255, 255, 255))
  $haloPad = $s * 0.14
  $g.FillEllipse($haloBrush, [float]($offset + $haloPad), [float]($offset + $haloPad), [float]($s - 2 * $haloPad), [float]($s - 2 * $haloPad))

  # White medical cross
  $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $barW = $s * 0.16
  $barL = $s * 0.52
  $radius = $s * 0.045

  $vPath = New-RoundedRectPath -x ($offset + ($s - $barW) / 2.0) -y ($offset + ($s - $barL) / 2.0) -w $barW -h $barL -r $radius
  $hPath = New-RoundedRectPath -x ($offset + ($s - $barL) / 2.0) -y ($offset + ($s - $barW) / 2.0) -w $barL -h $barW -r $radius
  $g.FillPath($whiteBrush, $vPath)
  $g.FillPath($whiteBrush, $hPath)
  $vPath.Dispose()
  $hPath.Dispose()

  # Confirmed booking check badge (bottom-right)
  $badgeR = $s * 0.12
  $badgeCx = $offset + $s * 0.72
  $badgeCy = $offset + $s * 0.72
  $badgeBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 20, 184, 166))
  $badgeBorder = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float]([Math]::Max(2, $s * 0.024)))
  $g.FillEllipse($badgeBg, [float]($badgeCx - $badgeR), [float]($badgeCy - $badgeR), [float](2 * $badgeR), [float](2 * $badgeR))
  $g.DrawEllipse($badgeBorder, [float]($badgeCx - $badgeR), [float]($badgeCy - $badgeR), [float](2 * $badgeR), [float](2 * $badgeR))

  $checkPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float]([Math]::Max(2, $s * 0.028)))
  $checkPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $checkPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $checkPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $pts = @(
    (New-Object System.Drawing.PointF([float]($badgeCx - $badgeR * 0.42), [float]($badgeCy + $badgeR * 0.02))),
    (New-Object System.Drawing.PointF([float]($badgeCx - $badgeR * 0.10), [float]($badgeCy + $badgeR * 0.36))),
    (New-Object System.Drawing.PointF([float]($badgeCx + $badgeR * 0.48), [float]($badgeCy - $badgeR * 0.30)))
  )
  $g.DrawLines($checkPen, $pts)

  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $checkPen.Dispose()
  $badgeBorder.Dispose()
  $badgeBg.Dispose()
  $whiteBrush.Dispose()
  $haloBrush.Dispose()
  $bgBrush.Dispose()
  $g.Dispose()
  $bmp.Dispose()
}

function Draw-FeatureGraphic {
  param([string]$OutPath)
  $w = 1024; $h = 500
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit

  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point($w, $h)),
    ([System.Drawing.Color]::FromArgb(255, 13, 79, 75)),
    ([System.Drawing.Color]::FromArgb(255, 15, 118, 110))
  )
  $g.FillRectangle($bg, 0, 0, $w, $h)

  # Subtle decorative circles
  $deco = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(20, 255, 255, 255))
  $g.FillEllipse($deco, -80, -80, 360, 360)
  $g.FillEllipse($deco, 740, 220, 380, 380)

  # Emblem on left
  $iconTmp = Join-Path $StoreDir "_tmp_emblem.png"
  Draw-ClinicIcon -Size 240 -OutPath $iconTmp -Maskable $false
  $emblemImg = [System.Drawing.Image]::FromFile($iconTmp)
  $g.DrawImage($emblemImg, 90, 130, 240, 240)
  $emblemImg.Dispose()
  Remove-Item $iconTmp -Force -ErrorAction SilentlyContinue

  # Text on right
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Near
  $titleFont = New-Object System.Drawing.Font("Segoe UI", 42, [System.Drawing.FontStyle]::Bold)
  $subFont = New-Object System.Drawing.Font("Segoe UI", 22, [System.Drawing.FontStyle]::Regular)
  $pillFont = New-Object System.Drawing.Font("Segoe UI", 16, [System.Drawing.FontStyle]::Bold)

  $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
  $mintBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 204, 251, 241))

  $g.DrawString("Egypt Clinic Booking", $titleFont, $whiteBrush, 380, 155, $sf)
  $g.DrawString("Human & Veterinary Appointments (EGP)", $subFont, $mintBrush, 382, 232, $sf)

  $pillBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(45, 255, 255, 255))
  $pillPath = New-RoundedRectPath -x 382 -y 295 -w 420 -h 48 -r 24
  $g.FillPath($pillBrush, $pillPath)
  $g.DrawString("Zero Double-Booking  •  Instant WhatsApp", $pillFont, $whiteBrush, 405, 306, $sf)

  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)

  $pillPath.Dispose()
  $pillBrush.Dispose()
  $mintBrush.Dispose()
  $whiteBrush.Dispose()
  $pillFont.Dispose()
  $subFont.Dispose()
  $titleFont.Dispose()
  $sf.Dispose()
  $deco.Dispose()
  $bg.Dispose()
  $g.Dispose()
  $bmp.Dispose()
}

$icon192 = Join-Path $IconsDir "icon-192.png"
$icon512 = Join-Path $IconsDir "icon-512.png"
$iconMask = Join-Path $IconsDir "icon-512-maskable.png"
$feature = Join-Path $StoreDir "feature-graphic-1024x500.png"

Draw-ClinicIcon -Size 192 -OutPath $icon192 -Maskable $false
Draw-ClinicIcon -Size 512 -OutPath $icon512 -Maskable $false
Draw-ClinicIcon -Size 512 -OutPath $iconMask -Maskable $true
Draw-FeatureGraphic -OutPath $feature

Copy-Item $icon192 (Join-Path $AppIconsDir "icon-192.png") -Force
Copy-Item $icon512 (Join-Path $AppIconsDir "icon-512.png") -Force
Copy-Item $iconMask (Join-Path $AppIconsDir "icon-512-maskable.png") -Force

Write-Host "Icons and Feature Graphic generated successfully."
Get-Item $icon192, $icon512, $iconMask, $feature | Select-Object FullName, Length

param(
  [string]$ImgPath,
  [string]$Lang = 'ja'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapInterpolationMode, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.ExifOrientationMode, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.ColorManagementMode, Windows.Graphics, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType=WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
  $m = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $m.Wait(-1) | Out-Null
  $m.Result
}

function Extract-Lines($ocrRes, [double]$wRef, [double]$hRef) {
  $list = @()
  foreach ($line in $ocrRes.Lines) {
    $minX = $wRef; $minY = $hRef; $maxX = 0.0; $maxY = 0.0
    foreach ($w in $line.Words) {
      $r = $w.BoundingRect
      if ($r.X -lt $minX) { $minX = $r.X }
      if ($r.Y -lt $minY) { $minY = $r.Y }
      if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
    }
    if ($maxX -gt $minX -and $maxY -gt $minY) {
      $cleanText = ($line.Text -replace '(?<=[\u3000-\u9FFF\uFF00-\uFFEF])\s+(?=[\u3000-\u9FFF\uFF00-\uFFEF])', '').Trim()
      if ($cleanText.Length -gt 0) {
        $list += [PSCustomObject]@{
          text = $cleanText
          x = [Math]::Round($minX / $wRef, 4)
          y = [Math]::Round($minY / $hRef, 4)
          w = [Math]::Round(($maxX - $minX) / $wRef, 4)
          h = [Math]::Round(($maxY - $minY) / $hRef, 4)
        }
      }
    }
  }
  return $list
}

function Boxes-Overlap($a, $b) {
  $ax2 = $a.x + $a.w; $ay2 = $a.y + $a.h
  $bx2 = $b.x + $b.w; $by2 = $b.y + $b.h
  $ix1 = [Math]::Max($a.x, $b.x); $iy1 = [Math]::Max($a.y, $b.y)
  $ix2 = [Math]::Min($ax2, $bx2); $iy2 = [Math]::Min($ay2, $by2)
  if ($ix2 -le $ix1 -or $iy2 -le $iy1) { return $false }
  $inter = ($ix2 - $ix1) * ($iy2 - $iy1)
  $areaA = [Math]::Max(0.000001, $a.w * $a.h)
  $areaB = [Math]::Max(0.000001, $b.w * $b.h)
  $minArea = [Math]::Min($areaA, $areaB)
  return ($inter / $minArea) -ge 0.35
}

try {
  if (-not (Test-Path -LiteralPath $ImgPath)) {
    Write-Output '{"error":"FILE_NOT_FOUND","lines":[]}'
    exit 1
  }
  $fs = [System.IO.File]::OpenRead($ImgPath)
  $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
  $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $imgW = [double]$dec.PixelWidth
  $imgH = [double]$dec.PixelHeight

  $eng = $null
  if ($Lang -eq 'auto') {
    $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if ($null -eq $eng) {
      foreach ($tag in @('zh-Hans-CN', 'en-US', 'ja', 'zh-Hant-TW')) {
        try {
          $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language($tag)))
          if ($null -ne $eng) { break }
        } catch {}
      }
    }
  } else {
    $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language($Lang)))
  }
  if ($null -eq $eng) {
    $fs.Close()
    Write-Output '{"error":"NO_JA_OCR_PACK","lines":[]}'
    exit 2
  }

  # Pass 1: native resolution (sharpest for regular & stylized banner text)
  $bmp1 = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res1 = Await ($eng.RecognizeAsync($bmp1)) ([Windows.Media.Ocr.OcrResult])
  $merged = @(Extract-Lines $res1 $imgW $imgH)

  # Pass 2: 1.6x cubic upscale to recover small labels & outlined image text missed in Pass 1
  $maxDim = [double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  $scale = 1.6
  if ($imgW * $scale -gt $maxDim) { $scale = $maxDim / $imgW }
  if ($imgH * $scale -gt $maxDim) { $scale = [Math]::Min($scale, $maxDim / $imgH) }
  if ($scale -gt 1.15) {
    $tw = [uint32][Math]::Round($imgW * $scale)
    $th = [uint32][Math]::Round($imgH * $scale)
    $tr = New-Object Windows.Graphics.Imaging.BitmapTransform
    $tr.ScaledWidth = $tw
    $tr.ScaledHeight = $th
    $tr.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
    $bmp2 = Await ($dec.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
      $tr,
      [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res2 = Await ($eng.RecognizeAsync($bmp2)) ([Windows.Media.Ocr.OcrResult])
    $lines2 = @(Extract-Lines $res2 ([double]$tw) ([double]$th))
    foreach ($cand in $lines2) {
      $dup = $false
      foreach ($ex in $merged) {
        if (Boxes-Overlap $cand $ex) { $dup = $true; break }
      }
      if (-not $dup) { $merged += $cand }
    }
  }

  $fs.Close()

  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $payload = [PSCustomObject]@{
    error = $null
    width = $imgW
    height = $imgH
    lines = @($merged)
  }
  Write-Output ($payload | ConvertTo-Json -Depth 4 -Compress)
  exit 0
} catch {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $errObj = [PSCustomObject]@{ error = $_.Exception.Message; lines = @() }
  Write-Output ($errObj | ConvertTo-Json -Compress)
  exit 3
}

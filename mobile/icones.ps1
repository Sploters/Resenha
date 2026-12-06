# Gera os ícones do app Android a partir dos ícones do site (public/icons). Rodar de novo só se o ícone mudar:
#   powershell -ExecutionPolicy Bypass -File mobile/icones.ps1
# - ic_launcher / ic_launcher_round (Android antigo): icon-512.png
# - ícone adaptável (Android 8+): fundo na cor do canto do icon-maskable-512.png e, na frente, o mesmo ícone em 90 dp
#   centralizado em 108 dp (a área segura do "maskable" cabe no recorte do Android)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$res = Join-Path $PSScriptRoot 'android\app\src\main\res'
$any = [System.Drawing.Image]::FromFile((Join-Path $root 'public\icons\icon-512.png'))
$mask = [System.Drawing.Bitmap]::FromFile((Join-Path $root 'public\icons\icon-maskable-512.png'))
function Save-Png($img, $size, $inner, $path) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $off = [int](($size - $inner) / 2)
  $g.DrawImage($img, $off, $off, $inner, $inner)
  $g.Dispose(); $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}
$dens = @{ 'mdpi' = 1; 'hdpi' = 1.5; 'xhdpi' = 2; 'xxhdpi' = 3; 'xxxhdpi' = 4 }
foreach ($d in $dens.Keys) {
  $f = $dens[$d]; $dir = Join-Path $res "mipmap-$d"
  $s = [int](48 * $f)
  Save-Png $any $s $s (Join-Path $dir 'ic_launcher.png')
  Save-Png $any $s $s (Join-Path $dir 'ic_launcher_round.png')
  Save-Png $mask ([int](108 * $f)) ([int](90 * $f)) (Join-Path $dir 'ic_launcher_foreground.png')
}
# tela de abertura (splash.png em cada tamanho do modelo do Capacitor): fundo do app (#1E1F22) com o ícone no meio
foreach ($f in Get-ChildItem -Path $res -Recurse -Filter 'splash.png') {
  $old = [System.Drawing.Image]::FromFile($f.FullName); $w = $old.Width; $hgt = $old.Height; $old.Dispose()
  $bmp = New-Object System.Drawing.Bitmap $w, $hgt
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::FromArgb(255, 0x1E, 0x1F, 0x22))
  $s = [int]([Math]::Min($w, $hgt) * 0.28)
  $g.DrawImage($any, [int](($w - $s) / 2), [int](($hgt - $s) / 2), $s, $s)
  $g.Dispose(); $bmp.Save($f.FullName, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}
$c = $mask.GetPixel(2, 2); $hex = '#{0:X2}{1:X2}{2:X2}' -f $c.R, $c.G, $c.B
$xml = "<?xml version=`"1.0`" encoding=`"utf-8`"?>`n<resources>`n    <color name=`"ic_launcher_background`">$hex</color>`n</resources>`n"
[System.IO.File]::WriteAllText((Join-Path $res 'values\ic_launcher_background.xml'), $xml)
$any.Dispose(); $mask.Dispose()
Write-Output "ícones gerados; fundo $hex"

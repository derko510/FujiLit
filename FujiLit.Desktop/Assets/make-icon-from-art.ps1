# Builds FujiLit.ico + FujiLit-256.png from the icon artwork (icon-art.webp/png).
# White background touching the edges is made transparent, then the art is cropped and resized.
param([string]$Source = (Join-Path $PSScriptRoot "icon-art.webp"))
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationCore, WindowsBase

$dec = [System.Windows.Media.Imaging.BitmapDecoder]::Create([Uri]$Source, "PreservePixelFormat", "OnLoad")
$src = New-Object System.Windows.Media.Imaging.FormatConvertedBitmap($dec.Frames[0], [System.Windows.Media.PixelFormats]::Bgra32, $null, 0)
$w = $src.PixelWidth; $h = $src.PixelHeight; $stride = $w * 4
$px = New-Object byte[] ($stride * $h); $src.CopyPixels($px, $stride, 0)

# Flood-fill near-white from the borders -> transparent (keeps the cream sprocket holes inside the frame).
$seen = New-Object bool[] ($w * $h); $q = New-Object System.Collections.Generic.Queue[int]
function IsBg([int]$i) { $o = $i * 4; return ($px[$o] -gt 225 -and $px[$o+1] -gt 225 -and $px[$o+2] -gt 225) }
for ($x = 0; $x -lt $w; $x++) { $q.Enqueue($x); $q.Enqueue(($h-1)*$w + $x) }
for ($y = 0; $y -lt $h; $y++) { $q.Enqueue($y*$w); $q.Enqueue($y*$w + $w-1) }
while ($q.Count) {
  $i = $q.Dequeue(); if ($seen[$i]) { continue }; $seen[$i] = $true
  if (-not (IsBg $i)) { continue }
  $px[$i*4+3] = 0
  $x = $i % $w; $y = [int][Math]::Floor($i / $w)
  if ($x -gt 0) { $q.Enqueue($i-1) }; if ($x -lt $w-1) { $q.Enqueue($i+1) }
  if ($y -gt 0) { $q.Enqueue($i-$w) }; if ($y -lt $h-1) { $q.Enqueue($i+$w) }
}
# Soften the edge: semi-transparent for light pixels next to cleared ones.
for ($i = 0; $i -lt $w*$h; $i++) { $o=$i*4; if ($px[$o+3] -ne 0) { $m=[Math]::Min($px[$o],[Math]::Min($px[$o+1],$px[$o+2])); if ($m -gt 200) { $px[$o+3] = [byte](255 - ($m-200)*4) } } }

# Bounding box of visible pixels, padded to a square.
$minX=$w;$minY=$h;$maxX=0;$maxY=0
for ($y=0;$y -lt $h;$y++){ for($x=0;$x -lt $w;$x++){ if($px[($y*$w+$x)*4+3] -gt 8){ if($x -lt $minX){$minX=$x}; if($x -gt $maxX){$maxX=$x}; if($y -lt $minY){$minY=$y}; if($y -gt $maxY){$maxY=$y} } } }
$size = [Math]::Max($maxX-$minX, $maxY-$minY) + 1
$full = [System.Windows.Media.Imaging.BitmapSource]::Create($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Bgra32, $null, $px, $stride)
$cx = [int](($minX+$maxX)/2 - $size/2); $cy = [int](($minY+$maxY)/2 - $size/2)
$cx = [Math]::Max(0,[Math]::Min($cx,$w-$size)); $cy = [Math]::Max(0,[Math]::Min($cy,$h-$size))
$crop = New-Object System.Windows.Media.Imaging.CroppedBitmap($full, (New-Object System.Windows.Int32Rect($cx, $cy, [Math]::Min($size,$w), [Math]::Min($size,$h))))

function Get-Png([int]$s) {
  $scale = $s / $crop.PixelWidth
  $tb = New-Object System.Windows.Media.Imaging.TransformedBitmap($crop, (New-Object System.Windows.Media.ScaleTransform($scale, $scale)))
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder; $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($tb))
  $ms = New-Object System.IO.MemoryStream; $enc.Save($ms); return ,$ms.ToArray()
}
$sizes = 256,128,64,48,40,32,24,20,16
$pngs = @{}; foreach ($s in $sizes) { $pngs[$s] = Get-Png $s }
[IO.File]::WriteAllBytes((Join-Path $PSScriptRoot "FujiLit-256.png"), $pngs[256])
[IO.File]::WriteAllBytes((Join-Path $PSScriptRoot "FujiLit-1024.png"), (Get-Png ([Math]::Min(1024, $crop.PixelWidth))))

# ICO with PNG-compressed entries.
$ms = New-Object System.IO.MemoryStream; $bw = New-Object System.IO.BinaryWriter($ms)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
foreach ($s in $sizes) { $d = $pngs[$s]; $b = if ($s -ge 256) { 0 } else { $s }
  $bw.Write([byte]$b); $bw.Write([byte]$b); $bw.Write([byte]0); $bw.Write([byte]0); $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$d.Length); $bw.Write([uint32]$offset); $offset += $d.Length }
foreach ($s in $sizes) { $bw.Write($pngs[$s]) }
$bw.Flush(); [IO.File]::WriteAllBytes((Join-Path $PSScriptRoot "FujiLit.ico"), $ms.ToArray())
"Icon written: {0}x{0} crop -> {1} sizes" -f $size, $sizes.Count

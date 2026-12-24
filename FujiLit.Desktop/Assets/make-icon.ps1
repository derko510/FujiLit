# Generates FujiLit.ico (16-256 px) and FujiLit-256.png from the DESIGN.md 4.3 mark:
# one 35mm frame seen flat - a black rebate rectangle with small rounded corners, the frame window split on the
# diagonal into deep green and orange (the Classic Neg. stock pair), and a red index dot centred above the window.
# Never Fujifilm's logo or lettering.
# Usage: pwsh -File FujiLit.Desktop\Assets\make-icon.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$rebate = [System.Drawing.ColorTranslator]::FromHtml('#0b0b0a')
$green  = [System.Drawing.ColorTranslator]::FromHtml('#1f5c4f')
$orange = [System.Drawing.ColorTranslator]::FromHtml('#d9722e')
$red    = [System.Drawing.ColorTranslator]::FromHtml('#d93a34')
$edge   = [System.Drawing.Color]::FromArgb(70, 255, 255, 255)   # faint rim so the black frame reads on a dark taskbar

function New-Mark([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half

    # Geometry on a 16-unit grid (pixel-exact at 16 px), scaled and snapped to whole pixels at every size.
    $u = $size / 16.0
    function S([double]$v) { [math]::Round($v * $u) }
    $fx = S 0.5;  $fy = S 2.5;  $fw = (S 15.5) - $fx; $fh = (S 14.0) - $fy        # rebate frame
    $wx = S 2.5;  $wy = S 6.5;  $ww = (S 13.5) - $wx; $wh = (S 12.5) - $wy        # frame window
    $r  = [math]::Max(1.0, 2.0 * $u * 0.75)                                      # "2px" corners at 16 px

    # rebate (rounded rectangle)
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = 2 * $r
    $p.AddArc($fx, $fy, $d, $d, 180, 90)
    $p.AddArc($fx + $fw - $d, $fy, $d, $d, 270, 90)
    $p.AddArc($fx + $fw - $d, $fy + $fh - $d, $d, $d, 0, 90)
    $p.AddArc($fx, $fy + $fh - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    $g.FillPath((New-Object System.Drawing.SolidBrush $rebate), $p)
    if ($size -ge 32) {
        $pen = New-Object System.Drawing.Pen $edge, ([math]::Max(1.0, $size / 128.0))
        $g.DrawPath($pen, $p)
    }

    # window: green upper-left triangle, orange lower-right triangle (diagonal from bottom-left to top-right)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
    $g.FillRectangle((New-Object System.Drawing.SolidBrush $green), $wx, $wy, $ww, $wh)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $tri = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF ($wx + $ww), $wy),
        (New-Object System.Drawing.PointF ($wx + $ww), ($wy + $wh)),
        (New-Object System.Drawing.PointF $wx, ($wy + $wh)))
    $g.FillPolygon((New-Object System.Drawing.SolidBrush $orange), $tri)

    # red index dot, centred above the window inside the top rebate band
    $dr = [math]::Max(1.0, 1.15 * $u)
    $cx = $fx + $fw / 2.0
    $cy = ($fy + $wy) / 2.0
    if ($size -le 20) {
        # pixel-exact 2x2 dot at small sizes
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::None
        $px = [math]::Round($cx - $u); $py = [math]::Round($cy - $u)
        $g.FillRectangle((New-Object System.Drawing.SolidBrush $red), $px, $py, [math]::Round(2 * $u), [math]::Round(2 * $u))
    } else {
        $g.FillEllipse((New-Object System.Drawing.SolidBrush $red), [float]($cx - $dr), [float]($cy - $dr), [float](2 * $dr), [float](2 * $dr))
    }
    $g.Dispose()
    return $bmp
}

$sizes = 16, 20, 24, 32, 40, 48, 64, 96, 128, 256
$pngs = @()
foreach ($s in $sizes) {
    $bmp = New-Mark $s
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    if ($s -eq 256) { $bmp.Save((Join-Path $PSScriptRoot 'FujiLit-256.png'), [System.Drawing.Imaging.ImageFormat]::Png) }
    $bmp.Dispose()
    $pngs += , @($s, $ms.ToArray())
}

# ICO container with PNG-compressed entries (supported by Windows Vista and later, and by the resource compiler).
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$pngs.Count)
$offset = 6 + 16 * $pngs.Count
foreach ($e in $pngs) {
    $s = $e[0]; $data = $e[1]
    $dim = if ($s -ge 256) { 0 } else { $s }
    $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32)
    $w.Write([uint32]$data.Length); $w.Write([uint32]$offset)
    $offset += $data.Length
}
foreach ($e in $pngs) { $w.Write([byte[]]$e[1]) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $PSScriptRoot 'FujiLit.ico'), $out.ToArray())
Write-Host ("Wrote FujiLit.ico ({0} sizes, {1:N0} bytes) and FujiLit-256.png" -f $pngs.Count, $out.Length)

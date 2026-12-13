# Renders build/icon.png (512x512): teal rounded square with a white archive box and arrow.
Add-Type -AssemblyName System.Drawing
$s = 512
$bmp = New-Object System.Drawing.Bitmap $s, $s
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([System.Drawing.Color]::Transparent)
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$r = 96; $m = 16; $w = $s - 2 * $m
$path.AddArc($m, $m, $r, $r, 180, 90); $path.AddArc($m + $w - $r, $m, $r, $r, 270, 90)
$path.AddArc($m + $w - $r, $m + $w - $r, $r, $r, 0, 90); $path.AddArc($m, $m + $w - $r, $r, $r, 90, 90); $path.CloseFigure()
$brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $s, $s), ([System.Drawing.Color]::FromArgb(22, 79, 99)), ([System.Drawing.Color]::FromArgb(61, 155, 184))
$g.FillPath($brush, $path)
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 30
$pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
# tray
$g.DrawLines($pen, [System.Drawing.Point[]]@((New-Object System.Drawing.Point 120, 300), (New-Object System.Drawing.Point 120, 400), (New-Object System.Drawing.Point 392, 400), (New-Object System.Drawing.Point 392, 300)))
# arrow
$g.DrawLine($pen, 256, 110, 256, 320)
$g.DrawLines($pen, [System.Drawing.Point[]]@((New-Object System.Drawing.Point 180, 245), (New-Object System.Drawing.Point 256, 320), (New-Object System.Drawing.Point 332, 245)))
$g.Dispose()
$out = Join-Path $PSScriptRoot '..\build\icon.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
"saved $out"

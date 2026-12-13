$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $root 'packages\web\public\star.png'
$outputPath = Join-Path $root 'packages\web\public\icons'
[IO.Directory]::CreateDirectory($outputPath) | Out-Null
$source = [Drawing.Bitmap]::FromFile($sourcePath)
try {
    if ($source.GetPixel(0, 0).A -ne 0) { throw 'Expected transparent source logo background' }
    $navy = [Drawing.ColorTranslator]::FromHtml('#0c2752')
    $formats = @(
        @{ Size = 32; Rounded = $true },
        @{ Size = 180; Rounded = $false },
        @{ Size = 192; Rounded = $true },
        @{ Size = 512; Rounded = $true },
        @{ Size = 192; Rounded = $false; Maskable = $true },
        @{ Size = 512; Rounded = $false; Maskable = $true }
    )
    foreach ($format in $formats) {
        $size = $format.Size
        $bitmap = New-Object Drawing.Bitmap($size, $size)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $attributes = New-Object Drawing.Imaging.ImageAttributes
        try {
            if ($format.Rounded) {
                $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $background = [Drawing.Drawing2D.GraphicsPath]::new()
                $brush = [Drawing.SolidBrush]::new($navy)
                try {
                    $diameter = [single]($size * 0.38)
                    $edge = [single]($size - $diameter)
                    $background.AddArc(0, 0, $diameter, $diameter, 180, 90)
                    $background.AddArc($edge, 0, $diameter, $diameter, 270, 90)
                    $background.AddArc($edge, $edge, $diameter, $diameter, 0, 90)
                    $background.AddArc(0, $edge, $diameter, $diameter, 90, 90)
                    $background.CloseFigure()
                    $graphics.FillPath($brush, $background)
                } finally { $brush.Dispose(); $background.Dispose() }
            } else {
                # Mobile launchers apply their own mask to this full-bleed background.
                $graphics.Clear($navy)
            }
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            # Same white silhouette as the sidebar's brightness(0) invert(1).
            $matrix = New-Object Drawing.Imaging.ColorMatrix
            $matrix.Matrix00 = 0; $matrix.Matrix11 = 0; $matrix.Matrix22 = 0
            $matrix.Matrix40 = 1; $matrix.Matrix41 = 1; $matrix.Matrix42 = 1
            $attributes.SetColorMatrix($matrix)
            # Keep the complete wordmark inside the circular maskable safe area.
            $width = [int][Math]::Round($size * 0.72)
            $height = [int][Math]::Round($width * $source.Height / $source.Width)
            $rect = New-Object Drawing.Rectangle([int](($size - $width) / 2), [int](($size - $height) / 2), $width, $height)
            $graphics.DrawImage($source, $rect, 0, 0, $source.Width, $source.Height, [Drawing.GraphicsUnit]::Pixel, $attributes)
            $suffix = if ($format.Maskable) { "-maskable" } else { "" }
            $name = "star-navy-$size$suffix.png"
            $target = Join-Path $outputPath $name
            $bitmap.Save($target, [Drawing.Imaging.ImageFormat]::Png)
            Write-Output "Built $name ($size x $size)"
        } finally { $attributes.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
    }
} finally { $source.Dispose() }

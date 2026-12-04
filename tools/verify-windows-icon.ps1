param([string]$IconFile)
$ErrorActionPreference = 'Stop'
if (!$IconFile) { $IconFile = Join-Path (Split-Path $PSScriptRoot -Parent) 'installer/assets/star.ico' }
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class StarIconLoader {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr LoadImage(IntPtr instance, string name, uint type, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
}
'@
foreach ($size in @(16,24,32,48,64,128,256)) {
    # Use the Windows loader, not the .NET Icon constructor's frame-selection heuristic.
    $handle = [StarIconLoader]::LoadImage([IntPtr]::Zero, [IO.Path]::GetFullPath($IconFile), 1, $size, $size, 16)
    if ($handle -eq [IntPtr]::Zero) { throw "Windows LoadImage failed for $size" }
    try {
        $loaded = [Drawing.Icon]::FromHandle($handle)
        if ($loaded.Width -ne $size -or $loaded.Height -ne $size) { throw "Windows icon size mismatch $size" }
        Write-Output "PASS Windows icon ${size}x${size}"
    } finally { [StarIconLoader]::DestroyIcon($handle) | Out-Null }
}

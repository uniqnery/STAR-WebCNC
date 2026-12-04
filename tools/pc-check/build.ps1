param([string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
if (!$OutputDirectory) { $OutputDirectory = Join-Path $PSScriptRoot '../../output/pc-check/trial-0.1.0' }
$project = Join-Path $PSScriptRoot 'App/PCCheck.App.csproj'
# This is a standalone diagnostic trial build, not a product installer release.
dotnet publish $project -c Release -r win-x64 --self-contained true -o $OutputDirectory
if ($LASTEXITCODE -ne 0) { throw 'PC check publish failed' }
$exe = Join-Path $OutputDirectory 'SmartThinkingPro-PCCheck.exe'
Get-FileHash -LiteralPath $exe -Algorithm SHA256 | Format-List
$sourceRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$files = @(Get-ChildItem -LiteralPath $sourceRoot -Recurse -File | Where-Object { $_.FullName -notmatch '\\(bin|obj)\\' } | ForEach-Object {
    @{ path = $_.FullName.Substring($sourceRoot.Length).TrimStart('\'); sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
})
$baseline = git -C $sourceRoot rev-parse HEAD
$dirty = @(git -C $sourceRoot status --porcelain --untracked-files=normal).Count -gt 0
$info = [ordered]@{
    kind = 'standalone-diagnostic-trial'; version = '0.1.0'; productInstallerIncluded = $false
    baselineCommit = $baseline; containsUncommittedChanges = $dirty; sdk = (dotnet --version)
    generatedAt = [DateTimeOffset]::Now.ToString('o'); architecture = 'win-x64'; selfContained = $true
    sha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant(); sources = $files
    validation = 'See ../verification.json; not a customer release or product installation validation.'
}
$info | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutputDirectory 'trial-info.json') -Encoding utf8

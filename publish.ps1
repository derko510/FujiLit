# Builds FujiLit\dist\FujiLit.exe: one self-contained, single-file Windows x64 exe holding the WebView2 window
# (FujiLit.Desktop) and the bundled xe5-studio server (FujiLit.Server). At runtime the window re-launches the same exe
# in server mode on http://127.0.0.1:5185 with --parent-pid, waits for /api/health, then shows the UI.
# Needs the Microsoft Edge WebView2 Runtime on the target PC (built into Windows 11).
#
# Usage:  pwsh -File publish.ps1  [-SkipTests]
param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    $env:PATH = 'C:\Program Files\dotnet;' + [Environment]::GetEnvironmentVariable('PATH', 'Machine') + ';' + $env:PATH
}
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_NOLOGO = '1'

$root    = $PSScriptRoot
$desktop = Join-Path $root 'FujiLit.Desktop\FujiLit.Desktop.csproj'
$server  = Join-Path $root 'xe5-studio\XE5Studio.csproj'
$dist    = Join-Path $root 'dist'
$staging = Join-Path $root 'FujiLit.Desktop\bin\publish-staging'

if (-not $SkipTests) {
    # The server's own self-tests, built into a private folder so a running dev server's bin\ is never touched.
    Write-Host 'Running server self-tests...'
    $testOut = Join-Path $root 'FujiLit.Desktop\obj\selftest-build\'
    dotnet build $server -c Release --nologo -v q "-p:OutDir=$testOut"
    if ($LASTEXITCODE -ne 0) { throw 'Server build failed.' }
    $out = & (Join-Path $testOut 'FujiLit.Server.exe') --selftest | Out-String
    Write-Host $out.Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Server self-tests failed.' }
}

Write-Host 'Publishing FujiLit.exe...'
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
dotnet publish $desktop -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:DebugType=none -p:DebugSymbols=false `
    -o $staging --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'Publish failed.' }

$built = Join-Path $staging 'FujiLit.Desktop.exe'
if (-not (Test-Path $built)) { throw "Publish didn't produce $built." }
New-Item -ItemType Directory -Force $dist | Out-Null
$target = Join-Path $dist 'FujiLit.exe'
try { Copy-Item $built $target -Force }
catch { throw "Couldn't replace $target (is FujiLit running? close it and retry): $($_.Exception.Message)" }

# The exe must be self-sufficient: anything else in the staging folder would be missing at runtime.
# (FujiLit.Server.runtimeconfig.json is left over from the referenced server project; the bundled server runs under
#  FujiLit.exe's own runtime config, so it isn't needed.)
$extra = Get-ChildItem $staging -File | Where-Object { $_.Name -notin 'FujiLit.Desktop.exe', 'FujiLit.Server.runtimeconfig.json' -and $_.Extension -ne '.pdb' }
if ($extra) { Write-Warning ("Publish produced extra files (not copied, check they aren't needed): " + ($extra.Name -join ', ')) }

$file = Get-Item $target
Write-Host ("Done: {0} ({1:N1} MB)" -f $file.FullName, ($file.Length / 1MB))

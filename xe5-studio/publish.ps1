# Builds the FujiLit local service, FujiLit.Server.exe (single self-contained file, Windows x64), into FujiLit\dist\.
# FujiLit.Desktop starts it with:  FujiLit.Server.exe --parent-pid <desktop pid>   (add --mock for the demo camera)
# The full app (FujiLit.exe, window + this service) is built by FujiLit\publish.ps1 (FujiLit.Desktop); this script builds only the
# standalone service. Its own intermediate folders (obj\ServerPublish, obj\ServerTest) keep it from colliding with the host build.
# Usage:  pwsh -File xe5-studio\publish.ps1   [-SkipTests]
param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    $env:PATH = [Environment]::GetEnvironmentVariable('PATH', 'Machine') + ';' + $env:PATH
}

$project = Join-Path $PSScriptRoot 'XE5Studio.csproj'
$dist = Join-Path (Split-Path $PSScriptRoot -Parent) 'dist'
$staging = Join-Path $PSScriptRoot 'bin\publish-staging'
$exeName = 'FujiLit.Server.exe'

if (-not $SkipTests) {
    Write-Host 'Running self-tests...'
    $testOut = Join-Path $PSScriptRoot 'bin\selftest'
    dotnet build $project -c Release --nologo -v q -p:OutDir="$testOut\" -p:IntermediateOutputPath="obj\ServerTest\"
    if ($LASTEXITCODE -ne 0) { throw 'Build failed.' }
    $out = & (Join-Path $testOut $exeName) --selftest | Out-String
    Write-Host $out.Trim()
    if ($LASTEXITCODE -ne 0) { throw 'Self-tests failed.' }
}

Write-Host 'Publishing...'
if (Test-Path $staging) { Remove-Item -Recurse -Force $staging }
dotnet publish $project -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IntermediateOutputPath="obj\ServerPublish\" -o $staging --nologo -v q
if ($LASTEXITCODE -ne 0) { throw 'Publish failed.' }

New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item (Join-Path $staging $exeName) (Join-Path $dist $exeName) -Force
$extra = Get-ChildItem $staging | Where-Object Name -ne $exeName
if ($extra) { Write-Warning ("Publish produced extra files (not copied): " + ($extra.Name -join ', ')) }

$file = Get-Item (Join-Path $dist $exeName)
Write-Host ("Done: {0} ({1:N1} MB)" -f $file.FullName, ($file.Length / 1MB))

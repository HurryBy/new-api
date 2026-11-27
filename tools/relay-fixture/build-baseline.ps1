param([string]$Go = 'D:\tools\go\bin\go.exe')
$ErrorActionPreference = 'Stop'
$fixtureRepositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$fixtureSourceCommit = '99322ef272cfa75624cc7c3e70ba0319bfb14c9c'
$fixtureSourceRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('new-api-original-go-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureSourceRoot | Out-Null
$fixtureArchive = Join-Path $fixtureSourceRoot 'source.tar'
& git -C $fixtureRepositoryRoot archive --format=tar --output=$fixtureArchive $fixtureSourceCommit
if ($LASTEXITCODE -ne 0) { throw 'Failed to archive the recorded original Go baseline commit' }
& tar -xf $fixtureArchive -C $fixtureSourceRoot
if ($LASTEXITCODE -ne 0) { throw 'Failed to extract original Go baseline sources' }
New-Item -ItemType Directory -Path (Join-Path $fixtureSourceRoot 'web/dist') | Out-Null
Set-Content -LiteralPath (Join-Path $fixtureSourceRoot 'web/dist/index.html') -Value '<!doctype html><title>new-api isolated relay fixture</title>' -Encoding utf8
$env:GOCACHE = 'D:\tools\gocache'
$env:GOMODCACHE = 'D:\tools\gomodcache'
$env:GOTOOLCHAIN = 'local'
Push-Location $fixtureSourceRoot
try {
    & $Go build -o (Join-Path $PSScriptRoot 'new-api-go.exe') .
    if ($LASTEXITCODE -ne 0) { throw 'Original Go gateway build failed' }
} finally { Pop-Location }
Write-Output "Built the full original Go gateway from source commit $fixtureSourceCommit; source archive kept at $fixtureSourceRoot"

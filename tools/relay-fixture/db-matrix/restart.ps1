param([Parameter(Mandatory=$true)][int]$Port)
$ErrorActionPreference = 'Stop'
$fixtureDirectory = Split-Path -Parent $PSScriptRoot
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $fixtureDirectory '../..')).Path
$manifestPath = Join-Path $fixtureDirectory "run-$Port.local.json"
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($Port -notin @(18126,18127,18128,18129)) { throw 'Only isolated database fixture ports may restart here' }
$ownedExecutable = [IO.Path]::GetFullPath($manifest.executable)
if (-not $ownedExecutable.StartsWith([IO.Path]::GetFullPath($repositoryRoot) + [IO.Path]::DirectorySeparatorChar)) { throw 'Executable is outside the task checkout' }
$process = Get-CimInstance Win32_Process -Filter "ProcessId=$($manifest.pid)"
if ($process -and [IO.Path]::GetFullPath($process.ExecutablePath) -ne $ownedExecutable) { throw 'PID executable differs from fixture manifest' }
$snapshot = Join-Path $PSScriptRoot "restart-$Port-before.local.json"
$manifest | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $snapshot -Encoding utf8
foreach ($property in $manifest.environment.PSObject.Properties) { [Environment]::SetEnvironmentVariable($property.Name,[string]$property.Value,'Process') }
if ($Port -in @(18127,18129)) {
    $engineName = $(if ($Port -eq 18127) { 'mysql' } else { 'postgres' })
    $nativeManifest = Get-Content -LiteralPath (Join-Path $repositoryRoot ".local-tests/db-engines/native-$engineName.local.json") -Raw | ConvertFrom-Json
    $env:NEW_API_NATIVE_HOST_SECRET = $nativeManifest.secret
    $env:NEW_API_NATIVE_HOST_BIND = ([Uri]$nativeManifest.host_url).Authority
    $env:NEW_API_NATIVE_HOST_ALLOW_PLAINTEXT_LOOPBACK = '1'
}
if ($process) { Stop-Process -Id $manifest.pid }
& (Join-Path $fixtureDirectory 'start.ps1') -Port $Port -Executable $ownedExecutable -DatabaseDsn $manifest.environment.SQL_DSN -LogDatabaseDsn $manifest.environment.LOG_SQL_DSN
$newManifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
foreach ($name in @('user_id','token_id','api_key')) { if ($manifest.PSObject.Properties.Name -contains $name) { $newManifest | Add-Member -MemberType NoteProperty -Name $name -Value $manifest.$name -Force } }
[IO.File]::WriteAllText($manifestPath, ($newManifest | ConvertTo-Json -Depth 20), (New-Object Text.UTF8Encoding($false)))
Write-Output "Restarted owned database fixture on $Port; existing main/log databases and API token identities preserved"

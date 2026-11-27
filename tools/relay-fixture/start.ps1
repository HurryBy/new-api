param(
    [int]$Port = 18120,
    [string]$Executable = (Join-Path $PSScriptRoot 'new-api-go.exe'),
    [string]$RustRelayUrl = '',
    [switch]$AllowPlaintextLoopback,
    [string]$DatabaseDsn = 'local',
    [string]$LogDatabaseDsn = ''
)
$ErrorActionPreference = 'Stop'
$fixtureRunRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('new-api-rust-fixture-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureRunRoot | Out-Null
$fixtureEnvironment = @{
    SQLITE_PATH = ((Join-Path $fixtureRunRoot 'gateway.db') + '?_pragma=journal_mode(WAL)&_pragma=busy_timeout(30000)')
    SQL_DSN = $DatabaseDsn
    LOG_SQL_DSN = $LogDatabaseDsn
    REDIS_CONN_STRING = ''
    SESSION_SECRET = ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
    PORT = "$Port"
    GLOBAL_API_RATE_LIMIT_ENABLE = 'false'
    GLOBAL_WEB_RATE_LIMIT_ENABLE = 'false'
    CRITICAL_RATE_LIMIT_ENABLE = 'false'
    SEARCH_RATE_LIMIT_ENABLE = 'false'
    MEMORY_CACHE_ENABLED = 'true'
    UPDATE_TASK = 'false'
    TASK_PLUGIN_ENABLED = 'false'
    DEFAULT_LANGUAGE = 'en'
    GIN_MODE = 'release'
    RELAY_MAX_IDLE_CONNS = '2000'
    RELAY_MAX_IDLE_CONNS_PER_HOST = '1200'
    RELAY_IDLE_CONN_TIMEOUT = '600'
    RELAY_RESPONSE_HEADER_TIMEOUT = '30'
    DEBUG = 'false'
    NEW_API_RUST_RELAY_URL = $RustRelayUrl
    TRUSTED_PROXIES = 'none'
    SQL_MAX_OPEN_CONNS = '1'
    SQL_MAX_IDLE_CONNS = '1'
    SQL_MAX_LIFETIME = '600'
}
$fixtureEnvironment.CRYPTO_SECRET = $fixtureEnvironment.SESSION_SECRET
foreach ($fixtureEntry in $fixtureEnvironment.GetEnumerator()) {
    [Environment]::SetEnvironmentVariable($fixtureEntry.Key, $fixtureEntry.Value, 'Process')
}
if ($RustRelayUrl) {
    if (-not $env:NEW_API_RUST_RELAY_SECRET) { throw 'Set NEW_API_RUST_RELAY_SECRET to the shared engine secret before starting a Rust transport fixture' }
    if ($AllowPlaintextLoopback) { $env:NEW_API_RUST_RELAY_ALLOW_PLAINTEXT_LOOPBACK = '1' }
    else { $env:NEW_API_RUST_RELAY_ALLOW_PLAINTEXT_LOOPBACK = '' }
}
$fixtureGatewayExe = (Resolve-Path -LiteralPath $Executable).Path
$fixtureGateway = Start-Process -FilePath $fixtureGatewayExe -ArgumentList @('--port', "$Port", '--log-dir', (Join-Path $fixtureRunRoot 'logs')) -WorkingDirectory $fixtureRunRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $fixtureRunRoot 'stdout.log') -RedirectStandardError (Join-Path $fixtureRunRoot 'stderr.log') -PassThru
$fixtureManifest = @{
    run_root = $fixtureRunRoot
    pid = $fixtureGateway.Id
    port = $Port
    executable = $fixtureGatewayExe
    sqlite = (Join-Path $fixtureRunRoot 'gateway.db')
    sqlite_dsn = $fixtureEnvironment.SQLITE_PATH
    rust_relay_url = $RustRelayUrl
    baseline_source_commit = '99322ef272cfa75624cc7c3e70ba0319bfb14c9c'
    sqlite_profile = 'WAL; busy_timeout 30000 ms; one open and one idle connection; 600 s connection lifetime; unchanged SQLite driver'
    database_profile = $(if ($DatabaseDsn -like 'postgres*') { 'PostgreSQL isolated fixture; normal Go GORM startup and billing' } elseif ($DatabaseDsn -eq 'local') { 'SQLite isolated fixture' } else { 'MySQL isolated fixture; normal Go GORM startup and billing' })
    environment = @{}
}
foreach ($fixtureEntry in $fixtureEnvironment.GetEnumerator()) {
    if ($fixtureEntry.Key -notin @('SESSION_SECRET', 'CRYPTO_SECRET')) {
        $fixtureManifest.environment[$fixtureEntry.Key] = $fixtureEntry.Value
    }
}
$fixtureManifest | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $PSScriptRoot "run-$Port.local.json") -Encoding utf8
$fixtureReady = $false
for ($fixtureAttempt = 0; $fixtureAttempt -lt 120; $fixtureAttempt++) {
    try {
        $fixtureStatus = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/setup" -TimeoutSec 1
        if ($fixtureStatus.success) { $fixtureReady = $true; break }
    } catch {}
    Start-Sleep -Milliseconds 500
}
if (-not $fixtureReady) {
    Get-Content -LiteralPath (Join-Path $fixtureRunRoot 'stderr.log') -Tail 30
    throw 'Isolated Go fixture did not start'
}
Write-Output "Go fixture ready: http://127.0.0.1:$Port (PID $($fixtureGateway.Id)); isolated files $fixtureRunRoot"

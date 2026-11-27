param([int]$Port = 18120, [int]$MockPort = 18100, [double]$TrustQuotaUsd = 0)
$ErrorActionPreference = 'Stop'
$fixtureBase = "http://127.0.0.1:$Port"
$fixtureUsername = 'relaybench'
$fixturePassword = 'Local-only-relay-fixture-2026!'
$fixtureStatus = Invoke-RestMethod -Uri "$fixtureBase/api/setup"
if (-not $fixtureStatus.success) { throw 'Failed to read fixture setup status' }
if (-not $fixtureStatus.data.status) {
    $fixtureSetup = @{
        username = $fixtureUsername
        password = $fixturePassword
        confirmPassword = $fixturePassword
        SelfUseModeEnabled = $true
        DemoSiteEnabled = $false
    }
    $fixtureSetupResult = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/setup" -Body ($fixtureSetup | ConvertTo-Json) -ContentType application/json
    if (-not $fixtureSetupResult.success) { throw ($fixtureSetupResult | ConvertTo-Json -Compress) }
}
$fixtureLogin = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/user/login" -Body (@{username = $fixtureUsername; password = $fixturePassword} | ConvertTo-Json) -ContentType application/json
if (-not $fixtureLogin.success -or -not $fixtureLogin.data.access_token) { throw 'Fixture login did not produce access token' }
$fixtureHeaders = @{ Authorization = "Bearer $($fixtureLogin.data.access_token)" }
$fixtureQuotaSetting = Invoke-RestMethod -Method Put -Uri "$fixtureBase/api/option/" -Headers $fixtureHeaders -ContentType application/json -Body (@{key='quota_setting.trust_quota_usd'; value=$TrustQuotaUsd} | ConvertTo-Json)
if (-not $fixtureQuotaSetting.success) { throw 'Could not configure quota pre-reservation trust threshold in fixture' }
$fixtureChannelList = Invoke-RestMethod -Uri "$fixtureBase/api/channel/?page=1&page_size=100" -Headers $fixtureHeaders
if (-not $fixtureChannelList.success) { throw 'Could not read fixture channels' }
$fixtureModels = @(
    @{name='local-openai'; type=1; model='gpt-4o-mini'},
    @{name='local-claude'; type=14; model='claude-sonnet-4-20250514'},
    @{name='local-gemini'; type=24; model='gemini-2.0-flash'}
)
foreach ($fixtureModel in $fixtureModels) {
    if ($fixtureChannelList.data.items.name -contains $fixtureModel.name) { continue }
    $fixtureChannel = @{
        mode = 'single'
        channel = @{
            type = $fixtureModel.type
            name = $fixtureModel.name
            key = 'local-mock-only-no-model-billing'
            status = 1
            base_url = "http://127.0.0.1:$MockPort"
            models = $fixtureModel.model
            group = 'default'
            priority = 0
            weight = 1
            auto_ban = 0
        }
    }
    $fixtureAdded = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/channel/" -Headers $fixtureHeaders -Body ($fixtureChannel | ConvertTo-Json -Depth 6) -ContentType application/json
    if (-not $fixtureAdded.success) { throw ($fixtureAdded | ConvertTo-Json -Compress) }
}
$fixtureRefresh = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/channel/fix" -Headers $fixtureHeaders -ContentType application/json -Body '{}'
if (-not $fixtureRefresh.success) { throw 'Could not refresh isolated channel abilities and cache' }
$fixtureTokens = Invoke-RestMethod -Uri "$fixtureBase/api/token/?page=1&page_size=100" -Headers $fixtureHeaders
$fixtureTokenId = ($fixtureTokens.data.items | Where-Object name -eq 'local-relay-benchmark' | Select-Object -First 1).id
if (-not $fixtureTokenId) {
    $fixtureNewToken = @{
        name = 'local-relay-benchmark'
        expired_time = -1
        remain_quota = 100000000
        unlimited_quota = $false
        group = 'default'
        model_limits_enabled = $false
        allow_ips = '127.0.0.1'
        allow_user_quota_query = $true
    }
    $fixtureAdded = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/token/" -Headers $fixtureHeaders -Body ($fixtureNewToken | ConvertTo-Json) -ContentType application/json
    if (-not $fixtureAdded.success) { throw ($fixtureAdded | ConvertTo-Json -Compress) }
    $fixtureTokens = Invoke-RestMethod -Uri "$fixtureBase/api/token/?page=1&page_size=100" -Headers $fixtureHeaders
    $fixtureTokenId = ($fixtureTokens.data.items | Where-Object name -eq 'local-relay-benchmark' | Select-Object -First 1).id
}
$fixtureKey = Invoke-RestMethod -Method Post -Uri "$fixtureBase/api/token/$fixtureTokenId/key" -Headers $fixtureHeaders -Body '{}' -ContentType application/json
if (-not $fixtureKey.success -or -not $fixtureKey.data.key) { throw 'Could not obtain isolated fixture API key' }
$fixtureManifestPath = Join-Path $PSScriptRoot "run-$Port.local.json"
$fixtureManifest = Get-Content -LiteralPath $fixtureManifestPath -Raw | ConvertFrom-Json -AsHashtable
$fixtureManifest.api_key = $fixtureKey.data.key
$fixtureManifest.user_id = $fixtureLogin.data.user.id
$fixtureManifest.token_id = $fixtureTokenId
$fixtureManifest.mock_base_url = "http://127.0.0.1:$MockPort"
$fixtureManifest.models = $fixtureModels
$fixtureManifest.pricing = 'Unmodified built-in model pricing; finite user and API-token quotas; normal pre-consume, settlement and consume logs enabled'
$fixtureManifest.quota_trust_usd = $TrustQuotaUsd
$fixtureManifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $fixtureManifestPath -Encoding utf8
Write-Output "Fixture bootstrapped: $fixtureBase; 3 native provider channels, 4 protocols; finite quota API token persisted only in ignored local manifest"

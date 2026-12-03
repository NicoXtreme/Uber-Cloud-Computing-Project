param([string]$EvidenceDirectory)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$network = 'd4-floci-ecs-runtime'
$tasks = @(docker ps --filter "network=$network" --filter name=floci-aws-d4-floci-ecs-ecs --format '{{.Names}}')
if ($LASTEXITCODE) { throw 'Could not discover the ECS tasks.' }
$environment = @()
foreach ($number in 1..8) {
    $id = '{0:00}' -f $number
    $task = @($tasks | Where-Object { $_ -like "*-svc-$id" })
    if ($task.Count -ne 1) { throw "Expected one running task for svc-$id." }
    $ip = (docker inspect $task[0] | ConvertFrom-Json).NetworkSettings.Networks.$network.IPAddress
    if (!$ip) { throw "No private address for svc-$id." }
    $environment += @('-e', "E2E_SVC_${id}_URL=http://${ip}:$(3000 + $number)")
}
$database = @(docker ps --filter "network=$network" --filter name=floci-aws-d4-floci-ecs-rds --format '{{.Names}}')
if ($database.Count -ne 1) { throw 'Expected one isolated RDS backend.' }
$databaseIp = (docker inspect $database[0] | ConvertFrom-Json).NetworkSettings.Networks.$network.IPAddress
if (!$databaseIp) { throw 'No private address for RDS.' }
if ($EvidenceDirectory) {
    New-Item -ItemType Directory -Force -Path $EvidenceDirectory | Out-Null
}

$failed = $false
foreach ($scenario in @('happy-path', 'cancellation', 'rejection')) {
    $lines = docker run --rm --network $network @environment -e "SVC_01_PG_HOST=$databaseIp" -e SVC_01_PG_PORT=5432 -e LOCAL_SVC_01_PASSWORD=local-svc01-only --mount "type=bind,source=$root\tests\e2e,target=/app/tests/e2e,readonly" --mount "type=bind,source=$root\tools\demo,target=/app/tools/demo,readonly" --workdir /app d4-floci-spike-svc-01 node --test "tests/e2e/$scenario.test.mjs"
    $code = $LASTEXITCODE
    if ($EvidenceDirectory) {
        Set-Content -LiteralPath (Join-Path $EvidenceDirectory "$scenario-final.txt") -Value $lines -Encoding UTF8
    }
    $lines | Write-Output
    if ($code) { $failed = $true }
}
if ($failed) { exit 1 }

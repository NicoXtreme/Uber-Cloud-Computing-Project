param(
    [string]$ApiId = '575bd386b9',
    [string]$ScriptFile
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$network = 'd4-floci-ecs-runtime'
$tasks = @(docker ps --filter "network=$network" --filter name=floci-aws-d4-floci-ecs-ecs --format '{{.Names}}')
if ($LASTEXITCODE) { throw 'Could not discover the ECS tasks.' }
$services = @{}
foreach ($number in 1..8) {
    $id = '{0:00}' -f $number
    $task = @($tasks | Where-Object { $_ -like "*-svc-$id" })
    if ($task.Count -ne 1) { throw "Expected one running task for svc-$id." }
    $address = (docker inspect $task[0] | ConvertFrom-Json).NetworkSettings.Networks.$network.IPAddress
    if (!$address) { throw "No private address for svc-$id." }
    $services[$id] = "http://${address}:$(3000 + $number)"
}
$database = @(docker ps --filter "network=$network" --filter name=floci-aws-d4-floci-ecs-rds --format '{{.Names}}')
if ($database.Count -ne 1) { throw 'Expected one isolated RDS backend.' }
$databaseAddress = (docker inspect $database[0] | ConvertFrom-Json).NetworkSettings.Networks.$network.IPAddress
if (!$databaseAddress) { throw 'No private address for RDS.' }

$env:FLOCI_DEMO_SERVICES = $services | ConvertTo-Json -Compress
$env:FLOCI_DEMO_API_ID = $ApiId
$arguments = @(
    '--rm', '--network', $network, '-e', 'FLOCI_DEMO_SERVICES', '-e', 'FLOCI_DEMO_API_ID',
    '-e', 'FLOCI_PERF_RIDER', '-e', 'FLOCI_PERF_PASSWORD', '-e', 'FLOCI_PERF_RIDE',
    '-e', "SVC_01_PG_HOST=$databaseAddress", '-e', 'SVC_01_PG_PORT=5432', '-e', 'LOCAL_SVC_01_PASSWORD=local-svc01-only',
    '--mount', "type=bind,source=$root\infra\local\floci,target=/app/infra/local/floci,readonly",
    '--mount', "type=bind,source=$root\tools\demo,target=/app/tools/demo,readonly",
    '--workdir', '/app',
    'd4-floci-spike-svc-01', 'node', '--import', '/app/infra/local/floci/manual-demo.mjs'
)
if ($ScriptFile) {
    Get-Content -LiteralPath $ScriptFile -Raw | docker run -i @arguments --input-type=module
} else {
    docker run -it @arguments -i
}
exit $LASTEXITCODE

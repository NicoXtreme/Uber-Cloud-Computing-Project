param(
    [Parameter(Mandatory)][string]$PostgresHost,
    [Parameter(Mandatory)][string]$RedisHost,
    [string]$ImageProject = 'd4-floci-spike',
    [int]$FlociPort = 24566
)

$ErrorActionPreference = 'Stop'
$prototype = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$env:AWS_ACCESS_KEY_ID = 'LocalOnly'
$env:AWS_SECRET_ACCESS_KEY = 'LocalOnlySecret'
$env:AWS_SESSION_TOKEN = ''
$env:AWS_EC2_METADATA_DISABLED = 'true'
$env:AWS_PAGER = ''

function Invoke-Floci {
    aws --endpoint-url "http://127.0.0.1:$FlociPort" --region us-east-1 --no-cli-pager @args
    if ($LASTEXITCODE) { throw 'Floci request failed.' }
}

$configuration = docker compose --project-directory $prototype -f (Join-Path $prototype 'compose.yaml') -f (Join-Path $prototype 'compose.floci.yaml') --profile full config --format json | ConvertFrom-Json
if ($LASTEXITCODE) { throw 'Could not resolve Compose environment.' }
$signingSecret = $configuration.services.'svc-01'.environment.SVC_01_JWT_SECRET
if ($signingSecret.Length -lt 32) { throw 'Set a disposable local JWT signing secret in prototype/.env.' }

Invoke-Floci ecs create-cluster --cluster-name delivery4 --query cluster.clusterName --output text | Out-Null
$addresses = @{}
foreach ($number in @(1, 5, 4, 2, 3, 6, 7, 8)) {
    $id = '{0:00}' -f $number
    $service = "svc-$id"
    $family = "delivery4-$service"
    $envMap = @{}
    foreach ($property in $configuration.services.$service.environment.PSObject.Properties) {
        $envMap[$property.Name] = [string]$property.Value
    }
    if ($number -in @(1, 5, 6)) { $envMap["SVC_${id}_PG_HOST"] = $PostgresHost }
    if ($number -eq 3) {
        $envMap.SVC_03_REDIS_HOST = $RedisHost
        $envMap.LOCAL_REDIS_PASSWORD = 'local-redis-only'
        $envMap.SVC_01_URL = "http://$($addresses['svc-01']):3001"
    }
    if ($number -eq 2) { $envMap.SVC_02_PRICING_BASE_URL = "http://$($addresses['svc-05']):3005" }
    if ($number -eq 7) { $envMap.SVC_04_BASE_URL = 'http://svc-04:3004' }
    if ($number -in @(1, 5, 6)) { $envMap["LOCAL_SVC_${id}_PASSWORD"] = "local-svc$id-only" }

    $running = @(Invoke-Floci ecs list-tasks --cluster delivery4 --family $family --query taskArns --output json | ConvertFrom-Json | Where-Object { $_ })
    if ($running.Count -gt 1) { throw "Multiple existing tasks found for $family." }
    if ($running.Count -eq 1) {
        $taskArn = $running[0]
    } else {
        $definition = @{
            family = $family
            networkMode = 'bridge'
            containerDefinitions = @(@{
                name = $service
                image = "${ImageProject}-${service}:latest"
                essential = $true
                memory = 256
                environment = @($envMap.GetEnumerator() | ForEach-Object { @{ name = $_.Key; value = $_.Value } })
            })
        }
        $file = [IO.Path]::GetTempFileName()
        try {
            [IO.File]::WriteAllText($file, ($definition | ConvertTo-Json -Depth 10))
            $taskDefinition = Invoke-Floci ecs register-task-definition --cli-input-json "file://$file" --query taskDefinition.taskDefinitionArn --output text
            $result = Invoke-Floci ecs run-task --cluster delivery4 --task-definition $taskDefinition --output json | ConvertFrom-Json
            if ($result.failures.Count -or $result.tasks.Count -ne 1) { throw "Could not launch $service." }
            $taskArn = $result.tasks[0].taskArn
        } finally {
            Remove-Item -LiteralPath $file -Force
        }
    }

    $taskId = ($taskArn -split '/')[-1]
    $container = "floci-aws-d4-floci-ecs-ecs-$taskId-$service"
    $address = $null
    for ($attempt = 0; $attempt -lt 30 -and !$address; $attempt++) {
        $found = docker ps --filter "name=^/$container$" --format '{{.Names}}'
        if ($found -eq $container) {
            $inspection = docker inspect $container
            $details = ($inspection | ConvertFrom-Json)
            if ($details.State.Running) { $address = $details.NetworkSettings.Networks.'d4-floci-ecs-runtime'.IPAddress }
        }
        if (!$address) { Start-Sleep -Seconds 1 }
    }
    if (!$address) { throw "No running container address for $service." }
    $addresses[$service] = $address
    if ($number -eq 4) {
        docker exec $container node -e "require('node:dns').lookup('floci', error => { if (error) process.exitCode = 1 })"
        if ($LASTEXITCODE) { throw 'The Trips task cannot resolve Floci on the private network.' }
        $aliasContainer = 'd4-floci-ecs-trip-alias'
        $foundAlias = docker ps --filter "name=^/$aliasContainer$" --format '{{.Names}}'
        if ($foundAlias -ne $aliasContainer) {
            docker run -d --name $aliasContainer --network d4-floci-ecs-runtime --network-alias svc-04 -e "TRIP_ADDRESS=$address" node:22-bookworm-slim node -e "const net = require('node:net'); net.createServer(socket => { const upstream = net.connect(3004, process.env.TRIP_ADDRESS); upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy()); socket.pipe(upstream).pipe(socket); }).listen(3004, '0.0.0.0');" | Out-Null
            if ($LASTEXITCODE) { throw 'Could not expose the private Trips DNS alias.' }
        }
    }
    Write-Output "$service $address"
}

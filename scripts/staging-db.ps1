<#
.SYNOPSIS
  JALNETRA Isolated Staging PostgreSQL + PostGIS Lifecycle Manager.
.DESCRIPTION
  Safely provisions, migrates, seeds, verifies, and tears down an isolated local
  PostgreSQL 15.8 + PostGIS 3.4.3 Docker container on loopback port 5433.
  Never accesses or alters .env, remote databases, or unrelated containers on port 5432.
.PARAMETER Action
  up | migrate | seed | verify | all | status | down
#>
param(
  [ValidateSet("up", "migrate", "seed", "verify", "all", "status", "down")]
  [string]$Action = "all",
  [string]$ContainerName = "jalnetra_staging_pg",
  [int]$Port = 5433,
  [string]$Database = "jalnetra_staging",
  [string]$Username = "jalnetra_stage"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$ScratchDir = Join-Path $RepoRoot "scratch"
$UrlFile = Join-Path $ScratchDir ".staging_db_url"
$Image = "postgis/postgis:15-3.4-alpine"

function Ensure-DockerReady {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    docker info --format "{{.ServerVersion}}" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { return }

    $desktopExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
    if (-not (Test-Path $desktopExe)) {
      throw "Docker Engine is unreachable and Docker Desktop was not found at $desktopExe."
    }
    Write-Host "[Staging DB] Starting Docker Desktop..."
    Start-Process $desktopExe
    for ($i = 1; $i -le 30; $i++) {
      Start-Sleep -Seconds 2
      docker info --format "{{.ServerVersion}}" 2>$null | Out-Null
      if ($LASTEXITCODE -eq 0) { return }
    }
    throw "Timed out waiting for Docker Engine readiness."
  } finally {
    $ErrorActionPreference = $prev
  }
}

function Get-StagingUrl {
  if (-not (Test-Path $UrlFile)) {
    throw "Staging URL file not found. Run '-Action up' first."
  }
  return (Get-Content -Path $UrlFile -Raw).Trim()
}

function Invoke-Up {
  Ensure-DockerReady
  New-Item -ItemType Directory -Force -Path $ScratchDir | Out-Null

  $running = docker ps --filter "name=^/${ContainerName}$" --format "{{.Names}}"
  if ($running -eq $ContainerName -and (Test-Path $UrlFile)) {
    Write-Host "[Staging DB] Container '$ContainerName' is already running on 127.0.0.1:${Port}."
    return
  }

  $existing = docker ps -a --filter "name=^/${ContainerName}$" --format "{{.Names}}"
  if ($existing -eq $ContainerName) {
    docker rm -f $ContainerName | Out-Null
  }

  # Verify target port is not occupied by another container or service
  $portInUse = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($portInUse) {
    throw "Port $Port is already bound on host. Choose a free port via -Port."
  }

  $pwBytes = New-Object byte[] 18
  $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
  $rng.GetBytes($pwBytes)
  $pw = [Convert]::ToBase64String($pwBytes) -replace '[+/=]', 'a'

  $dbUrl = "postgresql://${Username}:${pw}@127.0.0.1:${Port}/${Database}?schema=public&sslmode=disable"
  Set-Content -Path $UrlFile -Value $dbUrl -NoNewline

  docker run -d `
    --name $ContainerName `
    -e "POSTGRES_USER=$Username" `
    -e "POSTGRES_PASSWORD=$pw" `
    -e "POSTGRES_DB=$Database" `
    -p "127.0.0.1:${Port}:5432" `
    $Image | Out-Null

  $ready = $false
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    for ($i = 1; $i -le 30; $i++) {
      Start-Sleep -Seconds 2
      $logs = (cmd /c "docker logs $ContainerName 2>&1") | Out-String
      if ($logs -match "database system is ready to accept connections" -and $logs -match "init process complete") {
        docker exec $ContainerName pg_isready -h 127.0.0.1 -U $Username -d $Database 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
          $ready = $true
          break
        }
      }
    }
  } finally {
    $ErrorActionPreference = $prevPref
  }
  if (-not $ready) {
    throw "Staging PostgreSQL container '$ContainerName' failed to reach ready state."
  }
  Write-Host "[Staging DB] Isolated PostGIS container '$ContainerName' ready on 127.0.0.1:${Port} (db=${Database})."
}

function Invoke-Migrate {
  $url = Get-StagingUrl
  $prevUrl = $env:DATABASE_URL
  try {
    $env:DATABASE_URL = $url
    Push-Location $RepoRoot
    npx prisma migrate deploy
    if ($LASTEXITCODE -ne 0) { throw "prisma migrate deploy failed with exit code $LASTEXITCODE" }
    npx prisma migrate status
    if ($LASTEXITCODE -ne 0) { throw "prisma migrate status failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
    if ($null -ne $prevUrl) { $env:DATABASE_URL = $prevUrl } else { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue }
  }
}

function Invoke-Seed {
  $seedPath = Join-Path $RepoRoot "scripts\seed.sql"
  if (-not (Test-Path $seedPath)) { throw "Seed script missing at $seedPath" }
  Get-Content -Path $seedPath -Raw | docker exec -i $ContainerName psql -v ON_ERROR_STOP=1 -U $Username -d $Database | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Synthetic seed failed with exit code $LASTEXITCODE" }
  Write-Host "[Staging DB] Synthetic baseline seed applied from scripts/seed.sql."
}

function Invoke-Verify {
  $ext = (docker exec $ContainerName psql -U $Username -d $Database -t -A -c "SELECT extversion FROM pg_extension WHERE extname='postgis';").Trim()
  if (-not $ext) { throw "PostGIS extension is missing in staging database." }
  $gistCount = [int](docker exec $ContainerName psql -U $Username -d $Database -t -A -c "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND indexdef ILIKE '%gist%';").Trim()
  if ($gistCount -lt 3) { throw "Expected >= 3 GiST spatial indexes, found $gistCount." }
  $migCount = [int](docker exec $ContainerName psql -U $Username -d $Database -t -A -c "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;").Trim()
  if ($migCount -lt 8) { throw "Expected >= 8 applied migrations, found $migCount." }

  Write-Host "[Staging DB] Verified PostGIS=$ext, GiST_Indexes=$gistCount, Applied_Migrations=$migCount."
}

function Invoke-Status {
  Ensure-DockerReady
  docker ps -a --filter "name=^/${ContainerName}$" --format "table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"
}

function Invoke-Down {
  Ensure-DockerReady
  $existing = docker ps -a --filter "name=^/${ContainerName}$" --format "{{.Names}}"
  if ($existing -eq $ContainerName) {
    docker rm -f $ContainerName | Out-Null
    Write-Host "[Staging DB] Removed isolated staging container '$ContainerName'."
  } else {
    Write-Host "[Staging DB] Container '$ContainerName' not present."
  }
  if (Test-Path $UrlFile) {
    Remove-Item -Force $UrlFile
  }
}

switch ($Action) {
  "up"      { Invoke-Up }
  "migrate" { Invoke-Migrate }
  "seed"    { Invoke-Seed }
  "verify"  { Invoke-Verify }
  "status"  { Invoke-Status }
  "down"    { Invoke-Down }
  "all"     { Invoke-Up; Invoke-Migrate; Invoke-Seed; Invoke-Verify }
}

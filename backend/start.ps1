param(
    [switch]$MigrateOnly
)

$ErrorActionPreference = 'Stop'
$backendPath = $PSScriptRoot
$venvPath = Join-Path $backendPath '.venv'
$pythonPath = Join-Path $venvPath 'Scripts\python.exe'

Push-Location $backendPath
try {
    if (-not (Test-Path $pythonPath)) {
        if (Get-Command py -ErrorAction SilentlyContinue) {
            & py -3 -m venv $venvPath
        } else {
            & python -m venv $venvPath
        }
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    & $pythonPath -c "import django, dotenv, PIL, pymysql, rest_framework; assert django.VERSION[:2] == (5, 2)"
    if ($LASTEXITCODE -ne 0) {
        & $pythonPath -m pip install --disable-pip-version-check -r (Join-Path $backendPath 'requirements.txt')
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    & $pythonPath manage.py migrate --noinput
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if ($MigrateOnly) { exit 0 }

    & $pythonPath manage.py runserver 127.0.0.1:4000
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
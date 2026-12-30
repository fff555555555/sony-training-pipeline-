param(
    [switch]$NoPush,
    [switch]$NoCollect
)
$ErrorActionPreference = "Continue"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $Root
$env:PYTHONIOENCODING = "utf-8"

$UsePyLauncher = $false
try {
    & py -3 -c "import sys" *> $null
    if ($LASTEXITCODE -eq 0) { $UsePyLauncher = $true }
} catch { $UsePyLauncher = $false }

$CliArgs = @("-X", "utf8", "scripts\run_daily.py", "--scheduled")
if ($NoPush) { $CliArgs += "--no-push" }
if ($NoCollect) { $CliArgs += "--no-collect" }

if ($UsePyLauncher) {
    & py -3 @CliArgs
} else {
    & python @CliArgs
}
$Code = $LASTEXITCODE
if ($null -eq $Code) { $Code = 1 }
exit $Code

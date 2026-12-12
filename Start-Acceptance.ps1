[CmdletBinding()]
param([switch]$Usb, [string]$AdbPath)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    $launchArgs = @()
    if ($Usb) {
        if (!$AdbPath) {
            $AdbPath = Join-Path $env:LOCALAPPDATA 'DayFlowUsbCheck\platform-tools\adb.exe'
            if (!(Test-Path -LiteralPath $AdbPath)) {
                $AdbPath = (Get-Command adb.exe -CommandType Application -ErrorAction Stop).Source
            }
        }
        $launchArgs = @('--usb', (Resolve-Path -LiteralPath $AdbPath).Path)
    }
    if (!(Test-Path 'node_modules/.bin/vite.cmd')) { throw 'Run npm.cmd ci first.' }
    npm.cmd run build
    if ($LASTEXITCODE) { throw 'Build failed. Acceptance stopped.' }
    node scripts/acceptance.mjs @launchArgs
    if ($LASTEXITCODE) { throw 'Acceptance stopped. Check the message above.' }
} finally {
    Pop-Location
}

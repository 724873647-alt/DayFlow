[CmdletBinding()]
param([switch]$Usb, [string]$AdbPath)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if ($Usb -and $AdbPath) {
        npm.cmd run acceptance -- --usb (Resolve-Path -LiteralPath $AdbPath).Path
    } elseif ($Usb) {
        npm.cmd run acceptance -- --usb
    } else {
        npm.cmd run acceptance
    }
    if ($LASTEXITCODE) { throw 'Acceptance stopped. Check the message above.' }
} finally {
    Pop-Location
}

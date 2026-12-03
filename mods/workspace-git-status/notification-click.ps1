# SPDX-License-Identifier: Apache-2.0
param(
    [Parameter(Mandatory)][ValidateSet('notify', 'focus')][string]$Mode,
    [string]$Uri,
    [string]$Address,
    [string]$Title,
    [string]$Body
)
$ErrorActionPreference = 'Stop'
$env:HERDR_APP_HOME = (Get-Item -LiteralPath $PSScriptRoot).Parent.Parent.FullName

# Scope the registered URI handler to this Herdr home, not the last profile to send a toast.
$utf8 = New-Object System.Text.UTF8Encoding $false, $true
$hash = [Security.Cryptography.SHA256]::Create()
try { $profileId = [BitConverter]::ToString($hash.ComputeHash($utf8.GetBytes($env:HERDR_APP_HOME.ToUpperInvariant())), 0, 10).Replace('-', '').ToLowerInvariant() }
finally { $hash.Dispose() }
$scheme = "herdr-plus-agent-$profileId"

if ($Mode -eq 'focus') {
    if ($Uri -notmatch "\A${scheme}:((?:[0-9a-f]{2}){1,512})\z") { exit 1 }
    $encoded = $Matches[1]
    $bytes = [byte[]]::new($encoded.Length / 2)
    for ($i = 0; $i -lt $bytes.Length; $i++) { $bytes[$i] = [Convert]::ToByte($encoded.Substring(2 * $i, 2), 16) }
    $agent = $utf8.GetString($bytes)
    # URI callers can only choose a terminal, never the command or profile.
    if ($agent -match '^-|[\p{C}"]') { exit 1 }
    $cli = Get-Command herdr-app.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if (!$cli) { $cli = Join-Path $env:LOCALAPPDATA 'Programs\herdr-app\herdr-app.exe' }
    if (Test-Path -LiteralPath $cli) {
        $ErrorActionPreference = 'Continue'
        & $cli status 2>$null >$null
        if ($LASTEXITCODE -eq 0) {
            & $cli do agent.focus --terminal $agent 2>$null >$null
            Start-Process -FilePath $cli
        } else {
            Start-Process -FilePath $cli
            for ($i = 0; $i -lt 40; $i++) {
                & $cli do agent.focus --terminal $agent 2>$null >$null
                if ($LASTEXITCODE -eq 0) { break }
                Start-Sleep -Milliseconds 250
            }
        }
    }
    exit
}

# Protocol activation works without keeping a PowerShell process waiting for the toast.
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Classes\$scheme")
try {
    $key.SetValue('', 'URL:Herdr Plus agent notification')
    $key.SetValue('URL Protocol', '')
    $handler = $key.CreateSubKey('shell\open\command')
    try {
        $handler.SetValue('', ('"{0}" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{1}" -Mode focus -Uri "%1"' -f (Join-Path $PSHOME 'powershell.exe'), $PSCommandPath))
    } finally { $handler.Dispose() }
} finally { $key.Dispose() }

$payload = [BitConverter]::ToString($utf8.GetBytes($Address)).Replace('-', '').ToLowerInvariant()
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] > $null
[Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime] > $null
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('<toast activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>')
$xml.DocumentElement.SetAttribute('launch', "${scheme}:$payload")
$nodes = $xml.GetElementsByTagName('text')
$nodes.Item(0).InnerText = $Title
$nodes.Item(1).InnerText = $Body
$appId = Get-StartApps | Where-Object { $_.Name -eq 'Herdr' } | Select-Object -First 1 -ExpandProperty AppID
if (!$appId) { $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe' }
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)

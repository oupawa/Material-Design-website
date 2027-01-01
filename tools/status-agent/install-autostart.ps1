<#
.SYNOPSIS
  Installs Sonetto Windows Status Agent as a hidden per-user login task.
#>
param(
  [string]$InstallDir = "$env:LOCALAPPDATA\SonettoStatus",
  [switch]$IncludeCommonApps
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

foreach ($file in @('foreground-apps.ps1','common-apps.json','manage-apps.ps1','manage-apps.cmd','status-agent.ps1')) {
  Copy-Item -LiteralPath (Join-Path $scriptDir $file) -Destination (Join-Path $InstallDir $file) -Force
}
$extra = Join-Path $InstallDir 'foreground-apps.json'
if ($IncludeCommonApps -and -not (Test-Path -LiteralPath $extra)) {
  Copy-Item -LiteralPath (Join-Path $scriptDir 'common-apps.json') -Destination $extra
}
$rulesTarget = Join-Path $InstallDir 'rules.json'
if (-not (Test-Path -LiteralPath $rulesTarget)) {
  Copy-Item -LiteralPath (Join-Path $scriptDir 'rules.example.json') -Destination $rulesTarget
  Write-Host "Created default rules: $rulesTarget (customize your allowlist there)"
}

$taskName = 'SonettoStatusAgent'
$agentPath = Join-Path $InstallDir 'status-agent.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$agentPath`" -ConfigPath `"$rulesTarget`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Installed scheduled task '$taskName'."
Write-Host "Next: set your secret token once:"
Write-Host "  [Environment]::SetEnvironmentVariable('SONETTO_STATUS_TOKEN', '<your-token>', 'User')"
Write-Host "Then run: Start-ScheduledTask -TaskName '$taskName'"

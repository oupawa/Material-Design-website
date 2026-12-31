<#
.SYNOPSIS
  Sonetto_Library Windows Presence Agent (privacy-first, zero external binaries).
  Reads ONLY allowlisted foreground process names (NEVER window titles),
  optional SMTC media title/artist, and CPU/RAM percentages.
  Clears status automatically on screen lock, 10-minute idle, or exit.
#>
param(
  [string]$ConfigPath = "$env:LOCALAPPDATA\SonettoStatus\rules.json",
  [string]$TokenEnvName = "SONETTO_STATUS_TOKEN",
  [switch]$Once
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

if (-not (Test-Path -LiteralPath $ConfigPath)) {
  Write-Error "Config not found: $ConfigPath. Copy rules.example.json to $ConfigPath first."
  exit 1
}

$token = [Environment]::GetEnvironmentVariable($TokenEnvName, 'User')
if (-not $token) { $token = [Environment]::GetEnvironmentVariable($TokenEnvName, 'Process') }
if (-not $token) {
  Write-Error "Environment variable $TokenEnvName is not set. Run: [Environment]::SetEnvironmentVariable('$TokenEnvName', '<token>', 'User')"
  exit 1
}

$cfg = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$endpoint = [string]$cfg.endpoint
$device = if ($cfg.device) { [string]$cfg.device } else { 'Windows PC' }
$intervalSec = if ($cfg.intervalSeconds -ge 10) { [int]$cfg.intervalSeconds } else { 25 }
$idleClearMin = if ($cfg.idleClearMinutes -ge 1) { [int]$cfg.idleClearMinutes } else { 10 }
$includeMedia = ($cfg.includeMedia -ne $false)

# Case-insensitive allowlist lookup map
$script:appMap = @{}
if ($null -ne $cfg.apps) {
  foreach ($prop in $cfg.apps.PSObject.Properties) {
    $script:appMap[$prop.Name.ToLowerInvariant()] = $prop.Value
  }
}

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class SonettoWin32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [StructLayout(LayoutKind.Sequential)]
  public struct LASTINPUTINFO {
    public uint cbSize;
    public uint dwTime;
  }

  [DllImport("user32.dll")]
  public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

  public static double GetIdleSeconds() {
    LASTINPUTINFO lii = new LASTINPUTINFO();
    lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref lii)) return 0;
    uint elapsed = unchecked((uint)Environment.TickCount - lii.dwTime);
    return elapsed / 1000.0;
  }
}
"@

function Get-AllowlistedApp {
  $hwnd = [SonettoWin32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  [uint32]$procId = 0
  [void][SonettoWin32]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($procId -eq 0) { return $null }
  try {
    $proc = Get-Process -Id $procId -ErrorAction Stop
    $name = $proc.ProcessName
    if ($name -eq 'LockApp' -or $name -eq 'LogonUI') {
      return @{ locked = $true }
    }
    $hit = $script:appMap[$name.ToLowerInvariant()]
    if ($null -ne $hit) {
      return @{
        locked = $false
        appId = [string]$hit.appId
        appName = [string]$hit.appName
        category = [string]$hit.category
      }
    }
    return @{ locked = $false; appId = $null; appName = $null; category = 'other' }
  } catch {
    return $null
  }
}

function Get-SystemLoad {
  try {
    $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction Stop
    $totalGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    $freeGb = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
    $usedGb = [math]::Max(0, [math]::Round($totalGb - $freeGb, 1))
    $memPct = if ($totalGb -gt 0) { [math]::Round(($usedGb / $totalGb) * 100, 1) } else { 0 }
    $cpuSample = (Get-CimInstance -ClassName Win32_Processor -ErrorAction Stop | Measure-Object -Property LoadPercentage -Average).Average
    $cpuPct = if ($null -ne $cpuSample) { [math]::Round([double]$cpuSample, 1) } else { 0 }

    $uptimeMin = $null
    if ($null -ne $os.LastBootUpTime) {
      $uptimeMin = [math]::Max(1, [int][math]::Round(((Get-Date) - $os.LastBootUpTime).TotalMinutes))
    }

    $osLabel = $null
    if ($os.Caption) {
      if ($os.Caption -match 'Windows\s+11') { $osLabel = 'Windows 11' }
      elseif ($os.Caption -match 'Windows\s+10') { $osLabel = 'Windows 10' }
      else { $osLabel = 'Windows' }
    }

    $res = @{
      cpuPercent = $cpuPct
      memoryPercent = $memPct
      memoryUsedGb = $usedGb
      memoryTotalGb = $totalGb
    }
    if ($null -ne $uptimeMin) { $res['uptimeMinutes'] = $uptimeMin }
    if ($osLabel) { $res['osName'] = $osLabel }

    try {
      $bat = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($null -ne $bat -and $null -ne $bat.EstimatedChargeRemaining) {
        $res['batteryPercent'] = [math]::Min(100, [math]::Max(0, [int]$bat.EstimatedChargeRemaining))
        # Win32_Battery.BatteryStatus: 2 = AC/Online, 6/7/8/9 = Charging
        $charging = ($bat.BatteryStatus -in @(2, 6, 7, 8, 9))
        $res['batteryCharging'] = [bool]$charging
      }
    } catch {}

    return $res
  } catch {
    return $null
  }
}

function Get-SmtcMedia {
  if (-not $includeMedia) { return $null }
  try {
    $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $op = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
      Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
      Select-Object -First 1
    if ($null -eq $asTask) { return $null }
    $mgr = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($op)).GetAwaiter().GetResult()
    $sessions = $mgr.GetSessions()
    $chosen = $null
    if ($null -ne $sessions) {
      foreach ($s in $sessions) {
        $st = $s.GetPlaybackInfo()
        if ($st.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing) {
          $chosen = $s
          break
        }
      }
    }
    if ($null -eq $chosen) { $chosen = $mgr.GetCurrentSession() }
    if ($null -eq $chosen) { return $null }
    $info = $chosen.GetPlaybackInfo()
    $playing = ($info.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing)
    $propsOp = $chosen.TryGetMediaPropertiesAsync()
    $props = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]).Invoke($null, @($propsOp)).GetAwaiter().GetResult()
    if (-not $props.Title) { return $null }
    return @{
      title = [string]$props.Title
      artist = if ($props.Artist) { [string]$props.Artist } else { $null }
      playing = [bool]$playing
    }
  } catch {
    return $null
  }
}

$script:seq = [int64][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$script:lastSig = ''
$script:lastSentAt = [DateTime]::MinValue

function Send-Status([hashtable]$payload) {
  $script:seq += 1
  $payload['sequence'] = $script:seq
  $json = $payload | ConvertTo-Json -Depth 4 -Compress
  $headers = @{
    Authorization = "Bearer $token"
    'Content-Type' = 'application/json; charset=utf-8'
  }
  try {
    Invoke-RestMethod -Uri $endpoint -Method Post -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 10 | Out-Null
    $script:lastSentAt = [DateTime]::UtcNow
  } catch {
    # Silent retry on next cycle
  }
}

try {
  do {
    $idleSec = [SonettoWin32]::GetIdleSeconds()
    $app = Get-AllowlistedApp
    $isLocked = ($null -ne $app -and $app.locked -eq $true)
    $isIdle = ($idleSec -ge ($idleClearMin * 60))

    if ($isLocked -or $isIdle) {
      if ($script:lastSig -ne 'CLEAR') {
        Send-Status @{ clear = $true }
        $script:lastSig = 'CLEAR'
      }
    } else {
      $media = Get-SmtcMedia
      $load = Get-SystemLoad
      $appName = if ($null -ne $app -and $app.appName) { [string]$app.appName } else { $null }
      $appId = if ($null -ne $app -and $app.appId) { [string]$app.appId } else { $null }
      $category = if ($null -ne $app -and $app.category) { [string]$app.category } else { 'other' }
      $sig = "$appId|$($media.title)|$($media.playing)"
      $elapsed = ([DateTime]::UtcNow - $script:lastSentAt).TotalSeconds
      if ($sig -ne $script:lastSig -or $elapsed -ge $intervalSec) {
        $body = @{
          online = $true
          device = $device
          category = $category
        }
        if ($appId) { $body['appId'] = $appId }
        if ($appName) { $body['appName'] = $appName }
        if ($null -ne $media) { $body['media'] = $media }
        if ($null -ne $load) { $body['load'] = $load }
        Send-Status $body
        $script:lastSig = $sig
      }
    }

    if ($Once) { break }
    Start-Sleep -Seconds 5
  } while ($true)
} finally {
  if (-not $Once) {
    Send-Status @{ clear = $true }
  }
}

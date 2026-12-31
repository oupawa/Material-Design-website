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

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
  public struct MEMORYSTATUSEX {
    public uint dwLength;
    public uint dwMemoryLoad;
    public ulong ullTotalPhys;
    public ulong ullAvailPhys;
    public ulong ullTotalPageFile;
    public ulong ullAvailPageFile;
    public ulong ullTotalVirtual;
    public ulong ullAvailVirtual;
    public ulong ullAvailExtendedVirtual;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

  [StructLayout(LayoutKind.Sequential)]
  public struct FILETIME {
    public uint dwLowDateTime;
    public uint dwHighDateTime;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GetSystemTimes(out FILETIME idleTime, out FILETIME kernelTime, out FILETIME userTime);

  [DllImport("kernel32.dll")]
  public static extern ulong GetTickCount64();

  [StructLayout(LayoutKind.Sequential)]
  public struct SYSTEM_POWER_STATUS {
    public byte ACLineStatus;
    public byte BatteryFlag;
    public byte BatteryLifePercent;
    public byte SystemStatusFlag;
    public int BatteryLifeTime;
    public int BatteryFullLifeTime;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS sps);

  private static ulong _prevIdle = 0;
  private static ulong _prevKernel = 0;
  private static ulong _prevUser = 0;
  private static bool _hasPrevCpu = false;

  private static ulong FtToU64(FILETIME ft) {
    return (((ulong)ft.dwHighDateTime) << 32) | ft.dwLowDateTime;
  }

  public static double GetIdleSeconds() {
    LASTINPUTINFO lii = new LASTINPUTINFO();
    lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref lii)) return 0;
    uint elapsed = unchecked((uint)Environment.TickCount - lii.dwTime);
    return elapsed / 1000.0;
  }

  public static double SampleCpuPercent() {
    FILETIME idleFt, kernelFt, userFt;
    if (!GetSystemTimes(out idleFt, out kernelFt, out userFt)) return 0;
    ulong idle = FtToU64(idleFt);
    ulong kernel = FtToU64(kernelFt);
    ulong user = FtToU64(userFt);
    if (!_hasPrevCpu) {
      _prevIdle = idle; _prevKernel = kernel; _prevUser = user; _hasPrevCpu = true;
      return 0;
    }
    ulong dIdle = idle - _prevIdle;
    ulong dKernel = kernel - _prevKernel;
    ulong dUser = user - _prevUser;
    _prevIdle = idle; _prevKernel = kernel; _prevUser = user;
    ulong total = dKernel + dUser;
    if (total == 0) return 0;
    double busy = (double)(total > dIdle ? total - dIdle : 0) * 100.0 / (double)total;
    if (busy < 0) busy = 0;
    if (busy > 100) busy = 100;
    return Math.Round(busy, 1);
  }

  public static double[] GetMemoryGb() {
    MEMORYSTATUSEX ms = new MEMORYSTATUSEX();
    ms.dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX));
    if (!GlobalMemoryStatusEx(ref ms)) return null;
    double totalGb = Math.Round((double)ms.ullTotalPhys / 1073741824.0, 1);
    double availGb = Math.Round((double)ms.ullAvailPhys / 1073741824.0, 1);
    double usedGb = Math.Max(0, Math.Round(totalGb - availGb, 1));
    double pct = totalGb > 0 ? Math.Round(usedGb * 100.0 / totalGb, 1) : (double)ms.dwMemoryLoad;
    return new double[] { pct, usedGb, totalGb };
  }

  public static int GetUptimeMinutes() {
    ulong ms = GetTickCount64();
    return (int)Math.Max(1, Math.Round((double)ms / 60000.0));
  }

  // Returns null on desktop (no battery), or [percent, chargingFlag(0|1)]
  public static int[] GetBatteryInfo() {
    SYSTEM_POWER_STATUS sps;
    if (!GetSystemPowerStatus(out sps)) return null;
    if ((sps.BatteryFlag & 128) != 0 || sps.BatteryLifePercent > 100) return null;
    int charging = (sps.ACLineStatus == 1 || (sps.BatteryFlag & 8) != 0) ? 1 : 0;
    return new int[] { (int)sps.BatteryLifePercent, charging };
  }
}
"@

# Prime CPU baseline and cache static OS label once at startup (zero WMI calls in loop)
$null = [SonettoWin32]::SampleCpuPercent()
$script:osLabel = 'Windows'
try {
  $cv = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction Stop
  $build = 0
  if ($cv.CurrentBuildNumber) { [void][int]::TryParse([string]$cv.CurrentBuildNumber, [ref]$build) }
  if ($build -ge 22000) { $script:osLabel = 'Windows 11' }
  elseif ($build -ge 10240) { $script:osLabel = 'Windows 10' }
} catch {}

function Get-AllowlistedApp {
  $hwnd = [SonettoWin32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  [uint32]$procId = 0
  [void][SonettoWin32]::GetWindowThreadProcessId($hwnd, [ref]$procId)
  if ($procId -eq 0) { return $null }
  $proc = $null
  try {
    $proc = [System.Diagnostics.Process]::GetProcessById([int]$procId)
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
  } finally {
    if ($null -ne $proc) { $proc.Dispose() }
  }
}

function Get-SystemLoad {
  try {
    $mem = [SonettoWin32]::GetMemoryGb()
    if ($null -eq $mem) { return $null }
    $cpuPct = [SonettoWin32]::SampleCpuPercent()
    $uptimeMin = [SonettoWin32]::GetUptimeMinutes()
    $res = @{
      cpuPercent = $cpuPct
      memoryPercent = $mem[0]
      memoryUsedGb = $mem[1]
      memoryTotalGb = $mem[2]
      uptimeMinutes = $uptimeMin
      osName = $script:osLabel
    }
    $bat = [SonettoWin32]::GetBatteryInfo()
    if ($null -ne $bat) {
      $res['batteryPercent'] = [int]$bat[0]
      $res['batteryCharging'] = ($bat[1] -eq 1)
    }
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

function Get-RunningAllowlistedApps([string]$excludeAppId) {
  $seen = @{}
  if ($excludeAppId) { $seen[$excludeAppId.ToLowerInvariant()] = $true }
  # Exclude Windows desktop shell from background noise (still shown if foreground)
  $seen['explorer'] = $true
  $order = @{ coding = 1; creative = 2; music = 3; game = 4; browser = 5; writing = 6; chat = 7; system = 8; other = 9 }
  $found = New-Object System.Collections.ArrayList
  $procs = $null
  try {
    $procs = [System.Diagnostics.Process]::GetProcesses()
    foreach ($proc in $procs) {
      try {
        $pName = $proc.ProcessName
        if (-not $pName) { continue }
        $hit = $script:appMap[$pName.ToLowerInvariant()]
        if ($null -eq $hit) { continue }
        $id = [string]$hit.appId
        $key = if ($id) { $id.ToLowerInvariant() } else { ([string]$hit.appName).ToLowerInvariant() }
        if (-not $key -or $seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $cat = if ($hit.category) { [string]$hit.category } else { 'other' }
        $rank = if ($order.ContainsKey($cat)) { $order[$cat] } else { 9 }
        [void]$found.Add([PSCustomObject]@{
          rank = $rank
          appId = $id
          appName = [string]$hit.appName
          category = $cat
        })
      } finally {
        $proc.Dispose()
      }
    }
  } catch {}
  $sorted = @($found | Sort-Object rank, appName | Select-Object -First 10)
  $out = New-Object System.Collections.ArrayList
  foreach ($item in $sorted) {
    [void]$out.Add(@{
      appId = $item.appId
      appName = $item.appName
      category = $item.category
    })
  }
  return ,$out.ToArray()
}

$script:seq = [int64][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$script:lastSig = ''
$script:lastSentAt = [DateTime]::MinValue

function Send-Status([hashtable]$payload) {
  $script:seq += 1
  $payload['sequence'] = $script:seq
  $json = $payload | ConvertTo-Json -Depth 5 -Compress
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

if ($Once) { Start-Sleep -Milliseconds 250 }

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
      $appName = if ($null -ne $app -and $app.appName) { [string]$app.appName } else { $null }
      $appId = if ($null -ne $app -and $app.appId) { [string]$app.appId } else { $null }
      $category = if ($null -ne $app -and $app.category) { [string]$app.category } else { 'other' }
      $runningApps = Get-RunningAllowlistedApps $appId
      $runSig = ($runningApps | ForEach-Object { $_.appId }) -join ','
      $sig = "$appId|$runSig|$($media.title)|$($media.playing)"
      $elapsed = ([DateTime]::UtcNow - $script:lastSentAt).TotalSeconds
      if ($sig -ne $script:lastSig -or $elapsed -ge $intervalSec) {
        $load = Get-SystemLoad
        $body = @{
          online = $true
          device = $device
          category = $category
        }
        if ($appId) { $body['appId'] = $appId }
        if ($appName) { $body['appName'] = $appName }
        if ($runningApps.Count -gt 0) { $body['runningApps'] = $runningApps }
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

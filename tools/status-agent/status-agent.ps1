<#
.SYNOPSIS
  Sonetto_Library Windows Presence Agent (privacy-first, zero external binaries).
  Reports allowlisted apps and optional hardware and player metadata.
  -Once checks configuration locally without sending or changing the live sequence.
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

$cfg = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$endpoint = [string]$cfg.endpoint
$device = if ($cfg.device) { [string]$cfg.device } else { 'Windows PC' }
$intervalSec = if ($cfg.intervalSeconds -ge 10) { [int]$cfg.intervalSeconds } else { 25 }
$idleClearMin = if ($cfg.idleClearMinutes -ge 1) { [int]$cfg.idleClearMinutes } else { 10 }
$includeMedia = ($cfg.includeMedia -eq $true)
$includeHardware = ($cfg.includeHardware -ne $false)
$includeRunningApps = ($cfg.includeRunningApps -ne $false)

# Extra foreground rules are opt-in and are never used to enumerate background apps.
. (Join-Path $PSScriptRoot 'foreground-apps.ps1')
$extraPath = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $ConfigPath).Path) 'foreground-apps.json'
$script:extraMap = @{}
$script:extraVersion = $null
function Update-SonettoForegroundRules {
  try {
    $info = [IO.FileInfo]::new($extraPath)
    $version = if ($info.Exists) { $info.LastWriteTimeUtc.Ticks } else { 0 }
    if ($version -eq $script:extraVersion) { return }
    $script:extraMap = if ($info.Exists) { Read-SonettoAppMap $extraPath } else { @{} }
    $script:extraVersion = $version
  } catch {
    # A broken or removed permission file revokes the extra names.
    $script:extraMap = @{}
    $script:extraVersion = $null
    if ($Once) { throw 'Invalid foreground-apps.json' }
  }
}
Update-SonettoForegroundRules

# Case-insensitive allowlist lookup map
$script:appMap = @{}
if ($null -ne $cfg.apps) {
  foreach ($prop in $cfg.apps.PSObject.Properties) {
    $script:appMap[$prop.Name.ToLowerInvariant()] = $prop.Value
  }
}

$script:mediaSources = @{}
if ($null -ne $cfg.mediaSources) {
  foreach ($id in $cfg.mediaSources) {
    if ($id -is [string] -and $id.Trim()) { $script:mediaSources[$id.Trim()] = $true }
  }
} else {
  # Legacy rules explicitly list music players by process name.
  foreach ($name in $script:appMap.Keys) {
    if ($script:appMap[$name].category -eq 'music') {
      $script:mediaSources[$name] = $true
      $script:mediaSources["$name.exe"] = $true
    }
  }
}
if (-not [Uri]::IsWellFormedUriString($endpoint, [UriKind]::Absolute) -or ([Uri]$endpoint).Scheme -ne 'https') {
  throw 'Configure an HTTPS status endpoint.'
}
if ($Once) {
  Write-Output "Local check only. Apps: $($script:appMap.Count), extra foreground: $($script:extraMap.Count), media sources: $($script:mediaSources.Count), hardware: $includeHardware, background apps: $includeRunningApps. Nothing sent."
  return
}
$token = [Environment]::GetEnvironmentVariable($TokenEnvName, 'User')
if (-not $token) { $token = [Environment]::GetEnvironmentVariable($TokenEnvName, 'Process') }
if (-not $token) { throw "Environment variable $TokenEnvName is not set." }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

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

  // Optional zero-overhead in-process NVIDIA NVML telemetry (<0.05ms per sample)
  [StructLayout(LayoutKind.Sequential)]
  private struct NvmlUtilization { public uint gpu; public uint memory; }

  [StructLayout(LayoutKind.Sequential)]
  private struct NvmlMemory { public ulong total; public ulong free; public ulong used; }

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlInit_v2();

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlShutdown();

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out IntPtr device);

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlDeviceGetName(IntPtr device, StringBuilder name, uint length);

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlDeviceGetUtilizationRates(IntPtr device, out NvmlUtilization utilization);

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlDeviceGetMemoryInfo(IntPtr device, out NvmlMemory memory);

  [DllImport("nvml.dll", CallingConvention = CallingConvention.Cdecl)]
  private static extern int nvmlDeviceGetTemperature(IntPtr device, uint sensorType, out uint temp);

  private static bool _nvmlReady = false;
  private static IntPtr _nvmlDev = IntPtr.Zero;
  private static string _nvmlName = null;

  public static void InitGpu() {
    try {
      if (nvmlInit_v2() == 0 && nvmlDeviceGetHandleByIndex_v2(0, out _nvmlDev) == 0 && _nvmlDev != IntPtr.Zero) {
        _nvmlReady = true;
        StringBuilder sb = new StringBuilder(96);
        if (nvmlDeviceGetName(_nvmlDev, sb, 96) == 0) {
          string raw = sb.ToString().Trim();
          if (raw.StartsWith("NVIDIA GeForce ", StringComparison.OrdinalIgnoreCase)) {
            raw = raw.Substring("NVIDIA GeForce ".Length).Trim();
          } else if (raw.StartsWith("NVIDIA ", StringComparison.OrdinalIgnoreCase)) {
            raw = raw.Substring("NVIDIA ".Length).Trim();
          }
          _nvmlName = raw;
        }
      }
    } catch {
      _nvmlReady = false;
      _nvmlDev = IntPtr.Zero;
    }
  }

  public static string GetGpuName() {
    return _nvmlName;
  }

  // Returns [gpuPercent, vramUsedGb, vramTotalGb, tempC] or null if unavailable
  public static double[] SampleGpu() {
    if (!_nvmlReady || _nvmlDev == IntPtr.Zero) return null;
    try {
      NvmlUtilization util;
      NvmlMemory mem;
      uint temp = 0;
      if (nvmlDeviceGetUtilizationRates(_nvmlDev, out util) != 0) return null;
      double usedGb = -1;
      double totalGb = -1;
      if (nvmlDeviceGetMemoryInfo(_nvmlDev, out mem) == 0 && mem.total > 0) {
        usedGb = Math.Round((double)mem.used / 1073741824.0, 1);
        totalGb = Math.Round((double)mem.total / 1073741824.0, 1);
      }
      double tempVal = nvmlDeviceGetTemperature(_nvmlDev, 0, out temp) == 0 ? (double)temp : -1;
      return new double[] { (double)util.gpu, usedGb, totalGb, tempVal };
    } catch {
      return null;
    }
  }

  public static void ShutdownGpu() {
    if (!_nvmlReady) return;
    _nvmlReady = false;
    _nvmlDev = IntPtr.Zero;
    try { nvmlShutdown(); } catch {}
  }
}
"@

# Prime CPU baseline, init NVML once, and cache static OS label at startup (zero WMI calls in loop)
if ($includeHardware) {
  $null = [SonettoWin32]::SampleCpuPercent()
  [SonettoWin32]::InitGpu()
}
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
    if ($name -in @('LockApp', 'LogonUI', 'winlogon', 'consent', 'CredentialUIBroker')) {
      return @{ locked = $true }
    }
    $hit = Resolve-SonettoForeground $name $script:appMap $script:extraMap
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
    $gpu = [SonettoWin32]::SampleGpu()
    if ($null -ne $gpu) {
      $res['gpuPercent'] = [double]$gpu[0]
      if ($gpu[1] -ge 0) { $res['gpuMemoryUsedGb'] = [double]$gpu[1] }
      if ($gpu[2] -gt 0) { $res['gpuMemoryTotalGb'] = [double]$gpu[2] }
      if ($gpu[3] -ge 0) { $res['gpuTempC'] = [int]$gpu[3] }
      $gName = [SonettoWin32]::GetGpuName()
      if ($gName) { $res['gpuName'] = [string]$gName }
    }
    return $res
  } catch {
    return $null
  }
}

function Test-AllowedMediaSource([string]$sourceAppId) {
  return ($sourceAppId -and $script:mediaSources.ContainsKey($sourceAppId))
}

function Get-SmtcMedia {
  if (-not $includeMedia -or $script:mediaSources.Count -eq 0) { return $null }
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
        if (-not (Test-AllowedMediaSource ([string]$s.SourceAppUserModelId))) { continue }
        $st = $s.GetPlaybackInfo()
        if ($st.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing) {
          $chosen = $s
          break
        }
      }
    }
    if ($null -eq $chosen) { return $null }
    $info = $chosen.GetPlaybackInfo()
    $playing = ($info.PlaybackStatus -eq [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionPlaybackStatus]::Playing)
    if (-not $playing) { return $null }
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

$script:seq = [int64]0
$script:lastSig = ''
$script:lastSentAt = [DateTime]::MinValue

function Send-Status([hashtable]$payload) {
  $script:seq = [Math]::Max([int64]($script:seq + 1), [DateTimeOffset]::UtcNow.ToUnixTimeSeconds())
  $payload['sequence'] = $script:seq
  $json = $payload | ConvertTo-Json -Depth 5 -Compress
  $headers = @{
    Authorization = "Bearer $token"
    'Content-Type' = 'application/json; charset=utf-8'
  }
  try {
    Invoke-RestMethod -Uri $endpoint -Method Post -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 10 | Out-Null
    $script:lastSentAt = [DateTime]::UtcNow
    return $true
  } catch {
    return $false
  }
}

try {
  do {
    Update-SonettoForegroundRules
    $idleSec = [SonettoWin32]::GetIdleSeconds()
    $app = Get-AllowlistedApp
    $isLocked = ($null -eq $app -or $app.locked -eq $true)
    $isIdle = ($idleSec -ge ($idleClearMin * 60))

    if ($isLocked -or $isIdle) {
      if ($script:lastSig -ne 'CLEAR') {
        if (Send-Status @{ clear = $true }) { $script:lastSig = 'CLEAR' }
      }
    } else {
      $media = Get-SmtcMedia
      $appName = if ($null -ne $app -and $app.appName) { [string]$app.appName } else { $null }
      $appId = if ($null -ne $app -and $app.appId) { [string]$app.appId } else { $null }
      $category = if ($null -ne $app -and $app.category) { [string]$app.category } else { 'other' }
      $runningApps = @()
      if ($includeRunningApps) { $runningApps = Get-RunningAllowlistedApps $appId }
      $runSig = ($runningApps | ForEach-Object { $_.appId }) -join ','
      $sig = "$appId|$appName|$category|$runSig|$($media.title)|$($media.artist)|$($media.playing)"
      $elapsed = ([DateTime]::UtcNow - $script:lastSentAt).TotalSeconds
      if ($sig -ne $script:lastSig -or $elapsed -ge $intervalSec) {
        $load = if ($includeHardware) { Get-SystemLoad } else { $null }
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
        if (Send-Status $body) { $script:lastSig = $sig }
      }
    }

    Start-Sleep -Seconds 5
  } while ($true)
} finally {
  [SonettoWin32]::ShutdownGpu()
  for ($attempt = 0; $attempt -lt 3; $attempt++) {
    if (Send-Status @{ clear = $true }) { break }
    Start-Sleep -Milliseconds 500
  }
}

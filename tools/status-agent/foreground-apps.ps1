# Foreground-only rules are separate from the original background and media permissions.
function Get-SonettoProcessKey([string]$Name) {
  $key = $Name.Trim() -replace '(?i)\.exe$', ''
  if (-not $key -or $key.Length -gt 255 -or $key -match '[\\/:*?"<>|\x00-\x1F]' -or
      $key -in @('LockApp', 'LogonUI', 'winlogon', 'consent', 'CredentialUIBroker')) {
    throw 'Invalid or protected process name.'
  }
  return $key
}

function ConvertTo-SonettoAppMap($Config) {
  if ($Config.apps -isnot [array]) { throw 'Expected an apps array.' }
  $map = @{}
  foreach ($item in $Config.apps) {
    if ($item.process -isnot [string] -or $item.appName -isnot [string]) { throw 'Expected text fields.' }
    $key = Get-SonettoProcessKey $item.process
    $label = $item.appName.Trim()
    if ($map.ContainsKey($key) -or -not $label -or $label.Length -gt 40 -or $label -match '[\\/\x00-\x1F]') {
      throw 'Duplicate process or invalid public name.'
    }
    if ($item.category -isnot [string] -or $item.category -cnotin @('game','coding','browser','music','creative','chat','writing','system','other')) {
      throw 'Invalid category.'
    }
    # Process names are local keys only. Never infer an appId from the key.
    $map[$key] = @{ appName = $label; category = $item.category }
  }
  return $map
}

function Read-SonettoAppMap([string]$Path) {
  $json = [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8)
  return ConvertTo-SonettoAppMap (ConvertFrom-Json -InputObject $json -ErrorAction Stop)
}

function Save-SonettoAppMap([string]$Path, [array]$Apps) {
  $document = @{ apps = $Apps }
  [void](ConvertTo-SonettoAppMap $document)
  $temp = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    [IO.File]::WriteAllText($temp, (ConvertTo-Json -InputObject $document -Depth 4), [Text.Encoding]::UTF8)
    if ([IO.File]::Exists($Path)) {
      [IO.File]::Replace($temp, $Path, [NullString]::Value)
    } else {
      [IO.File]::Move($temp, $Path)
    }
  } finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
  }
}

function Resolve-SonettoForeground([string]$Name, [hashtable]$Base, [hashtable]$Extra) {
  if ($Base.ContainsKey($Name)) { return $Base[$Name] }
  return $Extra[$Name]
}

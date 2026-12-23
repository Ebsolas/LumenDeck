# LumenDeck OpenDeck application profile switching for the N4 Pro.
# Windows PowerShell 5.1. No admin. Idempotent.
# Usage:
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1 -Force
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File setup-app-switching.ps1 -Remove

[CmdletBinding()]
param(
  [switch]$Force,
  [switch]$Remove,
  [string]$OpenDeckDir = '',
  [string]$SourceDir = '',
  [string]$AdobeRoot = '',
  [string]$PhotoshopDescription = ''
)

$ErrorActionPreference = 'Stop'
$script:DidBackup = $false
$script:BackupDir = $null
$script:Log = New-Object System.Collections.Generic.List[string]

function Write-Step {
  param([string]$Message)
  $script:Log.Add($Message)
  Write-Host $Message
}

function Get-Utf8NoBom {
  param([string]$Path)
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    $bytes = $bytes[3..($bytes.Length - 1)]
  }
  return [System.Text.Encoding]::UTF8.GetString($bytes)
}

function Write-Utf8NoBom {
  param([string]$Path, [string]$Text)
  $dir = Split-Path -Parent $Path
  if ($dir -and -not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  $enc = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Escape-JsonString {
  param([string]$Value)
  if ($null -eq $Value) { return '' }
  $s = [string]$Value
  $s = $s.Replace('\', '\\')
  $s = $s.Replace('"', '\"')
  $s = $s.Replace("`r", '\r')
  $s = $s.Replace("`n", '\n')
  $s = $s.Replace("`t", '\t')
  return $s
}

function ConvertTo-NestedJson {
  param($Value, [int]$Indent = 0)
  $pad = '  ' * $Indent
  $inner = '  ' * ($Indent + 1)
  if ($null -eq $Value) { return 'null' }
  if ($Value -is [hashtable] -or $Value -is [System.Collections.IDictionary]) {
    if ($Value.Count -eq 0) { return '{}' }
    $keys = @($Value.Keys | ForEach-Object { [string]$_ } | Sort-Object)
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($k in $keys) {
      $ek = Escape-JsonString $k
      $ev = ConvertTo-NestedJson $Value[$k] ($Indent + 1)
      [void]$parts.Add(('{0}"{1}": {2}' -f $inner, $ek, $ev))
    }
    return ('{' + "`n" + ($parts -join (",`n")) + "`n" + $pad + '}')
  }
  return ('"{0}"' -f (Escape-JsonString ([string]$Value)))
}

function ConvertTo-HashtableFromObject {
  param($Object)
  $ht = @{}
  if ($null -eq $Object) { return $ht }
  if ($Object -is [hashtable] -or $Object -is [System.Collections.IDictionary]) {
    foreach ($k in @($Object.Keys)) {
      $ht[[string]$k] = ConvertTo-HashtableFromObject $Object[$k]
    }
    return $ht
  }
  $props = @($Object.PSObject.Properties | Where-Object { $_.MemberType -eq 'NoteProperty' })
  if ($props.Count -eq 0) { return $ht }
  foreach ($p in $props) {
    $v = $p.Value
    if ($null -eq $v) {
      $ht[$p.Name] = ''
    } elseif ($v -is [string]) {
      $ht[$p.Name] = $v
    } elseif ($v -is [hashtable] -or $v -is [System.Collections.IDictionary] -or ($v.PSObject -and @($v.PSObject.Properties | Where-Object { $_.MemberType -eq 'NoteProperty' }).Count -gt 0)) {
      $ht[$p.Name] = ConvertTo-HashtableFromObject $v
    } else {
      $ht[$p.Name] = [string]$v
    }
  }
  return $ht
}

function Read-ApplicationsMap {
  param([string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) {
    return @{}
  }
  $raw = Get-Utf8NoBom $Path
  if ([string]::IsNullOrWhiteSpace($raw)) {
    return @{}
  }
  $parsed = $raw | ConvertFrom-Json
  if ($null -eq $parsed) { return @{} }
  $ht = ConvertTo-HashtableFromObject $parsed
  foreach ($app in @($ht.Keys)) {
    $inner = $ht[$app]
    if ($inner -isnot [hashtable] -and $inner -isnot [System.Collections.IDictionary]) {
      $ht[$app] = @{}
    }
  }
  return $ht
}

function Write-ApplicationsMap {
  param([string]$Path, [hashtable]$Map)
  $json = ConvertTo-NestedJson $Map 0
  if (-not $json.EndsWith("`n")) { $json = $json + "`n" }
  Write-Utf8NoBom $Path $json
}

function Ensure-BackupDir {
  param([string]$OpenDeckDir)
  if ($script:DidBackup) { return }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $script:BackupDir = Join-Path $OpenDeckDir ("lumendeck-app-switching-backup-" + $stamp)
  New-Item -ItemType Directory -Path $script:BackupDir -Force | Out-Null
  $script:DidBackup = $true
  Write-Step ("Backup directory: " + $script:BackupDir)
}

function Backup-File {
  param([string]$OpenDeckDir, [string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  Ensure-BackupDir $OpenDeckDir
  $name = Split-Path -Leaf $Path
  $dest = Join-Path $script:BackupDir $name
  if (Test-Path -LiteralPath $dest) {
    $dest = Join-Path $script:BackupDir ($name + '.' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  }
  Copy-Item -LiteralPath $Path -Destination $dest -Force
  Write-Step ("Backed up " + $Path + " -> " + $dest)
}

function Get-SelectedProfile {
  param([string]$ProfilesRoot, [string]$DeviceId)
  $cfg = Join-Path $ProfilesRoot ($DeviceId + '.json')
  if (Test-Path -LiteralPath $cfg) {
    try {
      $raw = Get-Utf8NoBom $cfg
      if (-not [string]::IsNullOrWhiteSpace($raw)) {
        $obj = $raw | ConvertFrom-Json
        $sel = [string]$obj.selected_profile
        if (-not [string]::IsNullOrWhiteSpace($sel)) { return $sel }
      }
    } catch {
      Write-Step ("Warning: could not read selected_profile from " + $cfg + "; using Default")
    }
  }
  return 'Default'
}

function Get-N4DeviceIds {
  param([string]$ProfilesRoot)
  $ids = New-Object System.Collections.Generic.List[string]
  if (-not (Test-Path -LiteralPath $ProfilesRoot)) { return @() }
  Get-ChildItem -LiteralPath $ProfilesRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'n4-*' } |
    ForEach-Object { if (-not $ids.Contains($_.Name)) { [void]$ids.Add($_.Name) } }
  Get-ChildItem -LiteralPath $ProfilesRoot -File -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'n4-*.json' -and $_.Name -notlike '*.bak' -and $_.Name -notlike '*.temp' } |
    ForEach-Object {
      $id = $_.BaseName
      if ($id -like 'n4-*' -and -not $ids.Contains($id)) { [void]$ids.Add($id) }
    }
  return @($ids)
}

function Get-ExeFileDescription {
  param([string]$ExePath)
  try {
    $info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($ExePath)
    $d = $info.FileDescription
    if ($d -and $d.Trim().Length -gt 0) { return $d.Trim() }
  } catch {}
  return $null
}

function Get-AdobeDescriptions {
  param([string]$Root, [string]$DirGlob, [string]$ExeName)
  $found = New-Object System.Collections.Generic.List[string]
  if (-not $Root -or -not (Test-Path -LiteralPath $Root)) { return @() }
  Get-ChildItem -LiteralPath $Root -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like $DirGlob } |
    ForEach-Object {
      $exe = Join-Path $_.FullName $ExeName
      if (Test-Path -LiteralPath $exe) {
        $d = Get-ExeFileDescription $exe
        if ($d -and -not $found.Contains($d)) { [void]$found.Add($d) }
      }
    }
  return @($found)
}

function Add-Unique {
  param([System.Collections.Generic.List[string]]$List, [string]$Value)
  if ([string]::IsNullOrWhiteSpace($Value)) { return }
  if (-not $List.Contains($Value)) { [void]$List.Add($Value) }
}

function Get-PhotoshopAppKeys {
  param([string]$AdobeRoot, [string]$ExtraDescription)
  $keys = New-Object System.Collections.Generic.List[string]
  $detected = @(Get-AdobeDescriptions $AdobeRoot 'Adobe Photoshop*' 'Photoshop.exe')
  foreach ($d in $detected) { Add-Unique $keys $d }
  Add-Unique $keys $ExtraDescription
  if ($keys.Count -eq 0) {
    Add-Unique $keys 'Adobe Photoshop 2027'
    Write-Step 'Photoshop FileDescription not detected; using Adobe Photoshop 2027. A future Photoshop version may need this key updated.'
  } else {
    Write-Step ('Photoshop app key(s) from FileDescription: ' + ($detected -join ', '))
  }
  Add-Unique $keys 'Photoshop'
  return @($keys)
}

function Get-LightroomAppKeys {
  param([string]$AdobeRoot)
  $keys = New-Object System.Collections.Generic.List[string]
  $detected = @(Get-AdobeDescriptions $AdobeRoot 'Adobe Lightroom Classic*' 'Lightroom.exe')
  foreach ($d in $detected) { Add-Unique $keys $d }
  Add-Unique $keys 'Adobe Lightroom Classic'
  Add-Unique $keys 'Lightroom'
  return @($keys)
}

function Set-DeviceEntry {
  param([hashtable]$Map, [string]$App, [string]$DeviceId, [string]$ProfileId)
  if (-not $Map.ContainsKey($App) -or $null -eq $Map[$App] -or ($Map[$App] -isnot [hashtable] -and $Map[$App] -isnot [System.Collections.IDictionary])) {
    $Map[$App] = @{}
  }
  $Map[$App][$DeviceId] = $ProfileId
}

function Remove-DeviceEntry {
  param([hashtable]$Map, [string]$App, [string]$DeviceId)
  if (-not $Map.ContainsKey($App)) { return $false }
  $inner = $Map[$App]
  if ($inner -isnot [hashtable] -and $inner -isnot [System.Collections.IDictionary]) {
    $Map.Remove($App)
    return $true
  }
  $changed = $false
  if ($inner.ContainsKey($DeviceId)) {
    $inner.Remove($DeviceId)
    $changed = $true
  }
  if ($inner.Count -eq 0) {
    $Map.Remove($App)
    $changed = $true
  }
  return $changed
}

function Test-OpenDeckRunning {
  $names = @('opendeck', 'OpenDeck')
  foreach ($n in $names) {
    $p = Get-Process -Name $n -ErrorAction SilentlyContinue
    if ($p) { return $true }
  }
  return $false
}

$switchCopies = @(
  @{ File = 'LumenDeck Photoshop.json'; Id = 'LumenDeck Photoshop' },
  @{ File = 'LumenDeck Lightroom.json'; Id = 'LumenDeck Lightroom' }
)
$optionalCopies = @(
  @{ File = 'LumenDeck Photoshop Layers.json'; Id = 'LumenDeck Photoshop Layers' },
  @{ File = 'LumenDeck Lightroom Library.json'; Id = 'LumenDeck Lightroom Library' }
)

try {
  if (-not $SourceDir) { $SourceDir = $PSScriptRoot }
  if (-not $OpenDeckDir) {
    if ([string]::IsNullOrWhiteSpace($env:APPDATA)) {
      throw 'APPDATA is not set. Pass -OpenDeckDir, e.g. %APPDATA%\opendeck'
    }
    $OpenDeckDir = Join-Path $env:APPDATA 'opendeck'
  }
  if (-not $AdobeRoot) {
    if ($env:ProgramFiles) {
      $AdobeRoot = Join-Path $env:ProgramFiles 'Adobe'
    } else {
      $AdobeRoot = 'C:\Program Files\Adobe'
    }
  }

  Write-Step ('OpenDeck dir: ' + $OpenDeckDir)
  Write-Step ('Source dir: ' + $SourceDir)

  if (-not (Test-Path -LiteralPath $OpenDeckDir)) {
    throw ('OpenDeck config dir not found: ' + $OpenDeckDir + '. Install OpenDeck 2.14.3 and connect the N4 Pro once, then rerun.')
  }

  if (Test-OpenDeckRunning) {
    Write-Step 'Warning: OpenDeck is running. Writing applications.json is fine; restart OpenDeck (or the VM) before changing app profiles in the UI so the new mappings load.'
  } else {
    Write-Step 'OpenDeck is not running. Restart it after this script so it reloads applications.json.'
  }

  $profilesRoot = Join-Path $OpenDeckDir 'profiles'
  $appsPath = Join-Path $OpenDeckDir 'applications.json'
  $deviceIds = @(Get-N4DeviceIds $profilesRoot)
  $psKeys = @(Get-PhotoshopAppKeys $AdobeRoot $PhotoshopDescription)
  $lrKeys = @(Get-LightroomAppKeys $AdobeRoot)

  if ($Remove) {
    $apps = Read-ApplicationsMap $appsPath
    Backup-File $OpenDeckDir $appsPath
    $removeApps = New-Object System.Collections.Generic.List[string]
    foreach ($k in $psKeys) { Add-Unique $removeApps $k }
    foreach ($k in $lrKeys) { Add-Unique $removeApps $k }
    Add-Unique $removeApps 'Adobe Photoshop 2027'
    Add-Unique $removeApps 'Photoshop'
    Add-Unique $removeApps 'Adobe Lightroom Classic'
    Add-Unique $removeApps 'Lightroom'
    Add-Unique $removeApps 'opendeck_default'
    if ($deviceIds.Count -eq 0) {
      Write-Step 'No n4-* device folders found; still removing LumenDeck app-switching keys from applications.json if present.'
      $fallbackDevices = New-Object System.Collections.Generic.List[string]
      foreach ($app in @($apps.Keys)) {
        $inner = $apps[$app]
        if ($inner -is [hashtable] -or $inner -is [System.Collections.IDictionary]) {
          foreach ($dev in @($inner.Keys)) {
            if ($dev -like 'n4-*') { Add-Unique $fallbackDevices $dev }
          }
        }
      }
      $deviceIds = @($fallbackDevices)
    }
    $removed = $false
    foreach ($dev in $deviceIds) {
      foreach ($app in @($removeApps)) {
        if (Remove-DeviceEntry $apps $app $dev) {
          Write-Step ("Removed " + $app + " -> " + $dev)
          $removed = $true
        }
      }
    }
    Write-ApplicationsMap $appsPath $apps
    if ($removed) {
      Write-Step ('Updated ' + $appsPath)
    } else {
      Write-Step 'No LumenDeck app-switching entries were present.'
    }
    Write-Step 'Profile JSON files were left in place. Default.json was not touched.'
    Write-Step 'Restart OpenDeck / the VM so the change applies.'
    exit 0
  }

  if ($deviceIds.Count -eq 0) {
    throw ('No N4 Pro device folders matching n4-* under ' + $profilesRoot + '. Connect the deck once in OpenDeck, then rerun.')
  }
  Write-Step ('N4 Pro device(s): ' + ($deviceIds -join ', '))

  foreach ($item in $switchCopies) {
    $src = Join-Path $SourceDir $item.File
    if (-not (Test-Path -LiteralPath $src)) {
      throw ('Missing profile file: ' + $src)
    }
  }

  Backup-File $OpenDeckDir $appsPath

  foreach ($dev in $deviceIds) {
    $devDir = Join-Path $profilesRoot $dev
    if (-not (Test-Path -LiteralPath $devDir)) {
      New-Item -ItemType Directory -Path $devDir -Force | Out-Null
      Write-Step ('Created ' + $devDir)
    }
    $allCopies = $switchCopies + $optionalCopies
    foreach ($item in $allCopies) {
      $src = Join-Path $SourceDir $item.File
      if (-not (Test-Path -LiteralPath $src)) {
        if ($item.File -eq 'LumenDeck Photoshop Layers.json' -or $item.File -eq 'LumenDeck Lightroom Library.json') {
          Write-Step ('Optional profile not on disc, skipped: ' + $item.File)
          continue
        }
        throw ('Missing profile file: ' + $src)
      }
      $dest = Join-Path $devDir $item.File
      if ($item.File -eq 'Default.json') {
        Write-Step 'Refusing to touch Default.json'
        continue
      }
      if ((Test-Path -LiteralPath $dest) -and -not $Force) {
        Write-Step ('Exists, skipped (use -Force to replace): ' + $dest)
        continue
      }
      if (Test-Path -LiteralPath $dest) {
        Backup-File $OpenDeckDir $dest
      }
      Copy-Item -LiteralPath $src -Destination $dest -Force
      Write-Step ('Installed profile ' + $item.Id + ' -> ' + $dest)
    }
  }

  $apps = Read-ApplicationsMap $appsPath
  foreach ($dev in $deviceIds) {
    $selected = Get-SelectedProfile $profilesRoot $dev
    Write-Step ('opendeck_default for ' + $dev + ' -> ' + $selected)
    foreach ($k in $psKeys) {
      Set-DeviceEntry $apps $k $dev 'LumenDeck Photoshop'
      Write-Step ($k + ' / ' + $dev + ' -> LumenDeck Photoshop')
    }
    foreach ($k in $lrKeys) {
      Set-DeviceEntry $apps $k $dev 'LumenDeck Lightroom'
      Write-Step ($k + ' / ' + $dev + ' -> LumenDeck Lightroom')
    }
    Set-DeviceEntry $apps 'opendeck_default' $dev $selected
  }
  Write-ApplicationsMap $appsPath $apps
  Write-Step ('Wrote ' + $appsPath)
  Write-Step 'Restart OpenDeck / the VM so application profile switching loads. OpenDeck reads applications.json at startup.'
  Write-Step 'Photoshop FileDescription includes the year (e.g. Adobe Photoshop 2027). A future version may need that key updated; this script detects C:\Program Files\Adobe\Adobe Photoshop*\Photoshop.exe when present.'
  exit 0
} catch {
  Write-Host ('ERROR: ' + $_.Exception.Message)
  exit 1
}

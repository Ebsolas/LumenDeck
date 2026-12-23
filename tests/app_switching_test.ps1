# Host/pwsh tests for src/app-switching/setup-app-switching.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$scriptPath = Join-Path $root 'src/app-switching/setup-app-switching.ps1'
$failures = 0

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if (-not $Condition) {
    Write-Host ('FAIL: ' + $Message)
    $script:failures++
  } else {
    Write-Host ('ok: ' + $Message)
  }
}

function New-WorkDir {
  $d = Join-Path ([System.IO.Path]::GetTempPath()) ('ld-appsw-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $d | Out-Null
  return $d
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

function Read-Utf8 {
  param([string]$Path)
  $bytes = [System.IO.File]::ReadAllBytes($Path)
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return @{ Bom = $true; Text = [System.Text.Encoding]::UTF8.GetString($bytes, 3, $bytes.Length - 3) }
  }
  return @{ Bom = $false; Text = [System.Text.Encoding]::UTF8.GetString($bytes) }
}

function New-SourceDir {
  param([string]$Parent)
  $src = Join-Path $Parent 'source'
  New-Item -ItemType Directory -Path $src | Out-Null
  Write-Utf8NoBom (Join-Path $src 'LumenDeck Photoshop.json') ("{`"keys`":[],`"sliders`":[],`"infobars`":[],`"kind`":`"ps-main`"}`n")
  Write-Utf8NoBom (Join-Path $src 'LumenDeck Lightroom.json') ("{`"keys`":[],`"sliders`":[],`"infobars`":[],`"kind`":`"lr-main`"}`n")
  Write-Utf8NoBom (Join-Path $src 'LumenDeck Photoshop Layers.json') ("{`"keys`":[],`"sliders`":[],`"infobars`":[],`"kind`":`"ps-layers`"}`n")
  Write-Utf8NoBom (Join-Path $src 'LumenDeck Lightroom Library.json') ("{`"keys`":[],`"sliders`":[],`"infobars`":[],`"kind`":`"lr-lib`"}`n")
  return $src
}

function Invoke-Setup2 {
  param([string[]]$Extra)
  $output = & pwsh -NoProfile -NonInteractive -File $scriptPath @Extra 2>&1 | Out-String
  return @{ Code = $LASTEXITCODE; Output = $output }
}

$work = New-WorkDir
try {
  $src = New-SourceDir $work
  $od = Join-Path $work 'opendeck'
  $dev = 'n4-49490078232D'
  $devDir = Join-Path (Join-Path $od 'profiles') $dev
  New-Item -ItemType Directory -Path $devDir -Force | Out-Null
  Write-Utf8NoBom (Join-Path $devDir 'Default.json') ("{`"keys`":[null],`"sliders`":[],`"infobars`":[],`"kind`":`"default-keep`"}`n")
  Write-Utf8NoBom (Join-Path (Join-Path $od 'profiles') ($dev + '.json')) ("{`"selected_profile`":`"Default`"}`n")

  # 1) missing applications.json
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'), '-PhotoshopDescription', 'Adobe Photoshop 2027')
  Assert-True ($r.Code -eq 0) 'install exit 0 on missing applications.json'
  $appsFile = Join-Path $od 'applications.json'
  Assert-True (Test-Path -LiteralPath $appsFile) 'created applications.json'
  $appsRead = Read-Utf8 $appsFile
  Assert-True (-not $appsRead.Bom) 'applications.json is UTF-8 without BOM'
  $apps = $appsRead.Text | ConvertFrom-Json
  Assert-True ($apps.'Adobe Photoshop 2027'.$dev -eq 'LumenDeck Photoshop') 'Photoshop FileDescription key'
  Assert-True ($apps.Photoshop.$dev -eq 'LumenDeck Photoshop') 'Photoshop stem key'
  Assert-True ($apps.'Adobe Lightroom Classic'.$dev -eq 'LumenDeck Lightroom') 'Lightroom FileDescription key'
  Assert-True ($apps.Lightroom.$dev -eq 'LumenDeck Lightroom') 'Lightroom stem key'
  Assert-True ($apps.opendeck_default.$dev -eq 'Default') 'opendeck_default from selected_profile'
  Assert-True (Test-Path -LiteralPath (Join-Path $devDir 'LumenDeck Photoshop.json')) 'copied Photoshop profile'
  Assert-True (Test-Path -LiteralPath (Join-Path $devDir 'LumenDeck Lightroom.json')) 'copied Lightroom profile'
  Assert-True (Test-Path -LiteralPath (Join-Path $devDir 'LumenDeck Photoshop Layers.json')) 'copied optional Layers profile'
  $def = Get-Content -LiteralPath (Join-Path $devDir 'Default.json') -Raw
  Assert-True ($def.Contains('default-keep')) 'Default.json left in place'

  # 2) do not overwrite without -Force; preserve extra keys
  Write-Utf8NoBom (Join-Path $devDir 'LumenDeck Photoshop.json') ("{`"keys`":[],`"kind`":`"user-edited`"}`n")
  $appsObj = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  $appsObj | Add-Member -NotePropertyName 'Other App' -NotePropertyValue ([pscustomobject]@{ $dev = 'Custom' }) -Force
  Write-Utf8NoBom $appsFile (($appsObj | ConvertTo-Json -Depth 8) + "`n")
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'))
  Assert-True ($r.Code -eq 0) 'second install exit 0'
  $psText = Get-Content -LiteralPath (Join-Path $devDir 'LumenDeck Photoshop.json') -Raw
  Assert-True ($psText.Contains('user-edited')) 'existing profile not overwritten without -Force'
  $apps2 = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  Assert-True ($apps2.'Other App'.$dev -eq 'Custom') 'unrelated applications.json entry preserved'

  # 3) -Force overwrites profile, still not Default.json, creates backup
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'), '-Force')
  Assert-True ($r.Code -eq 0) '-Force exit 0'
  $psText = Get-Content -LiteralPath (Join-Path $devDir 'LumenDeck Photoshop.json') -Raw
  Assert-True ($psText.Contains('ps-main')) '-Force replaced Photoshop profile'
  $def = Get-Content -LiteralPath (Join-Path $devDir 'Default.json') -Raw
  Assert-True ($def.Contains('default-keep')) '-Force did not touch Default.json'
  $backups = @(Get-ChildItem -LiteralPath $od -Directory | Where-Object { $_.Name -like 'lumendeck-app-switching-backup-*' })
  Assert-True ($backups.Count -ge 1) 'timestamped backup directory created'

  # 4) empty applications.json
  Write-Utf8NoBom $appsFile ''
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'))
  Assert-True ($r.Code -eq 0) 'empty applications.json exit 0'
  $apps3 = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  Assert-True ($apps3.Photoshop.$dev -eq 'LumenDeck Photoshop') 'empty file treated as {}'

  # 5) several devices
  $dev2 = 'n4-AAAABBBBCCCC'
  $dev2Dir = Join-Path (Join-Path $od 'profiles') $dev2
  New-Item -ItemType Directory -Path $dev2Dir -Force | Out-Null
  Write-Utf8NoBom (Join-Path (Join-Path $od 'profiles') ($dev2 + '.json')) ("{`"selected_profile`":`"Default`"}`n")
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'))
  Assert-True ($r.Code -eq 0) 'two devices exit 0'
  $apps4 = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  Assert-True ($apps4.Photoshop.$dev2 -eq 'LumenDeck Photoshop') 'second device mapped'

  # 6) -Remove undoes our keys, keeps unrelated
  $appsKeep = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  $appsKeep | Add-Member -NotePropertyName 'Keep Me' -NotePropertyValue ([pscustomobject]@{ $dev = 'Stay' }) -Force
  Write-Utf8NoBom $appsFile (($appsKeep | ConvertTo-Json -Depth 8) + "`n")
  $r = Invoke-Setup2 @('-OpenDeckDir', $od, '-SourceDir', $src, '-Remove')
  Assert-True ($r.Code -eq 0) '-Remove exit 0'
  $apps5 = (Read-Utf8 $appsFile).Text | ConvertFrom-Json
  Assert-True ($null -eq $apps5.Photoshop) 'Remove dropped Photoshop stem'
  Assert-True ($null -eq $apps5.'Adobe Photoshop 2027') 'Remove dropped Photoshop description'
  Assert-True ($null -eq $apps5.Lightroom) 'Remove dropped Lightroom stem'
  Assert-True ($null -eq $apps5.'Adobe Lightroom Classic') 'Remove dropped Lightroom description'
  Assert-True ($null -eq $apps5.opendeck_default) 'Remove dropped opendeck_default device entries'
  Assert-True ($apps5.'Keep Me'.$dev -eq 'Stay') 'Remove preserved unrelated app'
  Assert-True (Test-Path -LiteralPath (Join-Path $devDir 'LumenDeck Photoshop.json')) 'Remove left profile files'

  # 7) no n4 device
  $od2 = Join-Path $work 'opendeck-empty'
  New-Item -ItemType Directory -Path $od2 | Out-Null
  $r = Invoke-Setup2 @('-OpenDeckDir', $od2, '-SourceDir', $src, '-AdobeRoot', (Join-Path $work 'no-adobe'))
  Assert-True ($r.Code -ne 0) 'no n4 device is an error'
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

if ($failures -gt 0) {
  Write-Host ("app-switching tests: $failures failed")
  exit 1
}
Write-Host 'app-switching tests: OK'
exit 0

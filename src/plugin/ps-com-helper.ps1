# LumenDeck Photoshop COM helper.
# Attach to a running Photoshop.Application. Never start Photoshop.
$ErrorActionPreference = 'Continue'
try {
  [Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {}

$script:RotReady = $false

function Write-JsonLine {
  param($Obj)
  $json = $Obj | ConvertTo-Json -Compress -Depth 12
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

function Test-PhotoshopProcess {
  $p = Get-Process -Name 'Photoshop' -ErrorAction SilentlyContinue
  return [bool]$p
}

function Get-ActiveComObject {
  param([string]$ProgId)
  try {
    return [System.Runtime.InteropServices.Marshal]::GetActiveObject($ProgId)
  } catch {
    if (-not $script:RotReady) {
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LumenDeckRot {
  [DllImport("ole32.dll")]
  static extern int CLSIDFromProgID([MarshalAs(UnmanagedType.LPWStr)] string lpszProgID, out Guid pclsid);
  [DllImport("oleaut32.dll")]
  static extern int GetActiveObject(ref Guid rclsid, IntPtr pvReserved, [MarshalAs(UnmanagedType.IUnknown)] out object ppunk);
  public static object Attach(string progId) {
    Guid clsid;
    int hr = CLSIDFromProgID(progId, out clsid);
    if (hr < 0) Marshal.ThrowExceptionForHR(hr);
    object obj;
    hr = GetActiveObject(ref clsid, IntPtr.Zero, out obj);
    if (hr < 0) Marshal.ThrowExceptionForHR(hr);
    return obj;
  }
}
'@
      $script:RotReady = $true
    }
    return [LumenDeckRot]::Attach($ProgId)
  }
}

function Get-RunningPhotoshop {
  if (-not (Test-PhotoshopProcess)) { return $null }
  try {
    $app = Get-ActiveComObject 'Photoshop.Application'
    try { $app.DisplayDialogs = 3 } catch {}
    return $app
  } catch {
    return $null
  }
}

function Test-ComBusy {
  param($Err)
  $hr = 0
  try { $hr = [int]$Err.Exception.HResult } catch {}
  $text = [string]$Err.Exception.Message
  # RPC_E_CALL_REJECTED, RPC_E_CALL_CANCELED,
  # RPC_E_SERVERCALL_RETRYLATER, RPC_E_SERVERCALL_REJECTED
  if ($hr -eq -2147418110 -or $hr -eq -2147418111 -or
      $hr -eq -2147418102 -or $hr -eq -2147418101) { return $true }
  if ($text -match 'rejected|busy|Call was rejected|RPC') { return $true }
  return $false
}

function Invoke-PsJavaScript {
  param($App, [string]$Script)
  $n = 0
  while ($true) {
    try {
      try {
        return $App.DoJavaScript([string]$Script)
      } catch {
        return $App.DoJavaScript([string]$Script, $null, 1)
      }
    } catch {
      $n++
      if (Test-ComBusy $_) {
        if ($n -ge 2) {
          throw (New-Object System.InvalidOperationException 'busy')
        }
        Start-Sleep -Milliseconds 40
        continue
      }
      throw
    }
  }
}

function Parse-State {
  param($Raw)
  if ($null -eq $Raw) { return $null }
  $text = [string]$Raw
  $text = $text.Trim()
  if (-not $text) { return $null }
  try {
    return $text | ConvertFrom-Json
  } catch {
    return $null
  }
}

Write-JsonLine @{ v = 1; type = 'ready' }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $msg = $null
  try {
    $msg = $line | ConvertFrom-Json
  } catch {
    Write-JsonLine @{ v = 1; type = 'result'; id = ''; ok = $false; error = 'invalid json' }
    continue
  }
  $id = [string]$msg.id
  $kind = [string]$msg.type
  try {
    if ($kind -eq 'poll') {
      if (-not (Test-PhotoshopProcess)) {
        Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $false }
        continue
      }
      $app = Get-RunningPhotoshop
      if ($null -eq $app) {
        Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $false }
        continue
      }
      $scriptText = [string]$msg.script
      if (-not $scriptText) {
        Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $true }
        continue
      }
      $raw = Invoke-PsJavaScript $app $scriptText
      $data = Parse-State $raw
      if ($null -eq $data) {
        Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $true }
        continue
      }
      Write-JsonLine @{ v = 1; type = 'state'; id = $id; app = 'photoshop'; data = $data }
      Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $true }
      continue
    }
    if ($kind -ne 'cmd') { continue }
    if (-not (Test-PhotoshopProcess)) {
      Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $false; error = 'not running' }
      continue
    }
    $app = Get-RunningPhotoshop
    if ($null -eq $app) {
      Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $false; error = 'not running' }
      continue
    }
    $scriptText = [string]$msg.script
    if (-not $scriptText) {
      Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $false; error = 'missing script' }
      continue
    }
    $raw = Invoke-PsJavaScript $app $scriptText
    $data = Parse-State $raw
    if ($null -eq $data) {
      Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $false; error = 'empty script result' }
      continue
    }
    Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $true; data = $data }
  } catch {
    $err = [string]$_.Exception.Message
    if (-not $err) { $err = 'COM error' }
    $busy = ($err -eq 'busy') -or (Test-ComBusy $_)
    if ($kind -eq 'cmd') {
      Write-JsonLine @{ v = 1; type = 'result'; id = $id; ok = $false; error = $(if ($busy) { 'busy' } else { $err }) }
    } elseif ($busy) {
      Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $true }
    } else {
      Write-JsonLine @{ v = 1; type = 'status'; id = $id; running = $false }
    }
  }
}

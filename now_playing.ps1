[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

$result = $null

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]

  function AwaitOp($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(3000) | Out-Null
    return $netTask.Result
  }

  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null

  $mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  if ($mgr) {
    $sessions = @($mgr.GetSessions())
    $chosen = $null
    # Prefer an actively playing session (skipping Electron/Tattoo itself if present)
    foreach ($s in $sessions) {
      $appId = ''
      try { $appId = [string]$s.SourceAppUserModelId } catch {}
      if ($appId -match 'electron') { continue }
      $pb = $s.GetPlaybackInfo()
      if ($pb -and $pb.PlaybackStatus.ToString() -eq 'Playing') {
        $chosen = $s
        break
      }
    }
    if (-not $chosen) {
      $cur = $mgr.GetCurrentSession()
      if ($cur) {
        $appId = ''
        try { $appId = [string]$cur.SourceAppUserModelId } catch {}
        if ($appId -notmatch 'electron') { $chosen = $cur }
      }
    }
    if (-not $chosen -and $sessions.Count -gt 0) {
      foreach ($s in $sessions) {
        $appId = ''
        try { $appId = [string]$s.SourceAppUserModelId } catch {}
        if ($appId -notmatch 'electron') { $chosen = $s; break }
      }
    }

    if ($chosen) {
      $props = AwaitOp ($chosen.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $tl = $chosen.GetTimelineProperties()
      $pb = $chosen.GetPlaybackInfo()
      $status = if ($pb) { $pb.PlaybackStatus.ToString() } else { 'Unknown' }

      # Compute real live position compensating for LastUpdatedTime while Playing
      $posSec = if ($tl) { $tl.Position.TotalSeconds } else { 0 }
      if ($status -eq 'Playing' -and $tl -and $tl.LastUpdatedTime.Year -gt 2000) {
        $elapsed = ([DateTimeOffset]::UtcNow - $tl.LastUpdatedTime).TotalSeconds
        if ($elapsed -gt 0 -and $elapsed -lt 3600) {
          $posSec = $posSec + $elapsed
        }
      }
      $durSec = if ($tl) { $tl.EndTime.TotalSeconds } else { 0 }

      if ($props -and $props.Title) {
        $result = @{
          ok = $true
          source = 'gsmtc'
          app = [string]$chosen.SourceAppUserModelId
          title = [string]$props.Title
          artist = [string]$props.Artist
          status = $status
          position = [math]::Round($posSec, 2)
          duration = [math]::Round($durSec, 2)
        }
      }
    }
  }
} catch {}

# Fallback: read YouTube or Spotify window title if GSMTC had no session
if (-not $result) {
  $procs = Get-Process | Where-Object { $_.MainWindowTitle }
  $yt = $procs | Where-Object { $_.MainWindowTitle -match ' - YouTube' } | Select-Object -First 1
  if ($yt) {
    $clean = ($yt.MainWindowTitle -replace '\s*-\s*YouTube.*$', '' -replace '^\(\d+\)\s*', '').Trim()
    $result = @{
      ok = $true
      source = 'window'
      app = $yt.ProcessName
      title = $clean
      artist = ''
      status = 'Playing'
      position = 0
      duration = 0
    }
  } else {
    $sp = $procs | Where-Object { $_.ProcessName -eq 'Spotify' -and $_.MainWindowTitle -match ' - ' } | Select-Object -First 1
    if ($sp) {
      $parts = $sp.MainWindowTitle -split ' - ', 2
      $result = @{
        ok = $true
        source = 'window'
        app = 'Spotify'
        artist = $parts[0].Trim()
        title = $parts[1].Trim()
        status = 'Playing'
        position = 0
        duration = 0
      }
    }
  }
}

if (-not $result) {
  $result = @{ ok = $false; status = 'NO_MEDIA' }
}

$result | ConvertTo-Json -Compress

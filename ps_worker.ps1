[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class TattooWin {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct HARDWAREINPUT {
    public uint uMsg; public ushort wParamL; public ushort wParamH;
  }

  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

  // Clean focus WITHOUT pressing Alt (so Windows 11 Notepad/Office ribbon KeyTips NEVER trigger!)
  public static void ForceFocus(IntPtr hWnd) {
    IntPtr fg = GetForegroundWindow();
    uint pid;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out pid) : 0;
    uint curThread = GetCurrentThreadId();
    if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, true);
    SwitchToThisWindow(hWnd, true);
    BringWindowToTop(hWnd);
    SetForegroundWindow(hWnd);
    if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, false);
  }

  // Native Win32 Unicode typing (100% PT-BR accents, never touches clipboard, works in every editor/browser!)
  public static void TypeUnicode(string text) {
    if (string.IsNullOrEmpty(text)) return;
    int sz = Marshal.SizeOf(typeof(INPUT));
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') {
        INPUT[] ent = new INPUT[2];
        ent[0].type = 1; ent[0].U.ki.wVk = 0x0D; ent[0].U.ki.dwFlags = 0;
        ent[1].type = 1; ent[1].U.ki.wVk = 0x0D; ent[1].U.ki.dwFlags = 2;
        SendInput(2, ent, sz);
        continue;
      }
      INPUT[] inp = new INPUT[2];
      inp[0].type = 1; // INPUT_KEYBOARD
      inp[0].U.ki.wVk = 0;
      inp[0].U.ki.wScan = (ushort)ch;
      inp[0].U.ki.dwFlags = 0x0004; // KEYEVENTF_UNICODE
      inp[1].type = 1;
      inp[1].U.ki.wVk = 0;
      inp[1].U.ki.wScan = (ushort)ch;
      inp[1].U.ki.dwFlags = 0x0004 | 0x0002; // KEYEVENTF_UNICODE | KEYEVENTF_KEYUP
      SendInput(2, inp, sz);
    }
  }

  private static void SendVk(ushort vk, bool keyUp) {
    INPUT[] inp = new INPUT[1];
    inp[0].type = 1; // INPUT_KEYBOARD
    inp[0].U.ki.wVk = vk;
    inp[0].U.ki.wScan = 0;
    inp[0].U.ki.dwFlags = keyUp ? 0x0002u : 0u;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void SendCtrlV() {
    SendKeyCombo(0x56, true, false, false);
  }

  public static void SendCtrlShiftV() {
    SendKeyCombo(0x56, true, true, false);
  }

  public static void SendShiftInsert() {
    // VK_INSERT = 0x2D (extended key flag 0x0001 for reliable console paste)
    SendVk(0x10, false); // Shift down
    System.Threading.Thread.Sleep(25);
    INPUT[] insDown = new INPUT[1];
    insDown[0].type = 1; insDown[0].U.ki.wVk = 0x2D; insDown[0].U.ki.dwFlags = 0x0001u;
    SendInput(1, insDown, Marshal.SizeOf(typeof(INPUT)));
    System.Threading.Thread.Sleep(28);
    INPUT[] insUp = new INPUT[1];
    insUp[0].type = 1; insUp[0].U.ki.wVk = 0x2D; insUp[0].U.ki.dwFlags = 0x0001u | 0x0002u;
    SendInput(1, insUp, Marshal.SizeOf(typeof(INPUT)));
    System.Threading.Thread.Sleep(20);
    SendVk(0x10, true); // Shift up
  }

  public static void SendEnter() {
    SendVk(0x0D, false);
    System.Threading.Thread.Sleep(25);
    SendVk(0x0D, true);
  }

  public static void SendKeyCombo(byte vk, bool ctrl, bool shift, bool alt) {
    if (ctrl)  { SendVk(0x11, false); System.Threading.Thread.Sleep(20); }
    if (shift) { SendVk(0x10, false); System.Threading.Thread.Sleep(20); }
    if (alt)   { SendVk(0x12, false); System.Threading.Thread.Sleep(20); }
    SendVk((ushort)vk, false);
    System.Threading.Thread.Sleep(28);
    SendVk((ushort)vk, true);
    System.Threading.Thread.Sleep(20);
    if (alt)   { SendVk(0x12, true); System.Threading.Thread.Sleep(12); }
    if (shift) { SendVk(0x10, true); System.Threading.Thread.Sleep(12); }
    if (ctrl)  { SendVk(0x11, true); }
  }

  public static void SmoothMove(int toX, int toY, int steps) {
    POINT start;
    if (!GetCursorPos(out start) || steps <= 1) {
      SetCursorPos(toX, toY);
      return;
    }
    int dx = toX - start.X;
    int dy = toY - start.Y;
    if (Math.Abs(dx) < 3 && Math.Abs(dy) < 3) {
      SetCursorPos(toX, toY);
      return;
    }
    for (int i = 1; i <= steps; i++) {
      double t = (double)i / (double)steps;
      // Ease-out cubic for natural human-like cursor glide
      double ease = 1.0 - Math.Pow(1.0 - t, 3.0);
      int cx = start.X + (int)Math.Round(dx * ease);
      int cy = start.Y + (int)Math.Round(dy * ease);
      SetCursorPos(cx, cy);
      System.Threading.Thread.Sleep(8);
    }
    SetCursorPos(toX, toY);
  }
}
"@
[void][TattooWin]::SetProcessDPIAware()

function Focus-BrowserWindow {
  $browserProcs = @('chrome', 'msedge', 'vivaldi', 'brave', 'firefox', 'opera')
  try {
    $fg = [TattooWin]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero) {
      $fgPid = [uint32]0
      [void][TattooWin]::GetWindowThreadProcessId($fg, [ref]$fgPid)
      $fgProc = Get-Process -Id $fgPid -ErrorAction SilentlyContinue
      if ($fgProc -and ($browserProcs -contains $fgProc.ProcessName.ToLower())) {
        return @{ ok = $true; process = $fgProc.ProcessName; title = $fgProc.MainWindowTitle; handle = $fg }
      }
    }
  } catch {}

  foreach ($bp in $browserProcs) {
    $cand = Get-Process -Name $bp -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Sort-Object { $_.MainWindowTitle.Length } -Descending | Select-Object -First 1
    if ($cand) {
      $h = $cand.MainWindowHandle
      if ([TattooWin]::IsIconic($h)) { [void][TattooWin]::ShowWindow($h, 9) }
      [TattooWin]::ForceFocus($h)
      Start-Sleep -Milliseconds 130
      return @{ ok = $true; process = $cand.ProcessName; title = $cand.MainWindowTitle; handle = $h }
    }
  }
  return @{ ok = $false; error = 'Nenhum navegador aberto encontrado (Chrome, Edge, Vivaldi, Brave ou Firefox).' }
}

$AppAliases = @{
  'bloco de notas' = @('notepad')
  'bloco'          = @('notepad')
  'notas'          = @('notepad')
  'notepad'        = @('notepad')
  'calculadora'    = @('calculatorapp', 'calc', 'applicationframehost')
  'navegador'      = @('chrome', 'vivaldi', 'msedge', 'firefox', 'brave', 'opera')
  'browser'        = @('chrome', 'vivaldi', 'msedge', 'firefox', 'brave', 'opera')
  'google'         = @('chrome', 'vivaldi', 'msedge')
  'google chrome'  = @('chrome')
  'vivaldi'        = @('vivaldi')
  'chrome'         = @('chrome')
  'edge'           = @('msedge')
  'firefox'        = @('firefox')
  'explorador'     = @('explorer')
  'pastas'         = @('explorer')
  'antigravity'    = @('antigravity')
  'antigravidade'  = @('antigravity')
  'whatsapp'       = @('whatsapp', 'chrome', 'vivaldi', 'msedge', 'brave', 'firefox', 'opera')
  'whatsapp web'   = @('chrome', 'vivaldi', 'msedge', 'brave', 'firefox', 'opera')
  'spotify'        = @('spotify')
  'discord'        = @('discord')
  'obs'            = @('obs64', 'obs32')
  'obs studio'     = @('obs64', 'obs32')
  'word'           = @('winword')
  'excel'          = @('excel')
  'powerpoint'     = @('powerpnt')
  'paint'                  = @('mspaint')
  'fotos'                  = @('photos', 'microsoft.photos', 'applicationframehost', 'dllhost')
  'photos'                 = @('photos', 'microsoft.photos', 'applicationframehost', 'dllhost')
  'visualizador de fotos'  = @('photos', 'microsoft.photos', 'applicationframehost', 'dllhost')
  '2tdraw'                 = @('pythonw', 'python', '2tdraw')
  '2t draw'                = @('pythonw', 'python', '2tdraw')
  '2tstudio'               = @('pythonw', 'python', '2tstudio')
  'obsidian'               = @('obsidian')
  'vs code'                = @('code')
  'vscode'         = @('code')
  'steam'          = @('steam')
  'roblox'         = @('robloxplayerbeta')
  'minecraft'      = @('javaw', 'minecraft.windows')
}

function Find-TargetWindow([string]$rawQuery) {
  $q = $rawQuery.ToLower().Trim()
  $procs = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.ProcessName.ToLower() -ne 'electron'
  }
  if (-not $q) { return $null }

  # 1. Exact/substring window title match FIRST (e.g. "WhatsApp - Vivaldi" beats generic Vivaldi!)
  $titleHit = $procs | Where-Object { $_.MainWindowTitle.ToLower().Contains($q) } | Select-Object -First 1
  if ($titleHit) { return $titleHit }
  if ($q -eq 'whatsapp web') {
    $waTitleHit = $procs | Where-Object { $_.MainWindowTitle.ToLower().Contains('whatsapp') } | Select-Object -First 1
    if ($waTitleHit) { return $waTitleHit }
  }

  # 2. Alias process match (handles PT-BR names like "bloco de notas" -> notepad!)
  if ($AppAliases.ContainsKey($q)) {
    foreach ($alias in $AppAliases[$q]) {
      $hit = $procs | Where-Object { $_.ProcessName.ToLower() -eq $alias -or $_.ProcessName.ToLower().Contains($alias) } | Select-Object -First 1
      if ($hit) { return $hit }
    }
  }
  foreach ($k in $AppAliases.Keys) {
    if ($q.Contains($k)) {
      foreach ($alias in $AppAliases[$k]) {
        $hit = $procs | Where-Object { $_.ProcessName.ToLower() -eq $alias -or $_.ProcessName.ToLower().Contains($alias) } | Select-Object -First 1
        if ($hit) { return $hit }
      }
    }
  }

  # 3. Direct ProcessName match
  $hit2 = $procs | Where-Object {
    $_.ProcessName.ToLower().Contains($q)
  } | Select-Object -First 1
  return $hit2
}

function Wait-TargetWindow([string]$rawQuery, [int]$maxAttempts = 10, [int]$delayMs = 180) {
  for ($i = 0; $i -lt $maxAttempts; $i++) {
    $m = Find-TargetWindow $rawQuery
    if ($m) { return $m }
    if ($i -lt ($maxAttempts - 1)) { Start-Sleep -Milliseconds $delayMs }
  }
  return $null
}

function Emit-Resp($obj) {
  $json = $obj | ConvertTo-Json -Depth 6 -Compress
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

Emit-Resp @{ type = 'ready' }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if (-not $line) { continue }

  $req = $null
  try { $req = $line | ConvertFrom-Json } catch { continue }
  $id = $req.id
  $op = $req.op

  try {
    if ($op -eq 'ping') {
      Emit-Resp @{ id = $id; ok = $true; ready = $true }
    }
    elseif ($op -eq 'send_to_antigravity_app') {
      $txt = [string]$req.text
      $match = Wait-TargetWindow 'antigravity' 6 200
      if (-not $match) {
        Emit-Resp @{ id = $id; ok = $false; notOpen = $true; error = 'Janela do Antigravity ainda não está aberta.' }
        continue
      }
      $hWnd = $match.MainWindowHandle
      if ([TattooWin]::IsIconic($hWnd)) {
        [TattooWin]::ShowWindow($hWnd, 9) | Out-Null
      } else {
        [TattooWin]::ShowWindow($hWnd, 5) | Out-Null
      }
      [TattooWin]::ForceFocus($hWnd)
      Start-Sleep -Milliseconds 240
      if ([TattooWin]::GetForegroundWindow() -ne $hWnd) {
        [TattooWin]::ForceFocus($hWnd)
        Start-Sleep -Milliseconds 200
      }
      if ([TattooWin]::GetForegroundWindow() -ne $hWnd) {
        Emit-Resp @{ id = $id; ok = $false; error = 'Não consegui trazer a janela do Antigravity para foco.' }
        continue
      }

      if ($req.new_conversation) {
        [TattooWin]::SendKeyCombo(0x4E, $true, $false, $false)
        Start-Sleep -Milliseconds 350
      }

      # Locate the real Antigravity chat composer via UI Automation (bottom-right Edit/Document control)
      $clickedComposer = $false
      $rect = New-Object TattooWin+RECT
      $hasRect = [TattooWin]::GetWindowRect($hWnd, [ref]$rect)
      try {
        Add-Type -AssemblyName UIAutomationClient -ErrorAction SilentlyContinue
        Add-Type -AssemblyName UIAutomationTypes -ErrorAction SilentlyContinue
        $rootEl = [System.Windows.Automation.AutomationElement]::FromHandle($hWnd)
        if ($rootEl -and $hasRect) {
          $w = $rect.Right - $rect.Left
          $h = $rect.Bottom - $rect.Top
          $editCond = New-Object System.Windows.Automation.OrCondition(
            (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)),
            (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document))
          )
          $foundEls = $rootEl.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
          $bestEl = $null
          $bestScore = -1
          foreach ($el in $foundEls) {
            try {
              if (-not $el.Current.IsKeyboardFocusable -or $el.Current.IsOffscreen) { continue }
              $b = $el.Current.BoundingRectangle
              if ($b.Width -lt 120 -or $b.Height -lt 16) { continue }
              $relX = ($b.Left + $b.Width * 0.5 - $rect.Left) / [math]::Max(1, $w)
              $relY = ($b.Top + $b.Height * 0.5 - $rect.Top) / [math]::Max(1, $h)
              if ($relY -lt 0.55) { continue }
              $score = $relY * 2 + $relX
              if ($score -gt $bestScore) {
                $bestScore = $score
                $bestEl = $el
              }
            } catch {}
          }
          if ($bestEl) {
            $b = $bestEl.Current.BoundingRectangle
            $cx = [int]($b.Left + $b.Width * 0.5)
            $cy = [int]($b.Top + $b.Height * 0.5)
            [void][TattooWin]::SetCursorPos($cx, $cy)
            Start-Sleep -Milliseconds 40
            [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 25
            [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
            try { $bestEl.SetFocus() } catch {}
            Start-Sleep -Milliseconds 160
            $clickedComposer = $true
          }
        }
      } catch {}

      if (-not $clickedComposer -and $hasRect) {
        $w = $rect.Right - $rect.Left
        $cx = [int]($rect.Left + ($w * 0.78))
        $cy = [int]($rect.Bottom - 84)
        [void][TattooWin]::SetCursorPos($cx, $cy)
        Start-Sleep -Milliseconds 40
        [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
        [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 160
      }

      if ($txt) {
        $prev = $null
        try {
          if ([System.Windows.Forms.Clipboard]::ContainsText()) {
            $prev = [System.Windows.Forms.Clipboard]::GetText()
          }
        } catch {}
        $clipOk = $false
        for ($tc = 0; $tc -lt 3; $tc++) {
          try {
            [System.Windows.Forms.Clipboard]::SetText($txt)
            $clipOk = $true
            break
          } catch { Start-Sleep -Milliseconds 60 }
        }
        if (-not $clipOk) {
          Emit-Resp @{ id = $id; ok = $false; error = 'Falha ao copiar mensagem para enviar ao Antigravity.' }
          continue
        }
        Start-Sleep -Milliseconds 90
        [TattooWin]::SendCtrlV()
        Start-Sleep -Milliseconds 140
        [TattooWin]::SendEnter()
        if ($null -ne $prev -and $prev.Length -gt 0) {
          Start-Sleep -Milliseconds 260
          try { [System.Windows.Forms.Clipboard]::SetText($prev) } catch {}
        }
      }
      Emit-Resp @{
        id = $id
        ok = $true
        status = 'ENVIADO_APP_ANTIGRAVITY'
        composerFound = $clickedComposer
        window = $match.MainWindowTitle
        message = 'Pronto! Foquei o Antigravity e enviei sua mensagem na caixa de conversa.'
      }
    }
    elseif ($op -eq 'control_window') {
      $act = [string]$req.action
      $q = [string]$req.query

      if ($act -eq 'minimize_all' -or $act -eq 'minimizar_tudo' -or $act -eq 'mostrar_area_de_trabalho' -or $act -eq 'desktop') {
        # Minimize every visible user window EXCEPT Tattoo's own Electron orb!
        $wins = Get-Process | Where-Object {
          $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and $_.ProcessName.ToLower() -ne 'electron'
        }
        $count = 0
        foreach ($w in $wins) {
          [void][TattooWin]::ShowWindow($w.MainWindowHandle, 6)
          $count++
        }
        Emit-Resp @{ id = $id; ok = $true; status = 'JANELAS_MINIMIZADAS'; count = $count; message = "Pronto! Minimizei $count janelas e mantive o Tattoo na tela." }
        continue
      }

      $hWnd = [IntPtr]::Zero
      $foundName = 'janela ativa'
      if ($q) {
        $match = Find-TargetWindow $q
        if (-not $match) {
          Emit-Resp @{ id = $id; ok = $false; error = "Não encontrei nenhuma janela aberta chamada '$q'." }
          continue
        }
        $hWnd = $match.MainWindowHandle
        $foundName = $match.MainWindowTitle
      } else {
        $hWnd = [TattooWin]::GetForegroundWindow()
      }

      if ($act -eq 'minimize' -or $act -eq 'minimizar') {
        [TattooWin]::ShowWindow($hWnd, 6) | Out-Null
      } elseif ($act -eq 'maximize' -or $act -eq 'maximizar') {
        [TattooWin]::ShowWindow($hWnd, 3) | Out-Null
        [TattooWin]::ForceFocus($hWnd)
      } elseif ($act -eq 'restore' -or $act -eq 'restaurar' -or $act -eq 'focus' -or $act -eq 'focar') {
        if ([TattooWin]::IsIconic($hWnd)) {
          [TattooWin]::ShowWindow($hWnd, 9) | Out-Null
          Start-Sleep -Milliseconds 180
        } else {
          [TattooWin]::ShowWindow($hWnd, 5) | Out-Null
        }
        [TattooWin]::ForceFocus($hWnd)
        Start-Sleep -Milliseconds 140
        # Second pass if Windows foreground lock kept the window behind or minimized
        if ([TattooWin]::IsIconic($hWnd) -or [TattooWin]::GetForegroundWindow() -ne $hWnd) {
          [TattooWin]::ShowWindow($hWnd, 9) | Out-Null
          [TattooWin]::SwitchToThisWindow($hWnd, $true)
          Start-Sleep -Milliseconds 120
          [TattooWin]::ForceFocus($hWnd)
          Start-Sleep -Milliseconds 140
        }
      } elseif ($act -eq 'snap_left' -or $act -eq 'esquerda' -or $act -eq 'snap_right' -or $act -eq 'direita') {
        [TattooWin]::ShowWindow($hWnd, 9) | Out-Null
        [TattooWin]::ForceFocus($hWnd)
        Start-Sleep -Milliseconds 110
        $arrow = if ($act -eq 'snap_left' -or $act -eq 'esquerda') { 0x25 } else { 0x27 }
        [TattooWin]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
        [TattooWin]::keybd_event($arrow, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 50
        [TattooWin]::keybd_event($arrow, 0, 2, [UIntPtr]::Zero)
        [TattooWin]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
      }
      $isMinAfter = if ($hWnd -ne [IntPtr]::Zero) { [TattooWin]::IsIconic($hWnd) } else { $false }
      $isFgAfter = if ($hWnd -ne [IntPtr]::Zero) { ([TattooWin]::GetForegroundWindow() -eq $hWnd) } else { $false }
      $wRectObj = $null
      $wr = New-Object TattooWin+RECT
      if (-not $isMinAfter -and $hWnd -ne [IntPtr]::Zero -and [TattooWin]::GetWindowRect($hWnd, [ref]$wr) -and $wr.Left -gt -10000) {
        $wRectObj = @{
          left = $wr.Left; top = $wr.Top; right = $wr.Right; bottom = $wr.Bottom;
          width = ($wr.Right - $wr.Left); height = ($wr.Bottom - $wr.Top);
          screenWidth = [TattooWin]::GetSystemMetrics(0); screenHeight = [TattooWin]::GetSystemMetrics(1)
        }
      }
      Emit-Resp @{ id = $id; ok = $true; status = 'JANELA_CONTROLADA'; window = $foundName; action = $act; isForeground = $isFgAfter; isMinimized = $isMinAfter; rect = $wRectObj; message = "Pronto! Ação $act aplicada em $foundName." }
    }
    elseif ($op -eq 'keyboard_type') {
      $txt = [string]$req.text
      $targetApp = if ($req.target_app) { ([string]$req.target_app).Trim() } else { '' }
      $focusedTitle = ''
      $focusedMatch = $null

      if ($targetApp) {
        $match = Wait-TargetWindow $targetApp 10 180
        if (-not $match) {
          Emit-Resp @{ id = $id; ok = $false; error = "Não encontrei a janela '$targetApp' aberta para digitar." }
          continue
        }
        $focusedMatch = $match
        if ([TattooWin]::IsIconic($match.MainWindowHandle)) {
          [TattooWin]::ShowWindow($match.MainWindowHandle, 9) | Out-Null
        } else {
          [TattooWin]::ShowWindow($match.MainWindowHandle, 5) | Out-Null
        }
        [TattooWin]::ForceFocus($match.MainWindowHandle)
        $focusedTitle = $match.MainWindowTitle
        Start-Sleep -Milliseconds 200
      } else {
        # If Tattoo's own Electron window has focus, switch to previous user app first!
        $fg = [TattooWin]::GetForegroundWindow()
        $fgPid = [uint32]0
        if ($fg -ne [IntPtr]::Zero) {
          [void][TattooWin]::GetWindowThreadProcessId($fg, [ref]$fgPid)
          $fgProc = Get-Process -Id $fgPid
          if ($fgProc -and $fgProc.ProcessName.ToLower() -eq 'electron') {
            [System.Windows.Forms.SendKeys]::SendWait('%{TAB}')
            Start-Sleep -Milliseconds 220
          }
        }
      }

      if ($req.open_new_tab) {
        if ($targetApp.ToLower() -match 'bloco|notepad' -or ($focusedMatch -and $focusedMatch.ProcessName.ToLower() -eq 'notepad')) {
          [TattooWin]::SendKeyCombo(0x4E, $true, $false, $false) # Ctrl+N native Win32 (reliable in Win11 Notepad)
          Start-Sleep -Milliseconds 280
        } else {
          [TattooWin]::SendKeyCombo(0x54, $true, $false, $false) # Ctrl+T
          Start-Sleep -Milliseconds 240
        }
      } elseif ($req.focus_address_bar) {
        [System.Windows.Forms.SendKeys]::SendWait('^l')
        Start-Sleep -Milliseconds 140
      }

      # For Windows 11 tabbed Notepad, click inside the text editor canvas AFTER focusing/new-tab
      # so the WinUI 3 RichEdit control always has keyboard focus before typing/pasting!
      if ($focusedMatch -and $focusedMatch.ProcessName.ToLower() -eq 'notepad') {
        $nRect = New-Object TattooWin+RECT
        if ([TattooWin]::GetWindowRect($focusedMatch.MainWindowHandle, [ref]$nRect)) {
          $cx = [int]($nRect.Left + ($nRect.Right - $nRect.Left) * 0.45)
          $cy = [int]($nRect.Top + [math]::Max(130, ($nRect.Bottom - $nRect.Top) * 0.45))
          [TattooWin]::SetCursorPos($cx, $cy) | Out-Null
          Start-Sleep -Milliseconds 40
          [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 90
        }
      }

      if ($req.clear_first) {
        [System.Windows.Forms.SendKeys]::SendWait('^a')
        Start-Sleep -Milliseconds 60
        [System.Windows.Forms.SendKeys]::SendWait('{BACKSPACE}')
        Start-Sleep -Milliseconds 80
      }

      # Check active process: Chromium/WhatsApp Web Lexical editors drop rapid KEYEVENTF_UNICODE bursts,
      # so use atomic UTF-8 clipboard paste (Ctrl+V) in browsers or when explicitly requested!
      $activeProcName = ''
      try {
        $fgNow = [TattooWin]::GetForegroundWindow()
        if ($fgNow -ne [IntPtr]::Zero) {
          $pNow = [uint32]0
          [void][TattooWin]::GetWindowThreadProcessId($fgNow, [ref]$pNow)
          $pr = Get-Process -Id $pNow
          if ($pr) {
            $activeProcName = $pr.ProcessName.ToLower()
            if (-not $focusedTitle -and $pr.MainWindowTitle) { $focusedTitle = $pr.MainWindowTitle }
          }
        }
      } catch {}
      if (-not $focusedTitle) { $focusedTitle = 'janela ativa' }

      # Normalize newlines to Windows CRLF so Notepad & native editors preserve line breaks cleanly
      $finalTxt = $txt
      if ($req.append_trailing_space -and $finalTxt -and -not ($finalTxt -match '[\s\r\n]$')) {
        $finalTxt = $finalTxt + ' '
      }
      $clipTxt = $finalTxt -replace "`r`n", "`n" -replace "`n", "`r`n"
      $isBrowser = $activeProcName -match '^(vivaldi|chrome|msedge|brave|firefox|opera)$'
      $isNotepad = $activeProcName -eq 'notepad'
      $isModernTerm = $activeProcName -match '^(windowsterminal|wt)$'
      $isLegacyConsole = $activeProcName -match '^(cmd|powershell|pwsh|conhost)$'
      $isTerminal = $isModernTerm -or $isLegacyConsole
      $pasteDelayMs = if ($req.paste_delay_ms -and [int]$req.paste_delay_ms -ge 20) { [math]::Min(400, [int]$req.paste_delay_ms) } else { 75 }
      $preserveClipboard = if ($null -ne $req.preserve_clipboard) { [bool]$req.preserve_clipboard } else { $true }
      $useClipboard = [bool]$req.use_clipboard -or $isBrowser -or $isNotepad -or $isTerminal -or ($finalTxt.Length -gt 80) -or ($finalTxt -match '[^\x20-\x7E]')

      $prevClip = $null
      $restoredClip = $false
      if (-not $useClipboard) {
        [TattooWin]::TypeUnicode($finalTxt)
      } else {
        if ($preserveClipboard) {
          try {
            if ([System.Windows.Forms.Clipboard]::ContainsText()) {
              $prevClip = [System.Windows.Forms.Clipboard]::GetText()
            }
          } catch {}
        }
        $clipOk = $false
        for ($tryClip = 0; $tryClip -lt 3; $tryClip++) {
          try {
            [System.Windows.Forms.Clipboard]::SetText($clipTxt)
            $clipOk = $true
            break
          } catch {
            Start-Sleep -Milliseconds 60
          }
        }
        if ($clipOk) {
          Start-Sleep -Milliseconds $pasteDelayMs
          if ($isModernTerm) {
            [TattooWin]::SendCtrlShiftV()
          } elseif ($isLegacyConsole) {
            [TattooWin]::SendShiftInsert()
          } else {
            [TattooWin]::SendCtrlV()
          }
          Start-Sleep -Milliseconds 160
          $restoredClip = $preserveClipboard
        } else {
          [TattooWin]::TypeUnicode($finalTxt)
        }
      }

      if ($req.press_enter) {
        Start-Sleep -Milliseconds 180
        [TattooWin]::SendEnter()
      }

      if ($restoredClip -and $null -ne $prevClip -and $prevClip.Length -gt 0) {
        Start-Sleep -Milliseconds 260
        try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {}
      }
      Emit-Resp @{ id = $id; ok = $true; status = 'TEXTO_DIGITADO'; target = $focusedTitle; activeProcess = $activeProcName; chars = $txt.Length; message = "Pronto! Digitei o texto em $focusedTitle ($activeProcName)." }
    }
    elseif ($op -eq 'keyboard_shortcut') {
      $keys = [string]$req.keys
      $targetApp = if ($req.target_app) { ([string]$req.target_app).Trim() } else { '' }
      $focusedTitle = ''
      if ($targetApp) {
        $match = Wait-TargetWindow $targetApp 10 180
        if (-not $match) {
          Emit-Resp @{ id = $id; ok = $false; error = "Não encontrei a janela '$targetApp' aberta para enviar o atalho." }
          continue
        }
        if ([TattooWin]::IsIconic($match.MainWindowHandle)) {
          [TattooWin]::ShowWindow($match.MainWindowHandle, 9) | Out-Null
        } else {
          [TattooWin]::ShowWindow($match.MainWindowHandle, 5) | Out-Null
        }
        [TattooWin]::ForceFocus($match.MainWindowHandle)
        $focusedTitle = $match.MainWindowTitle
        Start-Sleep -Milliseconds 200
      } else {
        $fg = [TattooWin]::GetForegroundWindow()
        $fgPid = [uint32]0
        if ($fg -ne [IntPtr]::Zero -and $keys -ne '%{TAB}') {
          [void][TattooWin]::GetWindowThreadProcessId($fg, [ref]$fgPid)
          $fgProc = Get-Process -Id $fgPid
          if ($fgProc -and $fgProc.ProcessName.ToLower() -eq 'electron') {
            [System.Windows.Forms.SendKeys]::SendWait('%{TAB}')
            Start-Sleep -Milliseconds 180
          }
        }
      }
      Start-Sleep -Milliseconds 60
      if ($keys -eq '^n') {
        [TattooWin]::SendKeyCombo(0x4E, $true, $false, $false)
        Start-Sleep -Milliseconds 250
      } else {
        [System.Windows.Forms.SendKeys]::SendWait($keys)
      }
      Emit-Resp @{ id = $id; ok = $true; status = 'ATALHO_ENVIADO'; target = $focusedTitle }
    }
    elseif ($op -eq 'browser_shortcut') {
      $act = ([string]$req.action).ToLower()
      $br = Focus-BrowserWindow
      if (-not $br.ok) {
        Emit-Resp @{ id = $id; ok = $false; error = $br.error }
        continue
      }

      if ($act -eq 'focus_browser') {
        Emit-Resp @{ id = $id; ok = $true; browser = $br.process; title = $br.title; message = "Navegador $($br.process) focado." }
        continue
      }
      elseif ($act -eq 'next_tab') {
        [TattooWin]::SendKeyCombo(0x09, $true, $false, $false) # Ctrl+Tab
      }
      elseif ($act -eq 'prev_tab') {
        [TattooWin]::SendKeyCombo(0x09, $true, $true, $false) # Ctrl+Shift+Tab
      }
      elseif ($act -eq 'close_tab') {
        [TattooWin]::SendKeyCombo(0x57, $true, $false, $false) # Ctrl+W
      }
      elseif ($act -eq 'new_tab') {
        [TattooWin]::SendKeyCombo(0x54, $true, $false, $false) # Ctrl+T
      }
      elseif ($act -eq 'reopen_tab') {
        [TattooWin]::SendKeyCombo(0x54, $true, $true, $false) # Ctrl+Shift+T
      }
      elseif ($act -eq 'back') {
        [TattooWin]::SendKeyCombo(0x25, $false, $false, $true) # Alt+Left
      }
      elseif ($act -eq 'forward') {
        [TattooWin]::SendKeyCombo(0x27, $false, $false, $true) # Alt+Right
      }
      elseif ($act -eq 'refresh') {
        [TattooWin]::SendKeyCombo(0x74, $false, $false, $false) # F5
      }
      elseif ($act -eq 'tab_index') {
        $idx = [int]$req.index
        if ($idx -lt 1) { $idx = 1 }
        if ($idx -gt 9) { $idx = 9 }
        $vkDigit = [byte](0x30 + $idx) # VK_1..VK_9
        [TattooWin]::SendKeyCombo($vkDigit, $true, $false, $false)
      }
      elseif ($act -eq 'tab_search') {
        $q = [string]$req.query
        [TattooWin]::SendKeyCombo(0x41, $true, $true, $false) # Ctrl+Shift+A (Chrome/Edge Search Tabs)
        Start-Sleep -Milliseconds 260
        if ($q.Length -gt 0) {
          $prevClip = $null
          try { if ([System.Windows.Forms.Clipboard]::ContainsText()) { $prevClip = [System.Windows.Forms.Clipboard]::GetText() } } catch {}
          [System.Windows.Forms.Clipboard]::SetText($q)
          Start-Sleep -Milliseconds 80
          [TattooWin]::SendCtrlV()
          Start-Sleep -Milliseconds 280
          [TattooWin]::SendEnter()
          if ($null -ne $prevClip -and $prevClip.Length -gt 0) {
            Start-Sleep -Milliseconds 220
            try { [System.Windows.Forms.Clipboard]::SetText($prevClip) } catch {}
          }
        }
      }
      else {
        Emit-Resp @{ id = $id; ok = $false; error = "Ação de navegador desconhecida: $act" }
        continue
      }

      Start-Sleep -Milliseconds 140
      $newTitle = $br.title
      try {
        $pAfter = Get-Process -Name $br.process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -eq $br.handle } | Select-Object -First 1
        if ($pAfter -and $pAfter.MainWindowTitle) { $newTitle = $pAfter.MainWindowTitle }
      } catch {}
      Emit-Resp @{ id = $id; ok = $true; browser = $br.process; title = $newTitle; action = $act }
      continue
    }
    elseif ($op -eq 'mouse_action') {
      $act = ([string]$req.action).ToLower()
      $sw = [TattooWin]::GetSystemMetrics(0)
      $sh = [TattooWin]::GetSystemMetrics(1)
      $pt = New-Object TattooWin+POINT
      [void][TattooWin]::GetCursorPos([ref]$pt)
      $tx = $pt.X
      $ty = $pt.Y
      $hasCoord = $false

      if ($null -ne $req.x_percent -and $null -ne $req.y_percent) {
        $tx = [int]([math]::Round(($sw * [double]$req.x_percent) / 100.0))
        $ty = [int]([math]::Round(($sh * [double]$req.y_percent) / 100.0))
        $hasCoord = $true
        [TattooWin]::SmoothMove($tx, $ty, 8)
        Start-Sleep -Milliseconds 35
      } elseif ($null -ne $req.x -and $null -ne $req.y) {
        $tx = [int]$req.x
        $ty = [int]$req.y
        $hasCoord = $true
        [TattooWin]::SmoothMove($tx, $ty, 8)
        Start-Sleep -Milliseconds 35
      } elseif ($null -ne $req.dx -or $null -ne $req.dy) {
        $tx = [math]::Max(0, [math]::Min($sw - 1, $pt.X + [int]($req.dx)))
        $ty = [math]::Max(0, [math]::Min($sh - 1, $pt.Y + [int]($req.dy)))
        $hasCoord = $true
        [TattooWin]::SmoothMove($tx, $ty, 6)
        Start-Sleep -Milliseconds 35
      }

      if ($act -eq 'position') {
        Emit-Resp @{ id = $id; ok = $true; x = $tx; y = $ty; screenWidth = $sw; screenHeight = $sh }
        continue
      }
      elseif ($act -eq 'move' -or $act -eq 'hover' -or $act -eq 'mover') {
        Emit-Resp @{ id = $id; ok = $true; status = 'MOUSE_MOVIDO'; x = $tx; y = $ty; message = "Movi o mouse para ($tx, $ty)." }
        continue
      }
      elseif ($act -eq 'click' -or $act -eq 'clicar' -or $act -eq 'left_click') {
        # Safety guard: NEVER click the Windows Taskbar "Show Desktop" corner (bottom-right) which minimizes ALL windows!
        if ($tx -ge ($sw - 28) -and $ty -ge ($sh - 60)) {
          Emit-Resp @{ id = $id; ok = $false; blocked = 'show_desktop_corner'; error = 'Clique bloqueado por segurança no canto "Mostrar área de trabalho" da barra de tarefas.' }
          continue
        }
        [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
        [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        Emit-Resp @{ id = $id; ok = $true; status = 'CLIQUE_EXECUTADO'; x = $tx; y = $ty; message = 'Cliquei!' }
        continue
      }
      elseif ($act -eq 'double_click' -or $act -eq 'duplo_clique') {
        if ($tx -ge ($sw - 28) -and $ty -ge ($sh - 60)) {
          Emit-Resp @{ id = $id; ok = $false; blocked = 'show_desktop_corner'; error = 'Clique bloqueado por segurança no canto "Mostrar área de trabalho".' }
          continue
        }
        for ($k = 0; $k -lt 2; $k++) {
          [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 20
          [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
          Start-Sleep -Milliseconds 60
        }
        Emit-Resp @{ id = $id; ok = $true; status = 'DUPLO_CLIQUE_EXECUTADO'; x = $tx; y = $ty; message = 'Dei um duplo clique!' }
        continue
      }
      elseif ($act -eq 'right_click' -or $act -eq 'botao_direito') {
        [TattooWin]::mouse_event(0x0008, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
        [TattooWin]::mouse_event(0x0010, 0, 0, 0, [UIntPtr]::Zero)
        Emit-Resp @{ id = $id; ok = $true; status = 'CLIQUE_DIREITO_EXECUTADO'; x = $tx; y = $ty; message = 'Cliquei com o botão direito!' }
        continue
      }
      elseif ($act -eq 'middle_click' -or $act -eq 'clique_meio' -or $act -eq 'botao_meio') {
        [TattooWin]::mouse_event(0x0020, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 25
        [TattooWin]::mouse_event(0x0040, 0, 0, 0, [UIntPtr]::Zero)
        Emit-Resp @{ id = $id; ok = $true; status = 'CLIQUE_MEIO_EXECUTADO'; x = $tx; y = $ty; message = 'Cliquei com o botão do meio!' }
        continue
      }
      elseif ($act -eq 'drag' -or $act -eq 'arrastar') {
        $ex = $tx
        $ey = $ty
        if ($null -ne $req.to_x_percent -and $null -ne $req.to_y_percent) {
          $ex = [int]([math]::Round(($sw * [double]$req.to_x_percent) / 100.0))
          $ey = [int]([math]::Round(($sh * [double]$req.to_y_percent) / 100.0))
        } elseif ($null -ne $req.to_x -and $null -ne $req.to_y) {
          $ex = [int]$req.to_x
          $ey = [int]$req.to_y
        }
        if ($tx -ge ($sw - 28) -and $ty -ge ($sh - 60)) {
          Emit-Resp @{ id = $id; ok = $false; blocked = 'show_desktop_corner'; error = 'Arrasto bloqueado por segurança no canto da barra de tarefas.' }
          continue
        }
        [TattooWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 45
        [TattooWin]::SmoothMove($ex, $ey, 14)
        Start-Sleep -Milliseconds 45
        [TattooWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
        Emit-Resp @{ id = $id; ok = $true; status = 'ARRASTO_EXECUTADO'; fromX = $tx; fromY = $ty; toX = $ex; toY = $ey; message = "Arrastei de ($tx, $ty) até ($ex, $ey)!" }
        continue
      }
      elseif ($act -eq 'scroll_down' -or $act -eq 'rolar_baixo' -or $act -eq 'scroll_up' -or $act -eq 'rolar_cima') {
        if (-not $hasCoord) {
          # If cursor is sitting near the bottom-right orb corner, glide to center so scroll hits the active page
          if ($tx -ge ($sw - 380) -and $ty -ge ($sh - 380)) {
            [TattooWin]::SmoothMove([int]($sw / 2), [int]($sh / 2), 6)
            Start-Sleep -Milliseconds 30
          }
        }
        $amt = if ($req.amount) { [int]$req.amount } else { 5 }
        $delta = 120 * $amt
        if ($act -eq 'scroll_down' -or $act -eq 'rolar_baixo') { $delta = -$delta }
        [TattooWin]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
        $dirMsg = if ($delta -lt 0) { 'para baixo' } else { 'para cima' }
        Emit-Resp @{ id = $id; ok = $true; status = 'ROLAGEM_EXECUTADA'; message = "Rolei a página $dirMsg!" }
        continue
      }
      Emit-Resp @{ id = $id; ok = $false; error = "Ação de mouse inválida: $act" }
    }
    elseif ($op -eq 'capture_screen') {
      $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $defaultMax = if ($bounds.Width -gt 2400) { 1600 } else { 1280 }
      $maxW = if ($req.maxWidth -and $bounds.Width -le 2400) { [int]$req.maxWidth } else { $defaultMax }
      $bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
      $g.Dispose()
      if ($bmp.Width -gt $maxW) {
        $newH = [int]([math]::Round($bmp.Height * ($maxW / $bmp.Width)))
        $resized = New-Object System.Drawing.Bitmap($maxW, $newH)
        $g2 = [System.Drawing.Graphics]::FromImage($resized)
        $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g2.DrawImage($bmp, 0, 0, $maxW, $newH)
        $g2.Dispose()
        $bmp.Dispose()
        $bmp = $resized
      }
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      $b64 = [Convert]::ToBase64String($ms.ToArray())
      $ms.Dispose()
      Emit-Resp @{ id = $id; ok = $true; base64 = $b64 }
    }
    elseif ($op -eq 'system_status') {
      $os = Get-CimInstance Win32_OperatingSystem
      $ramTotalGB = if ($os) { [math]::Round($os.TotalVisibleMemorySize / 1MB, 1) } else { 0 }
      $ramFreeGB = if ($os) { [math]::Round($os.FreePhysicalMemory / 1MB, 1) } else { 0 }
      $ramUsedGB = [math]::Round($ramTotalGB - $ramFreeGB, 1)
      $ramPct = if ($ramTotalGB -gt 0) { [math]::Round(($ramUsedGB / $ramTotalGB) * 100) } else { 0 }

      $cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
      if ($null -eq $cpu) { $cpu = 0 }

      $drive = Get-PSDrive -Name C
      $diskFreeGB = if ($drive) { [math]::Round($drive.Free / 1GB, 1) } else { 0 }
      $diskUsedGB = if ($drive) { [math]::Round($drive.Used / 1GB, 1) } else { 0 }
      $diskTotalGB = [math]::Round($diskFreeGB + $diskUsedGB, 1)

      $top = Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 | ForEach-Object {
        @{ name = $_.ProcessName; ramMB = [math]::Round($_.WorkingSet64 / 1MB) }
      }

      $bat = Get-CimInstance Win32_Battery | Select-Object -First 1
      $batteryPct = if ($bat) { $bat.EstimatedChargeRemaining } else { $null }

      Emit-Resp @{
        id = $id
        ok = $true
        cpuPercent = [math]::Round($cpu)
        ramUsedGB = $ramUsedGB
        ramTotalGB = $ramTotalGB
        ramPercent = $ramPct
        diskCFreeGB = $diskFreeGB
        diskCTotalGB = $diskTotalGB
        batteryPercent = $batteryPct
        topMemoryApps = @($top)
      }
    }
    elseif ($op -eq 'read_clipboard') {
      try {
        if ([System.Windows.Forms.Clipboard]::ContainsText()) {
          $txt = [System.Windows.Forms.Clipboard]::GetText()
          if ($null -eq $txt) { $txt = '' }
          $trimmed = $txt.Trim()
          Emit-Resp @{
            id = $id
            ok = $true
            text = $trimmed.Substring(0, [math]::Min($trimmed.Length, 8000))
            truncated = ($trimmed.Length -gt 8000)
            empty = ($trimmed.Length -eq 0)
            format = 'text'
          }
        }
        elseif ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
          $files = @([System.Windows.Forms.Clipboard]::GetFileDropList())
          $joined = ($files -join "`n").Trim()
          Emit-Resp @{
            id = $id
            ok = $true
            text = $joined.Substring(0, [math]::Min($joined.Length, 8000))
            truncated = ($joined.Length -gt 8000)
            empty = ($files.Count -eq 0)
            format = 'files'
          }
        }
        elseif ([System.Windows.Forms.Clipboard]::ContainsImage()) {
          Emit-Resp @{
            id = $id
            ok = $true
            text = ''
            truncated = $false
            empty = $true
            hasImage = $true
            format = 'image'
            message = 'A área de transferência contém uma imagem (sem texto).'
          }
        }
        else {
          Emit-Resp @{
            id = $id
            ok = $true
            text = ''
            truncated = $false
            empty = $true
            format = 'empty'
          }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Não foi possível ler a área de transferência: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'write_clipboard') {
      try {
        $txt = [string]$req.text
        if ([string]::IsNullOrEmpty($txt)) {
          Emit-Resp @{ id = $id; ok = $false; error = 'Nenhum texto informado para copiar.' }
        } else {
          [System.Windows.Forms.Clipboard]::SetText($txt)
          Emit-Resp @{ id = $id; ok = $true; message = 'Texto copiado para a área de transferência com sucesso.' }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro ao copiar para a área de transferência: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'open_explorer_folders') {
      try {
        $fg = [TattooWin]::GetForegroundWindow()
        $shell = New-Object -ComObject Shell.Application
        $wins = @()
        foreach ($w in $shell.Windows()) {
          try {
            if ($w.FullName -match 'explorer\.exe$') {
              $p = $w.Document.Folder.Self.Path
              if (-not [string]::IsNullOrWhiteSpace($p)) {
                $sel = @($w.Document.SelectedItems() | ForEach-Object { $_.Name })
                $isFg = ($w.HWND -eq [int64]$fg)
                $wins += @{
                  title = [string]$w.LocationName
                  path = [string]$p
                  selected = $sel
                  isForeground = $isFg
                }
              }
            }
          } catch {}
        }
        # Put foreground Explorer window first if present
        $ordered = @($wins | Where-Object { $_.isForeground }) + @($wins | Where-Object { -not $_.isForeground })
        Emit-Resp @{ id = $id; ok = $true; count = $ordered.Count; windows = $ordered }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Não foi possível consultar pastas abertas: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'check_antigravity_prompts') {
      try {
        Add-Type -AssemblyName UIAutomationClient -ErrorAction SilentlyContinue
        Add-Type -AssemblyName UIAutomationTypes -ErrorAction SilentlyContinue
        $agProc = Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        if (-not $agProc) {
          Emit-Resp @{ id = $id; ok = $true; running = $false; hasPrompt = $false }
        } else {
          $root = [System.Windows.Automation.AutomationElement]::FromHandle($agProc.MainWindowHandle)
          $btnCond = New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button
          )
          $btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
          $approveRx = '^(allow|allow once|allow always|always allow|permitir|autorizar|autorizar acesso|proceed|approve|accept|grant|grant access|run command|confirm|sim,?\s*permitir)\b'
          $denyRx = '^(deny|reject|decline|recusar|negar|cancel|cancelar|skip|don.?t allow|nao permitir)\b'
          $approveBtns = @()
          $denyBtns = @()
          $limit = [math]::Min($btns.Count, 220)
          for ($i = 0; $i -lt $limit; $i++) {
            $b = $btns.Item($i)
            $nm = [string]$b.Current.Name
            if ([string]::IsNullOrWhiteSpace($nm)) { continue }
            $low = $nm.ToLower().Trim()
            if ($low -match $approveRx -and $approveBtns -notcontains $nm) { $approveBtns += $nm }
            if ($low -match $denyRx -and $denyBtns -notcontains $nm) { $denyBtns += $nm }
          }
          $hasPrompt = ($approveBtns.Count -gt 0 -and $denyBtns.Count -gt 0)
          $promptHint = ''
          if ($hasPrompt) {
            $txtCond = New-Object System.Windows.Automation.PropertyCondition(
              [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
              [System.Windows.Automation.ControlType]::Text
            )
            $txts = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $txtCond)
            $hints = @()
            $tLimit = [math]::Min($txts.Count, 260)
            for ($j = 0; $j -lt $tLimit; $j++) {
              $tNm = ([string]$txts.Item($j).Current.Name).Trim()
              if ($tNm.Length -ge 12 -and $tNm.Length -le 220 -and $tNm -match '(allow|access|folder|directory|pasta|arquivo|permission|autoriz|permiss|sandbox|command|comando|browser|navegador|proceed|approve|confirm|outside|acesso)') {
                if ($hints -notcontains $tNm) { $hints += $tNm }
                if ($hints.Count -ge 2) { break }
              }
            }
            $promptHint = ($hints -join ' · ')
          }
          $sig = if ($hasPrompt) { ($approveBtns -join ',') + '|' + $promptHint.Substring(0, [math]::Min(90, $promptHint.Length)) } else { '' }
          Emit-Resp @{
            id = $id
            ok = $true
            running = $true
            hasPrompt = $hasPrompt
            title = [string]$agProc.MainWindowTitle
            approveButtons = $approveBtns
            denyButtons = $denyBtns
            promptHint = $promptHint
            signature = $sig
          }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $true; running = $false; hasPrompt = $false; note = $_.Exception.Message }
      }
    }
    elseif ($op -eq 'window_control') {
      try {
        $act = if ($req.action) { ([string]$req.action).ToLower().Trim() } else { 'list' }
        $appName = if ($req.app) { ([string]$req.app).Trim() } else { '' }
        $monitorArg = if ($null -ne $req.monitor) { ([string]$req.monitor).ToLower().Trim() } else { '' }
        $screens = @([System.Windows.Forms.Screen]::AllScreens)
        $selfNames = @('electron', 'tattoo', 'powershell', 'pwsh', 'conhost', 'textinputhost', 'applicationframehost', 'shellexperiencehost', 'searchhost')

        $allWins = @(Get-Process | Where-Object {
          $_.MainWindowHandle -ne 0 -and
          -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle) -and
          ($_.MainWindowTitle -notmatch 'Tattoo —') -and
          ($selfNames -notcontains $_.ProcessName.ToLower())
        } | ForEach-Object {
          $r = New-Object TattooWin+RECT
          [void][TattooWin]::GetWindowRect($_.MainWindowHandle, [ref]$r)
          $cx = [int](($r.Left + $r.Right) / 2)
          $cy = [int](($r.Top + $r.Bottom) / 2)
          $monIdx = 1
          for ($mi = 0; $mi -lt $screens.Count; $mi++) {
            if ($screens[$mi].Bounds.Contains($cx, $cy)) { $monIdx = $mi + 1; break }
          }
          [PSCustomObject]@{
            pid = $_.Id
            process = $_.ProcessName
            title = $_.MainWindowTitle
            handle = [int64]$_.MainWindowHandle
            rawHandle = $_.MainWindowHandle
            minimized = [TattooWin]::IsIconic($_.MainWindowHandle)
            maximized = [TattooWin]::IsZoomed($_.MainWindowHandle)
            monitor = $monIdx
            bounds = @{ x = $r.Left; y = $r.Top; width = ($r.Right - $r.Left); height = ($r.Bottom - $r.Top) }
          }
        })

        if ($act -eq 'list' -or $act -eq 'listar') {
          $cleanList = @($allWins | ForEach-Object {
            @{ pid = $_.pid; process = $_.process; title = $_.title; minimized = $_.minimized; maximized = $_.maximized; monitor = $_.monitor; bounds = $_.bounds }
          })
          Emit-Resp @{ id = $id; ok = $true; count = $cleanList.Count; monitors = $screens.Count; windows = $cleanList }
          continue
        }

        if ($act -eq 'close_except') {
          $keepLow = $appName.ToLower()
          $toClose = @($allWins | Where-Object {
            if (-not $keepLow) { $true }
            else { ($_.process.ToLower() -notlike "*$keepLow*") -and ($_.title.ToLower() -notlike "*$keepLow*") }
          })
          if ($req.dryRun -eq $true) {
            Emit-Resp @{
              id = $id
              ok = $true
              dryRun = $true
              count = $toClose.Count
              targets = @($toClose | ForEach-Object { @{ process = $_.process; title = $_.title; pid = $_.pid } })
            }
            continue
          }
          $closedNames = @()
          foreach ($tw in $toClose) {
            try {
              [void][TattooWin]::PostMessage($tw.rawHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
              $closedNames += "$($tw.process) ($($tw.title))"
            } catch {}
          }
          Emit-Resp @{ id = $id; ok = $true; action = 'close_except'; closedCount = $closedNames.Count; closed = $closedNames }
          continue
        }

        # Pick target window: by appName or frontmost non-Tattoo window
        $target = $null
        if ($appName) {
          $low = $appName.ToLower()
          $target = $allWins | Where-Object { $_.process.ToLower() -eq $low } | Select-Object -First 1
          if (-not $target) {
            $target = $allWins | Where-Object { $_.process.ToLower() -like "*$low*" -or $_.title.ToLower() -like "*$low*" } | Select-Object -First 1
          }
        } else {
          $fg = [TattooWin]::GetForegroundWindow()
          $target = $allWins | Where-Object { $_.handle -eq [int64]$fg } | Select-Object -First 1
          if (-not $target) { $target = $allWins | Select-Object -First 1 }
        }

        if (-not $target) {
          Emit-Resp @{ id = $id; ok = $false; error = if ($appName) { "Nenhuma janela aberta encontrada para '$appName'." } else { 'Nenhuma janela alvo encontrada.' } }
          continue
        }

        $h = $target.rawHandle
        if ($act -eq 'minimize' -or $act -eq 'minimizar') {
          [void][TattooWin]::ShowWindow($h, 6)
          Start-Sleep -Milliseconds 120
          Emit-Resp @{ id = $id; ok = $true; action = 'minimize'; app = $target.process; title = $target.title; minimized = [TattooWin]::IsIconic($h) }
        }
        elseif ($act -eq 'maximize' -or $act -eq 'maximizar') {
          [void][TattooWin]::ShowWindow($h, 3)
          [TattooWin]::ForceFocus($h)
          Start-Sleep -Milliseconds 120
          Emit-Resp @{ id = $id; ok = $true; action = 'maximize'; app = $target.process; title = $target.title; maximized = [TattooWin]::IsZoomed($h) }
        }
        elseif ($act -eq 'restore' -or $act -eq 'restaurar') {
          [void][TattooWin]::ShowWindow($h, 9)
          [TattooWin]::ForceFocus($h)
          Start-Sleep -Milliseconds 120
          Emit-Resp @{ id = $id; ok = $true; action = 'restore'; app = $target.process; title = $target.title }
        }
        elseif ($act -eq 'focus' -or $act -eq 'focar') {
          if ([TattooWin]::IsIconic($h)) { [void][TattooWin]::ShowWindow($h, 9) }
          [TattooWin]::ForceFocus($h)
          Emit-Resp @{ id = $id; ok = $true; action = 'focus'; app = $target.process; title = $target.title }
        }
        elseif ($act -eq 'close' -or $act -eq 'fechar') {
          [void][TattooWin]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
          Emit-Resp @{ id = $id; ok = $true; action = 'close'; app = $target.process; title = $target.title }
        }
        elseif ($act -eq 'snap_left' -or $act -eq 'snap_right' -or $act -eq 'esquerda' -or $act -eq 'direita') {
          $curMon = $screens[[math]::Max(0, [math]::Min($screens.Count - 1, $target.monitor - 1))]
          $wa = $curMon.WorkingArea
          $halfW = [int]([math]::Floor($wa.Width / 2))
          $tx = if ($act -eq 'snap_right' -or $act -eq 'direita') { $wa.X + $halfW } else { $wa.X }
          [void][TattooWin]::ShowWindow($h, 9)
          Start-Sleep -Milliseconds 60
          [void][TattooWin]::MoveWindow($h, $tx, $wa.Y, $halfW, $wa.Height, $true)
          [TattooWin]::ForceFocus($h)
          Start-Sleep -Milliseconds 100
          $rAfter = New-Object TattooWin+RECT
          [void][TattooWin]::GetWindowRect($h, [ref]$rAfter)
          Emit-Resp @{ id = $id; ok = $true; action = $act; app = $target.process; title = $target.title; bounds = @{ x = $rAfter.Left; y = $rAfter.Top; width = ($rAfter.Right - $rAfter.Left); height = ($rAfter.Bottom - $rAfter.Top) } }
        }
        elseif ($act -eq 'move_monitor' -or $act -eq 'monitor') {
          if ($screens.Count -lt 2) {
            Emit-Resp @{ id = $id; ok = $false; error = 'Apenas 1 monitor detectado no sistema.' }
            continue
          }
          $destIdx = 0
          if ($monitorArg -eq 'next' -or $monitorArg -eq 'proximo' -or $monitorArg -eq '') {
            $destIdx = ($target.monitor) % $screens.Count
          } elseif ($monitorArg -eq 'prev' -or $monitorArg -eq 'anterior') {
            $destIdx = ($target.monitor - 2 + $screens.Count) % $screens.Count
          } elseif ($monitorArg -match '^\d+$') {
            $n = [int]$monitorArg
            if ($n -lt 1 -or $n -gt $screens.Count) {
              Emit-Resp @{ id = $id; ok = $false; error = "Monitor $n não existe (há $($screens.Count) monitores)." }
              continue
            }
            $destIdx = $n - 1
          }
          $destWa = $screens[$destIdx].WorkingArea
          $wasMax = [TattooWin]::IsZoomed($h)
          [void][TattooWin]::ShowWindow($h, 9)
          Start-Sleep -Milliseconds 60
          $nw = [math]::Min([math]::Max(640, $target.bounds.width), $destWa.Width)
          $nh = [math]::Min([math]::Max(480, $target.bounds.height), $destWa.Height)
          $nx = $destWa.X + [int](($destWa.Width - $nw) / 2)
          $ny = $destWa.Y + [int](($destWa.Height - $nh) / 2)
          [void][TattooWin]::MoveWindow($h, $nx, $ny, $nw, $nh, $true)
          if ($wasMax) { Start-Sleep -Milliseconds 60; [void][TattooWin]::ShowWindow($h, 3) }
          [TattooWin]::ForceFocus($h)
          Emit-Resp @{ id = $id; ok = $true; action = 'move_monitor'; app = $target.process; title = $target.title; monitor = ($destIdx + 1); totalMonitors = $screens.Count }
        }
        else {
          Emit-Resp @{ id = $id; ok = $false; error = "Ação de janela inválida: $act" }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro em window_control: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'app_volume') {
      try {
        if (-not ('TattooAppAudio' -as [type])) {
          Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public class TattooAppAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  class MMDeviceEnumerator {}

  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    int NotImpl1();
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
  }

  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
  }

  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionManager2 {
    int NotImpl1(); int NotImpl2();
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
  }

  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int SessionCount);
    [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
  }

  [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl { int NotImpl1(); }

  [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioSessionControl2 {
    int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5();
    int NotImpl6(); int NotImpl7(); int NotImpl8(); int NotImpl9(); int NotImpl10();
    [PreserveSig] int GetProcessId(out uint pRetVal);
  }

  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
    [PreserveSig] int GetMasterVolume(out float pfLevel);
    [PreserveSig] int SetMute(bool bMute, ref Guid EventContext);
    [PreserveSig] int GetMute(out bool pbMute);
  }

  public static string SetOrGet(string appQuery, int setPercent, int setMute) {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
    IMMDevice device;
    enumerator.GetDefaultAudioEndpoint(0, 1, out device);
    Guid iid = typeof(IAudioSessionManager2).GUID;
    object o;
    device.Activate(ref iid, 0, IntPtr.Zero, out o);
    var mgr = (IAudioSessionManager2)o;
    IAudioSessionEnumerator sessionEnum;
    mgr.GetSessionEnumerator(out sessionEnum);
    int count;
    sessionEnum.GetCount(out count);
    string q = (appQuery ?? "").Trim().ToLowerInvariant();
    int matched = 0;
    float lastVol = -1f;
    bool lastMuted = false;
    string matchedName = "";
    var list = new List<string>();
    Guid ctx = Guid.Empty;
    for (int i = 0; i < count; i++) {
      IAudioSessionControl ctl;
      sessionEnum.GetSession(i, out ctl);
      var ctl2 = ctl as IAudioSessionControl2;
      var vol = ctl as ISimpleAudioVolume;
      if (ctl2 == null || vol == null) continue;
      uint pid;
      ctl2.GetProcessId(out pid);
      if (pid == 0) continue;
      string pname = "";
      try { pname = Process.GetProcessById((int)pid).ProcessName; } catch { continue; }
      float curV; bool curM;
      vol.GetMasterVolume(out curV);
      vol.GetMute(out curM);
      if (string.IsNullOrEmpty(q)) {
        list.Add(pname + ":" + Math.Round(curV * 100) + (curM ? "M" : ""));
        continue;
      }
      if (pname.ToLowerInvariant().Contains(q)) {
        matched++;
        matchedName = pname;
        if (setPercent >= 0 && setPercent <= 100) {
          vol.SetMasterVolume(setPercent / 100.0f, ref ctx);
          curV = setPercent / 100.0f;
        }
        if (setMute == 1) { vol.SetMute(true, ref ctx); curM = true; }
        else if (setMute == 0) { vol.SetMute(false, ref ctx); curM = false; }
        lastVol = curV;
        lastMuted = curM;
      }
    }
    if (string.IsNullOrEmpty(q)) return "LIST|" + string.Join(",", list);
    if (matched == 0) return "NOT_FOUND";
    return "OK|" + matchedName + "|" + Math.Round(lastVol * 100) + "|" + (lastMuted ? "1" : "0");
  }
}
"@
        }
        $appQ = if ($req.app) { [string]$req.app } else { '' }
        $pct = if ($null -ne $req.percent) { [int]$req.percent } else { -1 }
        $muteFlag = if ($req.mute -eq $true) { 1 } elseif ($req.mute -eq $false) { 0 } else { -1 }
        $raw = [TattooAppAudio]::SetOrGet($appQ, $pct, $muteFlag)
        if ($raw -eq 'NOT_FOUND') {
          Emit-Resp @{ id = $id; ok = $false; error = "Nenhuma sessão de áudio ativa encontrada para '$appQ'." }
        } elseif ($raw.StartsWith('LIST|')) {
          $items = @($raw.Substring(5).Split(',') | Where-Object { $_ })
          Emit-Resp @{ id = $id; ok = $true; sessions = $items }
        } else {
          $parts = $raw.Split('|')
          Emit-Resp @{ id = $id; ok = $true; app = $parts[1]; volumePercent = [int]$parts[2]; muted = ($parts[3] -eq '1') }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro em app_volume: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'installed_apps') {
      try {
        $act = if ($req.action) { ([string]$req.action).ToLower().Trim() } else { 'search' }
        $q = if ($req.query) { ([string]$req.query).Trim() } else { '' }
        $apps = @(Get-StartApps | Select-Object Name, AppID)
        if ($act -eq 'list' -and -not $q) {
          $sample = @($apps | Select-Object -First 80 | ForEach-Object { @{ name = $_.Name; appId = $_.AppID } })
          Emit-Resp @{ id = $id; ok = $true; total = $apps.Count; apps = $sample }
          continue
        }
        $normQ = [Text.Encoding]::ASCII.GetString([Text.Encoding]::GetEncoding('Cyrillic').GetBytes($q)).ToLower()
        $matches = @($apps | Where-Object {
          $nm = [Text.Encoding]::ASCII.GetString([Text.Encoding]::GetEncoding('Cyrillic').GetBytes($_.Name)).ToLower()
          $nm -like "*$normQ*" -or $_.Name.ToLower() -like "*$($q.ToLower())*"
        } | Select-Object -First 12)
        if ($act -eq 'launch' -or $act -eq 'open') {
          $chosen = $matches | Where-Object { $_.Name.ToLower() -eq $q.ToLower() } | Select-Object -First 1
          if (-not $chosen) { $chosen = $matches | Select-Object -First 1 }
          if (-not $chosen) {
            Emit-Resp @{ id = $id; ok = $false; error = "Aplicativo '$q' não encontrado na lista de programas instalados." }
            continue
          }
          Start-Process explorer.exe "shell:AppsFolder\$($chosen.AppID)"
          Emit-Resp @{ id = $id; ok = $true; launched = $chosen.Name; appId = $chosen.AppID }
        } else {
          $resList = @($matches | ForEach-Object { @{ name = $_.Name; appId = $_.AppID } })
          Emit-Resp @{ id = $id; ok = $true; count = $resList.Count; apps = $resList }
        }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro em installed_apps: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'screen_annotate') {
      try {
        $sw = [TattooWin]::GetSystemMetrics(0)
        $sh = [TattooWin]::GetSystemMetrics(1)
        $dur = if ($req.durationMs) { [math]::Max(800, [math]::Min(12000, [int]$req.durationMs)) } else { 3600 }
        $shapesJson = ($req.shapes | ConvertTo-Json -Depth 5 -Compress)
        if (-not $shapesJson) { $shapesJson = '[]' }
        $b64Shapes = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($shapesJson))
        $overlayCode = @"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class OvWin { [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i); [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v); }'
`$shapes = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('$b64Shapes')) | ConvertFrom-Json
if (`$shapes -isnot [System.Array]) { `$shapes = @(`$shapes) }
`$f = New-Object System.Windows.Forms.Form
`$f.FormBorderStyle = 'None'
`$f.StartPosition = 'Manual'
`$f.Location = New-Object System.Drawing.Point(0, 0)
`$f.Size = New-Object System.Drawing.Size($sw, $sh)
`$f.TopMost = `$true
`$f.ShowInTaskbar = `$false
`$f.BackColor = [System.Drawing.Color]::Magenta
`$f.TransparencyKey = [System.Drawing.Color]::Magenta
`$f.Add_Shown({
  `$ex = [OvWin]::GetWindowLong(`$f.Handle, -20)
  [void][OvWin]::SetWindowLong(`$f.Handle, -20, `$ex -bor 0x80000 -bor 0x20)
})
`$f.Add_Paint({
  param(`$s, `$e)
  `$g = `$e.Graphics
  `$g.SmoothingMode = 'AntiAlias'
  foreach (`$sh in `$shapes) {
    `$kind = if (`$sh.type) { ([string]`$sh.type).ToLower() } else { 'box' }
    `$col = [System.Drawing.Color]::FromArgb(255, 0, 212, 255)
    if (`$sh.color -eq 'pink') { `$col = [System.Drawing.Color]::FromArgb(255, 255, 46, 196) }
    elseif (`$sh.color -eq 'lime') { `$col = [System.Drawing.Color]::FromArgb(255, 74, 222, 128) }
    elseif (`$sh.color -eq 'amber') { `$col = [System.Drawing.Color]::FromArgb(255, 251, 191, 36) }
    `$pen = New-Object System.Drawing.Pen(`$col, 4)
    `$x = [int](($sw * [double](`$sh.x_percent)) / 100.0)
    `$y = [int](($sh * [double](`$sh.y_percent)) / 100.0)
    `$w = [int](($sw * [double](if (`$sh.w_percent) { `$sh.w_percent } else { 8 })) / 100.0)
    `$h = [int](($sh * [double](if (`$sh.h_percent) { `$sh.h_percent } else { 8 })) / 100.0)
    if (`$kind -eq 'circle' -or `$kind -eq 'ring') {
      `$r = [math]::Max(24, [int](`$w / 2))
      `$g.DrawEllipse(`$pen, `$x - `$r, `$y - `$r, `$r * 2, `$r * 2)
    } elseif (`$kind -eq 'arrow') {
      `$x2 = [int](($sw * [double](`$sh.to_x_percent)) / 100.0)
      `$y2 = [int](($sh * [double](`$sh.to_y_percent)) / 100.0)
      `$pen.EndCap = [System.Drawing.Drawing2D.LineCap]::ArrowAnchor
      `$pen.Width = 5
      `$g.DrawLine(`$pen, `$x, `$y, `$x2, `$y2)
    } else {
      `$g.DrawRectangle(`$pen, `$x, `$y, [math]::Max(20, `$w), [math]::Max(20, `$h))
    }
    if (`$sh.label) {
      `$font = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold)
      `$sz = `$g.MeasureString([string]`$sh.label, `$font)
      `$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(230, 12, 8, 32))
      `$txBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
      `$ly = [math]::Max(8, `$y - [int]`$sz.Height - 10)
      `$g.FillRectangle(`$bgBrush, `$x, `$ly, [int]`$sz.Width + 14, [int]`$sz.Height + 6)
      `$g.DrawRectangle(`$pen, `$x, `$ly, [int]`$sz.Width + 14, [int]`$sz.Height + 6)
      `$g.DrawString([string]`$sh.label, `$font, `$txBrush, `$x + 7, `$ly + 3)
      `$font.Dispose(); `$bgBrush.Dispose(); `$txBrush.Dispose()
    }
    `$pen.Dispose()
  }
})
`$t = New-Object System.Windows.Forms.Timer
`$t.Interval = $dur
`$t.Add_Tick({ `$t.Stop(); `$f.Close() })
`$t.Start()
[void]`$f.ShowDialog()
"@
        $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($overlayCode))
        Start-Process powershell.exe -ArgumentList @('-STA','-NoProfile','-WindowStyle','Hidden','-EncodedCommand',$enc) -WindowStyle Hidden
        Emit-Resp @{ id = $id; ok = $true; durationMs = $dur; message = 'Anotação desenhada na tela.' }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro em screen_annotate: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'capture_region') {
      try {
        $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $rx = $bounds.X; $ry = $bounds.Y; $rw = $bounds.Width; $rh = $bounds.Height
        if ($req.interactive -eq $true) {
          $selForm = New-Object System.Windows.Forms.Form
          $selForm.FormBorderStyle = 'None'
          $selForm.StartPosition = 'Manual'
          $selForm.Bounds = $bounds
          $selForm.TopMost = $true
          $selForm.Opacity = 0.24
          $selForm.BackColor = [System.Drawing.Color]::Black
          $selForm.Cursor = [System.Windows.Forms.Cursors]::Cross
          $script:selStart = $null
          $script:selRect = [System.Drawing.Rectangle]::Empty
          $selForm.Add_MouseDown({
            param($s, $e)
            if ($e.Button -eq 'Left') { $script:selStart = $e.Location }
          })
          $selForm.Add_MouseMove({
            param($s, $e)
            if ($null -ne $script:selStart) {
              $x1 = [math]::Min($script:selStart.X, $e.X)
              $y1 = [math]::Min($script:selStart.Y, $e.Y)
              $w1 = [math]::Abs($e.X - $script:selStart.X)
              $h1 = [math]::Abs($e.Y - $script:selStart.Y)
              $script:selRect = New-Object System.Drawing.Rectangle($x1, $y1, $w1, $h1)
              $selForm.Invalidate()
            }
          })
          $selForm.Add_MouseUp({
            param($s, $e)
            if ($null -ne $script:selStart) { $selForm.Close() }
          })
          $selForm.Add_KeyDown({
            param($s, $e)
            if ($e.KeyCode -eq 'Escape') { $script:selRect = [System.Drawing.Rectangle]::Empty; $selForm.Close() }
          })
          $selForm.Add_Paint({
            param($s, $e)
            if ($script:selRect.Width -gt 4 -and $script:selRect.Height -gt 4) {
              $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::Cyan, 3)
              $e.Graphics.DrawRectangle($pen, $script:selRect)
              $pen.Dispose()
            }
          })
          [void]$selForm.ShowDialog()
          $selForm.Dispose()
          if ($script:selRect.Width -lt 10 -or $script:selRect.Height -lt 10) {
            Emit-Resp @{ id = $id; ok = $false; cancelled = $true; error = 'Seleção de área cancelada.' }
            continue
          }
          $rx = $bounds.X + $script:selRect.X
          $ry = $bounds.Y + $script:selRect.Y
          $rw = $script:selRect.Width
          $rh = $script:selRect.Height
        } else {
          $xp = if ($null -ne $req.x_percent) { [double]$req.x_percent } else { 0 }
          $yp = if ($null -ne $req.y_percent) { [double]$req.y_percent } else { 0 }
          $wp = if ($null -ne $req.w_percent) { [double]$req.w_percent } else { 100 }
          $hp = if ($null -ne $req.h_percent) { [double]$req.h_percent } else { 100 }
          $rx = $bounds.X + [int]([math]::Round(($bounds.Width * $xp) / 100.0))
          $ry = $bounds.Y + [int]([math]::Round(($bounds.Height * $yp) / 100.0))
          $rw = [math]::Max(20, [int]([math]::Round(($bounds.Width * $wp) / 100.0)))
          $rh = [math]::Max(20, [int]([math]::Round(($bounds.Height * $hp) / 100.0)))
        }
        Start-Sleep -Milliseconds 80
        $bmp = New-Object System.Drawing.Bitmap($rw, $rh)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($rx, $ry, 0, 0, (New-Object System.Drawing.Size($rw, $rh)))
        $g.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $b64 = [Convert]::ToBase64String($ms.ToArray())
        $ms.Dispose()
        Emit-Resp @{ id = $id; ok = $true; base64 = $b64; region = @{ x = $rx; y = $ry; width = $rw; height = $rh } }
      } catch {
        Emit-Resp @{ id = $id; ok = $false; error = "Erro em capture_region: $($_.Exception.Message)" }
      }
    }
    elseif ($op -eq 'play_beep') {
      $kind = if ($req.kind) { ([string]$req.kind).ToLower() } else { 'start_record' }
      if ($kind -eq 'start_record') {
        [Console]::Beep(880, 140)
        Start-Sleep -Milliseconds 50
        [Console]::Beep(1175, 190)
      } else {
        [Console]::Beep(660, 140)
      }
      Emit-Resp @{ id = $id; ok = $true }
    }
    elseif ($op -eq 'shutdown') {
      Emit-Resp @{ id = $id; ok = $true }
      break
    }
    else {
      Emit-Resp @{ id = $id; ok = $false; error = "Operação desconhecida: $op" }
    }
  } catch {
    Emit-Resp @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
}

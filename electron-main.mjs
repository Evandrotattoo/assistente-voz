import {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  session,
  desktopCapturer,
  shell,
  globalShortcut,
  Tray,
  Menu,
  nativeImage
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createWhatsAppController } from './whatsapp_controller.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3456);
const WA_CONTROL_PORT = Number(process.env.WA_CONTROL_PORT || 3457);
const APP_URL = `http://127.0.0.1:${PORT}/?desktop=1&v=73`;
const LYRICS_URL = `http://127.0.0.1:${PORT}/lyrics.html?v=32`;
const DATA_DIR = app.isPackaged ? app.getPath('userData') : __dirname;
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch {}
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const ICON_PATH = path.join(__dirname, 'aura.ico');

function applyStartWithWindows(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: app.isPackaged ? [] : [__dirname]
    });
    return true;
  } catch {
    return false;
  }
}

function syncStartupFromConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return;
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (typeof cfg.startWithWindows === 'boolean') {
      applyStartWithWindows(cfg.startWithWindows);
    }
  } catch {
    // ignore
  }
}

const ORB_SIZE = 340;
const EXPANDED_W = 780;
const EXPANDED_H = 660;

// Allow Web Audio playback and microphone capture immediately with zero user gesture
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let mainWindow = null;
let lyricsWindow = null;
let lastLiveSubtitlePayload = null;
let whatsappController = null;
let tray = null;
let lyricsBounds = { x: 0, y: 0, width: 700, height: 128 };
let serverProc = null;
let isExpanded = false;
let savedOrbPos = null;
let currentBounds = { x: 0, y: 0, width: ORB_SIZE, height: ORB_SIZE };
let selectedVisionSourceId = '';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) return true;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

let isQuitting = false;

function spawnBackendProcess() {
  serverProc = spawn(process.execPath, [path.join(__dirname, 'server.mjs')], {
    cwd: __dirname,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(PORT),
      WA_CONTROL_PORT: String(WA_CONTROL_PORT),
      TATTOO_DATA_DIR: DATA_DIR
    }
  });

  serverProc.on('exit', () => {
    serverProc = null;
    if (!isQuitting) {
      setTimeout(() => {
        if (!isQuitting && !serverProc) {
          spawnBackendProcess();
        }
      }, 600);
    }
  });
}

async function ensureBackendServer() {
  // Check if already running and up to date; restart if server.mjs/autonomy.mjs changed on disk
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/ui-version`);
    if (res.ok) {
      const info = await res.json();
      const stale =
        !info.serverBootTime ||
        (info.serverMtime && info.serverMtime > info.serverBootTime + 500);
      if (!stale) return;
      try {
        await fetch(`http://127.0.0.1:${PORT}/api/shutdown`, { method: 'POST' });
        await new Promise((r) => setTimeout(r, 450));
      } catch {
        // ignore
      }
    }
  } catch {
    // not running yet
  }

  spawnBackendProcess();
  await waitForServer(12000);
}

function clampToWorkArea(x, y, width, height) {
  const display = screen.getDisplayMatching({ x, y, width, height });
  const wa = display.workArea;
  const cx = Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - width - 8));
  const cy = Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - height - 8));
  return { x: Math.round(cx), y: Math.round(cy), width, height };
}

function createWindow() {
  const primary = screen.getPrimaryDisplay().workArea;
  const startX = Math.round(primary.x + primary.width - ORB_SIZE - 28);
  const startY = Math.round(primary.y + primary.height - ORB_SIZE - 28);

  currentBounds = { x: startX, y: startY, width: ORB_SIZE, height: ORB_SIZE };
  savedOrbPos = { x: startX, y: startY };

  mainWindow = new BrowserWindow({
    x: startX,
    y: startY,
    width: ORB_SIZE,
    height: ORB_SIZE,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    icon: path.join(__dirname, 'aura.ico'),
    title: 'Tattoo — Assistente de Voz IA',
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  // Keep above all other desktop apps on Windows
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  // Open external links (like Google AI Studio) in user's default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.on('close', () => {
    isQuitting = true;
    closeLyricsOverlay(true);
    whatsappController?.shutdown();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    closeLyricsOverlay(true);
    whatsappController?.shutdown();
    app.quit();
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  // Auto-grant microphone, audio, clipboard & media permissions inside our local app
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(true);
  });
  session.defaultSession.setPermissionCheckHandler(() => true);

  // Support both "Olhos (Ver Monitor)" AND native Windows system audio loopback for real-time game/video voice translation
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        const chosen =
          (selectedVisionSourceId && sources.find((s) => s.id === selectedVisionSourceId)) ||
          sources[0];
        // Only attach Windows WASAPI loopback when audio was actually requested
        // (avoids conflicting loopback capture when Olhos/Live Vision starts with audio: false!)
        const wantAudio = request?.audioRequested !== false;
        callback(wantAudio ? { video: chosen, audio: 'loopback' } : { video: chosen });
        return;
      }
    } catch {
      // fall through
    }
    callback({});
  });

  syncStartupFromConfig();
  await ensureBackendServer();
  createWindow();
  setupSystemTray();
  registerGlobalHotkeys();
  whatsappController = createWhatsAppController({
    iconPath: ICON_PATH,
    serverPort: PORT,
    controlPort: WA_CONTROL_PORT
  });
  setTimeout(() => {
    if (isQuitting) return;
    try {
      whatsappController?.init({ autoWarm: true });
    } catch {}
  }, 1500);
});

function sendGlobalAction(action) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('aura:global-action', action);
}

function toggleMainWindowVisible() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }
}

function setupSystemTray() {
  try {
    const icon = fs.existsSync(ICON_PATH)
      ? nativeImage.createFromPath(ICON_PATH)
      : nativeImage.createEmpty();
    tray = new Tray(icon);
    tray.setToolTip('Tattoo — Assistente de Voz IA (Alt+T: esfera | Alt+Espaço: voz)');

    const menu = Menu.buildFromTemplate([
      {
        label: 'Mostrar / Esconder Esfera (Alt+T)',
        click: () => toggleMainWindowVisible()
      },
      {
        label: 'Falar / Mutar Voz (Alt+Espaço)',
        click: () => sendGlobalAction({ type: 'toggle_voice_or_mute' })
      },
      {
        label: '🎙️ Alternar Modo de Escuta (Alt+M)',
        click: () => sendGlobalAction({ type: 'cycle_listen_mode' })
      },
      {
        label: '🔄 Reconectar Voz Agora',
        click: () => sendGlobalAction({ type: 'reconnect_voice' })
      },
      {
        label: '☀️ Briefing do Dia (Bom dia)',
        click: () => sendGlobalAction({ type: 'daily_briefing' })
      },
      {
        label: '👁️ Olhos: Ver Monitor em Tempo Real (Alt+V)',
        click: () => sendGlobalAction({ type: 'toggle_vision' })
      },
      {
        label: '💼 Ativar Modo Trabalho',
        click: () => sendGlobalAction({ type: 'run_routine', name: 'Modo Trabalho' })
      },
      {
        label: '💬 Abrir WhatsApp Conectado',
        click: () => whatsappController?.showWindow()
      },
      {
        label: 'Abrir Painel Completo',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            sendGlobalAction({ type: 'open_drawer' });
          }
        }
      },
      { type: 'separator' },
      {
        label: 'Reiniciar Tattoo',
        click: () => {
          isQuitting = true;
          whatsappController?.shutdown();
          closeLyricsOverlay(true);
          killBackendTree();
          app.relaunch();
          app.quit();
        }
      },
      {
        label: 'Sair completamente',
        click: () => {
          isQuitting = true;
          whatsappController?.shutdown();
          closeLyricsOverlay(true);
          app.quit();
        }
      }
    ]);

    tray.setContextMenu(menu);
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      } else {
        sendGlobalAction({ type: 'open_drawer' });
      }
    });
  } catch {
    // Tray optional if icon unavailable
  }
}

function registerGlobalHotkeys() {
  try {
    globalShortcut.register('Alt+Space', () => {
      sendGlobalAction({ type: 'toggle_voice_or_mute' });
    });
  } catch {}
  try {
    globalShortcut.register('Alt+T', () => {
      toggleMainWindowVisible();
    });
  } catch {}
  try {
    globalShortcut.register('Alt+M', () => {
      sendGlobalAction({ type: 'cycle_listen_mode' });
    });
  } catch {}
  try {
    globalShortcut.register('Alt+V', () => {
      sendGlobalAction({ type: 'toggle_vision' });
    });
  } catch {}
}

ipcMain.on('aura:toggle-visible', () => {
  toggleMainWindowVisible();
});

ipcMain.on('aura:set-visible', (_event, visible) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (visible) {
    mainWindow.show();
    mainWindow.setAlwaysOnTop(true, 'screen-saver');
  } else {
    mainWindow.hide();
  }
});

ipcMain.on('aura:relaunch', () => {
  isQuitting = true;
  whatsappController?.shutdown();
  closeLyricsOverlay(true);
  killBackendTree();
  app.relaunch();
  app.quit();
});

ipcMain.handle('aura:set-expanded', (_event, expanded) => {
  if (!mainWindow) return;
  if (expanded === isExpanded) return;

  isExpanded = Boolean(expanded);
  const wa = screen.getDisplayMatching(currentBounds).workArea;

  if (isExpanded) {
    savedOrbPos = { x: currentBounds.x, y: currentBounds.y };
    const targetW = Math.min(EXPANDED_W, wa.width - 24);
    const targetH = Math.min(EXPANDED_H, wa.height - 24);
    // Keep the orb roughly anchored on the left side of the expanded window
    const targetX = savedOrbPos.x - (targetW - ORB_SIZE);
    const targetY = savedOrbPos.y - Math.round((targetH - ORB_SIZE) / 2);
    currentBounds = clampToWorkArea(targetX, targetY, targetW, targetH);
  } else {
    const pos = savedOrbPos || { x: currentBounds.x, y: currentBounds.y };
    currentBounds = clampToWorkArea(pos.x, pos.y, ORB_SIZE, ORB_SIZE);
  }

  mainWindow.setBounds(currentBounds, false);
});

ipcMain.handle('aura:set-work-wide', (_event, wide) => {
  if (!mainWindow || !isExpanded) return;
  const wa = screen.getDisplayMatching(currentBounds).workArea;
  if (wide) {
    const targetW = Math.min(1120, wa.width - 24);
    const targetH = Math.min(740, wa.height - 24);
    const targetX = wa.x + Math.round((wa.width - targetW) / 2);
    const targetY = wa.y + Math.round((wa.height - targetH) / 2);
    currentBounds = clampToWorkArea(targetX, targetY, targetW, targetH);
  } else {
    const pos = savedOrbPos || { x: currentBounds.x, y: currentBounds.y };
    const targetW = Math.min(EXPANDED_W, wa.width - 24);
    const targetH = Math.min(EXPANDED_H, wa.height - 24);
    const targetX = pos.x - (targetW - ORB_SIZE);
    const targetY = pos.y - Math.round((targetH - ORB_SIZE) / 2);
    currentBounds = clampToWorkArea(targetX, targetY, targetW, targetH);
  }
  mainWindow.setBounds(currentBounds, false);
});

ipcMain.on('aura:move-by', (_event, { dx, dy }) => {
  if (!mainWindow) return;
  const nx = currentBounds.x + (Number(dx) || 0);
  const ny = currentBounds.y + (Number(dy) || 0);
  currentBounds = { ...currentBounds, x: Math.round(nx), y: Math.round(ny) };
  if (!isExpanded) {
    savedOrbPos = { x: currentBounds.x, y: currentBounds.y };
  }
  mainWindow.setBounds(currentBounds, false);
});

ipcMain.handle('aura:set-always-on-top', (_event, flag) => {
  if (!mainWindow) return;
  const on = Boolean(flag);
  mainWindow.setAlwaysOnTop(on, on ? 'screen-saver' : 'normal');
});

ipcMain.handle('aura:get-start-with-windows', () => {
  try {
    const settings = app.getLoginItemSettings({
      path: process.execPath,
      args: app.isPackaged ? [] : [__dirname]
    });
    return Boolean(settings.openAtLogin);
  } catch {
    return false;
  }
});

ipcMain.handle('aura:set-start-with-windows', (_event, enabled) => {
  return applyStartWithWindows(enabled);
});

function openLyricsOverlay() {
  if (isQuitting || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.show();
    return true;
  }
  const primary = screen.getPrimaryDisplay().workArea;
  const w = Math.min(720, primary.width - 40);
  const h = 132;
  const x = Math.round(primary.x + (primary.width - w) / 2);
  const y = Math.round(primary.y + primary.height - h - 22);
  lyricsBounds = { x, y, width: w, height: h };

  lyricsWindow = new BrowserWindow({
    x,
    y,
    width: w,
    height: h,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Tattoo — Tradução Simultânea',
    webPreferences: {
      preload: path.join(__dirname, 'electron-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  lyricsWindow.setAlwaysOnTop(true, 'screen-saver');
  lyricsWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  lyricsWindow.loadURL(LYRICS_URL);
  lyricsWindow.webContents.once('did-finish-load', () => {
    if (lastLiveSubtitlePayload && lyricsWindow && !lyricsWindow.isDestroyed()) {
      lyricsWindow.webContents.send('aura:live-subtitle', lastLiveSubtitlePayload);
    }
  });
  lyricsWindow.on('closed', () => {
    lyricsWindow = null;
    lastLiveSubtitlePayload = null;
    if (!isQuitting && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.send('aura:global-action', { type: 'lyrics_closed' });
      } catch {}
    }
  });
  return true;
}

function closeLyricsOverlay(force = false) {
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    try {
      if (force) {
        lyricsWindow.destroy();
      } else {
        lyricsWindow.close();
      }
    } catch {}
  }
  lyricsWindow = null;
  lastLiveSubtitlePayload = null;
  return false;
}

ipcMain.handle('aura:toggle-lyrics', (_event, open) => {
  if (typeof open === 'boolean') {
    return open ? openLyricsOverlay() : closeLyricsOverlay();
  }
  return lyricsWindow && !lyricsWindow.isDestroyed() ? closeLyricsOverlay() : openLyricsOverlay();
});

ipcMain.on('aura:move-lyrics-by', (_event, { dx, dy }) => {
  if (!lyricsWindow || lyricsWindow.isDestroyed()) return;
  lyricsBounds = {
    ...lyricsBounds,
    x: Math.round(lyricsBounds.x + (Number(dx) || 0)),
    y: Math.round(lyricsBounds.y + (Number(dy) || 0))
  };
  lyricsWindow.setBounds(lyricsBounds, false);
});

ipcMain.on('aura:close-lyrics', () => {
  closeLyricsOverlay();
});

ipcMain.on('aura:push-live-subtitle', (_event, payload) => {
  if (isQuitting || !mainWindow || mainWindow.isDestroyed()) {
    closeLyricsOverlay(true);
    return;
  }
  lastLiveSubtitlePayload = payload || null;
  if (lyricsWindow && !lyricsWindow.isDestroyed()) {
    lyricsWindow.webContents.send('aura:live-subtitle', payload);
  }
});

ipcMain.handle('aura:open-whatsapp', () => {
  whatsappController?.showWindow();
  return true;
});

ipcMain.handle('aura:get-screen-sources', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 160, height: 90 }
    });
    const displays = screen.getAllDisplays();
    return sources.map((s, idx) => {
      const disp = displays.find((d) => String(d.id) === String(s.display_id)) || displays[idx];
      const dims = disp?.size ? `${disp.size.width}x${disp.size.height}` : '';
      return {
        id: s.id,
        name: s.name || `Monitor ${idx + 1}`,
        displayId: s.display_id || '',
        label: dims ? `${s.name || `Monitor ${idx + 1}`} (${dims})` : s.name || `Monitor ${idx + 1}`
      };
    });
  } catch {
    return [];
  }
});

ipcMain.handle('aura:set-vision-source', (_event, sourceId) => {
  selectedVisionSourceId = typeof sourceId === 'string' ? sourceId.trim() : '';
  return { ok: true, sourceId: selectedVisionSourceId };
});

ipcMain.on('aura:quit', () => {
  isQuitting = true;
  whatsappController?.shutdown();
  closeLyricsOverlay(true);
  app.quit();
});

function killBackendTree() {
  if (!serverProc || serverProc.killed) return;
  const pid = serverProc.pid;
  serverProc = null;
  if (process.platform === 'win32' && pid) {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      });
      return;
    } catch {}
  }
  try {
    process.kill(pid);
  } catch {}
}

app.on('before-quit', () => {
  isQuitting = true;
  closeLyricsOverlay(true);
  whatsappController?.shutdown();
  try {
    globalShortcut.unregisterAll();
  } catch {}
  if (tray) {
    try {
      tray.destroy();
    } catch {}
    tray = null;
  }
  killBackendTree();
});

app.on('window-all-closed', () => {
  app.quit();
});

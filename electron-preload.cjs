const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('auraDesktop', {
  isElectron: true,
  setExpanded: (expanded) => ipcRenderer.invoke('aura:set-expanded', Boolean(expanded)),
  setWorkWide: (wide) => ipcRenderer.invoke('aura:set-work-wide', Boolean(wide)),
  moveBy: (dx, dy) => ipcRenderer.send('aura:move-by', { dx: Math.round(dx), dy: Math.round(dy) }),
  setAlwaysOnTop: (flag) => ipcRenderer.invoke('aura:set-always-on-top', Boolean(flag)),
  getStartWithWindows: () => ipcRenderer.invoke('aura:get-start-with-windows'),
  setStartWithWindows: (enabled) => ipcRenderer.invoke('aura:set-start-with-windows', Boolean(enabled)),
  toggleLyrics: (open) => ipcRenderer.invoke('aura:toggle-lyrics', open),
  moveLyricsBy: (dx, dy) => ipcRenderer.send('aura:move-lyrics-by', { dx: Math.round(dx), dy: Math.round(dy) }),
  closeLyrics: () => ipcRenderer.send('aura:close-lyrics'),
  pushLiveSubtitle: (payload) => ipcRenderer.send('aura:push-live-subtitle', payload),
  onLiveSubtitle: (cb) => ipcRenderer.on('aura:live-subtitle', (_ev, payload) => cb(payload)),
  onGlobalAction: (cb) => ipcRenderer.on('aura:global-action', (_ev, action) => cb(action)),
  openWhatsApp: () => ipcRenderer.invoke('aura:open-whatsapp'),
  getScreenSources: () => ipcRenderer.invoke('aura:get-screen-sources'),
  setVisionSource: (sourceId) => ipcRenderer.invoke('aura:set-vision-source', String(sourceId || '')),
  toggleVisible: () => ipcRenderer.send('aura:toggle-visible'),
  setVisible: (visible) => ipcRenderer.send('aura:set-visible', Boolean(visible)),
  relaunch: () => ipcRenderer.send('aura:relaunch'),
  quit: () => ipcRenderer.send('aura:quit')
});

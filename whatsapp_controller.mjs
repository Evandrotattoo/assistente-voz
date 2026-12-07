import http from 'node:http';
import { BrowserWindow, session } from 'electron';

const WHATSAPP_URL = 'https://web.whatsapp.com/';
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export function createWhatsAppController({
  iconPath,
  serverPort = 3456,
  controlPort = 3457
}) {
  let waWin = null;
  let controlServer = null;
  let pollTimer = null;
  let isQuitting = false;
  let lastState = 'closed'; // 'closed' | 'loading' | 'qr_required' | 'connected'
  let seenUnreadKeys = new Map(); // contact -> lastSignature
  let unreadInitialized = false;
  let activeRecording = null;
  let pollInFlight = false;
  let activeActionCount = 0;
  let actionQueue = Promise.resolve();

  function withTimeout(promise, ms, label = 'WhatsApp Web') {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Tempo esgotado (${Math.round(ms / 1000)}s) em ${label}.`)), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  function runExclusive(fn) {
    activeActionCount++;
    const next = actionQueue
      .catch(() => {})
      .then(() => fn())
      .finally(() => {
        activeActionCount = Math.max(0, activeActionCount - 1);
      });
    actionQueue = next.catch(() => {});
    return next;
  }

  function ensureWhatsAppSessionPermissions() {
    const waSession = session.fromPartition('persist:whatsapp');
    waSession.setUserAgent(CHROME_UA);
    waSession.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(true);
    });
    waSession.setPermissionCheckHandler(() => true);
    return waSession;
  }

  function ensureWindow({ show = false } = {}) {
    if (waWin && !waWin.isDestroyed()) {
      if (show) {
        if (waWin.isMinimized()) waWin.restore();
        waWin.show();
        waWin.focus();
      }
      return waWin;
    }

    const waSession = ensureWhatsAppSessionPermissions();
    lastState = 'loading';

    waWin = new BrowserWindow({
      width: 1080,
      height: 760,
      show: Boolean(show),
      title: 'Tattoo — WhatsApp Web Conectado',
      icon: iconPath,
      autoHideMenuBar: true,
      webPreferences: {
        session: waSession,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    });

    waWin.webContents.setUserAgent(CHROME_UA);
    waWin.loadURL(WHATSAPP_URL, { userAgent: CHROME_UA });

    // Closing the window hides it in background so Tattoo keeps reading/sending messages!
    waWin.on('close', (e) => {
      if (!isQuitting) {
        e.preventDefault();
        waWin.hide();
      }
    });

    waWin.on('closed', () => {
      waWin = null;
      lastState = 'closed';
      activeRecording = null;
    });

    waWin.webContents.on('render-process-gone', () => {
      if (waWin && !waWin.isDestroyed()) {
        try { waWin.destroy(); } catch {}
      }
      waWin = null;
      lastState = 'closed';
      activeRecording = null;
    });

    startIncomingPoller();
    return waWin;
  }

  async function execInWa(fnSource, timeoutMs = 10000) {
    const win = ensureWindow({ show: false });
    if (win.webContents.isLoading()) {
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (!win || win.isDestroyed()) {
      return { ok: false, error: 'Janela do WhatsApp Web foi fechada durante a operação.' };
    }
    return await withTimeout(
      win.webContents.executeJavaScript(`(async () => { ${fnSource} })()`, true),
      timeoutMs,
      'execução no WhatsApp Web'
    );
  }

  async function detectLoginState() {
    if (!waWin || waWin.isDestroyed()) {
      lastState = 'closed';
      return { ok: true, state: 'closed', connected: false, windowVisible: false };
    }
    try {
      const state = await withTimeout(
        waWin.webContents.executeJavaScript(
          `(() => {
          const pane = document.querySelector('#pane-side');
          if (pane) return 'connected';
          const qr = document.querySelector('canvas[aria-label*="QR"], canvas[aria-label*="Scan"], div[data-ref]');
          if (qr) return 'qr_required';
          const text = (document.body?.innerText || '').toLowerCase();
          if (text.includes('qr') || text.includes('conectar') || text.includes('link with phone') || text.includes('dispositivos conectados')) {
            return 'qr_required';
          }
          return 'loading';
        })()`,
          true
        ),
        4000,
        'verificação de login do WhatsApp'
      );
      lastState = state;
      return {
        ok: true,
        state,
        connected: state === 'connected',
        windowVisible: waWin.isVisible()
      };
    } catch (err) {
      return {
        ok: false,
        state: lastState,
        connected: false,
        windowVisible: Boolean(waWin && !waWin.isDestroyed() && waWin.isVisible()),
        error: err?.message || String(err)
      };
    }
  }

  async function waitUntilConnected(timeoutMs = 3500) {
    if (lastState === 'qr_required' || lastState === 'closed') {
      const quick = await detectLoginState();
      if (!quick.connected) return quick;
    }
    ensureWindow({ show: false });
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const st = await detectLoginState();
      if (st.connected) return st;
      if (st.state === 'qr_required') return st;
      await new Promise((r) => setTimeout(r, 400));
    }
    return await detectLoginState();
  }

  async function openContactInWa({ contact = '', phone = '' }) {
    const cleanPhone = String(phone || '').replace(/\D+/g, '');
    const cleanContact = String(contact || '').trim();

    if (cleanPhone.length >= 8) {
      const fullPhone = cleanPhone.length <= 11 ? `55${cleanPhone}` : cleanPhone;
      const win = ensureWindow({ show: false });
      await win.loadURL(`https://web.whatsapp.com/send?phone=${encodeURIComponent(fullPhone)}`, {
        userAgent: CHROME_UA
      });
      // Wait up to 12s for message composer box to appear
      const start = Date.now();
      while (Date.now() - start < 12000) {
        const ready = await execInWa(`
          return Boolean(document.querySelector('footer [contenteditable="true"]'));
        `).catch(() => false);
        if (ready) {
          return { ok: true, chatTitle: cleanContact || fullPhone };
        }
        await new Promise((r) => setTimeout(r, 450));
      }
      return { ok: false, error: `Não consegui abrir a conversa do número ${fullPhone} no WhatsApp Web.` };
    }

    if (!cleanContact) {
      // Use currently open chat if there is one
      const current = await execInWa(`
        const header = document.querySelector('#main header span[dir="auto"], #main header [title]');
        const composer = document.querySelector('footer [contenteditable="true"]');
        if (!composer) return { ok: false };
        return { ok: true, chatTitle: (header?.textContent || header?.getAttribute('title') || 'conversa atual').trim() };
      `);
      if (current?.ok) return current;
      return { ok: false, error: 'Informe o nome do contato ou abra uma conversa no WhatsApp.' };
    }

    const res = await execInWa(`
      const query = ${JSON.stringify(cleanContact)};
      const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').trim();
      const qNorm = norm(query);
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

      // Check if the requested contact is ALREADY open in #main
      const openHeader = document.querySelector('#main header span[dir="auto"], #main header [title]');
      const openTitle = (openHeader?.textContent || openHeader?.getAttribute('title') || '').trim();
      if (openTitle && norm(openTitle).includes(qNorm) && document.querySelector('footer [contenteditable="true"]')) {
        return { ok: true, chatTitle: openTitle, alreadyOpen: true };
      }

      // First try finding directly in the visible chat list (#pane-side)
      const findInList = () => {
        const rows = Array.from(document.querySelectorAll('#pane-side [role="listitem"], #pane-side [role="row"], #pane-side div[tabindex="-1"]'));
        let best = null;
        let bestScore = 0;
        for (const row of rows) {
          const titleEl = row.querySelector('span[title], [data-testid="cell-frame-title"] span');
          const rawTitle = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
          if (!rawTitle) continue;
          const tNorm = norm(rawTitle);
          let score = 0;
          if (tNorm === qNorm) score = 100;
          else if (tNorm.startsWith(qNorm)) score = 80;
          else if (tNorm.includes(qNorm)) score = 60;
          if (score > bestScore) {
            bestScore = score;
            best = { row, title: rawTitle };
          }
        }
        return best;
      };

      let found = findInList();
      if (!found) {
        // Use WhatsApp Web search box
        const searchBox =
          document.querySelector('#side [contenteditable="true"][data-tab]') ||
          document.querySelector('div[role="textbox"][aria-label*="Pesquisar"], div[role="textbox"][aria-label*="Search"]') ||
          document.querySelector('#side div[contenteditable="true"]');
        if (!searchBox) {
          return { ok: false, error: 'Campo de busca do WhatsApp Web não encontrado.' };
        }
        searchBox.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        document.execCommand('insertText', false, query);
        searchBox.dispatchEvent(new InputEvent('input', { bubbles: true, data: query, inputType: 'insertText' }));
        await sleep(900);
        found = findInList();
        if (!found) {
          // Clear search box before returning
          searchBox.focus();
          document.execCommand('selectAll', false, null);
          document.execCommand('delete', false, null);
          return { ok: false, error: 'Não encontrei o contato "' + query + '" no WhatsApp Web.' };
        }
      }

      const clickTarget = found.row.querySelector('[role="gridcell"], [data-testid="cell-frame-container"]') || found.row;
      clickTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      clickTarget.click();
      await sleep(650);

      // Clear search box if it was used
      const clearBtn = document.querySelector('#side button[aria-label*="Cancelar"], #side button[aria-label*="Cancel"], #side span[data-icon="x-alt"]');
      if (clearBtn) {
        try { clearBtn.click(); } catch {}
      }

      const okComposer = Boolean(document.querySelector('footer [contenteditable="true"]'));
      if (!okComposer) {
        return { ok: false, error: 'Abri o contato "' + found.title + '", mas a caixa de mensagem não carregou.' };
      }
      return { ok: true, chatTitle: found.title };
    `);

    return res;
  }

  async function sendTextMessage({ contact = '', phone = '', message = '' }) {
    const cleanMsg = String(message || '').trim();
    if (!cleanMsg) return { ok: false, error: 'Informe o texto da mensagem para enviar.' };

    const st = await waitUntilConnected(3500);
    if (!st.connected) {
      return {
        ok: false,
        needsQr: true,
        state: st.state,
        error: 'O WhatsApp integrado ainda não está conectado.'
      };
    }

    const opened = await openContactInWa({ contact, phone });
    if (!opened?.ok) return opened;

    const sent = await execInWa(`
      const msg = ${JSON.stringify(cleanMsg)};
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const composer =
        document.querySelector('#main footer [contenteditable="true"][role="textbox"]') ||
        document.querySelector('footer [contenteditable="true"]');
      if (!composer) return { ok: false, error: 'Campo de digitação do WhatsApp não encontrado.' };

      composer.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      const lines = msg.split(/\\r?\\n/);
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]) {
          document.execCommand('insertText', false, lines[i]);
        }
        if (i < lines.length - 1) {
          composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', shiftKey: true, bubbles: true }));
        }
      }
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: msg, inputType: 'insertText' }));
      await sleep(250);

      const sendBtn =
        document.querySelector('#main footer button[aria-label*="Enviar"], #main footer button[aria-label*="Send"]') ||
        document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest('button');

      if (sendBtn) {
        sendBtn.click();
        await sleep(300);
        return { ok: true, sentVia: 'button' };
      }

      composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      await sleep(300);
      return { ok: true, sentVia: 'enter' };
    `);

    if (!sent?.ok) return sent;
    return {
      ok: true,
      status: 'WHATSAPP_ENVIADO',
      contact: opened.chatTitle,
      message: `Pronto! Enviei a mensagem no WhatsApp para ${opened.chatTitle}: "${cleanMsg}".`
    };
  }

  async function sendAudioMessage({ contact = '', phone = '', durationSeconds = 7 }) {
    const dur = Math.max(3, Math.min(35, Math.round(Number(durationSeconds) || 7)));
    const st = await waitUntilConnected(3500);
    if (!st.connected) {
      return {
        ok: false,
        needsQr: true,
        state: st.state,
        error: 'O WhatsApp integrado ainda não está conectado.'
      };
    }

    const opened = await openContactInWa({ contact, phone });
    if (!opened?.ok) return opened;

    // Clear composer first so the microphone (PTT) button is visible instead of the text Send button
    const started = await execInWa(`
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const composer = document.querySelector('#main footer [contenteditable="true"]');
      if (composer && composer.textContent.trim()) {
        composer.focus();
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        await sleep(200);
      }

      const micBtn =
        document.querySelector('#main footer button[aria-label*="Mensagem de voz"], #main footer button[aria-label*="Voice message"], #main footer button[aria-label*="gravar"], #main footer button[aria-label*="Record"]') ||
        document.querySelector('#main footer span[data-icon="ptt"], #main footer span[data-icon="mic-outlined"]')?.closest('button');

      if (!micBtn) {
        return { ok: false, error: 'Botão de gravação de áudio do WhatsApp Web não encontrado na conversa.' };
      }
      micBtn.click();
      await sleep(450);

      const sendAudioBtn =
        document.querySelector('#main footer button[aria-label*="Enviar"], #main footer button[aria-label*="Send"]') ||
        document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest('button');

      if (!sendAudioBtn) {
        return { ok: false, error: 'Não consegui iniciar a gravação de áudio no WhatsApp Web (verifique se o microfone está liberado).' };
      }
      return { ok: true, recording: true };
    `);

    if (!started?.ok) return started;

    // Wait the requested duration while user speaks into the microphone, then click Send automatically!
    activeRecording = { contact: opened.chatTitle, startedAt: Date.now(), durationSeconds: dur };
    await new Promise((r) => setTimeout(r, dur * 1000));
    activeRecording = null;

    const finished = await execInWa(`
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const sendAudioBtn =
        document.querySelector('#main footer button[aria-label*="Enviar"], #main footer button[aria-label*="Send"]') ||
        document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest('button');
      if (!sendAudioBtn) {
        return { ok: false, error: 'A gravação de áudio foi interrompida antes do envio.' };
      }
      sendAudioBtn.click();
      await sleep(350);
      return { ok: true };
    `);

    if (!finished?.ok) return finished;
    return {
      ok: true,
      status: 'WHATSAPP_AUDIO_ENVIADO',
      contact: opened.chatTitle,
      durationSeconds: dur,
      message: `Pronto! Gravei ${dur} segundos de áudio e enviei no WhatsApp para ${opened.chatTitle}.`
    };
  }

  async function readChatMessages({ contact = '', phone = '', count = 6 }) {
    const limit = Math.max(1, Math.min(20, Math.round(Number(count) || 6)));
    const st = await waitUntilConnected(3500);
    if (!st.connected) {
      return {
        ok: false,
        needsQr: true,
        state: st.state,
        error: 'O WhatsApp integrado ainda não está conectado.'
      };
    }

    const opened = await openContactInWa({ contact, phone });
    if (!opened?.ok) return opened;

    const data = await execInWa(`
      const limit = ${limit};
      const nodes = Array.from(document.querySelectorAll('#main div.message-in, #main div.message-out'));
      const slice = nodes.slice(-limit);
      const msgs = slice.map((el) => {
        const direction = el.classList.contains('message-out') ? 'enviada' : 'recebida';
        const prePlain = el.querySelector('[data-pre-plain-text]')?.getAttribute('data-pre-plain-text') || '';
        const textParts = Array.from(el.querySelectorAll('span.selectable-text span, span.selectable-text'))
          .map((s) => (s.innerText || s.textContent || '').trim())
          .filter(Boolean);
        let text = textParts.length > 0 ? textParts[0] : '';
        if (!text) {
          if (el.querySelector('span[data-icon="audio-play"], span[data-icon="ptt"], audio')) {
            text = '[Mensagem de áudio]';
          } else if (el.querySelector('img[src^="blob:"], img[src^="data:"]')) {
            text = '[Imagem/Figurinha]';
          } else if (el.querySelector('video')) {
            text = '[Vídeo]';
          } else {
            text = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 180) || '[Mídia]';
          }
        }
        return {
          direction,
          meta: prePlain.trim(),
          text: text.slice(0, 400)
        };
      });
      return { ok: true, count: msgs.length, messages: msgs };
    `);

    if (!data?.ok) return data;
    return {
      ok: true,
      contact: opened.chatTitle,
      count: data.count,
      messages: data.messages,
      message:
        data.count > 0
          ? `Li as últimas ${data.count} mensagens da conversa com ${opened.chatTitle}.`
          : `Não encontrei mensagens visíveis na conversa com ${opened.chatTitle}.`
    };
  }

  async function listChats({ unreadOnly = false, limit = 12 } = {}) {
    const max = Math.max(1, Math.min(30, Math.round(Number(limit) || 12)));
    const st = await waitUntilConnected(3500);
    if (!st.connected) {
      return {
        ok: false,
        needsQr: true,
        state: st.state,
        error: 'WhatsApp integrado ainda não está conectado.'
      };
    }

    const res = await execInWa(`
      const unreadOnly = ${Boolean(unreadOnly)};
      const max = ${max};
      const rows = Array.from(document.querySelectorAll('#pane-side [role="listitem"], #pane-side [role="row"]'));
      const chats = [];
      const seen = new Set();

      for (const row of rows) {
        const titleEl = row.querySelector('span[title], [data-testid="cell-frame-title"] span');
        const contact = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
        if (!contact || seen.has(contact)) continue;
        seen.add(contact);

        const badge = row.querySelector('span[aria-label*="não lida"], span[aria-label*="unread"], [data-testid="icon-unread-count"]');
        const badgeText = (badge?.textContent || '').trim();
        const badgeLabel = (badge?.getAttribute('aria-label') || '').trim();
        const unreadCount = badge ? (parseInt(badgeText || badgeLabel.match(/\\d+/)?.[0] || '1', 10) || 1) : 0;

        if (unreadOnly && unreadCount === 0) continue;

        const allSpans = Array.from(row.querySelectorAll('span[dir="ltr"], span[dir="auto"], span[title]'))
          .map((s) => (s.getAttribute('title') || s.textContent || '').trim())
          .filter((t) => t && t !== contact && !/^\\d{1,2}:\\d{2}$/.test(t));
        const preview = (allSpans[allSpans.length - 1] || '').slice(0, 180);

        const timeEl = row.querySelector('[data-testid="cell-frame-primary-detail"], div[class*="time"]');
        const time = (timeEl?.textContent || '').trim().slice(0, 20);

        chats.push({ contact, unreadCount, preview, time });
        if (chats.length >= max) break;
      }
      return { ok: true, count: chats.length, chats };
    `);

    return res;
  }

  async function notifyServerIncoming(item) {
    try {
      await fetch(`http://127.0.0.1:${serverPort}/api/whatsapp/incoming`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item),
        signal: AbortSignal.timeout(4000)
      });
    } catch {
      // ignore transient server error
    }
  }

  function startIncomingPoller() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      if (isQuitting || pollInFlight || activeActionCount > 0 || activeRecording || !waWin || waWin.isDestroyed()) return;
      pollInFlight = true;
      try {
        const st = await detectLoginState();
        if (!st.connected) return;

        const res = await listChats({ unreadOnly: true, limit: 10 });
        if (!res?.ok || !Array.isArray(res.chats)) return;

        if (!unreadInitialized) {
          unreadInitialized = true;
          for (const c of res.chats) {
            seenUnreadKeys.set(c.contact, `${c.unreadCount}|${c.preview}|${c.time}`);
          }
          return;
        }

        const currentContacts = new Set();
        for (const c of res.chats) {
          currentContacts.add(c.contact);
          const sig = `${c.unreadCount}|${c.preview}|${c.time}`;
          if (seenUnreadKeys.get(c.contact) !== sig) {
            seenUnreadKeys.set(c.contact, sig);
            await notifyServerIncoming({
              contact: c.contact,
              unreadCount: c.unreadCount,
              preview: c.preview,
              time: c.time
            });
          }
        }
        // Clean up chats that were read
        for (const key of Array.from(seenUnreadKeys.keys())) {
          if (!currentContacts.has(key)) {
            seenUnreadKeys.delete(key);
          }
        }
      } catch {
        // ignore transient poll error
      } finally {
        pollInFlight = false;
      }
    }, 6000);
  }

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf8');
          resolve(raw ? JSON.parse(raw) : {});
        } catch {
          resolve({});
        }
      });
      req.on('error', () => resolve({}));
    });
  }

  function startControlServer() {
    if (controlServer) return;
    controlServer = http.createServer(async (req, res) => {
      const send = (status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(data));
      };

      try {
        const urlObj = new URL(req.url || '/', `http://127.0.0.1:${controlPort}`);
        const p = urlObj.pathname;
        const body = req.method === 'POST' ? await readBody(req) : {};

        if (p === '/status') {
          const st = await detectLoginState();
          return send(200, { ...st, recording: activeRecording });
        }
        if (p === '/open') {
          ensureWindow({ show: body.show !== false });
          const st = await detectLoginState();
          return send(200, { ok: true, ...st, message: 'Janela do WhatsApp aberta!' });
        }
        if (p === '/hide') {
          if (waWin && !waWin.isDestroyed()) waWin.hide();
          return send(200, { ok: true });
        }
        if (p === '/send-text') {
          const r = await runExclusive(() => sendTextMessage(body));
          return send(200, r);
        }
        if (p === '/send-audio') {
          const r = await runExclusive(() => sendAudioMessage(body));
          return send(200, r);
        }
        if (p === '/open-chat') {
          const r = await runExclusive(async () => {
            const st = await waitUntilConnected(3500);
            if (!st.connected) {
              return { ok: false, needsQr: true, state: st.state, error: 'O WhatsApp integrado ainda não está conectado.' };
            }
            return await openContactInWa(body);
          });
          return send(200, r);
        }
        if (p === '/read-chat') {
          const r = await runExclusive(() => readChatMessages(body));
          return send(200, r);
        }
        if (p === '/list-chats') {
          const r = await runExclusive(() => listChats(body));
          return send(200, r);
        }
        return send(404, { ok: false, error: 'Rota WhatsApp não encontrada.' });
      } catch (err) {
        return send(500, { ok: false, error: err?.message || 'Erro interno no controlador WhatsApp.' });
      }
    });

    controlServer.on('error', (err) => {
      console.error('[WhatsAppController] Erro no servidor de controle:', err?.message || err);
    });

    controlServer.listen(controlPort, '127.0.0.1');
  }

  function init({ autoWarm = true } = {}) {
    startControlServer();
    if (autoWarm) {
      // Warm hidden WhatsApp Web session shortly after boot so previously scanned sessions auto-connect silently
      setTimeout(() => {
        if (!isQuitting) ensureWindow({ show: false });
      }, 3500);
    }
  }

  function showWindow() {
    ensureWindow({ show: true });
  }

  function shutdown() {
    isQuitting = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (controlServer) {
      try { controlServer.close(); } catch {}
      controlServer = null;
    }
    if (waWin && !waWin.isDestroyed()) {
      try { waWin.destroy(); } catch {}
      waWin = null;
    }
  }

  return {
    init,
    showWindow,
    detectLoginState,
    shutdown
  };
}

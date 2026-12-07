import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

const CDP_PORTS = [9222, 9229];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function findBrowserExecutable() {
  const local = process.env.LOCALAPPDATA || '';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pfx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

  const candidates = [
    { name: 'Google Chrome', exe: path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), proc: 'chrome' },
    { name: 'Google Chrome', exe: path.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'), proc: 'chrome' },
    { name: 'Google Chrome', exe: path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'), proc: 'chrome' },
    { name: 'Vivaldi', exe: path.join(local, 'Vivaldi', 'Application', 'vivaldi.exe'), proc: 'vivaldi' },
    { name: 'Vivaldi', exe: path.join(pf, 'Vivaldi', 'Application', 'vivaldi.exe'), proc: 'vivaldi' },
    { name: 'Edge', exe: path.join(pfx86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), proc: 'msedge' }
  ];
  for (const c of candidates) {
    if (c.exe && fs.existsSync(c.exe)) return c;
  }
  return null;
}

export function createCdpBrowserController({ dataDir = '' } = {}) {
  let lastPort = 9222;
  const cdpProfileDir = path.join(
    dataDir || process.env.LOCALAPPDATA || process.cwd(),
    'chrome-cdp-profile'
  );

  async function probePort(port, timeoutMs = 900) {
    try {
      const [verRes, listRes] = await Promise.all([
        fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) }),
        fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(timeoutMs) })
      ]);
      if (!verRes.ok || !listRes.ok) return null;
      const version = await verRes.json();
      const rawTabs = await listRes.json();
      const tabs = (Array.isArray(rawTabs) ? rawTabs : []).filter(
        (t) => t && t.type === 'page' && t.webSocketDebuggerUrl && !String(t.url || '').startsWith('devtools://')
      );
      lastPort = port;
      return { port, version, tabs };
    } catch {
      return null;
    }
  }

  async function discover() {
    const first = await probePort(lastPort);
    if (first) return first;
    for (const p of CDP_PORTS) {
      if (p === lastPort) continue;
      const hit = await probePort(p);
      if (hit) return hit;
    }
    return null;
  }

  async function getStatus() {
    const info = await discover();
    if (!info) {
      const browser = findBrowserExecutable();
      return {
        ok: true,
        connected: false,
        port: null,
        browser: browser?.name || null,
        tabCount: 0,
        whatsappTabFound: false,
        tabs: [],
        message: 'Modo CDP do Google Chrome está desligado. Use "Ativar Chrome CDP" no painel ou peça por voz para abrir o Chrome conectado em modo CDP (com sessão persistente do WhatsApp Web).'
      };
    }
    const waTab = info.tabs.find((t) => String(t.url || '').includes('web.whatsapp.com'));
    return {
      ok: true,
      connected: true,
      port: info.port,
      browser: info.version?.Browser || 'Chromium',
      tabCount: info.tabs.length,
      whatsappTabFound: Boolean(waTab),
      tabs: info.tabs.slice(0, 20).map((t) => ({ id: t.id, title: t.title, url: t.url })),
      message: `CDP conectado em ${info.version?.Browser || 'navegador'} (porta ${info.port}) com ${info.tabs.length} abas abertas${waTab ? ' (WhatsApp Web detectado!)' : ''}.`
    };
  }

  async function launchBrowserWithCdp({ restart = false, openUrl = '' } = {}) {
    const existing = await discover();
    if (existing && !restart) {
      if (openUrl) await openUrlInTab(openUrl);
      return await getStatus();
    }

    const browser = findBrowserExecutable();
    if (!browser) {
      return { ok: false, error: 'Não encontrei Google Chrome, Vivaldi ou Edge instalados neste PC.' };
    }

    try {
      fs.mkdirSync(cdpProfileDir, { recursive: true });
    } catch {}

    // Chrome 136+ (including Chrome 158) IGNORES --remote-debugging-port on the default profile!
    // Using a dedicated persistent --user-data-dir enables CDP reliably WITHOUT closing the user's main Chrome!
    const targetUrl = openUrl || 'https://web.whatsapp.com';
    const args = [
      '--remote-debugging-port=9222',
      `--user-data-dir=${cdpProfileDir}`,
      '--use-fake-ui-for-media-stream',
      '--no-first-run',
      '--no-default-browser-check',
      targetUrl
    ];

    try {
      const cleanEnv = { ...process.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;
      const child = spawn(browser.exe, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: cleanEnv
      });
      child.unref();
    } catch (err) {
      return { ok: false, error: `Falha ao iniciar ${browser.name} com CDP: ${err?.message || err}` };
    }

    for (let i = 0; i < 12; i++) {
      await sleep(450);
      const hit = await discover();
      if (hit) {
        return {
          ok: true,
          connected: true,
          port: hit.port,
          browser: hit.version?.Browser || browser.name,
          tabCount: hit.tabs.length,
          message: `Pronto! ${browser.name} conectado em modo CDP (porta ${hit.port}) com ${hit.tabs.length} abas!`
        };
      }
    }

    return {
      ok: false,
      needsRestart: true,
      error: `${browser.name} já estava aberto sem a flag CDP. Feche o ${browser.name} ou peça "reiniciar ${browser.name} em modo CDP" para ativar o controle direto de abas.`
    };
  }

  function cdpCallOnTab(wsUrl, method, params = {}, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { socket?.close(); } catch {}
          reject(new Error(`Timeout CDP (${Math.round(timeoutMs / 1000)}s) em ${method}`));
        }
      }, timeoutMs);

      try {
        socket = new WebSocket(wsUrl);
      } catch (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }

      socket.onopen = () => {
        socket.send(JSON.stringify({ id: 1, method, params }));
      };
      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || ''));
          if (msg.id === 1 && !settled) {
            settled = true;
            clearTimeout(timer);
            try { socket.close(); } catch {}
            if (msg.error) reject(new Error(msg.error.message || 'Erro CDP'));
            else resolve(msg.result);
          }
        } catch {}
      };
      socket.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('Falha de conexão WebSocket CDP'));
        }
      };
      socket.onclose = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('WebSocket CDP fechado inesperadamente'));
        }
      };
    });
  }

  async function evalInTab(tab, fnBody, timeoutMs = 10000) {
    const res = await cdpCallOnTab(
      tab.webSocketDebuggerUrl,
      'Runtime.evaluate',
      {
        expression: `(async () => { ${fnBody} })()`,
        awaitPromise: true,
        returnByValue: true
      },
      timeoutMs
    );
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || res.exceptionDetails.exception?.description || 'Erro JS na aba');
    }
    return res?.result?.value;
  }

  async function activateTab(tab) {
    try {
      await fetch(`http://127.0.0.1:${lastPort}/json/activate/${encodeURIComponent(tab.id)}`, {
        signal: AbortSignal.timeout(2500)
      });
    } catch {}
    if (tab?.webSocketDebuggerUrl) {
      try {
        await cdpCallOnTab(tab.webSocketDebuggerUrl, 'Page.bringToFront', {}, 2500);
      } catch {}
    }
  }

  async function openUrlInTab(url) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const cleanUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    const host = (() => {
      try { return new URL(cleanUrl).hostname; } catch { return cleanUrl; }
    })();
    const existing = info.tabs.find((t) => String(t.url || '').includes(host));
    if (existing && cleanUrl.replace(/\/$/, '') === String(existing.url || '').replace(/\/$/, '')) {
      await activateTab(existing);
      return { ok: true, tab: existing, reused: true, message: `Aba "${existing.title}" já estava aberta e foi ativada.` };
    }
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/json/new?${encodeURIComponent(cleanUrl)}`, {
        method: 'PUT',
        signal: AbortSignal.timeout(4000)
      });
      if (res.ok) {
        const tab = await res.json();
        return { ok: true, tab, message: `Abri ${cleanUrl} em uma nova aba via CDP.` };
      }
    } catch {}
    return { ok: false, error: `Não consegui abrir ${cleanUrl} via CDP.` };
  }

  async function findTab(query = '') {
    const info = await discover();
    if (!info) return null;
    const q = normalizeText(query);
    if (!q) return info.tabs[0] || null;
    const tokens = q.split(/\s+/).filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const t of info.tabs) {
      const title = normalizeText(t.title);
      const url = normalizeText(t.url);
      let score = 0;
      if (title === q || url === q) score += 120;
      else if (title.includes(q)) score += 80;
      else if (url.includes(q)) score += 65;
      else if (tokens.length > 0 && tokens.every((tk) => title.includes(tk) || url.includes(tk))) score += 50;
      else {
        for (const tk of tokens) {
          if (tk.length >= 2 && (title.includes(tk) || url.includes(tk))) score += 15;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return bestScore > 0 ? best : null;
  }

  async function switchTab({ query = '', index = null, direction = '' } = {}) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    if (!info.tabs.length) return { ok: false, error: 'Nenhuma aba aberta encontrada no navegador CDP.' };

    let target = null;
    if (query && String(query).trim()) {
      target = await findTab(query);
      if (!target) {
        return {
          ok: false,
          notFound: true,
          tabs: info.tabs.map((t, i) => ({ index: i + 1, title: t.title, url: t.url })),
          error: `Não encontrei nenhuma aba aberta com "${query}" no navegador CDP.`
        };
      }
    } else if (Number.isFinite(Number(index)) && Number(index) >= 1) {
      const idx = Math.min(info.tabs.length - 1, Math.max(0, Math.round(Number(index)) - 1));
      target = info.tabs[idx];
    } else if (direction === 'next') {
      target = info.tabs.length > 1 ? info.tabs[1] : info.tabs[0];
    } else if (direction === 'prev') {
      target = info.tabs[info.tabs.length - 1];
    } else {
      target = info.tabs[0];
    }

    await activateTab(target);
    return {
      ok: true,
      via: 'cdp',
      tab: { id: target.id, title: target.title, url: target.url },
      message: `Pulei para a aba "${target.title || target.url}".`
    };
  }

  async function closeTab({ query = '', index = null } = {}) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    if (!info.tabs.length) return { ok: false, error: 'Nenhuma aba aberta encontrada no navegador CDP.' };

    let target = null;
    if (query && String(query).trim()) {
      target = await findTab(query);
      if (!target) {
        return { ok: false, notFound: true, error: `Não encontrei nenhuma aba com "${query}" para fechar.` };
      }
    } else if (Number.isFinite(Number(index)) && Number(index) >= 1) {
      const idx = Math.min(info.tabs.length - 1, Math.max(0, Math.round(Number(index)) - 1));
      target = info.tabs[idx];
    } else {
      target = info.tabs[0];
    }

    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/json/close/${encodeURIComponent(target.id)}`, {
        signal: AbortSignal.timeout(3500)
      });
      if (res.ok) {
        return {
          ok: true,
          via: 'cdp',
          closedTab: { id: target.id, title: target.title, url: target.url },
          remainingTabs: Math.max(0, info.tabs.length - 1),
          message: `Pronto! Fechei a aba "${target.title || target.url}".`
        };
      }
    } catch {}
    return { ok: false, error: `Não consegui fechar a aba "${target.title || target.url}" via CDP.` };
  }

  async function newTab(url = '') {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const cleanUrl = url ? (/^https?:\/\//i.test(url) ? url : `https://${url}`) : 'about:blank';
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/json/new?${encodeURIComponent(cleanUrl)}`, {
        method: 'PUT',
        signal: AbortSignal.timeout(4000)
      });
      if (res.ok) {
        const tab = await res.json();
        await activateTab(tab);
        return {
          ok: true,
          via: 'cdp',
          tab,
          message: url ? `Abri ${cleanUrl} em uma nova aba.` : 'Abri uma nova aba no navegador.'
        };
      }
    } catch {}
    return { ok: false, error: 'Não consegui abrir uma nova aba via CDP.' };
  }

  async function navigateTab({ action = 'refresh', query = '' } = {}) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const tab = query ? await findTab(query) : info.tabs[0];
    if (!tab) return { ok: false, error: 'Nenhuma aba encontrada.' };
    const act = normalizeText(action);
    const expr =
      act === 'back'
        ? 'history.back(); return true;'
        : act === 'forward'
          ? 'history.forward(); return true;'
          : 'location.reload(); return true;';
    await evalInTab(tab, expr, 5000);
    const msgMap = { back: 'Voltei para a página anterior.', forward: 'Avancei para a próxima página.', refresh: 'Recarreguei a página.' };
    return { ok: true, via: 'cdp', title: tab.title, message: msgMap[act] || 'Navegação executada.' };
  }

  async function readTabText(query = '', maxChars = 4500) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Modo CDP não conectado.' };
    const tab = query ? await findTab(query) : info.tabs[0];
    if (!tab) return { ok: false, error: `Não encontrei nenhuma aba aberta correspondente a "${query}".` };
    const data = await evalInTab(
      tab,
      `return {
        title: document.title,
        url: location.href,
        text: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, ${maxChars})
      };`
    );
    return {
      ok: true,
      via: 'cdp',
      title: data?.title || tab.title,
      url: data?.url || tab.url,
      text: data?.text || '',
      message: `Li a aba "${data?.title || tab.title}" direto pelo navegador.`
    };
  }

  // --- Browser Use Style DOM Element Indexing (Set-of-Marks — 0 MB idle overhead!) ---
  async function indexElements(query = '', { maxElements = 70, showBadges = false } = {}) {
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const tab = (query ? await findTab(query) : info.tabs[0]) || info.tabs[0];
    if (!tab) return { ok: false, error: 'Nenhuma aba encontrada para indexar.' };
    const limit = Math.max(10, Math.min(120, Number(maxElements) || 70));
    const data = await evalInTab(
      tab,
      `const limit = ${limit};
       const showBadges = ${Boolean(showBadges)};
       document.querySelectorAll('[data-tattoo-idx]').forEach((n) => n.removeAttribute('data-tattoo-idx'));
       document.querySelectorAll('.tattoo-dom-badge').forEach((n) => n.remove());
       const selector = 'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="textbox"], [role="searchbox"], [contenteditable="true"], summary';
       const nodes = Array.from(document.querySelectorAll(selector));
       const vh = window.innerHeight || 900;
       const vw = window.innerWidth || 1400;
       const out = [];
       let idx = 0;
       for (const el of nodes) {
         if (out.length >= limit) break;
         const style = window.getComputedStyle(el);
         if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
         const rect = el.getBoundingClientRect();
         if (rect.width < 6 || rect.height < 6) continue;
         if (rect.bottom < -80 || rect.top > vh + 240 || rect.right < 0 || rect.left > vw + 100) continue;
         if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
         const tag = el.tagName.toLowerCase();
         const role = el.getAttribute('role') || '';
         const type = el.getAttribute('type') || '';
         const placeholder = (el.getAttribute('placeholder') || '').trim();
         const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
         const rawTxt = (el.innerText || el.textContent || el.value || '').replace(/\\s+/g, ' ').trim();
         const label = (rawTxt || aria || placeholder || (tag === 'a' ? el.getAttribute('href') : '') || '').slice(0, 90);
         if (!label && !['input', 'textarea', 'select'].includes(tag)) continue;
         idx++;
         el.setAttribute('data-tattoo-idx', String(idx));
         if (showBadges) {
           const b = document.createElement('div');
           b.className = 'tattoo-dom-badge';
           b.textContent = String(idx);
           b.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#7c3aed;color:#fff;font:700 10px/1 monospace;padding:2px 4px;border-radius:4px;box-shadow:0 1px 4px rgba(0,0,0,.5);';
           b.style.left = Math.max(0, Math.round(rect.left)) + 'px';
           b.style.top = Math.max(0, Math.round(rect.top)) + 'px';
           document.body.appendChild(b);
         }
         out.push({
           idx,
           tag,
           role: role || undefined,
           type: type || undefined,
           label,
           placeholder: placeholder ? placeholder.slice(0, 60) : undefined,
           href: tag === 'a' ? String(el.getAttribute('href') || '').slice(0, 110) : undefined,
           x: Math.round(rect.left + rect.width / 2),
           y: Math.round(rect.top + rect.height / 2)
         });
       }
       const promptList = out.map((e) => {
         const meta = [e.tag, e.type ? 'type=' + e.type : '', e.role ? 'role=' + e.role : ''].filter(Boolean).join(' ');
         const ph = e.placeholder && e.placeholder !== e.label ? ' placeholder="' + e.placeholder + '"' : '';
         return '[' + e.idx + '] <' + meta + '> "' + e.label + '"' + ph;
       }).join('\\n');
       return { title: document.title, url: location.href, count: out.length, elements: out, promptList };`,
      10000
    );
    return {
      ok: true,
      via: 'cdp-browser-use',
      title: data?.title || tab.title,
      url: data?.url || tab.url,
      count: data?.count || 0,
      elements: data?.elements || [],
      promptList: data?.promptList || '',
      message: `Indexei ${data?.count || 0} elementos interativos na aba "${data?.title || tab.title}". Use click_index ou type_index com o número [idx].`
    };
  }

  async function clickElementByIndex({ query = '', index } = {}) {
    const idxNum = Math.round(Number(index));
    if (!Number.isFinite(idxNum) || idxNum < 1) {
      return { ok: false, error: 'Informe um índice numérico válido (>= 1) obtido via index_elements.' };
    }
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const tab = (query ? await findTab(query) : info.tabs[0]) || info.tabs[0];
    if (!tab) return { ok: false, error: 'Nenhuma aba encontrada.' };
    await activateTab(tab);
    const res = await evalInTab(
      tab,
      `const el = document.querySelector('[data-tattoo-idx="${idxNum}"]');
       document.querySelectorAll('.tattoo-dom-badge').forEach((n) => n.remove());
       if (!el) return { ok: false, error: 'Elemento [${idxNum}] não encontrado (talvez a página mudou; chame index_elements novamente).' };
       el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
       try { el.focus({ preventScroll: true }); } catch {}
       const rect = el.getBoundingClientRect();
       const cx = rect.left + rect.width / 2;
       const cy = rect.top + rect.height / 2;
       for (const evType of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
         el.dispatchEvent(new MouseEvent(evType, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window }));
       }
       el.click();
       const label = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 80);
       return { ok: true, index: ${idxNum}, tag: el.tagName.toLowerCase(), label };`,
      8000
    );
    if (!res?.ok) return res || { ok: false, error: `Falha ao clicar no elemento [${idxNum}].` };
    return {
      ...res,
      via: 'cdp-browser-use',
      message: `Cliquei no elemento [${idxNum}] (${res.label || res.tag}) direto pelo DOM!`
    };
  }

  async function typeElementByIndex({ query = '', index, text = '', pressEnter = false, clearFirst = true } = {}) {
    const idxNum = Math.round(Number(index));
    if (!Number.isFinite(idxNum) || idxNum < 1) {
      return { ok: false, error: 'Informe um índice numérico válido (>= 1) obtido via index_elements.' };
    }
    const info = await discover();
    if (!info) return { ok: false, unavailable: true, error: 'Navegador CDP não está conectado.' };
    const tab = (query ? await findTab(query) : info.tabs[0]) || info.tabs[0];
    if (!tab) return { ok: false, error: 'Nenhuma aba encontrada.' };
    await activateTab(tab);
    const res = await evalInTab(
      tab,
      `const el = document.querySelector('[data-tattoo-idx="${idxNum}"]');
       const val = ${JSON.stringify(String(text || ''))};
       const clearFirst = ${Boolean(clearFirst)};
       const pressEnter = ${Boolean(pressEnter)};
       document.querySelectorAll('.tattoo-dom-badge').forEach((n) => n.remove());
       if (!el) return { ok: false, error: 'Campo [${idxNum}] não encontrado (chame index_elements novamente).' };
       el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
       el.focus();
       if (el.isContentEditable) {
         if (clearFirst) {
           document.execCommand('selectAll', false, null);
           document.execCommand('delete', false, null);
         }
         document.execCommand('insertText', false, val);
         el.dispatchEvent(new InputEvent('input', { bubbles: true, data: val, inputType: 'insertText' }));
       } else {
         const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
         const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
         const nextVal = clearFirst ? val : (String(el.value || '') + val);
         if (setter) setter.call(el, nextVal);
         else el.value = nextVal;
         el.dispatchEvent(new Event('input', { bubbles: true }));
         el.dispatchEvent(new Event('change', { bubbles: true }));
       }
       if (pressEnter) {
         el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
         el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
         el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
         const form = el.closest('form');
         if (form) {
           try { form.requestSubmit ? form.requestSubmit() : form.submit(); } catch {}
         }
       }
       return { ok: true, index: ${idxNum}, tag: el.tagName.toLowerCase(), typed: val, pressEnter };`,
      8000
    );
    if (!res?.ok) return res || { ok: false, error: `Falha ao digitar no elemento [${idxNum}].` };
    return {
      ...res,
      via: 'cdp-browser-use',
      message: `Digitei "${text}" no campo [${idxNum}]${pressEnter ? ' e apertei Enter' : ''}!`
    };
  }

  // --- Direct Zero-Mouse WhatsApp Web Automation over CDP ---
  async function findWhatsAppTab() {
    const info = await discover();
    if (!info) return null;
    return info.tabs.find((t) => String(t.url || '').includes('web.whatsapp.com')) || null;
  }

  async function waOpenContact(tab, contact = '') {
    const cleanContact = String(contact || '').trim();
    if (!cleanContact) {
      return await evalInTab(
        tab,
        `const h = document.querySelector('#main header span[dir="auto"], #main header [title]');
         const c = document.querySelector('footer [contenteditable="true"]');
         return c ? { ok: true, chatTitle: (h?.textContent || h?.getAttribute('title') || 'conversa atual').trim() } : { ok: false, error: 'Nenhuma conversa aberta no WhatsApp Web.' };`
      );
    }

    return await evalInTab(
      tab,
      `const query = ${JSON.stringify(cleanContact)};
       const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').trim();
       const qNorm = norm(query);
       const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
       if (!document.querySelector('#pane-side')) return { ok: false, needsQr: true, error: 'WhatsApp Web na aba ainda não está logado.' };

       const openHeader = document.querySelector('#main header span[dir="auto"], #main header [title]');
       const openTitle = (openHeader?.textContent || openHeader?.getAttribute('title') || '').trim();
       if (openTitle && norm(openTitle).includes(qNorm) && document.querySelector('footer [contenteditable="true"]')) {
         return { ok: true, chatTitle: openTitle, alreadyOpen: true };
       }

       const findInList = () => {
         const rows = Array.from(document.querySelectorAll('#pane-side [role="listitem"], #pane-side [role="row"], #pane-side div[tabindex="-1"]'));
         let best = null, bestScore = 0;
         const qTokens = qNorm.split(/\\s+/).filter(Boolean);
         for (const row of rows) {
           const titleEl = row.querySelector('span[title], [data-testid="cell-frame-title"] span');
           const rawTitle = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
           if (!rawTitle) continue;
           const tNorm = norm(rawTitle);
           let score = 0;
           if (tNorm === qNorm) score = 100;
           else if (tNorm.startsWith(qNorm)) score = 85;
           else if (tNorm.includes(qNorm)) score = 70;
           else if (qTokens.length > 1 && qTokens.every((tk) => tNorm.includes(tk))) score = 65;
           if (score > bestScore) { bestScore = score; best = { row, titleEl, title: rawTitle }; }
         }
         return best;
       };

       const setSearchInput = (el, value) => {
         el.focus();
         if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
           const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
           const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
           if (setter) setter.call(el, value);
           else el.value = value;
           el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: value ? 'insertText' : 'deleteContentBackward' }));
           el.dispatchEvent(new Event('change', { bubbles: true }));
         } else {
           document.execCommand('selectAll', false, null);
           document.execCommand('delete', false, null);
           if (value) document.execCommand('insertText', false, value);
         }
       };

       let found = findInList();
       if (!found) {
         const searchBox =
           document.querySelector('#side input[role="textbox"], #side input[data-tab], #side input[aria-label*="Pesquisar"], #side input[aria-label*="Search"]') ||
           document.querySelector('#side [contenteditable="true"][data-tab]') ||
           document.querySelector('div[role="textbox"][aria-label*="Pesquisar"], div[role="textbox"][aria-label*="Search"]') ||
           document.querySelector('#side [role="textbox"], #side div[contenteditable="true"]');
         if (!searchBox) return { ok: false, error: 'Campo de busca do WhatsApp Web não encontrado.' };
         setSearchInput(searchBox, '');
         await sleep(150);
         setSearchInput(searchBox, query);
         await sleep(950);
         found = findInList();
         if (!found) {
           // Wait a bit longer in case WhatsApp is still filtering large chat lists
           await sleep(600);
           found = findInList();
         }
         if (!found) {
           setSearchInput(searchBox, '');
           return { ok: false, notFound: true, error: 'Contato "' + query + '" não encontrado no WhatsApp Web.' };
         }
       }

       // Dispatch mousedown on the inner titleEl (depth 0) so it bubbles UP through cell-frame-container's React onMouseDown!
       const target = found.titleEl || found.row.querySelector('[data-testid="cell-frame-container"]') || found.row;
       target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, view: window }));
       target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, view: window }));
       target.click();
       await sleep(650);
       const clearBtn = document.querySelector('#side button[aria-label*="Cancelar"], #side button[aria-label*="Cancel"], #side button[aria-label*="Limpar"], #side span[data-icon="x-alt"]');
       if (clearBtn) { try { clearBtn.click(); } catch {} }
       const openedHeader = (document.querySelector('#main header')?.innerText?.split('\\n')?.[0] || found.title || '').trim();
       const hasMain = Boolean(document.querySelector('#main footer [contenteditable="true"], footer [contenteditable="true"]'));
       if (!hasMain) {
         return { ok: false, error: 'Encontrei "' + found.title + '", mas a conversa não abriu no WhatsApp Web.' };
       }
       return { ok: true, chatTitle: openedHeader || found.title };`,
      12000
    );
  }

  async function waListChats({ unreadOnly = false, limit = 12 } = {}) {
    const tab = await findWhatsAppTab();
    if (!tab) return { ok: false, unavailable: true };
    const max = Math.max(1, Math.min(25, Math.round(Number(limit) || 12)));
    const res = await evalInTab(
      tab,
      `if (!document.querySelector('#pane-side')) return { ok: false, needsQr: true };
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
         chats.push({ contact, unreadCount, preview });
         if (chats.length >= max) break;
       }
       return { ok: true, via: 'cdp', count: chats.length, chats };`,
      8000
    );
    return res || { ok: false, unavailable: true };
  }

  async function waReadChat({ contact = '', count = 6 } = {}) {
    const tab = await findWhatsAppTab();
    if (!tab) return { ok: false, unavailable: true };
    const opened = await waOpenContact(tab, contact);
    if (!opened?.ok) return opened;
    const limit = Math.max(1, Math.min(20, Math.round(Number(count) || 6)));
    const data = await evalInTab(
      tab,
      `const nodes = Array.from(document.querySelectorAll('#main div.message-in, #main div.message-out')).slice(-${limit});
       const msgs = nodes.map((el) => {
         const direction = el.classList.contains('message-out') ? 'enviada' : 'recebida';
         const textParts = Array.from(el.querySelectorAll('span.selectable-text span, span.selectable-text')).map((s) => (s.innerText || s.textContent || '').trim()).filter(Boolean);
         let text = textParts[0] || '';
         if (!text) {
           if (el.querySelector('span[data-icon="audio-play"], span[data-icon="ptt"], audio')) text = '[Mensagem de áudio]';
           else if (el.querySelector('img[src^="blob:"], img[src^="data:"]')) text = '[Imagem/Figurinha]';
           else text = (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 180) || '[Mídia]';
         }
         return { direction, text: text.slice(0, 400) };
       });
       return { ok: true, via: 'cdp', count: msgs.length, messages: msgs };`,
      8000
    );
    if (!data?.ok) return data;
    return {
      ok: true,
      via: 'cdp',
      contact: opened.chatTitle,
      count: data.count,
      messages: data.messages,
      message: `Li via CDP as últimas ${data.count} mensagens da conversa com ${opened.chatTitle}.`
    };
  }

  async function waSendText({ contact = '', message = '' } = {}) {
    const tab = await findWhatsAppTab();
    if (!tab) return { ok: false, unavailable: true };
    const opened = await waOpenContact(tab, contact);
    if (!opened?.ok) return opened;
    const sent = await evalInTab(
      tab,
      `const msg = ${JSON.stringify(String(message || '').trim())};
       const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
       const composer = document.querySelector('#main footer [contenteditable="true"][role="textbox"]') || document.querySelector('footer [contenteditable="true"]');
       if (!composer) return { ok: false, error: 'Campo de mensagem não encontrado.' };
       composer.focus();
       document.execCommand('selectAll', false, null);
       document.execCommand('delete', false, null);
       await sleep(60);
       // Insert ONCE via execCommand (Lexical listens to native beforeinput/input; NEVER dispatch a second insertText InputEvent!)
       document.execCommand('insertText', false, msg);
       await sleep(140);
       let currentText = (composer.innerText || composer.textContent || '').replace(/\\u200B/g, '').trim();
       if (!currentText) {
         const dt = new DataTransfer();
         dt.setData('text/plain', msg);
         composer.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
         await sleep(160);
         currentText = (composer.innerText || composer.textContent || '').replace(/\\u200B/g, '').trim();
       }
       // Guard against accidental Lexical doubling before clicking Send
       if (currentText.length >= msg.length * 2 && currentText.replace(/\\s+/g, '') === (msg + msg).replace(/\\s+/g, '')) {
         document.execCommand('selectAll', false, null);
         document.execCommand('delete', false, null);
         await sleep(60);
         const dt = new DataTransfer();
         dt.setData('text/plain', msg);
         composer.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
         await sleep(160);
       }
       await sleep(120);
       const sendBtn = document.querySelector('#main footer button[aria-label*="Enviar"], #main footer button[aria-label*="Send"]') ||
         document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest('button');
       if (sendBtn) {
         sendBtn.click();
         await sleep(220);
         return { ok: true };
       }
       composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
       await sleep(220);
       return { ok: true };`,
      9000
    );
    if (!sent?.ok) return sent;
    return {
      ok: true,
      via: 'cdp',
      status: 'WHATSAPP_ENVIADO',
      contact: opened.chatTitle,
      message: `Pronto! Enviei no WhatsApp (via Google Chrome CDP) para ${opened.chatTitle}: "${message}".`
    };
  }

  async function waPlayAudio({ contact = '' } = {}) {
    const tab = await findWhatsAppTab();
    if (!tab) return { ok: false, unavailable: true };
    if (contact) {
      const opened = await waOpenContact(tab, contact);
      if (!opened?.ok) return opened;
    }
    const res = await evalInTab(
      tab,
      `const btns = Array.from(document.querySelectorAll('#main button[aria-label*="Reproduzir"], #main button[aria-label*="Play"], #main span[data-icon="audio-play"]'));
       const last = btns[btns.length - 1];
       if (!last) return { ok: false, error: 'Nenhum botão de áudio encontrado na conversa.' };
       (last.closest('button') || last).click();
       return { ok: true, via: 'cdp', message: 'Pronto! Dei play no último áudio direto pelo Google Chrome CDP.' };`,
      6000
    );
    return res || { ok: false, error: 'Não consegui clicar no áudio via CDP.' };
  }

  async function waSendAudio({ contact = '', durationSeconds = 7, onStartBeep = null, onStopBeep = null } = {}) {
    const tab = await findWhatsAppTab();
    if (!tab) return { ok: false, unavailable: true };
    await activateTab(tab);
    const opened = await waOpenContact(tab, contact);
    if (!opened?.ok) return opened;

    const dur = Math.max(3, Math.min(35, Math.round(Number(durationSeconds) || 7)));

    // 1. Clear any draft text, check mic permission, and click the real DOM Microphone button
    const started = await evalInTab(
      tab,
      `const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
       const perm = await navigator.permissions.query({ name: 'microphone' }).then((p) => p.state).catch(() => 'unknown');
       if (perm === 'denied') {
         return { ok: false, needsMicPermission: true, error: 'O microfone está bloqueado para o WhatsApp Web no Chrome CDP. Clique no ícone de cadeado/permissões ao lado do endereço web.whatsapp.com e libere o Microfone.' };
       }
       const composer = document.querySelector('#main footer [contenteditable="true"][role="textbox"], footer [contenteditable="true"]');
       if (composer && (composer.textContent || '').trim()) {
         composer.focus();
         document.execCommand('selectAll', false, null);
         document.execCommand('delete', false, null);
         composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
         await sleep(220);
       }
       const micBtns = Array.from(
         document.querySelectorAll('#main footer button[aria-label*="mensagem de voz" i], #main footer button[aria-label*="voice message" i], #main footer button[aria-label*="gravar" i]')
       ).filter((b) => b.offsetParent !== null && !b.disabled);
       const micBtn =
         micBtns[micBtns.length - 1] ||
         document.querySelector('#main footer span[data-icon="mic"], #main footer span[data-icon="ptt"], #main footer span[data-icon="ic-mic-filled"]')?.closest('button');
       if (!micBtn) return { ok: false, error: 'Botão de microfone do WhatsApp Web não encontrado na conversa.' };
       micBtn.click();
       await sleep(650);
       const recActive = Boolean(
         document.querySelector('#main footer button[aria-label*="Cancelar" i], #main footer button[aria-label*="Descartar" i], #main footer button[aria-label*="Pausar" i], #main footer button[aria-label*="Enviar" i], #main footer span[data-icon="delete"], #main footer span[data-icon="send"]')
       );
       if (!recActive) {
         return {
           ok: false,
           needsMicPermission: true,
           error: 'A gravação de áudio não iniciou no WhatsApp Web. Olhe no topo da janela do Chrome CDP se apareceu o pedido de permissão do Microfone e clique em "Permitir" (ou feche e reabra o modo Chrome CDP para já abrir liberado).'
         };
       }
       return { ok: true };`,
      8000
    );
    if (!started?.ok) return started;

    if (typeof onStartBeep === 'function') {
      await Promise.resolve(onStartBeep()).catch(() => {});
    }
    await sleep(dur * 1000);
    if (typeof onStopBeep === 'function') {
      await Promise.resolve(onStopBeep()).catch(() => {});
    }
    await sleep(250);

    // 2. Click the real DOM Send Voice Note button
    const sent = await evalInTab(
      tab,
      `const sendBtn =
         document.querySelector('#main footer button[aria-label*="Enviar" i], #main footer button[aria-label*="Send" i]') ||
         document.querySelector('#main footer span[data-icon="send"], #main footer span[data-icon="wds-ic-send-filled"]')?.closest('button');
       if (!sendBtn) return { ok: false, error: 'Botão de enviar áudio não encontrado no WhatsApp Web (verifique permissão de microfone do Chrome CDP).' };
       sendBtn.click();
       return { ok: true };`,
      6000
    );
    if (!sent?.ok) return sent;

    return {
      ok: true,
      via: 'cdp',
      status: 'WHATSAPP_AUDIO_ENVIADO',
      contact: opened.chatTitle,
      durationSeconds: dur,
      message: `Pronto! Gravei ${dur} segundos de áudio e enviei no WhatsApp (via Google Chrome CDP) para ${opened.chatTitle}.`
    };
  }

  // --- Safe Instagram Web DM Reader over Chrome CDP (zero instagrapi account-ban risk!) ---
  async function findInstagramTab({ openIfMissing = false } = {}) {
    const info = await discover();
    if (!info) return null;
    let tab = info.tabs.find((t) => String(t.url || '').includes('instagram.com')) || null;
    if (!tab && openIfMissing) {
      const opened = await openUrlInTab('https://www.instagram.com/direct/inbox/');
      if (opened?.ok && opened.tab) {
        await sleep(2200);
        const info2 = await discover();
        tab = info2?.tabs?.find((t) => String(t.url || '').includes('instagram.com')) || opened.tab;
      }
    }
    return tab;
  }

  async function igListDms({ openIfMissing = true } = {}) {
    const tab = await findInstagramTab({ openIfMissing });
    if (!tab) return { ok: false, unavailable: true, error: 'Abra o Instagram Web no Google Chrome CDP para ler DMs com segurança.' };
    if (!String(tab.url || '').includes('/direct/')) {
      await navigateTab('https://www.instagram.com/direct/inbox/', 'instagram');
      await sleep(2200);
    }
    const res = await evalInTab(
      tab,
      `const items = [];
       const nodes = Array.from(document.querySelectorAll('div[role="listitem"], div[role="button"]'));
       const seen = new Set();
       for (const el of nodes) {
         if (items.length >= 12) break;
         const rect = el.getBoundingClientRect();
         if (rect.width < 120 || rect.height < 40 || rect.left > 520) continue;
         const txt = (el.innerText || '').trim();
         if (!txt || txt.length < 2) continue;
         const lines = txt.split(/\\n+/).map((l) => l.trim()).filter(Boolean);
         const name = lines[0] || '';
         if (!name || seen.has(name) || /^(mensagens|messages|pedidos|requests|notas|notes|principal|geral)$/i.test(name)) continue;
         seen.add(name);
         items.push({ contact: name.slice(0, 60), preview: lines.slice(1, 3).join(' · ').slice(0, 140) });
       }
       return { ok: true, count: items.length, chats: items };`,
      8000
    );
    return {
      ok: true,
      via: 'cdp-instagram-safe',
      count: res?.count || 0,
      chats: res?.chats || [],
      message: res?.count
        ? `Encontrei ${res.count} conversas no Direct do Instagram Web (modo seguro CDP).`
        : 'Abri o Direct do Instagram Web, mas nenhuma conversa visível foi encontrada (verifique se está logado).'
    };
  }

  async function igReadChat({ contact = '', count = 8 } = {}) {
    const tab = await findInstagramTab({ openIfMissing: true });
    if (!tab) return { ok: false, unavailable: true, error: 'Chrome CDP indisponível para Instagram Web.' };
    await activateTab(tab);
    const res = await evalInTab(
      tab,
      `const q = ${JSON.stringify(String(contact || '').trim().toLowerCase())};
       const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
       if (q) {
         const rows = Array.from(document.querySelectorAll('div[role="listitem"], div[role="button"]'));
         const hit = rows.find((el) => {
           const r = el.getBoundingClientRect();
           return r.left < 520 && r.height >= 40 && (el.innerText || '').toLowerCase().includes(q);
         });
         if (hit) { hit.click(); await sleep(900); }
       }
       const msgs = Array.from(document.querySelectorAll('div[role="row"] div[dir="auto"], main div[dir="auto"]'))
         .map((el) => (el.innerText || '').trim())
         .filter((t) => t.length >= 2 && t.length <= 500)
         .slice(-${Math.max(3, Math.min(20, Number(count) || 8))});
       return { ok: true, count: msgs.length, messages: msgs };`,
      9000
    );
    return {
      ok: true,
      via: 'cdp-instagram-safe',
      contact: contact || 'conversa atual',
      count: res?.count || 0,
      messages: res?.messages || [],
      message: res?.count
        ? `Li ${res.count} mensagens do Direct do Instagram (${contact || 'conversa aberta'}).`
        : 'Não encontrei mensagens visíveis nessa conversa do Instagram Direct.'
    };
  }

  return {
    getStatus,
    launchBrowserWithCdp,
    listTabs: async () => {
      const st = await getStatus();
      return st;
    },
    openUrlInTab,
    switchTab,
    closeTab,
    newTab,
    navigateTab,
    readTabText,
    indexElements,
    clickElementByIndex,
    typeElementByIndex,
    evalInTab,
    findTab,
    findWhatsAppTab,
    activateTab,
    waListChats,
    waReadChat,
    waSendText,
    waSendAudio,
    waPlayAudio,
    igListDms,
    igReadChat,
    waOpenChat: async ({ contact = '' }) => {
      const tab = await findWhatsAppTab();
      if (!tab) return { ok: false, unavailable: true };
      await activateTab(tab);
      const r = await waOpenContact(tab, contact);
      return r?.ok ? { ...r, via: 'cdp', message: `Abri a conversa com ${r.chatTitle} no WhatsApp (Google Chrome CDP).` } : r;
    }
  };
}

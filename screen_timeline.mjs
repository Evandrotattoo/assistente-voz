import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight Screenpipe-Style Searchable PC Timeline for Tattoo v3.
 *
 * Samples active window title, app process, open browser tab (if CDP connected),
 * and open File Explorer folders every ~25s — storing only tiny deduplicated JSON
 * entries (zero heavy video!) with automatic privacy filtering (banking/incognito/passwords).
 */

const SENSITIVE_TITLE_RE = /(incognito|inprivate|anonim[oa]|bitwarden|1password|keepass|lastpass|cofre de senhas|internet banking|nubank|itau|bradesco|santander|caixa economica|banco do brasil|pix|cart[aã]o de cr[eé]dito|login|signin|autentica[cç][aã]o)/i;

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str) {
  return normalizeText(str)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

export function createScreenTimeline({
  baseDir,
  getConfig = null,
  psWorker = null,
  cdpBrowser = null,
  maxEntries = 2000,
  sampleIntervalMs = 25000,
  onLog = null
} = {}) {
  const storePath = path.join(baseDir || process.cwd(), 'screen_timeline.json');
  let entries = load();
  let timer = null;
  let lastSignature = '';

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('timeline', event, detail);
      } catch {}
    }
  }

  function load() {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        if (Array.isArray(parsed)) return parsed.slice(-maxEntries);
      }
    } catch {}
    return [];
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify(entries.slice(-maxEntries), null, 2), 'utf8');
    } catch {}
  }

  function isEnabled() {
    const cfg = typeof getConfig === 'function' ? getConfig() : {};
    return cfg?.timelineEnabled !== false;
  }

  function recordSnapshot({ app = '', title = '', url = '', folders = [] } = {}) {
    const cleanTitle = String(title || '').trim();
    const cleanApp = String(app || '').trim();
    const cleanUrl = String(url || '').trim();
    const cleanFolders = Array.isArray(folders) ? folders.filter(Boolean).slice(0, 4) : [];

    if (!cleanTitle && !cleanApp && !cleanUrl && cleanFolders.length === 0) return null;

    // Privacy filter: never store sensitive titles/URLs
    if (SENSITIVE_TITLE_RE.test(cleanTitle) || SENSITIVE_TITLE_RE.test(cleanUrl)) {
      return null;
    }

    const sig = `${cleanApp}|${cleanTitle}|${cleanUrl}|${cleanFolders.join(',')}`;
    const now = Date.now();
    if (sig === lastSignature && entries.length > 0) {
      const last = entries[entries.length - 1];
      last.lastSeenAt = new Date(now).toISOString();
      last.durationSec = Math.round((now - new Date(last.ts).getTime()) / 1000);
      save();
      return last;
    }

    lastSignature = sig;
    const item = {
      ts: new Date(now).toISOString(),
      lastSeenAt: new Date(now).toISOString(),
      durationSec: 0,
      app: cleanApp.slice(0, 80),
      title: cleanTitle.slice(0, 180),
      url: cleanUrl.slice(0, 220),
      folders: cleanFolders.map((f) => String(f).slice(0, 180))
    };
    entries.push(item);
    if (entries.length > maxEntries) entries = entries.slice(-maxEntries);
    save();
    return item;
  }

  async function sampleOnce() {
    if (!isEnabled() || !psWorker) return null;
    try {
      const winRes = await psWorker.run('active_window', {}, 3500).catch(() => null);
      const app = winRes?.processName || winRes?.app || '';
      const title = winRes?.title || winRes?.windowTitle || '';

      let url = '';
      if (cdpBrowser && /chrome|msedge|vivaldi|brave/i.test(app)) {
        const tabsRes = await cdpBrowser.listTabs().catch(() => null);
        if (tabsRes?.ok && Array.isArray(tabsRes.tabs) && tabsRes.tabs.length > 0) {
          const matched = tabsRes.tabs.find((t) => title && t.title && title.toLowerCase().includes(t.title.toLowerCase().slice(0, 24))) || tabsRes.tabs[0];
          if (matched?.url && /^https?:/i.test(matched.url)) url = matched.url;
        }
      }

      let folders = [];
      if (/explorer/i.test(app)) {
        const expRes = await psWorker.run('open_explorer_folders', {}, 3000).catch(() => null);
        if (expRes?.ok && Array.isArray(expRes.folders)) {
          folders = expRes.folders.map((f) => f.path).filter(Boolean).slice(0, 3);
        }
      }

      return recordSnapshot({ app, title, url, folders });
    } catch {
      return null;
    }
  }

  function parseTimeWindowMs(query = '') {
    const norm = normalizeText(query);
    const now = Date.now();
    if (/\b(ultima hora|ultimo minuto|agora pouco|agora ha pouco)\b/.test(norm)) {
      return { from: now - 2 * 3600 * 1000, to: now };
    }
    if (/\bontem\b/.test(norm)) {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime();
      const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59).getTime();
      return { from: start, to: end };
    }
    if (/\bhoje\b/.test(norm)) {
      const d = new Date();
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0).getTime();
      return { from: start, to: now };
    }
    return { from: 0, to: now };
  }

  function search(query = '', { limit = 8 } = {}) {
    const q = String(query || '').trim();
    const { from, to } = parseTimeWindowMs(q);
    const timeTokens = new Set(['hoje', 'ontem', 'agora', 'ultima', 'hora', 'manha', 'tarde', 'noite', 'qual', 'era', 'aquele', 'aquela', 'estava', 'vendo', 'abri', 'abriu', 'site', 'pasta', 'arquivo', 'tela']);
    const keywords = tokenize(q).filter((w) => !timeTokens.has(w));

    const filtered = entries.filter((e) => {
      const t = new Date(e.ts).getTime();
      return t >= from && t <= to;
    });

    const scored = filtered.map((e) => {
      const hay = normalizeText(`${e.app} ${e.title} ${e.url} ${(e.folders || []).join(' ')}`);
      let score = 0;
      if (keywords.length === 0) {
        score = 1;
      } else {
        for (const kw of keywords) {
          if (hay.includes(kw)) score += 2;
        }
      }
      return { entry: e, score };
    });

    const matches = scored
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.entry.ts.localeCompare(a.entry.ts))
      .slice(0, limit)
      .map((x) => x.entry);

    if (matches.length === 0) {
      return {
        ok: true,
        count: 0,
        entries: [],
        message: q
          ? `Não encontrei registros na linha do tempo parecidos com "${q}".`
          : 'A linha do tempo ainda não tem registros suficientes.'
      };
    }

    const top = matches[0];
    const when = new Date(top.ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const desc = top.title || top.url || (top.folders?.[0] || top.app);
    return {
      ok: true,
      count: matches.length,
      entries: matches,
      message: `Encontrei ${matches.length} registro(s). O mais relevante foi em ${when} no ${top.app || 'PC'}: "${desc}"${top.url ? ` (${top.url})` : ''}.`
    };
  }

  function getRecent(limit = 15) {
    return {
      ok: true,
      enabled: isEnabled(),
      total: entries.length,
      entries: entries.slice(-limit).reverse()
    };
  }

  function clear() {
    entries = [];
    lastSignature = '';
    save();
    log('cleared');
    return { ok: true, message: 'Linha do tempo da tela limpa.' };
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      sampleOnce().catch(() => {});
    }, sampleIntervalMs);
    if (timer.unref) timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    start,
    stop,
    sampleOnce,
    recordSnapshot,
    search,
    getRecent,
    clear
  };
}

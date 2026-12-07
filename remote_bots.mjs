/**
 * Tattoo Optional Remote Bots (Telegram + Discord)
 * Pure Node.js (native fetch + WebSocket, ZERO external npm dependencies).
 * 0 MB RAM and 0 open sockets when disabled!
 * Security: strict allowlist check (only authorized Evandro user/chat IDs can execute commands).
 */
import fs from 'node:fs';
import path from 'node:path';

const DESTRUCTIVE_REMOTE_RE = /\b(desligar\s+(?:o\s+)?pc|reiniciar\s+(?:o\s+)?pc|esvaziar\s+(?:a\s+)?lixeira|apagar\s+tudo|formatar|shutdown|restart)\b/i;
const PRINT_SCREEN_RE = /^(?:manda(?:r)?|envia(?:r)?|tira(?:r)?|mostra(?:r)?|ver|ver\s+a)?\s*(?:um\s+|uma\s+|o\s+|a\s+)?(?:print|screenshot|captura|foto)(?:\s+(?:da|de|do)?\s*(?:minha\s+)?(?:tela|monitor|pc))?$/i;

export function createRemoteBotsManager({ dataDir, executeBrainTask, captureScreenBase64 = null, logEvent } = {}) {
  const stateFile = path.join(dataDir, 'remote_bots.json');

  function loadCfg() {
    try {
      if (fs.existsSync(stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        return {
          telegram: {
            enabled: Boolean(parsed?.telegram?.enabled),
            token: String(parsed?.telegram?.token || ''),
            allowedIds: Array.isArray(parsed?.telegram?.allowedIds) ? parsed.telegram.allowedIds.map(String) : []
          },
          discord: {
            enabled: Boolean(parsed?.discord?.enabled),
            token: String(parsed?.discord?.token || ''),
            allowedIds: Array.isArray(parsed?.discord?.allowedIds) ? parsed.discord.allowedIds.map(String) : []
          }
        };
      }
    } catch {}
    return {
      telegram: { enabled: false, token: '', allowedIds: [] },
      discord: { enabled: false, token: '', allowedIds: [] }
    };
  }

  function saveCfg(next) {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(next, null, 2), 'utf8');
  }

  let cfg = loadCfg();
  let tgRunning = false;
  let tgOffset = 0;
  let tgAbort = null;
  let dcWs = null;
  let dcHeartbeat = null;
  let dcSeq = null;
  let dcBotUserId = '';
  let dcStatus = 'stopped';
  let tgStatus = 'stopped';
  let lastError = '';

  function isAuthorized(list, ...ids) {
    if (!Array.isArray(list) || list.length === 0) return false; // fail-closed security!
    const normList = list.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
    return ids.some((id) => {
      const s = String(id || '').trim().toLowerCase();
      return s && normList.includes(s);
    });
  }

  // --- Telegram Bot (Long Polling via native fetch) ---
  async function tgSendMessage(token, chatId, text) {
    const clean = String(text || 'Concluído.').slice(0, 3900);
    await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: clean }),
      signal: AbortSignal.timeout(12000)
    }).catch(() => {});
  }

  async function telegramLoop() {
    tgStatus = 'running';
    while (tgRunning && cfg.telegram.enabled && cfg.telegram.token) {
      try {
        tgAbort = new AbortController();
        const url = `https://api.telegram.org/bot${encodeURIComponent(cfg.telegram.token)}/getUpdates?timeout=25&offset=${tgOffset}`;
        const res = await fetch(url, { signal: tgAbort.signal });
        if (!res.ok) {
          lastError = `Telegram HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        const json = await res.json();
        const updates = Array.isArray(json?.result) ? json.result : [];
        for (const u of updates) {
          tgOffset = Math.max(tgOffset, Number(u.update_id || 0) + 1);
          const msg = u.message;
          const text = String(msg?.text || '').trim();
          if (!msg || !text) continue;
          const chatId = String(msg.chat?.id || '');
          const userId = String(msg.from?.id || '');
          const username = String(msg.from?.username || '');
          if (text === '/id' || text === '/start') {
            await tgSendMessage(cfg.telegram.token, chatId, `Seu ID Telegram é: ${userId} (chat: ${chatId}). Adicione este ID na lista autorizada do Tattoo para liberar comandos.`);
            continue;
          }
          if (!isAuthorized(cfg.telegram.allowedIds, userId, chatId, username)) {
            logEvent?.('remote_bots', 'telegram_blocked', { userId, chatId });
            await tgSendMessage(cfg.telegram.token, chatId, 'Acesso bloqueado: seu ID não está na lista autorizada do Tattoo.');
            continue;
          }
          logEvent?.('remote_bots', 'telegram_cmd', { userId, text: text.slice(0, 100) });
          const out = await executeBrainTask?.({
            pedido: text,
            speaker: { name: 'Evandro (Telegram)', role: 'owner', identified: true, percent: 100 }
          });
          await tgSendMessage(cfg.telegram.token, chatId, out?.spokenSummary || out?.message || out?.error || 'Feito!');
        }
      } catch (err) {
        if (!tgRunning) break;
        lastError = `Telegram: ${err?.message || err}`;
        await new Promise((r) => setTimeout(r, 3500));
      }
    }
    tgStatus = 'stopped';
  }

  function startTelegram() {
    if (tgRunning || !cfg.telegram.enabled || !cfg.telegram.token) return;
    tgRunning = true;
    telegramLoop().catch(() => {
      tgRunning = false;
      tgStatus = 'stopped';
    });
  }

  function stopTelegram() {
    tgRunning = false;
    tgStatus = 'stopped';
    try { tgAbort?.abort(); } catch {}
    tgAbort = null;
  }

  // --- Discord Bot (Gateway v10 over native WebSocket) ---
  async function discordSendTyping(token, channelId) {
    await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/typing`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(6000)
    }).catch(() => {});
  }

  async function discordSendMessage(token, channelId, content) {
    await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bot ${token}`
      },
      body: JSON.stringify({ content: String(content || 'Concluído.').slice(0, 1950) }),
      signal: AbortSignal.timeout(12000)
    }).catch(() => {});
  }

  async function discordSendImage(token, channelId, pngBase64, caption = 'Aqui está o print atual da sua tela:') {
    const buf = Buffer.from(String(pngBase64 || '').replace(/^data:image\/\w+;base64,/, ''), 'base64');
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ content: String(caption || '').slice(0, 1900) }));
    form.append('files[0]', new Blob([buf], { type: 'image/png' }), `tattoo_screen_${Date.now()}.png`);
    await fetch(`https://discord.com/api/v10/channels/${encodeURIComponent(channelId)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}` },
      body: form,
      signal: AbortSignal.timeout(20000)
    }).catch(() => {});
  }

  function stopDiscord() {
    dcStatus = 'stopped';
    if (dcHeartbeat) {
      clearInterval(dcHeartbeat);
      dcHeartbeat = null;
    }
    if (dcWs) {
      try {
        dcWs.onclose = null;
        dcWs.close(1000);
      } catch {}
      dcWs = null;
    }
  }

  function startDiscord() {
    if (dcWs || !cfg.discord.enabled || !cfg.discord.token || typeof WebSocket === 'undefined') return;
    dcStatus = 'connecting';
    try {
      const ws = new WebSocket('wss://gateway.discord.gg/?v=10&encoding=json');
      dcWs = ws;
      ws.onmessage = async (ev) => {
        let pkt;
        try { pkt = JSON.parse(String(ev.data || '')); } catch { return; }
        if (pkt.s != null) dcSeq = pkt.s;
        if (pkt.op === 10 && pkt.d?.heartbeat_interval) {
          if (dcHeartbeat) clearInterval(dcHeartbeat);
          dcHeartbeat = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 1, d: dcSeq }));
            }
          }, Number(pkt.d.heartbeat_interval));
          if (dcHeartbeat.unref) dcHeartbeat.unref();
          ws.send(
            JSON.stringify({
              op: 2,
              d: {
                token: cfg.discord.token,
                intents: (1 << 9) | (1 << 12) | (1 << 15), // GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT
                properties: { os: 'windows', browser: 'tattoo', device: 'tattoo' }
              }
            })
          );
        } else if (pkt.t === 'READY') {
          dcBotUserId = String(pkt.d?.user?.id || '');
          dcStatus = 'running';
          logEvent?.('remote_bots', 'discord_ready', { botId: dcBotUserId });
        } else if (pkt.t === 'MESSAGE_CREATE' && pkt.d) {
          const m = pkt.d;
          if (m.author?.bot || (dcBotUserId && String(m.author?.id) === dcBotUserId)) return;
          const raw = String(m.content || '').trim();
          if (!raw) return;
          const userId = String(m.author?.id || '');
          const username = String(m.author?.username || '');
          const isDm = !m.guild_id;
          const mentioned = dcBotUserId && raw.includes(`<@${dcBotUserId}>`);
          const prefixed = /^(!tattoo|tattoo[:,]?)\s+/i.test(raw);
          if (!isDm && !mentioned && !prefixed) return;
          const cleanCmd = raw.replace(new RegExp(`<@!?${dcBotUserId}>`, 'g'), '').replace(/^(!tattoo|tattoo[:,]?)\s+/i, '').trim();
          if (!cleanCmd) return;
          if (cleanCmd === '!id') {
            await discordSendMessage(cfg.discord.token, m.channel_id, `Seu ID Discord é: \`${userId}\` (${username}).`);
            return;
          }
          if (!isAuthorized(cfg.discord.allowedIds, userId, username)) {
            logEvent?.('remote_bots', 'discord_blocked', { userId, username });
            await discordSendMessage(cfg.discord.token, m.channel_id, 'Acesso bloqueado: seu ID não está na lista autorizada do Tattoo.');
            return;
          }
          if (DESTRUCTIVE_REMOTE_RE.test(cleanCmd)) {
            logEvent?.('remote_bots', 'discord_destructive_blocked', { userId, text: cleanCmd.slice(0, 80) });
            await discordSendMessage(cfg.discord.token, m.channel_id, '🛡️ Segurança: comandos destrutivos (desligar/reiniciar PC, esvaziar lixeira ou formatar) são bloqueados remotamente.');
            return;
          }
          logEvent?.('remote_bots', 'discord_cmd', { userId, text: cleanCmd.slice(0, 100) });
          await discordSendTyping(cfg.discord.token, m.channel_id);
          if (PRINT_SCREEN_RE.test(cleanCmd) && typeof captureScreenBase64 === 'function') {
            try {
              const pngB64 = await captureScreenBase64();
              if (pngB64 && pngB64.length > 200) {
                await discordSendImage(cfg.discord.token, m.channel_id, pngB64, '🖥️ Print atual do seu PC:');
                return;
              }
            } catch {}
          }
          const out = await executeBrainTask?.({
            pedido: cleanCmd,
            speaker: { name: 'Evandro (Discord)', role: 'owner', identified: true, percent: 100 }
          });
          await discordSendMessage(cfg.discord.token, m.channel_id, out?.spokenSummary || out?.message || out?.error || 'Feito!');
        }
      };
      ws.onclose = () => {
        stopDiscord();
        if (cfg.discord.enabled && cfg.discord.token) {
          setTimeout(() => {
            if (cfg.discord.enabled && cfg.discord.token) startDiscord();
          }, 5000);
        }
      };
      ws.onerror = () => {
        lastError = 'Discord Gateway erro de conexão.';
      };
    } catch (err) {
      lastError = `Discord: ${err?.message || err}`;
      stopDiscord();
    }
  }

  function syncBots() {
    if (cfg.telegram.enabled && cfg.telegram.token) startTelegram();
    else stopTelegram();
    if (cfg.discord.enabled && cfg.discord.token) startDiscord();
    else stopDiscord();
  }

  function configure(patch = {}) {
    if (patch.telegram && typeof patch.telegram === 'object') {
      if (typeof patch.telegram.enabled === 'boolean') cfg.telegram.enabled = patch.telegram.enabled;
      if (typeof patch.telegram.token === 'string') cfg.telegram.token = patch.telegram.token.trim();
      if (Array.isArray(patch.telegram.allowedIds)) cfg.telegram.allowedIds = patch.telegram.allowedIds.map((x) => String(x).trim()).filter(Boolean);
    }
    if (patch.discord && typeof patch.discord === 'object') {
      if (typeof patch.discord.enabled === 'boolean') cfg.discord.enabled = patch.discord.enabled;
      if (typeof patch.discord.token === 'string') cfg.discord.token = patch.discord.token.trim();
      if (Array.isArray(patch.discord.allowedIds)) cfg.discord.allowedIds = patch.discord.allowedIds.map((x) => String(x).trim()).filter(Boolean);
    }
    saveCfg(cfg);
    syncBots();
    return getState();
  }

  function getState() {
    return {
      ok: true,
      telegram: {
        enabled: cfg.telegram.enabled,
        configured: Boolean(cfg.telegram.token),
        allowedCount: cfg.telegram.allowedIds.length,
        status: tgStatus
      },
      discord: {
        enabled: cfg.discord.enabled,
        configured: Boolean(cfg.discord.token),
        allowedCount: cfg.discord.allowedIds.length,
        status: dcStatus
      },
      lastError: lastError || null
    };
  }

  // Only connect if user explicitly enabled a bot! (0 MB / 0 sockets by default)
  syncBots();

  return {
    getState,
    configure,
    isAuthorized,
    stop: () => {
      stopTelegram();
      stopDiscord();
    }
  };
}

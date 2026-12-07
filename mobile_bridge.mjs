import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';

/**
 * Mobile Remote Dashboard Bridge for Tattoo Ultimate.
 *
 * Runs an optional, token-protected LAN server on port 3458 (0.0.0.0) so the user can
 * scan a QR code with their phone on the same Wi-Fi and control Tattoo remotely.
 * Port 3456 stays strictly bound to 127.0.0.1.
 */
function detectLanIpv4() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [ifaceName, addrs] of Object.entries(nets || {})) {
    if (!Array.isArray(addrs)) continue;
    const lower = ifaceName.toLowerCase();
    const isVirtual = /(vethernet|wsl|hyper-v|virtualbox|vmware|docker|tailscale|loopback|teredo|bluetooth)/i.test(lower);
    for (const addr of addrs) {
      if (!addr || addr.family !== 'IPv4' || addr.internal) continue;
      let score = 0;
      if (/^192\.168\./.test(addr.address)) score += 30;
      else if (/^10\./.test(addr.address)) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(addr.address)) score += 15;
      if (!isVirtual) score += 50;
      if (/(wi-?fi|wlan|ethernet)/i.test(lower) && !isVirtual) score += 20;
      candidates.push({ address: addr.address, iface: ifaceName, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || '127.0.0.1';
}

function safeTokenEquals(provided, expected) {
  const a = Buffer.from(String(provided || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

export function createMobileBridge({
  publicDir,
  port = Number(process.env.MOBILE_PORT || 3458),
  getConfig,
  saveConfig,
  getBrainOrchestrator,
  executeTool,
  undoManager,
  deepResearch,
  autonomyEngine,
  pluginLoader,
  runClipboardAction,
  onLog = null
}) {
  let server = null;
  let actualPort = port;
  let cachedQrUrl = '';
  let cachedQrSvg = '';

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('mobile', event, detail);
      } catch {}
    }
  }

  function ensureToken() {
    const cfg = getConfig?.() || {};
    if (cfg.mobileToken && String(cfg.mobileToken).length >= 16) {
      return String(cfg.mobileToken);
    }
    const token = crypto.randomBytes(16).toString('hex');
    if (typeof saveConfig === 'function') {
      saveConfig({ ...cfg, mobileToken: token });
    }
    return token;
  }

  function extractToken(req, urlObj) {
    const queryToken = urlObj.searchParams.get('token') || '';
    const headerToken = req.headers['x-tattoo-token'] || '';
    const auth = String(req.headers.authorization || '');
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    return queryToken || headerToken || bearer || '';
  }

  async function handleRequest(req, res) {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const expectedToken = ensureToken();
    const providedToken = extractToken(req, urlObj);

    if (pathname === '/api/mobile/ping' && method === 'GET') {
      return sendJson(res, 200, { ok: true, service: 'tattoo-mobile' });
    }

    if (!safeTokenEquals(providedToken, expectedToken)) {
      if (pathname === '/' || pathname === '/mobile.html') {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><body style="background:#080d1a;color:#e5e7eb;font-family:sans-serif;padding:32px;text-align:center;">' +
            '<h2>🔒 Acesso negado</h2><p>Escaneie o QR Code no painel do Tattoo no seu PC para entrar.</p></body></html>'
        );
        return;
      }
      return sendJson(res, 401, { ok: false, error: 'Token inválido ou ausente.' });
    }

    if ((pathname === '/' || pathname === '/mobile.html') && method === 'GET') {
      const mobileHtmlPath = path.join(publicDir, 'mobile.html');
      if (!fs.existsSync(mobileHtmlPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('mobile.html not found');
        return;
      }
      const html = fs.readFileSync(mobileHtmlPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      res.end(html);
      return;
    }

    if (pathname === '/api/mobile/state' && method === 'GET') {
      const dash = autonomyEngine?.getDashboardState?.() || {};
      const undo = undoManager?.list?.(5) || { count: 0, entries: [] };
      const jobs = deepResearch?.listJobs?.(6) || { jobs: [] };
      const reports = deepResearch?.listReports?.() || { count: 0, reports: [] };
      const plugins = pluginLoader?.getState?.() || { count: 0, plugins: [] };
      return sendJson(res, 200, {
        ok: true,
        assistantName: getConfig?.()?.assistantName || 'Tattoo',
        focus: dash.focus || { active: false },
        quietHours: dash.quietHours || { enabled: false },
        undoCount: undo.count || 0,
        lastUndo: undo.entries?.[0] || null,
        researchJobs: jobs.jobs || [],
        reports: reports.reports || [],
        pluginsCount: plugins.count || 0
      });
    }

    if (pathname === '/api/mobile/ask' && method === 'POST') {
      const body = await readJsonBody(req);
      const pedido = String(body.pedido || body.text || '').trim();
      if (!pedido) return sendJson(res, 400, { ok: false, error: 'Informe um comando ou pergunta.' });
      const brain = typeof getBrainOrchestrator === 'function' ? getBrainOrchestrator() : null;
      if (!brain) return sendJson(res, 503, { ok: false, error: 'Cérebro indisponível.' });
      const out = await brain.execute({
        pedido,
        speaker: { identified: true, name: 'Evandro (Celular)', role: 'owner', percent: 100 }
      });
      return sendJson(res, 200, {
        ok: out.ok !== false,
        spokenSummary: out.spokenSummary || out.message || 'Concluído.',
        steps: out.steps || []
      });
    }

    if (pathname === '/api/mobile/quick' && method === 'POST') {
      const body = await readJsonBody(req);
      const cmd = String(body.command || '').toLowerCase().trim();
      let result = { ok: false, error: `Comando desconhecido: ${cmd}` };
      if (['volume_up', 'volume_down', 'mute', 'play_pause', 'next', 'prev'].includes(cmd)) {
        result = await executeTool('control_media', { action: cmd });
      } else if (cmd === 'health') {
        result = await executeTool('pc_system', { action: 'health' });
      } else if (cmd === 'briefing') {
        result = await executeTool('pc_system', { action: 'daily_briefing' });
      } else if (cmd === 'focus_start') {
        result = autonomyEngine?.startFocusMode?.(25, 'Foco pelo celular') || { ok: false };
      } else if (cmd === 'focus_stop') {
        result = autonomyEngine?.stopFocusMode?.() || { ok: false };
      } else if (cmd === 'undo_last') {
        result = undoManager?.undoLast?.() || { ok: false, error: 'Nada para desfazer.' };
      } else if (cmd === 'clipboard_translate') {
        result = typeof runClipboardAction === 'function' ? await runClipboardAction('translate') : { ok: false };
      } else if (cmd === 'clipboard_summarize') {
        result = typeof runClipboardAction === 'function' ? await runClipboardAction('summarize') : { ok: false };
      }
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/mobile/research' && method === 'POST') {
      const body = await readJsonBody(req);
      const topic = String(body.topic || '').trim();
      if (!topic) return sendJson(res, 400, { ok: false, error: 'Informe o tema da pesquisa.' });
      const resJob = deepResearch?.startResearch?.(topic) || { ok: false, error: 'Deep Research indisponível.' };
      return sendJson(res, 200, resJob);
    }

    if (pathname === '/api/mobile/reports' && method === 'GET') {
      return sendJson(res, 200, deepResearch?.listReports?.() || { ok: true, count: 0, reports: [] });
    }

    if (pathname === '/api/mobile/report' && method === 'GET') {
      const name = urlObj.searchParams.get('name') || '';
      return sendJson(res, 200, deepResearch?.readReport?.(name) || { ok: false, error: 'Relatório não encontrado.' });
    }

    return sendJson(res, 404, { ok: false, error: 'Rota mobile não encontrada.' });
  }

  async function start(listenPort = port) {
    if (server) {
      return await getInfo();
    }
    ensureToken();
    return await new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        handleRequest(req, res).catch((err) => {
          sendJson(res, 500, { ok: false, error: err?.message || String(err) });
        });
      });
      srv.on('error', async (err) => {
        log('start_error', { error: err?.message || String(err) });
        resolve({ ok: false, running: false, error: err?.message || String(err) });
      });
      srv.listen(listenPort, '0.0.0.0', async () => {
        server = srv;
        const addr = srv.address();
        actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
        log('started', { port: actualPort });
        resolve(await getInfo());
      });
    });
  }

  async function stop() {
    if (!server) return { ok: true, running: false };
    const closing = server;
    server = null;
    await new Promise((resolve) => {
      try {
        closing.close(() => resolve());
      } catch {
        resolve();
      }
    });
    log('stopped');
    return { ok: true, running: false };
  }

  function isRunning() {
    return Boolean(server);
  }

  async function getInfo() {
    const cfg = getConfig?.() || {};
    const token = ensureToken();
    const lanIp = detectLanIpv4();
    const url = `http://${lanIp}:${actualPort}/?token=${token}`;
    let qrSvg = '';
    if (url === cachedQrUrl && cachedQrSvg) {
      qrSvg = cachedQrSvg;
    } else {
      try {
        qrSvg = await QRCode.toString(url, {
          type: 'svg',
          margin: 1,
          width: 180,
          color: { dark: '#0b1020', light: '#ffffff' }
        });
        cachedQrUrl = url;
        cachedQrSvg = qrSvg;
      } catch {
        qrSvg = '';
      }
    }
    return {
      ok: true,
      enabled: Boolean(cfg.mobileRemoteEnabled),
      running: Boolean(server),
      port: actualPort,
      lanIp,
      url,
      token,
      qrSvg
    };
  }

  return {
    start,
    stop,
    isRunning,
    getInfo,
    ensureToken
  };
}

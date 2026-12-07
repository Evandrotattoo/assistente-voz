#!/usr/bin/env node
/**
 * 2TStudio — Standard MCP Server (JSON-RPC 2.0 over stdio)
 * Connects Tattoo Assistant, Antigravity, Claude Desktop, or any MCP client
 * to the native HTTP/MCP control bridge inside 2TStudio (127.0.0.1:4722).
 * Includes direct integration with Tattoo's local offline Kyutai Pocket TTS
 * to generate PT-BR voiceovers and drop them straight onto 2TStudio's voice track!
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.TWOTSTUDIO_MCP_PORT || 4722);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TATTOO_URL = process.env.TATTOO_API_URL || 'http://127.0.0.1:3456';
const APP_DIR = process.env.TWOTSTUDIO_DIR || 'E:\\projetos_e_apps\\apps-pro\\2TStudio (Portatil)';
const APP_SCRIPT = path.join(APP_DIR, 'desktop_app.py');
const PYTHONW_CANDIDATES = [
  process.env.TWOTSTUDIO_PYTHONW,
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Python\\Python311\\pythonw.exe',
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Python\\Python311\\python.exe',
  'pythonw',
  'python',
].filter(Boolean);

function resolvePythonBin() {
  for (const cand of PYTHONW_CANDIDATES) {
    if (!cand.includes('\\') && !cand.includes('/')) return cand;
    if (fs.existsSync(cand)) return cand;
  }
  return 'pythonw';
}

async function httpJson(url, { method = 'GET', body = null, timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: body !== null ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { json = { ok: res.ok, raw: text }; }
    return { ok: res.ok && json.ok !== false, status: res.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function checkHealth() {
  const r = await httpJson(`${BASE_URL}/api/mcp/health`, { timeoutMs: 1800 });
  return r.ok ? r.data : null;
}

async function ensureRunning({ waitMs = 14000 } = {}) {
  let health = await checkHealth();
  if (health && health.windowReady) return { ok: true, launched: false, health };

  if (!health) {
    if (!fs.existsSync(APP_SCRIPT)) {
      return { ok: false, error: `Script do 2TStudio não encontrado em ${APP_SCRIPT}` };
    }
    const py = resolvePythonBin();
    try {
      const child = spawn(py, [APP_SCRIPT], {
        cwd: APP_DIR,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
    } catch (err) {
      return { ok: false, error: `Falha ao abrir 2TStudio: ${err?.message || err}` };
    }
  }

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    health = await checkHealth();
    if (health && health.windowReady) {
      const probe = await evalJs('Boolean(window.mcpStudio && window.timelineEngine)');
      if (probe.ok && probe.result === true) {
        return { ok: true, launched: true, health };
      }
    }
  }
  return { ok: false, error: '2TStudio iniciou, mas a janela/ponte MCP ainda não respondeu a tempo.' };
}

async function evalJs(code) {
  const r = await httpJson(`${BASE_URL}/api/mcp/eval`, { method: 'POST', body: { code }, timeoutMs: 15000 });
  if (!r.ok) return { ok: false, error: r.data?.error || r.error || 'Falha ao avaliar JS no 2TStudio.' };
  return { ok: true, result: r.data?.result };
}

async function callBridge(methodName, args = {}) {
  const ready = await ensureRunning();
  if (!ready.ok) return ready;
  const payload = JSON.stringify(args || {});
  const code = `(function(){ try { if(!window.mcpStudio || typeof window.mcpStudio.${methodName} !== 'function'){ return {ok:false, error:'mcpStudio.${methodName} indisponível.'}; } return window.mcpStudio.${methodName}(${payload}); } catch(e){ return {ok:false, error: String(e && e.message || e)}; } })()`;
  const ev = await evalJs(code);
  if (!ev.ok) return ev;
  return ev.result && typeof ev.result === 'object' ? ev.result : { ok: true, result: ev.result };
}

const TOOLS = [
  {
    name: 'studio_launch',
    description: 'Abre o editor de vídeo 2TStudio com a ponte MCP ativa ou confirma que já está aberto (informa GPU/FFmpeg disponíveis).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'studio_status',
    description: 'Retorna o estado da linha do tempo do 2TStudio: tempo atual, duração total, reproduzindo, marcadores, GPU e clipes em vídeo, áudio, voz e texto.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'studio_import_media',
    description: 'Importa um arquivo local de vídeo (MP4/MOV/WebM/AVI), áudio (MP3/WAV/OGG/M4A) ou imagem (PNG/JPG/WebP) para a linha do tempo do 2TStudio.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Caminho absoluto do arquivo de mídia no Windows' },
        trackType: { type: 'string', description: 'Trilha de destino opcional: video, audio ou voice' },
        startTime: { type: 'number', description: 'Tempo inicial em segundos na linha do tempo (opcional)' },
        duration: { type: 'number', description: 'Duração em segundos (opcional; detecta automaticamente se omitido)' },
        volume: { type: 'number', description: 'Volume do clipe (0.0 a 2.0, padrão 1.0)' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'studio_add_text',
    description: 'Adiciona um título, legenda ou sobreposição de texto na trilha de texto do 2TStudio.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Conteúdo do texto/título' },
        startTime: { type: 'number', description: 'Início em segundos na linha do tempo (opcional)' },
        duration: { type: 'number', description: 'Duração em segundos (padrão 4.0)' },
        fontSize: { type: 'number', description: 'Tamanho da fonte em px (padrão 52)' },
        color: { type: 'string', description: 'Cor do texto em hex (padrão #ffffff)' },
        animation: { type: 'string', description: 'Animação: fade, slide, pop, none' },
        posX: { type: 'number', description: 'Posição horizontal em % (0-100, padrão 50)' },
        posY: { type: 'number', description: 'Posição vertical em % (0-100, padrão 82)' },
      },
      required: ['text'],
    },
  },
  {
    name: 'studio_playback',
    description: 'Controla o player do 2TStudio: play, pause, stop, toggle ou seek para um tempo em segundos.',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', description: 'Operação: play, pause, stop, toggle ou seek' },
        time: { type: 'number', description: 'Tempo em segundos para seek ou play a partir de' },
      },
      required: ['op'],
    },
  },
  {
    name: 'studio_edit',
    description: 'Edita clipes na linha do tempo do 2TStudio: split (dividir/cortar no cursor), delete_selected, undo, redo, add_marker, select_clip, set_volume, set_speed, clear_timeline.',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', description: 'Operação: split, delete_selected, undo, redo, add_marker, select_clip, set_volume, set_speed, clear_timeline' },
        clipId: { type: 'string', description: 'ID do clipe (opcional; usa o selecionado se omitido)' },
        time: { type: 'number', description: 'Tempo em segundos (para split ou add_marker)' },
        value: { type: 'number', description: 'Valor numérico (para set_volume 0..2 ou set_speed 0.25..4)' },
      },
      required: ['op'],
    },
  },
  {
    name: 'studio_add_tts_voiceover',
    description: 'Gera uma narração em Português BR offline usando o Pocket TTS do Tattoo e já insere o áudio automaticamente na trilha de Voz (voice) do 2TStudio!',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Texto falado da narração em português' },
        voice: { type: 'string', description: 'Voz Pocket TTS (padrão rafael)' },
        startTime: { type: 'number', description: 'Posição inicial em segundos na trilha de voz (opcional)' },
        volume: { type: 'number', description: 'Volume da narração (padrão 1.0)' },
      },
      required: ['text'],
    },
  },
  {
    name: 'studio_export_video',
    description: 'Exporta o vídeo da linha do tempo do 2TStudio usando o motor nativo GPU/FFmpeg (MP4, MOV, WebM, AVI, MP3 ou WAV).',
    inputSchema: {
      type: 'object',
      properties: {
        destinationPath: { type: 'string', description: 'Caminho completo de saída (opcional; usa pasta padrão de Vídeos se omitido)' },
        filename: { type: 'string', description: 'Nome do arquivo caso destinationPath não seja informado' },
        format: { type: 'string', description: 'Formato: mp4, mov, webm, avi, mp3, wav (padrão mp4)' },
        resolution: { type: 'string', description: 'Resolução: 1080, 720 ou 480 (padrão 1080)' },
        fps: { type: 'number', description: 'Quadros por segundo: 24, 30 ou 60 (padrão 30)' },
        wait: { type: 'boolean', description: 'Se true, aguarda o FFmpeg finalizar a renderização (padrão false)' },
      },
    },
  },
];

async function executeTool(name, args = {}) {
  switch (name) {
    case 'studio_launch': {
      const r = await ensureRunning({ waitMs: 16000 });
      if (!r.ok) return r;
      const st = await callBridge('getStatus', {});
      return {
        ok: true,
        launched: r.launched,
        gpu: r.health?.gpu || null,
        ffmpegReady: Boolean(r.health?.ffmpegReady),
        message: r.launched ? '2TStudio aberto e conectado via MCP.' : '2TStudio já estava aberto e conectado via MCP.',
        status: st,
      };
    }
    case 'studio_status': {
      const ready = await ensureRunning();
      if (!ready.ok) return ready;
      const st = await callBridge('getStatus', {});
      const renderRes = await httpJson(`${BASE_URL}/api/mcp/render-status`, { timeoutMs: 3000 });
      return { ...st, gpu: ready.health?.gpu || null, render: renderRes.data?.render || null };
    }
    case 'studio_import_media': {
      const ready = await ensureRunning();
      if (!ready.ok) return ready;
      const fp = String(args.filePath || '').trim();
      if (!fp) return { ok: false, error: 'filePath é obrigatório.' };
      const probe = await httpJson(`${BASE_URL}/api/mcp/probe`, { method: 'POST', body: { filePath: fp } });
      if (!probe.ok) return { ok: false, error: probe.data?.error || probe.error || 'Arquivo de mídia não encontrado.' };
      return callBridge('importMediaFile', {
        filePath: probe.data.filePath,
        filename: probe.data.filename,
        trackType: args.trackType,
        startTime: args.startTime,
        duration: args.duration ?? probe.data.duration ?? undefined,
        volume: args.volume,
      });
    }
    case 'studio_add_text':
      return callBridge('addText', args);
    case 'studio_playback':
      return callBridge('playback', args);
    case 'studio_edit':
      return callBridge('edit', args);
    case 'studio_add_tts_voiceover': {
      const text = String(args.text || '').trim();
      if (!text) return { ok: false, error: 'Informe o texto da narração.' };
      const ready = await ensureRunning();
      if (!ready.ok) return ready;

      const tts = await httpJson(`${TATTOO_URL}/api/local-tts/speak`, {
        method: 'POST',
        body: { text, voice: args.voice || 'rafael', format: 'wav' },
        timeoutMs: 30000,
      });
      if (!tts.ok || !tts.data?.audioBase64) {
        return { ok: false, error: tts.data?.error || tts.error || 'Pocket TTS local indisponível no Tattoo.' };
      }

      const wavDir = path.join(os.tmpdir(), '2tstudio_mcp_voice');
      fs.mkdirSync(wavDir, { recursive: true });
      const wavPath = path.join(wavDir, `narracao_pocket_${Date.now()}.wav`);
      fs.writeFileSync(wavPath, Buffer.from(tts.data.audioBase64, 'base64'));

      const imported = await callBridge('importMediaFile', {
        filePath: wavPath,
        filename: `Narração (${text.slice(0, 22)}${text.length > 22 ? '…' : ''})`,
        mediaType: 'audio',
        trackType: 'voice',
        startTime: args.startTime,
        duration: tts.data.durationSec || undefined,
        volume: args.volume ?? 1.0,
      });
      return {
        ...imported,
        wavPath,
        voice: tts.data.voice || args.voice || 'rafael',
        durationSec: tts.data.durationSec,
        message: imported.ok ? `Narração Pocket TTS (${tts.data.durationSec}s) inserida na trilha de Voz do 2TStudio.` : imported.error,
      };
    }
    case 'studio_export_video': {
      const payloadRes = await callBridge('getExportPayload', {
        destinationPath: args.destinationPath,
        filename: args.filename,
        format: args.format || 'mp4',
        resolution: args.resolution || '1080',
        fps: args.fps || 30,
      });
      if (!payloadRes.ok || !payloadRes.projectData) return payloadRes;
      const wait = Boolean(args.wait);
      const expRes = await httpJson(`${BASE_URL}/api/mcp/export-native`, {
        method: 'POST',
        body: { projectData: payloadRes.projectData, wait, timeoutSec: 180 },
        timeoutMs: wait ? 185000 : 15000,
      });
      if (!expRes.ok) return { ok: false, error: expRes.data?.error || expRes.error || 'Erro ao exportar vídeo no 2TStudio.' };
      return expRes.data;
    }
    default:
      return { ok: false, error: `Ferramenta desconhecida: ${name}` };
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: '2tstudio-mcp', version: '1.0.0' },
      },
    });
  }

  if (method === 'ping') {
    return send({ jsonrpc: '2.0', id, result: {} });
  }

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const out = await executeTool(toolName, toolArgs);
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError: out?.ok === false,
        },
      });
    } catch (err) {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err?.message || String(err) }) }],
          isError: true,
        },
      });
    }
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método não suportado: ${method}` },
    });
  }
});

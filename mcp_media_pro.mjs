#!/usr/bin/env node
/**
 * Media Pro — Standard MCP Server (JSON-RPC 2.0 over stdio)
 * Exposes FFmpeg, ImageMagick, yt-dlp, faster-whisper (offline PT-BR STT),
 * Tattoo Stencil generator, and Pocket TTS Video Dubbing to Tattoo Assistant,
 * Antigravity, Claude Desktop, or any MCP client.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKER_SCRIPT = path.join(__dirname, 'media_pro_worker.py');
const TATTOO_URL = process.env.TATTOO_API_URL || 'http://127.0.0.1:3456';
const PYTHON_CANDIDATES = [
  process.env.MEDIA_PRO_PYTHON,
  path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe'),
  'C:\\Users\\Tattoo\\Desktop\\Mark-LVII\\.venv\\Scripts\\python.exe',
  'python',
].filter(Boolean);

function resolvePython() {
  for (const c of PYTHON_CANDIDATES) {
    if (!c.includes('\\') && !c.includes('/')) return c;
    if (fs.existsSync(c)) return c;
  }
  return 'python';
}

function runWorker(op, args = {}, timeoutMs = 300000) {
  return new Promise((resolve) => {
    const py = resolvePython();
    const cleanEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

    const proc = spawn(py, [WORKER_SCRIPT, '--op', op], {
      cwd: __dirname,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: cleanEnv,
    });

    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        try { proc.kill(); } catch {}
        resolve({ ok: false, error: `Timeout em Media Pro (${op})` });
      }
    }, timeoutMs);

    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve({ ok: false, error: err?.message || String(err) });
      }
    });
    proc.on('close', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      try {
        resolve(JSON.parse(last));
      } catch {
        resolve({ ok: false, error: stderr.trim() || stdout.trim() || 'Resposta inválida do worker Media Pro.' });
      }
    });

    try {
      proc.stdin.write(JSON.stringify({ op, args }), 'utf8');
      proc.stdin.end();
    } catch (err) {
      clearTimeout(timer);
      done = true;
      resolve({ ok: false, error: err?.message || String(err) });
    }
  });
}

const TOOLS = [
  {
    name: 'media_status',
    description: 'Verifica status e versões instaladas de FFmpeg, ImageMagick, yt-dlp e faster-whisper neste PC.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'media_ffmpeg_process',
    description: 'Processa vídeo ou áudio com FFmpeg: converter, comprimir para WhatsApp, cortar (trim), cortar em Reels/Shorts 9:16, extrair MP3/WAV, substituir áudio ou queimar legenda .srt.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho absoluto do arquivo de vídeo ou áudio' },
        mode: { type: 'string', description: 'convert, whatsapp, vertical_9_16, trim, extract_audio, replace_audio, burn_subtitles' },
        format: { type: 'string', description: 'Formato de saída (mp4, mp3, wav, webm, mov)' },
        start: { type: 'string', description: 'Tempo inicial para corte (ex: 00:00:10 ou 10)' },
        end: { type: 'string', description: 'Tempo final para corte (ex: 00:00:40 ou 40)' },
        duration: { type: 'string', description: 'Duração do corte em segundos (opcional)' },
        audioPath: { type: 'string', description: 'Caminho do áudio para mode=replace_audio' },
        subtitlePath: { type: 'string', description: 'Caminho do .srt para mode=burn_subtitles' },
        outputPath: { type: 'string', description: 'Caminho de saída opcional (salva em Desktop\\MediaPro_Saida se omitido)' },
      },
      required: ['inputPath', 'mode'],
    },
  },
  {
    name: 'media_magick_image',
    description: 'Manipula imagens com ImageMagick: converter (incluindo SVG do 2T Draw para PNG/PDF 300 DPI), redimensionar, melhorar contraste, remover fundo branco ou aplicar marca d’água em 1 imagem ou em uma pasta inteira.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho da imagem (ou pasta inteira no modo watermark)' },
        mode: { type: 'string', description: 'convert, resize, enhance, remove_bg_white, watermark, tattoo_stencil' },
        format: { type: 'string', description: 'Formato de saída (png, jpg, webp, pdf)' },
        dpi: { type: 'number', description: 'Resolução DPI para impressão/SVG (padrão 300)' },
        width: { type: 'number', description: 'Largura alvo em px (opcional)' },
        height: { type: 'number', description: 'Altura alvo em px (opcional)' },
        quality: { type: 'number', description: 'Qualidade 1-100 (padrão 92)' },
        watermarkPath: { type: 'string', description: 'Caminho da logo PNG para mode=watermark' },
        gravity: { type: 'string', description: 'Posição da marca d’água: SouthEast, SouthWest, NorthEast, Center' },
        opacity: { type: 'number', description: 'Opacidade da marca d’água em % (padrão 75)' },
        outputPath: { type: 'string', description: 'Caminho de saída opcional' },
      },
      required: ['inputPath', 'mode'],
    },
  },
  {
    name: 'media_tattoo_stencil',
    description: 'Transforma qualquer foto ou referência em um decalque/stencil de tatuagem (traço limpo preto no branco em alta resolução 300 DPI) pronto para impressão térmica ou vetorização no 2T Draw.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho da foto de referência' },
        lineStrength: { type: 'number', description: 'Força/espessura do traço (0.6 fino a 2.5 forte; padrão 1.2)' },
        dpi: { type: 'number', description: 'DPI de impressão (padrão 300)' },
        outputPath: { type: 'string', description: 'Caminho de saída opcional' },
      },
      required: ['inputPath'],
    },
  },
  {
    name: 'media_ytdlp_download',
    description: 'Baixa vídeo MP4, só áudio MP3/WAV ou consulta informações de um link do YouTube, Instagram, TikTok, Twitch e outros sites usando yt-dlp.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Link completo do vídeo' },
        audioOnly: { type: 'boolean', description: 'Se true, baixa apenas o áudio (MP3/WAV)' },
        audioFormat: { type: 'string', description: 'mp3 ou wav quando audioOnly=true (padrão mp3)' },
        maxHeight: { type: 'number', description: 'Resolução máxima do vídeo (ex: 720 ou 1080)' },
        infoOnly: { type: 'boolean', description: 'Se true, apenas consulta título, canal e duração sem baixar' },
        outputDir: { type: 'string', description: 'Pasta de destino opcional' },
      },
      required: ['url'],
    },
  },
  {
    name: 'media_whisper_transcribe',
    description: 'Transcreve qualquer áudio (incluindo .ogg do WhatsApp, MP3, WAV) ou vídeo (MP4/MOV) 100% offline na CPU usando faster-whisper e gera legenda .srt automática com timestamps.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho do arquivo de áudio ou vídeo' },
        model: { type: 'string', description: 'Modelo Whisper: tiny, base (padrão rápido), small (mais preciso em PT-BR), medium' },
        language: { type: 'string', description: 'Código do idioma (ex: pt, en; vazio = autodetectar)' },
        saveSrt: { type: 'boolean', description: 'Salvar arquivo de legendas .srt automaticamente (padrão true)' },
        saveTxt: { type: 'boolean', description: 'Salvar transcrição em .txt (padrão false)' },
      },
      required: ['inputPath'],
    },
  },
  {
    name: 'media_dub_video_ptbr',
    description: 'Dubla um vídeo usando o Pocket TTS offline em Português BR do Tattoo e substitui a faixa de áudio com FFmpeg em um único passo.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho do vídeo original' },
        narrationText: { type: 'string', description: 'Texto em português a ser narrado sobre o vídeo' },
        voice: { type: 'string', description: 'Voz Pocket TTS (padrão rafael)' },
        outputPath: { type: 'string', description: 'Caminho do MP4 dublado final (opcional)' },
      },
      required: ['inputPath', 'narrationText'],
    },
  },
  {
    name: 'media_read_document',
    description: 'Lê e converte qualquer documento (Word .docx, Excel .xlsx, PowerPoint .pptx, PDF, HTML, CSV, ZIP) ou página web (URL http/https) para Markdown limpo usando Microsoft MarkItDown (0 MB em segundo plano). Pode salvar o resultado direto no cofre Obsidian SegundoCerebro.',
    inputSchema: {
      type: 'object',
      properties: {
        inputPath: { type: 'string', description: 'Caminho local do arquivo (.docx, .xlsx, .pptx, .pdf, .html, .zip)' },
        url: { type: 'string', description: 'URL de página web (http/https) para extrair artigo limpo em Markdown' },
        maxChars: { type: 'number', description: 'Limite de caracteres retornados (padrão 24000)' },
        saveToObsidian: { type: 'boolean', description: 'Se true, salva automaticamente em SegundoCerebro/05-Pesquisas' },
        obsidianTitle: { type: 'string', description: 'Título opcional da nota no Obsidian' },
      },
    },
  },
  {
    name: 'media_create_document',
    description: 'Cria documentos profissionais no disco: planilhas Excel (.xlsx com cabeçalhos estilizados e fórmulas), apresentações PowerPoint (.pptx em tema escuro moderno) ou orçamentos/relatórios formatados (.html / .md) com 0 MB em segundo plano.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', description: 'xlsx, pptx, html ou md' },
        title: { type: 'string', description: 'Título do documento ou planilha' },
        sheetName: { type: 'string', description: 'Nome da aba (para xlsx)' },
        headers: { type: 'array', items: { type: 'string' }, description: 'Cabeçalhos das colunas (para xlsx)' },
        rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Linhas de dados (array de arrays, para xlsx)' },
        slides: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              subtitle: { type: 'string' },
              bullets: { type: 'array', items: { type: 'string' } }
            }
          },
          description: 'Slides [{title, subtitle, bullets}] (para pptx)'
        },
        content: { type: 'string', description: 'Conteúdo HTML ou Markdown (para html/md)' },
        outputPath: { type: 'string', description: 'Caminho de saída opcional (salva em Desktop\\MediaPro_Saida se omitido)' },
      },
      required: ['format', 'title'],
    },
  },
  {
    name: 'media_youtube_transcript',
    description: 'Extrai a legenda/transcrição completa de qualquer vídeo do YouTube em ~1 segundo sem baixar o MP4 (ideal para resumir vídeos longos e salvar direto no Obsidian 04-Transcricoes).',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Link completo do vídeo do YouTube' },
        maxChars: { type: 'number', description: 'Limite de caracteres retornados (padrão 24000)' },
        saveToObsidian: { type: 'boolean', description: 'Se true, salva a transcrição em SegundoCerebro/04-Transcricoes' },
      },
      required: ['url'],
    },
  },
];

async function executeTool(name, args = {}) {
  switch (name) {
    case 'media_status':
      return runWorker('status', {}, 15000);
    case 'media_ffmpeg_process':
      return runWorker('ffmpeg_process', args, 300000);
    case 'media_magick_image':
      return runWorker('magick_image', args, 120000);
    case 'media_tattoo_stencil':
      return runWorker('magick_image', { ...args, mode: 'tattoo_stencil' }, 120000);
    case 'media_ytdlp_download':
      return runWorker('ytdlp_download', args, 240000);
    case 'media_whisper_transcribe':
      return runWorker('whisper_transcribe', args, 300000);
    case 'media_read_document':
      return runWorker('markitdown', args, 60000);
    case 'media_create_document':
      return runWorker('create_document', args, 45000);
    case 'media_youtube_transcript':
      return runWorker('youtube_transcript', args, 45000);
    case 'media_dub_video_ptbr': {
      const text = String(args.narrationText || '').trim();
      if (!text) return { ok: false, error: 'narrationText é obrigatório.' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35000);
      try {
        const res = await fetch(`${TATTOO_URL}/api/local-tts/speak`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, voice: args.voice || 'rafael', format: 'wav' }),
          signal: controller.signal,
        });
        const tts = await res.json();
        if (!res.ok || !tts.ok || !tts.audioBase64) {
          return { ok: false, error: tts.error || 'Pocket TTS offline indisponível no Tattoo.' };
        }
        const wavPath = path.join(os.tmpdir(), `mediapro_dub_${Date.now()}.wav`);
        fs.writeFileSync(wavPath, Buffer.from(tts.audioBase64, 'base64'));
        const mux = await runWorker('ffmpeg_process', {
          inputPath: args.inputPath,
          mode: 'replace_audio',
          audioPath: wavPath,
          outputPath: args.outputPath,
        }, 180000);
        try { fs.unlinkSync(wavPath); } catch {}
        return { ...mux, voice: tts.voice || 'rafael', audioDurationSec: tts.durationSec };
      } catch (err) {
        return { ok: false, error: `Falha ao gerar dublagem Pocket TTS: ${err?.message || err}` };
      } finally {
        clearTimeout(timer);
      }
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
  try { req = JSON.parse(trimmed); } catch { return; }

  const { id, method, params } = req;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'media-pro-mcp', version: '1.0.0' },
      },
    });
  }

  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });

  if (method === 'tools/call') {
    try {
      const out = await executeTool(params?.name, params?.arguments || {});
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
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Método não suportado: ${method}` } });
  }
});

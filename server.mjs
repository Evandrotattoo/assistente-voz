import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { createAutonomyManager } from './autonomy.mjs';
import { createAutonomyEngine } from './autonomy_engine.mjs';
import { createCdpBrowserController } from './cdp_browser.mjs';
import { createComputerAgent } from './computer_agent.mjs';
import { createPsWorker } from './ps_worker.mjs';
import { createWindowsMcpBridge } from './windows_mcp_bridge.mjs';
import { createBrainOrchestrator } from './brain_orchestrator.mjs';
import { createSpeakerIdManager } from './speaker_id.mjs';
import { createUndoManager } from './undo_manager.mjs';
import { createLlmProviderManager } from './llm_providers.mjs';
import { createDeepResearchEngine } from './deep_research.mjs';
import { createPluginLoader } from './plugin_loader.mjs';
import { createMobileBridge } from './mobile_bridge.mjs';
import { createCanonicalFlowManager } from './canonical_flows.mjs';
import { createPluginForge } from './plugin_forge.mjs';
import { createScreenTimeline } from './screen_timeline.mjs';
import { createMcpHub } from './mcp_hub.mjs';
import { createWhatsAppRemote } from './whatsapp_remote.mjs';
import { createLocalOcrManager } from './local_ocr.mjs';
import { createLocalTtsManager } from './local_tts.mjs';
import { createLocalSttManager } from './local_stt.mjs';
import { createLearnedRulesAndSkills } from './learned_rules.mjs';
import { createCrewAndSentinels } from './crew_subagents.mjs';
import { createRemoteBotsManager } from './remote_bots.mjs';
import { DEFAULT_CUSTOM_WORDS, cleanSpokenTranscript, proofreadPortuguese } from './text_quality.mjs';
import { checkSafeReadPath, checkSafeWritePath, redactSensitiveValue } from './safety_guard.mjs';
import { createEdgeTtsManager } from './edge_tts.mjs';
import {
  windowsNativeOcrFromBase64,
  checkScamMessage,
  getDeepPcHealth,
  runNetworkDnsDiag,
  listPowerPlans,
  setPowerPlan,
  cleanTempSafe,
  quickWindowsRepair,
  wingetListUpgrades,
  wingetInstallOrUpgrade,
  findDuplicateFiles,
  listStartupPrograms,
  WINGET_CATALOG,
  generateStrongPassword,
  quickBackupFolder,
  runEnvironmentProfile,
  manageMedications
} from './zeus_tools.mjs';

// Crucial: Electron spawns server.mjs with ELECTRON_RUN_AS_NODE=1.
// Remove it right after startup so Electron apps opened by Tattoo (Antigravity, VS Code, Discord, etc.) launch their GUI normally!
delete process.env.ELECTRON_RUN_AS_NODE;
delete process.env.ELECTRON_NO_ATTACH_CONSOLE;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.env.TATTOO_DATA_DIR
  ? path.resolve(process.env.TATTOO_DATA_DIR)
  : __dirname;
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
} catch {}

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3456);
const WA_CONTROL_PORT = Number(process.env.WA_CONTROL_PORT || 3457);
const SERVER_BOOT_TIME = Date.now();
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const DATA_PATH = path.join(DATA_DIR, 'data.json');
const DEBUG_TRACE_PATH = path.join(DATA_DIR, 'live_debug.jsonl');
const liveDebugEvents = [];
let debugTraceWriteChain = Promise.resolve();
let debugTraceTotalCount = 0;

function recordDebugTrace(source, event, detail = {}) {
  const safeDetail = redactSensitiveValue(
    detail && typeof detail === 'object' ? detail : { value: String(detail || '') }
  );
  const entry = {
    ts: new Date().toISOString(),
    time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    source: String(source || 'server'),
    event: String(event || 'log'),
    detail: safeDetail
  };
  liveDebugEvents.push(entry);
  debugTraceTotalCount += 1;
  if (liveDebugEvents.length > 300) {
    liveDebugEvents.splice(0, liveDebugEvents.length - 300);
  }
  const serialized = JSON.stringify(entry) + '\n';
  const shouldCompact = debugTraceTotalCount % 100 === 0;
  const compactSnapshot = shouldCompact
    ? liveDebugEvents.map((e) => JSON.stringify(e)).join('\n') + '\n'
    : null;
  debugTraceWriteChain = debugTraceWriteChain
    .then(() =>
      compactSnapshot !== null
        ? fs.promises.writeFile(DEBUG_TRACE_PATH, compactSnapshot, 'utf8')
        : fs.promises.appendFile(DEBUG_TRACE_PATH, serialized, 'utf8')
    )
    .catch(() => {});
  return entry;
}
const BRIDGE_SCRIPT = path.join(__dirname, 'antigravity_bridge.py');
const VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');
const DEFAULT_WORKSPACE = process.env.TATTOO_DATA_DIR
  ? path.join(process.env.USERPROFILE || DATA_DIR, 'Desktop')
  : path.resolve(__dirname, '..');

const DEFAULT_CONFIG = {
  apiKey: '',
  assistantName: 'Tattoo',
  voiceName: 'Charon',
  model: 'gemini-3.1-flash-live-preview',
  brainModel: 'gemini-3.5-flash-lite',
  brainProvider: 'gemini',
  customLlmBaseUrl: '',
  customLlmApiKey: '',
  customLlmModel: '',
  fallbackLlmEnabled: false,
  fallbackLlmProvider: 'ollama',
  mobileRemoteEnabled: false,
  mobileToken: '',
  timelineEnabled: true,
  usePocketTtsTranslator: true,
  pocketTtsVoice: 'rafael',
  hybridBrainMode: true,
  antigravityModel: 'gemini-3.5-flash-lite',
  antigravityWorkspace: DEFAULT_WORKSPACE,
  enableGoogleSearch: false,
  startWithWindows: true,
  voiceVolume: 1.0,
  listenMode: 'wakeword',
  noiseGate: 18,
  nearFieldMic: false,
  systemAudioCancel: true,
  micDeviceId: '',
  soundEffects: true,
  agLiveNarrate: true,
  agFocusMode: false,
  waAutoRead: true,
  waConfirmBeforeSend: false,
  proactiveMonitor: true,
  autoLiveVision: false,
  visionIntervalMs: 3000,
  visionSourceId: '',
  systemPrompt:
    'Você é o Tattoo, o parceiro de voz pessoal do usuário no PC Windows dele. ' +
    'Fale SEMPRE em português do Brasil natural, leve e descontraído — nunca robótico nem formal. Respostas curtas e diretas, sem ler markdown. ' +
    'REGRA OBRIGATÓRIA DE FERRAMENTAS: você TEM autorização total do dono do PC. NUNCA diga que abriu, fechou, minimizou, digitou, clicou, pesquisou ou salvou algo sem ANTES chamar a ferramenta real correspondente! ' +
    'Sempre execute a ferramenta primeiro e só depois confirme falando natural: ' +
    'app_control (abrir/fechar/listar apps como Google Chrome, Bloco de Notas, Antigravity, jogos), ' +
    'window_control (minimizar/maximizar/focar/tela dividida — use minimize + app_name para uma janela e só minimize_all quando pedir "minimizar tudo"), ' +
    'keyboard_and_mouse (digitar o que o usuário falar, pesquisar digitando, teclas/atalhos, mover/clicar/rolar mouse e clicar em botões na tela por visão), ' +
    'files_and_folders (criar/ler .txt no Bloco de Notas, resumir PDFs/documentos recentes com read_document e gerenciar pastas), ' +
    'whatsapp (WhatsApp Web no Google Chrome ou integrado: abrir/focar, abrir conversa, enviar texto, gravar e enviar áudio, tocar ou resumir áudio recebido, ler mensagens não lidas e ler conversas), ' +
    'autonomy_rules (agendamentos recorrentes por horário, Modo Foco/Pomodoro, contatos VIP, hábitos aprendidos e guardião de processos pesados na RAM), ' +
    'autonomous_task (agente multi-passo autônomo na tela, controle de abas do Google Chrome via CDP e leitura direta de páginas), ' +
    'web_and_media (sites, YouTube, busca web, mídia/volume do PC, Google Agenda/Gmail/Drive — nunca para WhatsApp), ' +
    'tasks_and_notes, memory_and_history (memória de longo prazo e conversas anteriores), reminders (alarmes/timers falados), routines (Modo Trabalho, Modo Jogo pro Pyetro, Modo Boa Noite, briefing diário), ' +
    'pc_system (saúde CPU/RAM/disco, briefing diário "Bom dia", desligar/reiniciar/suspender/bloquear, lixeira, print, hora, clipboard), ' +
    'translate_and_vision (ler/traduzir tela de jogos pro Pyetro, extrair/copiar boleto ou chave Pix com extract_code, tradutor de áudio em voz, legenda de música), obs_control, ask_antigravity e tattoo_self (auto-diagnóstico, abrir próprio Menu/abas/configurações, voltar pra esfera, esconder/mostrar, volume da voz, reiniciar ou fechar o próprio Tattoo).'
};

const DEFAULT_DATA = {
  tasks: [],
  notes: []
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const NATIVE_APP_ALIASES = {
  calculadora: { target: 'calc.exe', label: 'Calculadora' },
  calculator: { target: 'calc.exe', label: 'Calculadora' },
  'bloco de notas': { target: 'notepad.exe', label: 'Bloco de Notas' },
  notepad: { target: 'notepad.exe', label: 'Bloco de Notas' },
  paint: { target: 'mspaint.exe', label: 'Paint' },
  explorador: { target: 'explorer.exe', label: 'Explorador de Arquivos' },
  'explorador de arquivos': { target: 'explorer.exe', label: 'Explorador de Arquivos' },
  arquivos: { target: 'explorer.exe', label: 'Explorador de Arquivos' },
  explorer: { target: 'explorer.exe', label: 'Explorador de Arquivos' },
  configuracoes: { target: 'ms-settings:', label: 'Configurações do Windows' },
  settings: { target: 'ms-settings:', label: 'Configurações do Windows' },
  terminal: { target: 'powershell.exe', label: 'Terminal PowerShell' },
  powershell: { target: 'powershell.exe', label: 'Terminal PowerShell' },
  cmd: { target: 'cmd.exe', label: 'Prompt de Comando' },
  'prompt de comando': { target: 'cmd.exe', label: 'Prompt de Comando' },
  'gerenciador de tarefas': { target: 'taskmgr.exe', label: 'Gerenciador de Tarefas' },
  'gerenciador de aplicativos': { target: 'taskmgr.exe', label: 'Gerenciador de Tarefas' },
  'task manager': { target: 'taskmgr.exe', label: 'Gerenciador de Tarefas' },
  taskmgr: { target: 'taskmgr.exe', label: 'Gerenciador de Tarefas' },
  'painel de controle': { target: 'control.exe', label: 'Painel de Controle' },
  'control panel': { target: 'control.exe', label: 'Painel de Controle' },
  captura: { target: 'ms-screenclip:', label: 'Ferramenta de Captura' },
  antigravity: {
    target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe'),
    label: 'Antigravity'
  },
  antigravidade: {
    target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe'),
    label: 'Antigravity'
  },
  'anti gravity': {
    target: path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe'),
    label: 'Antigravity'
  },
  'antigravity ide': { target: 'shell:AppsFolder\\Google.AntigravityIDE', label: 'Antigravity IDE' }
};

const QUERY_SYNONYMS = {
  vscode: 'visual studio code',
  'vs code': 'visual studio code',
  code: 'visual studio code',
  whats: 'whatsapp',
  zap: 'whatsapp',
  chrome: 'google chrome',
  edge: 'microsoft edge',
  word: 'word',
  excel: 'excel',
  powerpoint: 'powerpoint',
  antigravidade: 'antigravity',
  'anti gravity': 'antigravity',
  antigravit: 'antigravity',
  'anti gravidade': 'antigravity'
};

let installedAppsCache = null;
let installedAppsCacheTime = 0;
const APPS_CACHE_TTL_MS = 5 * 60 * 1000;

function collectShortcutsFromDir(dirPath, out, depth = 0) {
  if (depth > 3 || !dirPath || !fs.existsSync(dirPath)) return;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectShortcutsFromDir(full, out, depth + 1);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lnk')) {
      const baseName = entry.name.slice(0, -4);
      out.push({
        name: baseName,
        norm: normalizeText(baseName),
        target: full,
        source: 'shortcut',
        isWebUrl: false
      });
    }
  }
}

function queryStartApps() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-StartApps | ConvertTo-Json -Compress'
      ],
      { timeout: 10000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const items = arr
            .filter((item) => item && item.Name && item.AppID)
            .map((item) => ({
              name: String(item.Name),
              norm: normalizeText(item.Name),
              target: `shell:AppsFolder\\${item.AppID}`,
              appId: String(item.AppID),
              source: 'startapps',
              isWebUrl: /^https?:\/\//i.test(String(item.AppID))
            }));
          resolve(items);
        } catch {
          resolve([]);
        }
      }
    );
  });
}

function queryRegistryAppPaths() {
  return new Promise((resolve) => {
    const ps = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$paths = @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\*')
$out = @()
foreach ($p in $paths) {
  Get-ItemProperty -Path $p -ErrorAction SilentlyContinue | ForEach-Object {
    $exe = $_.'(default)'
    if ($exe) {
      $exe = $exe.Trim('"')
      $keyName = Split-Path $_.PSPath -Leaf
      $name = [System.IO.Path]::GetFileNameWithoutExtension($keyName)
      if ($name -and (Test-Path $exe)) {
        $out += @{ Name = $name; Exe = $exe }
      }
    }
  }
}
$out | ConvertTo-Json -Compress
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 8000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          resolve(
            arr
              .filter((x) => x && x.Name && x.Exe)
              .map((x) => ({
                name: String(x.Name),
                norm: normalizeText(x.Name),
                target: String(x.Exe),
                source: 'reg_exe',
                isWebUrl: false
              }))
          );
        } catch {
          resolve([]);
        }
      }
    );
  });
}

async function getInstalledApps(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && installedAppsCache && now - installedAppsCacheTime < APPS_CACHE_TTL_MS) {
    return installedAppsCache;
  }

  const [startApps, regApps] = await Promise.all([queryStartApps(), queryRegistryAppPaths()]);
  const shortcuts = [];
  const dirs = [
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.USERPROFILE || '', 'Desktop')
  ];
  for (const d of dirs) {
    collectShortcutsFromDir(d, shortcuts);
  }

  // Normalize StartApps entries that already point to a real .exe file
  const normalizedStartApps = startApps.map((item) => {
    if (item.appId && /^[a-zA-Z]:\\.*\.exe$/i.test(item.appId) && fs.existsSync(item.appId)) {
      return { ...item, target: item.appId, source: 'start_exe' };
    }
    return item;
  });

  installedAppsCache = [...normalizedStartApps, ...shortcuts, ...regApps];
  installedAppsCacheTime = now;
  return installedAppsCache;
}

function cleanAppQuery(raw) {
  let q = normalizeText(raw);
  q = q
    .replace(/^(o|a|os|as)\s+/g, '')
    .replace(/^(navegador|browser|aplicativo|programa|app)\s+/g, '')
    .replace(/\s+(navegador|browser|aplicativo|programa|app)$/g, '')
    .trim();
  if (QUERY_SYNONYMS[q]) {
    q = QUERY_SYNONYMS[q];
  }
  return q;
}

function collapseRepeats(str) {
  return String(str || '').replace(/(.)\1+/g, '$1');
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function fuzzySimilarity(a, b) {
  const ca = collapseRepeats(a);
  const cb = collapseRepeats(b);
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const dist = levenshtein(ca, cb);
  return 1 - dist / Math.max(ca.length, cb.length);
}

async function resolveWindowsApp(rawName) {
  const q = cleanAppQuery(rawName);
  if (!q) return null;

  if (NATIVE_APP_ALIASES[q]) {
    const a = NATIVE_APP_ALIASES[q];
    return { name: a.label, target: a.target, source: 'native' };
  }

  const apps = await getInstalledApps();
  const qCollapsed = collapseRepeats(q);
  const tokens = q.split(/\s+/).filter(Boolean);
  let best = null;
  let bestScore = -Infinity;

  for (const app of apps) {
    const n = app.norm;
    if (!n) continue;
    const nCollapsed = collapseRepeats(n);

    let score = 0;
    if (n === q || nCollapsed === qCollapsed) score = 120;
    else if (n.startsWith(q + ' ') || n.startsWith(q) || nCollapsed.startsWith(qCollapsed)) score = 85;
    else if (n.includes(' ' + q + ' ') || n.endsWith(' ' + q)) score = 70;
    else if (n.includes(q) || (qCollapsed.length >= 4 && nCollapsed.includes(qCollapsed))) score = 55;
    else if (tokens.length > 0 && tokens.every((tk) => n.includes(tk) || nCollapsed.includes(collapseRepeats(tk)))) score = 48;
    else {
      // Fuzzy phonetic similarity for speech-to-text typos (e.g. "ânimo"/"animal" -> "Aniimo")
      const simFull = fuzzySimilarity(q, n);
      const nWords = n.split(/\s+/).filter(Boolean);
      let simWord = 0;
      for (const w of nWords) {
        if (Math.abs(w.length - q.length) <= 3) {
          simWord = Math.max(simWord, fuzzySimilarity(q, w));
        }
      }
      const sim = Math.max(simFull, simWord);
      if (sim >= 0.66 && q.length >= 4) {
        score = Math.round(sim * 60);
      } else {
        continue;
      }
    }

    if (app.isWebUrl) score -= 70;
    if (/(uninstall|desinstalar|readme|manual|documentation|ajuda|help|updater|atualizador)/.test(n)) {
      score -= 100;
    }
    if (app.source === 'shortcut') score += 12;
    else if (app.source === 'startapps' && !app.isWebUrl) score += 8;
    // Prefer shorter, cleaner app names when tied
    score -= Math.min(20, Math.abs(n.length - q.length) * 0.3);

    if (score > bestScore) {
      bestScore = score;
      best = app;
    }
  }

  return best && bestScore > 25 ? best : null;
}

class AntigravityBridge {
  constructor() {
    this.child = null;
    this.readyPromise = null;
    this.stdoutBuffer = '';
    this.pending = new Map();
  }

  getPythonPath() {
    return fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python';
  }

  isInstalled() {
    return fs.existsSync(VENV_PYTHON) && fs.existsSync(BRIDGE_SCRIPT);
  }

  ensureStarted() {
    if (this.child && !this.child.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise((resolve, reject) => {
      const py = this.getPythonPath();
      const child = spawn(py, ['-u', BRIDGE_SCRIPT], {
        cwd: __dirname,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
      });

      this.child = child;
      this.stdoutBuffer = '';
      let settledReady = false;

      const readyTimeout = setTimeout(() => {
        if (!settledReady) {
          settledReady = true;
          reject(new Error('Tempo esgotado ao iniciar a ponte do Antigravity.'));
        }
      }, 20000);

      child.stdout.on('data', (chunk) => {
        this.stdoutBuffer += chunk.toString('utf8');
        let idx;
        while ((idx = this.stdoutBuffer.indexOf('\n')) !== -1) {
          const line = this.stdoutBuffer.slice(0, idx).trim();
          this.stdoutBuffer = this.stdoutBuffer.slice(idx + 1);
          if (!line) continue;

          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }

          if (msg.type === 'ready' && !settledReady) {
            settledReady = true;
            clearTimeout(readyTimeout);
            resolve();
            continue;
          }

          if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            entry.resolve(msg);
          }
        }
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8').trim();
        if (text) console.error('[AntigravityBridge stderr]', text);
      });

      child.on('error', (err) => {
        clearTimeout(readyTimeout);
        if (!settledReady) {
          settledReady = true;
          reject(err);
        }
        this.failAllPending(`Erro ao iniciar Python do Antigravity: ${err.message}`);
        this.child = null;
        this.readyPromise = null;
      });

      child.on('exit', (code) => {
        clearTimeout(readyTimeout);
        if (!settledReady) {
          settledReady = true;
          reject(new Error(`Ponte do Antigravity encerrou inesperadamente (código ${code}).`));
        }
        this.failAllPending('A conexão com o agente Antigravity foi reiniciada.');
        this.child = null;
        this.readyPromise = null;
      });
    });

    return this.readyPromise;
  }

  failAllPending(message) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: message });
    }
    this.pending.clear();
  }

  async send(payload, timeoutMs = 180000) {
    await this.ensureStarted();
    const id = crypto.randomUUID().slice(0, 10);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          ok: false,
          error: 'O Antigravity demorou mais que o limite esperado para responder.'
        });
      }, timeoutMs);

      this.pending.set(id, { resolve, timer });
      try {
        this.child.stdin.write(JSON.stringify({ ...payload, id }) + '\n', 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: `Falha ao enviar comando ao Antigravity: ${err.message}` });
      }
    });
  }

  async chat(prompt, cfg) {
    return this.send({
      action: 'chat',
      prompt,
      apiKey: cfg.apiKey,
      workspace: cfg.antigravityWorkspace || DEFAULT_WORKSPACE,
      model: cfg.antigravityModel || 'gemini-3.5-flash-lite'
    });
  }

  async reset() {
    if (!this.child || this.child.killed) {
      return { ok: true, reset: true };
    }
    return this.send({ action: 'reset' }, 15000);
  }

  async ping() {
    return this.send({ action: 'ping' }, 15000);
  }

  shutdown() {
    if (this.child && !this.child.killed) {
      try {
        this.child.stdin.write(JSON.stringify({ action: 'shutdown', id: 'bye' }) + '\n', 'utf8');
      } catch {}
      setTimeout(() => {
        if (this.child && !this.child.killed) {
          this.child.kill();
        }
      }, 400);
    }
  }
}

const liveVisionState = {
  active: false,
  base64: '',
  mimeType: 'image/jpeg',
  width: 0,
  height: 0,
  sourceName: '',
  updatedAt: 0,
  frameCount: 0
};

const antigravity = new AntigravityBridge();
const psWorker = createPsWorker();
psWorker.warmUp();

const localOcr = createLocalOcrManager({
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const localTts = createLocalTtsManager({
  language: 'portuguese',
  defaultVoice: 'rafael',
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const localStt = createLocalSttManager({
  model: 'auto',
  language: 'pt',
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const edgeTts = createEdgeTtsManager({
  defaultVoice: 'pt-BR-AntonioNeural',
  defaultRate: '+6%',
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

async function proofreadOutgoingText(text, context = 'message', { enableAi = true } = {}) {
  const cfg = getConfig();
  const tq = cfg.textQuality || {};
  const customWords = Array.isArray(tq.customWords) && tq.customWords.length ? tq.customWords : DEFAULT_CUSTOM_WORDS;
  const threshold = Number.isFinite(Number(tq.threshold)) ? Number(tq.threshold) : 0.18;
  const aiAllowed = enableAi && tq.autoProofread !== false && Boolean(cfg.apiKey);
  return await proofreadPortuguese(text, {
    llmProviders,
    apiKey: cfg.apiKey || '',
    customWords,
    threshold,
    context,
    enableAi: aiAllowed
  });
}

const autonomy = createAutonomyManager({
  baseDir: DATA_DIR,
  getConfig: () => getConfig(),
  executeTool: (name, args) => executeTool(name, args),
  psWorker,
  getLatestVisionFrame: () => liveVisionState,
  localOcr
});

const cdpBrowser = createCdpBrowserController({ dataDir: DATA_DIR });

const windowsMcp = createWindowsMcpBridge({
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const speakerId = createSpeakerIdManager({
  baseDir: DATA_DIR,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const autonomyEngine = createAutonomyEngine({
  baseDir: DATA_DIR,
  getConfig: () => getConfig(),
  pushProactiveEvent: (kind, text) => pushProactiveEvent(kind, text),
  executeTool: (name, args) => executeTool(name, args),
  getDailyBriefing: () => getDailyBriefing(),
  getSystemStatus: () => autonomy.getSystemStatus(),
  listOpenApps: () => listOpenAppsWindows()
});

const computerAgent = createComputerAgent({
  getConfig: () => getConfig(),
  psWorker,
  autonomy,
  cdpBrowser,
  executeTool: (name, args) => executeTool(name, args),
  pushProactiveEvent: (kind, text) => pushProactiveEvent(kind, text)
});

function getLiveVisionStatus(includeFrame = false) {
  const ageMs = liveVisionState.updatedAt ? Math.max(0, Date.now() - liveVisionState.updatedAt) : null;
  const fresh = Boolean(liveVisionState.active && liveVisionState.base64 && ageMs !== null && ageMs < 15000);
  const cfg = getConfig();
  return {
    ok: true,
    active: Boolean(liveVisionState.active),
    fresh,
    hasFrame: Boolean(liveVisionState.base64),
    ageMs,
    width: liveVisionState.width,
    height: liveVisionState.height,
    sourceName: liveVisionState.sourceName || '',
    frameCount: liveVisionState.frameCount,
    autoLiveVision: cfg.autoLiveVision === true,
    visionIntervalMs: Number(cfg.visionIntervalMs || 2000),
    visionSourceId: cfg.visionSourceId || '',
    ...(includeFrame && liveVisionState.base64
      ? { base64: liveVisionState.base64, mimeType: liveVisionState.mimeType }
      : {})
  };
}

const undoManager = createUndoManager({
  baseDir: DATA_DIR,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const llmProviders = createLlmProviderManager({
  getConfig: () => getConfig()
});

const deepResearch = createDeepResearchEngine({
  baseDir: DATA_DIR,
  llmProviders,
  performWebSearch: (q, openInBrowser = false) => performWebSearch(q, openInBrowser),
  pushProactiveEvent: (kind, text) => pushProactiveEvent(kind, text),
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const pluginLoader = createPluginLoader({
  pluginsDir: path.join(__dirname, 'plugins'),
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const canonicalFlows = createCanonicalFlowManager({
  baseDir: DATA_DIR,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const screenTimeline = createScreenTimeline({
  baseDir: DATA_DIR,
  getConfig: () => getConfig(),
  psWorker,
  cdpBrowser,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const mcpHub = createMcpHub({
  baseDir: DATA_DIR,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

// Real Human Confirmation Gate (45s TTL) for destructive actions
const pendingConfirmations = new Map();

function prunePendingConfirmations() {
  const now = Date.now();
  for (const [id, item] of pendingConfirmations.entries()) {
    if (now > item.expiresAt) pendingConfirmations.delete(id);
  }
}

function createPendingConfirmation({ action, label, execute }) {
  prunePendingConfirmations();
  const id = `cfm_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const entry = {
    id,
    action: String(action || ''),
    label: String(label || action || 'Confirmar ação'),
    createdAt: Date.now(),
    expiresAt: Date.now() + 45000,
    execute
  };
  pendingConfirmations.set(id, entry);
  recordDebugTrace('confirm', 'created', { id, action: entry.action });
  return {
    id: entry.id,
    action: entry.action,
    label: entry.label,
    expiresAt: entry.expiresAt
  };
}

function getPendingConfirmations() {
  prunePendingConfirmations();
  return [...pendingConfirmations.values()].map((c) => ({
    id: c.id,
    action: c.action,
    label: c.label,
    createdAt: c.createdAt,
    expiresAt: c.expiresAt
  }));
}

async function approvePendingConfirmation(id) {
  prunePendingConfirmations();
  const entry = pendingConfirmations.get(id);
  if (!entry) return { ok: false, error: 'Confirmação expirada ou não encontrada.' };
  pendingConfirmations.delete(id);
  recordDebugTrace('confirm', 'approved', { id, action: entry.action });
  return await entry.execute();
}

function cancelPendingConfirmation(id) {
  prunePendingConfirmations();
  const existed = pendingConfirmations.delete(id);
  if (existed) recordDebugTrace('confirm', 'cancelled', { id });
  return { ok: true, cancelled: existed, message: existed ? 'Ação crítica cancelada.' : 'Confirmação já encerrada.' };
}

async function runClipboardAction(mode = 'translate') {
  const cleanMode = String(mode || 'translate').toLowerCase().trim();
  const clip = await psWorker.run('read_clipboard', {}, 5000);
  const rawText = String(clip?.text || '').trim();
  if (!rawText) {
    return { ok: false, error: 'A área de transferência está vazia. Copie algum texto (Ctrl+C) primeiro.' };
  }
  const truncated = rawText.slice(0, 6000);
  const instructions = {
    translate: 'Traduza o texto abaixo para português do Brasil natural e fluente. Se já estiver em português, traduza para inglês natural. Retorne apenas a tradução.',
    summarize: 'Resuma o texto abaixo em português do Brasil em 2 a 4 pontos claros e objetivos.',
    explain: 'Explique o texto abaixo em português do Brasil de forma simples, didática e direta.',
    fix: 'Corrija ortografia, gramática e clareza do texto abaixo mantendo o sentido original. Retorne apenas o texto corrigido.'
  };
  const promptInstr = instructions[cleanMode] || instructions.translate;
  const aiRes = await llmProviders.generateText(`${promptInstr}\n\n---\n${truncated}`, {
    systemText: 'Você é o Tattoo, assistente pessoal no Windows. Seja claro, preciso e direto.',
    temperature: 0.2,
    maxTokens: 900
  });
  if (!aiRes.ok) {
    return { ok: false, error: aiRes.error || 'Falha ao processar o texto da área de transferência.' };
  }
  return {
    ok: true,
    mode: cleanMode,
    originalPreview: truncated.slice(0, 180),
    result: aiRes.text,
    message: aiRes.text
  };
}

const pluginForge = createPluginForge({
  pluginsDir: path.join(__dirname, 'plugins'),
  llmProviders,
  pluginLoader,
  createPendingConfirmation,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const learnedRules = createLearnedRulesAndSkills({ dataDir: DATA_DIR });

let brainOrchestrator = null;
const crewAndSentinels = createCrewAndSentinels({
  dataDir: DATA_DIR,
  executeBrainTask: (params) => brainOrchestrator.execute(params),
  onProactiveEvent: (ev) => pushProactiveEvent(ev.kind || 'crew_done', ev.message || ev.title || ''),
  logEvent: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const remoteBots = createRemoteBotsManager({
  dataDir: DATA_DIR,
  executeBrainTask: (params) => brainOrchestrator.execute(params),
  captureScreenBase64: () => autonomy.captureScreenPngBase64(),
  logEvent: (source, event, detail) => recordDebugTrace(source, event, detail)
});

brainOrchestrator = createBrainOrchestrator({
  getConfig: () => getConfig(),
  saveConfig: (partial) => saveConfig({ ...getConfig(), ...(partial || {}) }),
  executeTool: (name, args) => executeTool(name, args),
  performWebSearch: (q, openInBrowser = false) => performWebSearch(q, openInBrowser),
  windowsMcp,
  cdpBrowser,
  autonomy,
  autonomyEngine,
  llmProviders,
  undoManager,
  deepResearch,
  pluginLoader,
  canonicalFlows,
  pluginForge,
  screenTimeline,
  mcpHub,
  learnedRules,
  crewAndSentinels,
  pushProactiveEvent: (kind, text, payload = null) => pushProactiveEvent(kind, text, payload),
  runClipboardAction,
  getLatestVisionFrame: () => liveVisionState,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const whatsappRemote = createWhatsAppRemote({
  baseDir: DATA_DIR,
  getBrainOrchestrator: () => brainOrchestrator,
  sendWhatsAppReply: async (contact, message) => {
    await callWhatsAppController('/send-text', {
      method: 'POST',
      body: { contact, message },
      timeoutMs: 12000
    }).catch(() => {});
  },
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const mobileBridge = createMobileBridge({
  publicDir: PUBLIC_DIR,
  port: Number(process.env.MOBILE_PORT || 3458),
  getConfig: () => getConfig(),
  saveConfig: (partial) => saveConfig(partial),
  getBrainOrchestrator: () => brainOrchestrator,
  executeTool: (name, args) => executeTool(name, args),
  undoManager,
  deepResearch,
  autonomyEngine,
  pluginLoader,
  runClipboardAction,
  onLog: (source, event, detail) => recordDebugTrace(source, event, detail)
});

const CLOSE_APP_ALIASES = {
  calculadora: ['calculatorapp', 'calc'],
  calculator: ['calculatorapp', 'calc'],
  'bloco de notas': ['notepad'],
  notepad: ['notepad'],
  paint: ['mspaint'],
  chrome: ['chrome'],
  'google chrome': ['chrome'],
  edge: ['msedge'],
  'microsoft edge': ['msedge'],
  vivaldi: ['vivaldi'],
  firefox: ['firefox'],
  opera: ['opera'],
  brave: ['brave'],
  'vs code': ['code'],
  vscode: ['code'],
  'visual studio code': ['code'],
  whatsapp: ['whatsapp'],
  whats: ['whatsapp'],
  zap: ['whatsapp'],
  discord: ['discord'],
  spotify: ['spotify'],
  telegram: ['telegram'],
  word: ['winword'],
  excel: ['excel'],
  powerpoint: ['powerpnt'],
  antigravity: ['antigravity'],
  antigravidade: ['antigravity'],
  'anti gravity': ['antigravity'],
  'gerenciador de tarefas': ['taskmgr'],
  'task manager': ['taskmgr'],
  teams: ['ms-teams', 'teams'],
  steam: ['steam'],
  terminal: ['windowsterminal', 'powershell', 'cmd'],
  powershell: ['powershell', 'windowsterminal'],
  captura: ['snippingtool', 'screenclippinghost'],
  antigravity: ['antigravity'],
  antigravidade: ['antigravity'],
  'anti gravity': ['antigravity'],
  antigravit: ['antigravity'],
  'antigravity ide': ['antigravity']
};

const PROTECTED_PROCESSES = new Set([
  'system',
  'idle',
  'explorer',
  'csrss',
  'wininit',
  'winlogon',
  'services',
  'lsass',
  'svchost',
  'dwm',
  'smss',
  'taskmgr',
  'conhost',
  'sihost',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'searchhost',
  'textinputhost',
  'ctfmon',
  'audiodg',
  'spoolsv',
  'electron',
  'node'
]);

function listOpenAppsWindows(query = '') {
  const q = cleanAppQuery(query || '').replace(/\s+/g, '');
  return new Promise((resolve) => {
    const ps = q
      ? `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $q='${q.replace(/'/g, "''")}'; Get-Process | Where-Object { ($_.ProcessName -replace '[^a-zA-Z0-9]','').ToLowerInvariant().Contains($q) -or ($_.MainWindowTitle -and ($_.MainWindowTitle -replace '[^a-zA-Z0-9]','').ToLowerInvariant().Contains($q)) } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress`
      : '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } | Select-Object Id, ProcessName, MainWindowTitle | ConvertTo-Json -Compress';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 8000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve({ ok: true, count: 0, apps: [] });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          const apps = arr
            .filter((p) => p && p.ProcessName && !PROTECTED_PROCESSES.has(String(p.ProcessName).toLowerCase()))
            .map((p) => ({
              id: p.Id,
              processName: String(p.ProcessName),
              title: String(p.MainWindowTitle || '')
            }));
          resolve({ ok: true, count: apps.length, apps });
        } catch {
          resolve({ ok: true, count: 0, apps: [] });
        }
      }
    );
  });
}

function closeWindowsApp(rawName) {
  return new Promise((resolve) => {
    const q = cleanAppQuery(rawName);
    if (!q) {
      resolve({ ok: false, error: 'Informe qual aplicativo deseja fechar.' });
      return;
    }

    const aliasTargets = CLOSE_APP_ALIASES[q] || [];
    const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
    const psScript = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
function Norm([string]$s) {
  if (-not $s) { return '' }
  $d = $s.Normalize([System.Text.NormalizationForm]::FormD)
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $d.ToCharArray()) {
    if ([System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch) -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
      [void]$sb.Append($ch)
    }
  }
  return $sb.ToString().ToLowerInvariant().Trim()
}

$q = $env:AURA_CLOSE_QUERY
$qNoSpace = ($q -replace '\s+', '')
$aliases = @()
if ($env:AURA_CLOSE_ALIASES) { $aliases = $env:AURA_CLOSE_ALIASES.Split(',') | Where-Object { $_ } }
$tokens = @()
if ($env:AURA_CLOSE_TOKENS) { $tokens = $env:AURA_CLOSE_TOKENS.Split(',') | Where-Object { $_ } }
$protected = @('system','idle','explorer','csrss','wininit','winlogon','services','lsass','svchost','dwm','smss','taskmgr','conhost','sihost','shellexperiencehost','startmenuexperiencehost','searchhost','textinputhost','ctfmon','audiodg','spoolsv','electron','node')

$all = Get-Process -ErrorAction SilentlyContinue
$matched = @()
$openTitles = @()
foreach ($p in $all) {
  $pn = $p.ProcessName.ToLowerInvariant()
  $pnNoSpace = ($pn -replace '[^a-z0-9]', '')
  if ($protected -contains $pn) { continue }
  $title = ''
  try { if ($p.MainWindowTitle) { $title = Norm $p.MainWindowTitle } } catch {}
  if ($title) { $openTitles += "$($p.ProcessName) ($($p.MainWindowTitle))" }
  $desc = ''
  try {
    $fv = $p.MainModule.FileVersionInfo
    if ($fv) { $desc = Norm ("$($fv.ProductName) $($fv.FileDescription)") }
  } catch {}

  $hit = $false
  if ($aliases -contains $pn) { $hit = $true }
  elseif ($pn -eq $q -or $pn.Contains($q) -or ($qNoSpace.Length -ge 3 -and $pnNoSpace.Contains($qNoSpace))) { $hit = $true }
  elseif ($title -and ($title.Contains($q) -or ($qNoSpace.Length -ge 3 -and ($title -replace '[^a-z0-9]', '').Contains($qNoSpace)))) { $hit = $true }
  elseif ($desc -and ($desc.Contains($q) -or ($qNoSpace.Length -ge 3 -and ($desc -replace '[^a-z0-9]', '').Contains($qNoSpace)))) { $hit = $true }
  elseif ($tokens.Count -gt 1) {
    $hay = "$pn $title $desc"
    $allOk = $true
    foreach ($tk in $tokens) { if (-not $hay.Contains($tk)) { $allOk = $false; break } }
    if ($allOk) { $hit = $true }
  }
  if ($hit) { $matched += $p }
}

if ($matched.Count -eq 0) {
  $uniqueOpen = @($openTitles | Select-Object -Unique -First 15)
  @{
    ok = $false
    status = 'NAO_ENCONTRADO'
    error = "Nenhum aplicativo aberto encontrado com o nome '$q'."
    openAppsNow = $uniqueOpen
  } | ConvertTo-Json -Compress
  exit 0
}

$names = @($matched | Select-Object -ExpandProperty ProcessName -Unique)
foreach ($p in $matched) {
  try { $null = $p.CloseMainWindow() } catch {}
}
Start-Sleep -Milliseconds 500
foreach ($p in $matched) {
  try {
    if (-not $p.HasExited) {
      Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
      $null = & taskkill.exe /PID $p.Id /T /F 2>$null
    }
  } catch {}
}
foreach ($n in $names) {
  if ($protected -notcontains $n.ToLowerInvariant()) {
    try { $null = & taskkill.exe /IM "$n.exe" /T /F 2>$null } catch {}
  }
}

# Poll up to 1200ms (returns immediately once all matched processes exit)
$stillAlive = @()
for ($chk = 0; $chk -lt 6; $chk++) {
  Start-Sleep -Milliseconds 200
  $stillAlive = @()
  $after = Get-Process -ErrorAction SilentlyContinue
  foreach ($p in $after) {
    $pn = $p.ProcessName.ToLowerInvariant()
    if ($protected -contains $pn) { continue }
    $pnNoSpace = ($pn -replace '[^a-z0-9]', '')
    if (($names -contains $p.ProcessName) -or ($qNoSpace.Length -ge 3 -and $pnNoSpace.Contains($qNoSpace))) {
      $stillAlive += $p
    }
  }
  if ($stillAlive.Count -eq 0) { break }
}

if ($stillAlive.Count -gt 0) {
  $stillNames = @($stillAlive | Select-Object -ExpandProperty ProcessName -Unique)
  @{
    ok = $false
    status = 'AINDA_EM_EXECUCAO'
    stillRunning = $stillNames
    remainingCount = $stillAlive.Count
    error = "Não consegui encerrar completamente ($($stillNames -join ', ')) — ele continua rodando no Gerenciador de Tarefas (pode exigir permissão de administrador ou ter um serviço do Windows reiniciando o processo)."
  } | ConvertTo-Json -Compress
  exit 0
}

@{
  ok = $true
  status = 'FECHADO_COM_SUCESSO'
  closed = $names
  count = $matched.Count
  message = "Confirmado: $($names -join ', ') foi encerrado e não está mais em execução."
} | ConvertTo-Json -Compress
`;

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        timeout: 12000,
        env: {
          ...process.env,
          AURA_CLOSE_QUERY: q,
          AURA_CLOSE_ALIASES: aliasTargets.join(','),
          AURA_CLOSE_TOKENS: tokens.join(',')
        }
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ ok: false, error: `Não foi possível fechar "${rawName}".` });
          return;
        }
        try {
          // Extract the last JSON line cleanly in case PowerShell emitted any extra text
          const lines = stdout
            .trim()
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const lastJson = [...lines].reverse().find((l) => l.startsWith('{'));
          resolve(lastJson ? JSON.parse(lastJson) : { ok: true, status: 'FECHADO_COM_SUCESSO', closed: [rawName], message: `Aplicativo ${rawName} fechado com sucesso.` });
        } catch {
          resolve({ ok: true, status: 'FECHADO_COM_SUCESSO', closed: [rawName], message: `Aplicativo ${rawName} fechado com sucesso.` });
        }
      }
    );
  });
}

const OBS_CANDIDATE_PATHS = [
  'C:\\Program Files\\obs-studio\\bin\\64bit\\obs64.exe',
  'C:\\Program Files (x86)\\obs-studio\\bin\\64bit\\obs64.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Programs', 'obs-studio', 'bin', '64bit', 'obs64.exe')
];

function findObsExe() {
  for (const p of OBS_CANDIDATE_PATHS) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function readObsWebSocketConfig() {
  const cfgPath = path.join(
    process.env.APPDATA || '',
    'obs-studio',
    'plugin_config',
    'obs-websocket',
    'config.json'
  );
  try {
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return {
      enabled: raw.server_enabled !== false,
      port: Number(raw.server_port || 4455),
      password: String(raw.server_password || ''),
      authRequired: Boolean(raw.auth_required)
    };
  } catch {
    return null;
  }
}

function sendObsWebSocketRequest(requestType) {
  return new Promise((resolve) => {
    const wsCfg = readObsWebSocketConfig() || { enabled: true, port: 4455, password: '', authRequired: false };
    if (!wsCfg.enabled) {
      resolve({ ok: false, reason: 'ws_disabled' });
      return;
    }

    let settled = false;
    const finish = (res) => {
      if (!settled) {
        settled = true;
        try {
          socket.close();
        } catch {}
        resolve(res);
      }
    };

    const timer = setTimeout(() => finish({ ok: false, reason: 'ws_timeout' }), 4000);
    let socket;
    try {
      socket = new WebSocket(`ws://127.0.0.1:${wsCfg.port}`);
    } catch {
      clearTimeout(timer);
      resolve({ ok: false, reason: 'ws_connect_failed' });
      return;
    }

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      finish({ ok: false, reason: 'ws_unavailable' });
    });

    socket.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }

      // Op 0: Hello -> send Op 1 Identify
      if (msg.op === 0) {
        const identify = { rpcVersion: 1 };
        const auth = msg.d?.authentication;
        if (auth && wsCfg.password) {
          const secret = crypto
            .createHash('sha256')
            .update(wsCfg.password + auth.salt)
            .digest('base64');
          identify.authentication = crypto
            .createHash('sha256')
            .update(secret + auth.challenge)
            .digest('base64');
        }
        socket.send(JSON.stringify({ op: 1, d: identify }));
        return;
      }

      // Op 2: Identified -> send Op 6 Request
      if (msg.op === 2) {
        socket.send(
          JSON.stringify({
            op: 6,
            d: { requestType, requestId: 'aura-obs-1' }
          })
        );
        return;
      }

      // Op 7: RequestResponse
      if (msg.op === 7 && msg.d?.requestId === 'aura-obs-1') {
        clearTimeout(timer);
        const st = msg.d.requestStatus || {};
        if (st.result) {
          finish({ ok: true, responseData: msg.d.responseData || {} });
        } else {
          finish({ ok: false, reason: st.comment || `OBS code ${st.code}` });
        }
      }
    });
  });
}

function isObsRunning() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'if (Get-Process -Name obs64,obs32 -ErrorAction SilentlyContinue) { "1" } else { "0" }'
      ],
      { timeout: 4000 },
      (_err, stdout) => resolve((stdout || '').trim() === '1')
    );
  });
}

async function controlObs(action) {
  const act = normalizeText(action || 'start_recording');
  const obsExe = findObsExe();
  if (!obsExe) {
    return { ok: false, error: 'OBS Studio não foi encontrado instalado em Program Files.' };
  }

  const running = await isObsRunning();

  if (act === 'status' || act === 'estado') {
    if (!running) {
      return {
        ok: true,
        installed: true,
        running: false,
        recording: false,
        webSocketConnected: false,
        message: 'O OBS Studio está instalado, mas fechado no momento.'
      };
    }
    const wsRes = await sendObsWebSocketRequest('GetRecordStatus').catch(() => ({ ok: false }));
    if (wsRes?.ok) {
      const rec = Boolean(wsRes.responseData?.outputActive);
      const paused = Boolean(wsRes.responseData?.outputPaused);
      return {
        ok: true,
        installed: true,
        running: true,
        recording: rec,
        paused,
        webSocketConnected: true,
        message: rec
          ? paused
            ? 'O OBS Studio está aberto com a gravação pausada.'
            : 'O OBS Studio está aberto e gravando agora.'
          : 'O OBS Studio está aberto e pronto (não está gravando no momento).'
      };
    }
    return {
      ok: true,
      installed: true,
      running: true,
      recording: null,
      webSocketConnected: false,
      message: 'O OBS Studio está aberto (ative o Servidor WebSocket no OBS para ver se está gravando).'
    };
  }

  if (act === 'toggle_recording' || act === 'alternar_gravacao') {
    if (!running) {
      return await controlObs('start_recording');
    }
    const wsRes = await sendObsWebSocketRequest('ToggleRecord');
    if (wsRes.ok) {
      const active = wsRes.responseData?.outputActive;
      return {
        ok: true,
        status: active ? 'GRAVACAO_INICIADA' : 'GRAVACAO_PARADA',
        recording: Boolean(active),
        message: active ? 'Pronto! Gravação iniciada no OBS Studio.' : 'Pronto! Gravação alternada/parada no OBS Studio.'
      };
    }
    return {
      ok: false,
      error: 'Ative o Servidor WebSocket em OBS -> Ferramentas -> Configurações do Servidor WebSocket para alternar gravação por voz.'
    };
  }

  if (act === 'start_recording' || act === 'record' || act === 'iniciar') {
    if (!running) {
      return await new Promise((resolve) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Start-Process -FilePath $env:AURA_OBS -WorkingDirectory $env:AURA_OBS_DIR -ArgumentList "--startrecording"'
          ],
          {
            env: { ...process.env, AURA_OBS: obsExe, AURA_OBS_DIR: path.dirname(obsExe) },
            timeout: 8000
          },
          (err) => {
            if (err) {
              resolve({ ok: false, error: 'Não foi possível abrir o OBS Studio.' });
              return;
            }
            resolve({
              ok: true,
              status: 'GRAVACAO_INICIADA',
              message: 'Pronto! Abri o OBS Studio e a gravação de tela já foi iniciada automaticamente.'
            });
          }
        );
      });
    }

    // Already running: try OBS WebSocket v5
    const wsRes = await sendObsWebSocketRequest('StartRecord');
    if (wsRes.ok) {
      return {
        ok: true,
        status: 'GRAVACAO_INICIADA',
        message: 'Pronto! Gravação de tela iniciada no OBS Studio.'
      };
    }
    return {
      ok: false,
      error:
        'O OBS Studio já está aberto, mas o Servidor WebSocket do OBS não está ativado. Para controlar o OBS já aberto por voz, ative em OBS -> Ferramentas -> Configurações do Servidor WebSocket -> Ativar Servidor WebSocket (ou feche o OBS e peça para eu abrir gravando).'
    };
  }

  if (act === 'stop_recording' || act === 'stop' || act === 'parar') {
    if (!running) {
      return { ok: false, error: 'O OBS Studio não está aberto no momento.' };
    }
    const wsRes = await sendObsWebSocketRequest('StopRecord');
    if (wsRes.ok) {
      const outputPath = wsRes.responseData?.outputPath || '';
      return {
        ok: true,
        status: 'GRAVACAO_PARADA',
        outputPath,
        message: outputPath
          ? `Pronto! Gravação parada e vídeo salvo em ${outputPath}.`
          : 'Pronto! A gravação no OBS Studio foi parada e salva.'
      };
    }
    return {
      ok: false,
      error:
        'Para parar a gravação sem fechar o OBS, ative o Servidor WebSocket em OBS -> Ferramentas -> Configurações do Servidor WebSocket. Se quiser, posso fechar o OBS agora para finalizar.'
    };
  }

  if (act === 'pause_recording' || act === 'pause' || act === 'pausar') {
    if (!running) return { ok: false, error: 'O OBS Studio não está aberto.' };
    const wsRes = await sendObsWebSocketRequest('ToggleRecordPause');
    if (wsRes.ok) {
      return { ok: true, status: 'PAUSA_ALTERNADA', message: 'Pronto! Pausa da gravação no OBS alternada.' };
    }
    return {
      ok: false,
      error: 'Ative o Servidor WebSocket em OBS -> Ferramentas -> Configurações do Servidor WebSocket para pausar/retomar por voz.'
    };
  }

  if (act === 'open' || act === 'open_obs' || act === 'abrir') {
    const res = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Start-Process -FilePath $env:AURA_OBS -WorkingDirectory $env:AURA_OBS_DIR'
        ],
        {
          env: { ...process.env, AURA_OBS: obsExe, AURA_OBS_DIR: path.dirname(obsExe) },
          timeout: 8000
        },
        (err) => resolve({ ok: !err })
      );
    });
    return res.ok
      ? { ok: true, status: 'ABERTO_COM_SUCESSO', message: 'Pronto! OBS Studio aberto.' }
      : { ok: false, error: 'Não foi possível abrir o OBS Studio.' };
  }

  if (act === 'close' || act === 'fechar') {
    if (running) {
      await sendObsWebSocketRequest('StopRecord').catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
    }
    return await closeWindowsApp('obs64');
  }

  return { ok: false, error: `Ação do OBS não reconhecida: ${action}` };
}

function takeScreenshotWindows(customName = '') {
  return new Promise((resolve) => {
    const safePrefix = String(customName || '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    const ps = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DpiUtil {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][DpiUtil]::SetProcessDPIAware()

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($screen.Width, $screen.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
$g.Dispose()

$pics = [Environment]::GetFolderPath('MyPictures')
$dir = Join-Path $pics 'Screenshots'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
$stamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
$prefix = if ($env:AURA_SHOT_NAME) { $env:AURA_SHOT_NAME } else { 'Aura_Print' }
$filePath = Join-Path $dir ($prefix + '_' + $stamp + '.png')
$bmp.Save($filePath, [System.Drawing.Imaging.ImageFormat]::Png)

$copied = $false
try {
  [System.Windows.Forms.Clipboard]::SetImage($bmp)
  $copied = $true
} catch {}
$bmp.Dispose()

@{
  ok = $true
  status = 'PRINT_CAPTURADO'
  filePath = $filePath
  resolution = "$($screen.Width)x$($screen.Height)"
  copiedToClipboard = $copied
  message = "Pronto! Print da tela salvo em $filePath e copiado para a area de transferencia."
} | ConvertTo-Json -Compress
`;

    execFile(
      'powershell.exe',
      ['-STA', '-NoProfile', '-NonInteractive', '-Command', ps],
      {
        timeout: 10000,
        env: { ...process.env, AURA_SHOT_NAME: safePrefix }
      },
      (err, stdout, stderr) => {
        if (err || !stdout) {
          resolve({
            ok: false,
            error: `Não foi possível capturar o print da tela: ${(stderr || err?.message || '').trim().slice(0, 150)}`
          });
          return;
        }
        try {
          const lines = stdout
            .trim()
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const lastJson = [...lines].reverse().find((l) => l.startsWith('{'));
          resolve(lastJson ? JSON.parse(lastJson) : { ok: false, error: 'Resposta inválida ao tirar print.' });
        } catch {
          resolve({ ok: false, error: 'Erro ao interpretar resultado do print.' });
        }
      }
    );
  });
}

async function readActiveTabOrScreen({ query = '', focus = '', translate = false } = {}) {
  const cfg = getConfig();
  // 1. Try reading real DOM text directly from the Chrome tab via CDP (clean, full article text!)
  try {
    const tabRes = await cdpBrowser.readTabText(query || '', 5500);
    const rawPageText = String(tabRes?.text || '').trim();
    if (tabRes?.ok && rawPageText.length >= 60) {
      const title = String(tabRes.title || '').trim();
      const canUseLlm = Boolean(cfg.apiKey || (cfg.brainProvider && cfg.brainProvider !== 'gemini'));
      if (canUseLlm) {
        const prompt = translate
          ? `Traduza fielmente para português do Brasil natural (pronto para ser lido em voz alta, sem markdown nem URLs) o conteúdo principal desta página web${title ? ` ("${title}")` : ''}` +
            (focus ? `, focando em: ${focus}` : '') +
            `. Remova menus de navegação, avisos de cookies e rodapés, preservando o texto principal:\n\n${rawPageText.slice(0, 4800)}`
          : `Extraia e limpe para leitura em voz alta (em português, sem markdown, sem menus de navegação, sem avisos de cookies e sem URLs) o conteúdo textual principal desta página web${title ? ` ("${title}")` : ''}` +
            (focus ? `, focando em: ${focus}` : '') +
            `. Preserve o texto real em vez de resumir em 1 frase curta (se o texto estiver em outro idioma, traduza naturalmente para português do Brasil):\n\n${rawPageText.slice(0, 4800)}`;
        const aiRes = await llmProviders.generateText(prompt, { temperature: 0.15, maxTokens: 1100 }).catch(() => null);
        const cleaned = String(aiRes?.text || '').replace(/[*_`#]/g, '').trim();
        if (aiRes?.ok && cleaned.length >= 20) {
          return {
            ok: true,
            readAloud: true,
            source: 'chrome_cdp',
            title,
            url: tabRes.url || '',
            text: cleaned,
            message: cleaned
          };
        }
      }
      const fallbackText = rawPageText.replace(/\s+/g, ' ').trim().slice(0, 3500);
      return {
        ok: true,
        readAloud: true,
        source: 'chrome_cdp',
        title,
        url: tabRes.url || '',
        text: fallbackText,
        message: fallbackText
      };
    }
  } catch {}

  // 2. Fallback seamlessly to fresh screen vision reading (works for Vivaldi, Edge, Firefox, PDFs, Antigravity, games!)
  return await autonomy.readScreenTextAloud({
    focus: focus || query || '',
    translateToPtBr: Boolean(translate)
  });
}

// --- Native Windows Printing (.NET System.Drawing.Printing + Shell Print Verb) ---
function listWindowsPrinters() {
  return new Promise((resolve) => {
    const script = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$ps = New-Object System.Drawing.Printing.PrinterSettings
$list = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters)
@{
  ok = $true
  defaultPrinter = [string]$ps.PrinterName
  isValid = [bool]$ps.IsValid
  printers = $list
} | ConvertTo-Json -Depth 3 -Compress
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 8000, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err || !stdout) {
          resolve({
            ok: false,
            defaultPrinter: '',
            printers: [],
            error: `Não consegui consultar as impressoras do Windows: ${(stderr || err?.message || '').trim().slice(0, 140)}`
          });
          return;
        }
        try {
          const line = stdout.trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
          const parsed = line ? JSON.parse(line) : null;
          const printers = Array.isArray(parsed?.printers)
            ? parsed.printers
            : parsed?.printers
              ? [String(parsed.printers)]
              : [];
          const def = String(parsed?.defaultPrinter || printers[0] || '');
          resolve({
            ok: true,
            defaultPrinter: def,
            isValid: Boolean(parsed?.isValid),
            printers,
            message: printers.length
              ? `Impressoras disponíveis: ${printers.join(', ')}. Padrão: ${def || printers[0]}.`
              : 'Nenhuma impressora instalada encontrada no Windows.'
          });
        } catch {
          resolve({ ok: false, defaultPrinter: '', printers: [], error: 'Erro ao ler a lista de impressoras.' });
        }
      }
    );
  });
}

function resolvePrintableFilePath({ file_path = '', filename = '', folder = '' } = {}) {
  const folders = getKnownUserFolders();
  const rawPath = String(file_path || '').trim().replace(/^["']|["']$/g, '');
  if (rawPath) {
    const directCandidates = [
      rawPath,
      path.join(folders.desktop, rawPath),
      path.join(folders.downloads, rawPath),
      path.join(folders.documents, rawPath),
      path.join(folders.pictures, rawPath)
    ];
    for (const c of directCandidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const guard = checkSafeReadPath(c);
        if (!guard.safe) return { ok: false, error: guard.reason };
        return { ok: true, fullPath: c, name: path.basename(c) };
      }
    }
  }

  const queryRaw = String(filename || (rawPath ? path.basename(rawPath) : '') || '').trim();
  const normQuery = normalizeText(queryRaw);
  const normFolder = normalizeText(folder || '');
  const searchDirs = [];
  if (normFolder.includes('desktop') || normFolder.includes('area')) searchDirs.push(folders.desktop);
  else if (normFolder.includes('down')) searchDirs.push(folders.downloads);
  else if (normFolder.includes('doc')) searchDirs.push(folders.documents);
  else if (normFolder.includes('imag') || normFolder.includes('pic') || normFolder.includes('foto')) searchDirs.push(folders.pictures);
  else searchDirs.push(folders.desktop, folders.downloads, folders.pictures, folders.documents);

  const printableExts = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff', '.webp', '.svg', '.pdf', '.txt', '.docx', '.xlsx', '.rtf']);
  const ignoredDirs = new Set(['node_modules', '.venv', '.git', '__pycache__', '.cache']);
  const matches = [];

  function walk(dir, depth = 0) {
    if (!dir || depth > 2 || !fs.existsSync(dir)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 2 && !ignoredDirs.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          walk(fullPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!printableExts.has(ext)) continue;
      if (!checkSafeReadPath(fullPath).safe) continue;
      try {
        const st = fs.statSync(fullPath);
        if (st.size === 0) continue;
        matches.push({ name: entry.name, norm: normalizeText(entry.name), fullPath, ext, mtimeMs: st.mtimeMs });
      } catch {}
    }
  }

  for (const d of searchDirs) walk(d, 0);

  let picked = null;
  if (normQuery) {
    const tokens = normQuery.replace(/\.(png|jpg|jpeg|pdf|svg|bmp|webp)$/i, '').split(/[\s_-]+/).filter((t) => t.length >= 2);
    const exact = matches.filter((m) => m.norm === normQuery || m.norm.includes(normQuery)).sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (exact[0]) {
      picked = exact[0];
    } else if (tokens.length > 0) {
      const scored = matches
        .filter((m) => tokens.every((t) => m.norm.includes(t)))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      picked = scored[0] || null;
    }
  } else {
    const imgs = matches.filter((m) => ['.png', '.jpg', '.jpeg', '.svg', '.pdf'].includes(m.ext)).sort((a, b) => b.mtimeMs - a.mtimeMs);
    picked = imgs[0] || matches.sort((a, b) => b.mtimeMs - a.mtimeMs)[0] || null;
  }

  if (!picked) {
    return {
      ok: false,
      error: queryRaw
        ? `Não encontrei o arquivo "${queryRaw}" na Área de Trabalho, Downloads, Imagens ou Documentos.`
        : 'Não encontrei nenhum arquivo recente (PNG, JPG, SVG ou PDF) para imprimir.'
    };
  }
  return { ok: true, fullPath: picked.fullPath, name: picked.name };
}

async function printFileWindows({ file_path = '', filename = '', folder = '', printer_name = '', copies = 1, dry_run = false } = {}) {
  const resolved = resolvePrintableFilePath({ file_path, filename, folder });
  if (!resolved.ok) return resolved;

  const printerInfo = await listWindowsPrinters();
  if (!printerInfo.ok || !printerInfo.printers.length) {
    return { ok: false, error: printerInfo.error || 'Nenhuma impressora instalada encontrada no Windows.' };
  }

  const reqPrinter = normalizeText(printer_name || '');
  let chosenPrinter = '';
  if (reqPrinter) {
    chosenPrinter =
      printerInfo.printers.find((p) => normalizeText(p) === reqPrinter) ||
      printerInfo.printers.find((p) => normalizeText(p).includes(reqPrinter)) ||
      '';
    if (!chosenPrinter) {
      return {
        ok: false,
        printers: printerInfo.printers,
        error: `Não encontrei a impressora "${printer_name}". Impressoras disponíveis: ${printerInfo.printers.join(', ')}.`
      };
    }
  } else {
    const nonPdfDefault =
      printerInfo.defaultPrinter && !/microsoft print to pdf|onenote|xps|fax/i.test(printerInfo.defaultPrinter)
        ? printerInfo.defaultPrinter
        : printerInfo.printers.find((p) => !/microsoft print to pdf|onenote|xps|fax/i.test(p)) ||
          printerInfo.defaultPrinter ||
          printerInfo.printers[0];
    chosenPrinter = nonPdfDefault;
  }

  const safeCopies = Math.max(1, Math.min(20, Math.round(Number(copies) || 1)));
  let targetPath = resolved.fullPath;
  let ext = path.extname(targetPath).toLowerCase();
  let tempPngPath = '';

  const directImageExts = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff']);
  const convertToPngExts = new Set(['.svg', '.webp']);
  const method = directImageExts.has(ext)
    ? 'dotnet_print_document'
    : convertToPngExts.has(ext)
      ? 'convert_and_dotnet_print'
      : 'windows_shell_print';

  if (dry_run) {
    return {
      ok: true,
      dryRun: true,
      file: resolved.name,
      path: targetPath,
      printer: chosenPrinter,
      copies: safeCopies,
      method,
      printers: printerInfo.printers,
      message: `Simulação pronta: "${resolved.name}" será enviado para "${chosenPrinter}" (${safeCopies} cópia${safeCopies > 1 ? 's' : ''}) via ${method}.`
    };
  }

  // Convert SVG/WebP to temporary high-res PNG via ImageMagick before printing with .NET PrintDocument
  if (convertToPngExts.has(ext)) {
    const pyBin = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
    const workerPath = path.join(__dirname, 'media_pro_worker.py');
    tempPngPath = path.join(os.tmpdir(), `tattoo_print_${Date.now()}.png`);
    if (fs.existsSync(pyBin) && fs.existsSync(workerPath)) {
      await new Promise((resolve) => {
        execFile(
          pyBin,
          [workerPath, '--op', 'magick_image', '--json', JSON.stringify({ mode: 'convert', inputPath: targetPath, outputPath: tempPngPath })],
          { timeout: 15000, windowsHide: true, encoding: 'utf8' },
          () => resolve()
        );
      });
    }
    if (fs.existsSync(tempPngPath) && fs.statSync(tempPngPath).size > 200) {
      targetPath = tempPngPath;
      ext = '.png';
    }
  }

  if (directImageExts.has(ext)) {
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$filePath = $env:AURA_PRINT_FILE
$printerName = $env:AURA_PRINT_PRINTER
$copies = [int]$env:AURA_PRINT_COPIES
if (-not (Test-Path -LiteralPath $filePath)) { throw "Arquivo nao encontrado: $filePath" }
$img = [System.Drawing.Image]::FromFile($filePath)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.DocumentName = [System.IO.Path]::GetFileName($filePath)
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  if ($printerName) { $doc.PrinterSettings.PrinterName = $printerName }
  if (-not $doc.PrinterSettings.IsValid) { throw "Impressora invalida ou offline: $($doc.PrinterSettings.PrinterName)" }
  $doc.PrinterSettings.Copies = [int16]([math]::Max(1, [math]::Min(20, $copies)))
  if ($img.Width -gt $img.Height) { $doc.DefaultPageSettings.Landscape = $true }
  $doc.add_PrintPage({
    param($sender, $e)
    $bounds = $e.MarginBounds
    $ratioX = $bounds.Width / [double]$img.Width
    $ratioY = $bounds.Height / [double]$img.Height
    $ratio = [math]::Min($ratioX, $ratioY)
    $drawW = [int]([math]::Round($img.Width * $ratio))
    $drawH = [int]([math]::Round($img.Height * $ratio))
    $drawX = $bounds.Left + [int](($bounds.Width - $drawW) / 2)
    $drawY = $bounds.Top + [int](($bounds.Height - $drawH) / 2)
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $e.Graphics.DrawImage($img, $drawX, $drawY, $drawW, $drawH)
    $e.HasMorePages = $false
  })
  $doc.Print()
  $usedPrinter = [string]$doc.PrinterSettings.PrinterName
  $doc.Dispose()
  @{ ok = $true; printer = $usedPrinter; copies = $copies; method = 'dotnet_print_document' } | ConvertTo-Json -Compress
} finally {
  $img.Dispose()
}
`;
    const res = await new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          timeout: 25000,
          windowsHide: true,
          encoding: 'utf8',
          env: {
            ...process.env,
            AURA_PRINT_FILE: targetPath,
            AURA_PRINT_PRINTER: chosenPrinter,
            AURA_PRINT_COPIES: String(safeCopies)
          }
        },
        (err, stdout, stderr) => {
          if (err) {
            resolve({
              ok: false,
              error: `Falha ao enviar para a impressora "${chosenPrinter}": ${(stderr || err?.message || '').trim().slice(0, 180)}`
            });
            return;
          }
          const line = String(stdout || '').trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
          try {
            const parsed = line ? JSON.parse(line) : { ok: true, printer: chosenPrinter, copies: safeCopies };
            resolve({
              ...parsed,
              ok: true,
              file: resolved.name,
              path: resolved.fullPath,
              message: `Pronto! Enviei "${resolved.name}" direto para a impressora ${parsed.printer || chosenPrinter} (${safeCopies} cópia${safeCopies > 1 ? 's' : ''}).`
            });
          } catch {
            resolve({
              ok: true,
              file: resolved.name,
              path: resolved.fullPath,
              printer: chosenPrinter,
              copies: safeCopies,
              message: `Pronto! Enviei "${resolved.name}" direto para a impressora ${chosenPrinter}.`
            });
          }
        }
      );
    });
    if (tempPngPath) {
      try { fs.unlinkSync(tempPngPath); } catch {}
    }
    return res;
  }

  // PDF, TXT, DOCX, XLSX, etc. via Windows Shell Print / PrintTo verb
  const shellScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$filePath = $env:AURA_PRINT_FILE
$printerName = $env:AURA_PRINT_PRINTER
if (-not (Test-Path -LiteralPath $filePath)) { throw "Arquivo nao encontrado: $filePath" }
try {
  if ($printerName) {
    Start-Process -FilePath $filePath -Verb PrintTo -ArgumentList ('"' + $printerName + '"') -WindowStyle Hidden
  } else {
    Start-Process -FilePath $filePath -Verb Print -WindowStyle Hidden
  }
} catch {
  Start-Process -FilePath $filePath -Verb Print -WindowStyle Hidden
}
@{ ok = $true; printer = $printerName; method = 'windows_shell_print' } | ConvertTo-Json -Compress
`;
  return await new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', shellScript],
      {
        timeout: 15000,
        windowsHide: true,
        encoding: 'utf8',
        env: {
          ...process.env,
          AURA_PRINT_FILE: targetPath,
          AURA_PRINT_PRINTER: chosenPrinter
        }
      },
      (err, _stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: `Não consegui imprimir "${resolved.name}" na impressora "${chosenPrinter}": ${(stderr || err?.message || '').trim().slice(0, 160)}`
          });
          return;
        }
        resolve({
          ok: true,
          file: resolved.name,
          path: resolved.fullPath,
          printer: chosenPrinter,
          copies: safeCopies,
          method: 'windows_shell_print',
          message: `Pronto! Enviei "${resolved.name}" para a fila de impressão da ${chosenPrinter}.`
        });
      }
    );
  });
}

// --- Windows Folder & File Organization Autonomy ---
const USER_HOME = process.env.USERPROFILE || path.resolve(__dirname, '..', '..', '..', '..');

function getKnownUserFolders() {
  const desktop = path.join(USER_HOME, 'Desktop');
  const downloads = path.join(USER_HOME, 'Downloads');
  const documents = path.join(USER_HOME, 'Documents');
  const pictures = path.join(USER_HOME, 'Pictures');
  const screenshots = path.join(pictures, 'Screenshots');
  const videos = path.join(USER_HOME, 'Videos');
  const music = path.join(USER_HOME, 'Music');

  return {
    desktop,
    'area de trabalho': desktop,
    'a area de trabalho': desktop,
    downloads,
    download: downloads,
    documentos: documents,
    documents: documents,
    'meus documentos': documents,
    imagens: pictures,
    fotos: pictures,
    pictures: pictures,
    prints: screenshots,
    capturas: screenshots,
    'capturas de tela': screenshots,
    screenshots: screenshots,
    videos: videos,
    musicas: music,
    musica: music,
    music: music,
    usuario: USER_HOME,
    home: USER_HOME,
    projetos: DEFAULT_WORKSPACE,
    scratch: DEFAULT_WORKSPACE,
    aura: __dirname,
    tattoo: __dirname
  };
}

const PROTECTED_DIR_PREFIXES = [
  'c:\\windows',
  'c:\\program files',
  'c:\\program files (x86)',
  'c:\\programdata',
  'c:\\$recycle.bin',
  'c:\\system volume information'
];

function isProtectedFilePath(targetPath) {
  const lower = path.resolve(targetPath).toLowerCase();
  if (PROTECTED_DIR_PREFIXES.some((p) => lower === p || lower.startsWith(p + '\\'))) {
    return true;
  }
  return !checkSafeWritePath(targetPath).safe;
}

function resolveFolderPath(rawInput, allowCreateTarget = false) {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  // Absolute Windows path (e.g. C:\Users\... or D:\Jogos)
  if (/^[a-zA-Z]:[\\/]/.test(raw)) {
    return path.resolve(raw);
  }

  const known = getKnownUserFolders();
  const norm = normalizeText(raw).replace(/^(a |o |na |no |em |pasta |a pasta |minha pasta )+/g, '').trim();

  if (known[norm]) {
    return known[norm];
  }

  // Relative pattern like "Desktop/Estudos" or "Downloads\PDFs" or "area de trabalho/Fotos"
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  if (parts.length >= 2) {
    const firstNorm = normalizeText(parts[0]).replace(/^(pasta |minha pasta )+/g, '').trim();
    if (known[firstNorm]) {
      return path.join(known[firstNorm], ...parts.slice(1));
    }
  }

  // Search existing subfolder inside main user folders (exact or fuzzy match)
  const searchRoots = [
    known.desktop,
    known.downloads,
    known.documentos,
    known.imagens,
    known.videos,
    known.musicas,
    DEFAULT_WORKSPACE,
    USER_HOME
  ];

  let bestDir = null;
  let bestScore = 0;
  for (const root of searchRoots) {
    if (!fs.existsSync(root)) continue;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const en = normalizeText(e.name);
      let score = 0;
      if (en === norm) score = 100;
      else if (en.startsWith(norm)) score = 80;
      else if (en.includes(norm)) score = 60;
      else {
        const sim = fuzzySimilarity(norm, en);
        if (sim >= 0.72 && norm.length >= 4) score = Math.round(sim * 55);
      }
      if (score > bestScore) {
        bestScore = score;
        bestDir = path.join(root, e.name);
      }
    }
  }

  if (bestDir) return bestDir;

  if (allowCreateTarget) {
    return path.join(known.desktop, raw);
  }
  return null;
}

function uniqueDestPath(destDir, fileName) {
  let candidate = path.join(destDir, fileName);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(fileName);
  const base = fileName.slice(0, fileName.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    candidate = path.join(destDir, `${base}_${i}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(destDir, `${base}_${Date.now()}${ext}`);
}

function safeMovePath(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      fs.cpSync(src, dest, { recursive: true });
      fs.rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

const ORGANIZE_CATEGORIES = {
  Imagens: new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.svg', '.ico', '.heic', '.tiff', '.psd', '.avif']),
  Documentos: new Set(['.pdf', '.doc', '.docx', '.txt', '.md', '.rtf', '.odt', '.csv', '.xls', '.xlsx', '.ppt', '.pptx', '.epub']),
  Videos: new Set(['.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.flv', '.m4v']),
  Audios: new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.wma']),
  Compactados: new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.iso']),
  Instaladores: new Set(['.exe', '.msi', '.msix', '.appx', '.bat', '.cmd']),
  Codigo: new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.html', '.css', '.json', '.xml', '.yml', '.yaml', '.ps1', '.sh', '.sql'])
};

function getFileCategory(ext) {
  const lower = ext.toLowerCase();
  for (const [cat, set] of Object.entries(ORGANIZE_CATEGORIES)) {
    if (set.has(lower)) return cat;
  }
  return 'Outros';
}

function closeFolderWindows(rawQuery = '') {
  return new Promise((resolve) => {
    const q = normalizeText(rawQuery)
      .replace(/^(a |o |as |os |pasta |pastas |janela |janelas |do |da |de )+/g, '')
      .trim();

    const ps = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
function Norm([string]$s) {
  if (-not $s) { return '' }
  $d = $s.Normalize([System.Text.NormalizationForm]::FormD)
  $sb = New-Object System.Text.StringBuilder
  foreach ($ch in $d.ToCharArray()) {
    if ([System.Globalization.CharUnicodeInfo]::GetUnicodeCategory($ch) -ne [System.Globalization.UnicodeCategory]::NonSpacingMark) {
      [void]$sb.Append($ch)
    }
  }
  return $sb.ToString().ToLowerInvariant().Trim()
}

$q = $env:AURA_CLOSE_FOLDER_QUERY
$closeAll = (-not $q) -or ($q -in @('todas','tudo','explorador','explorador de arquivos','arquivos','explorer','pasta','pastas'))

$shell = New-Object -ComObject Shell.Application
$wins = @($shell.Windows())
$closed = @()
$remaining = @()

foreach ($w in $wins) {
  try {
    $fullName = ''
    try { $fullName = [string]$w.FullName } catch {}
    if ($fullName -and $fullName.ToLowerInvariant() -notlike '*explorer.exe*') { continue }

    $locName = [string]$w.LocationName
    $locUrl = ''
    try { $locUrl = [Uri]::UnescapeDataString([string]$w.LocationURL) } catch {}
    $normName = Norm $locName
    $normUrl = Norm $locUrl

    $hit = $closeAll
    if (-not $hit) {
      if ($normName -eq $q -or $normName.Contains($q) -or $normUrl.Contains($q)) {
        $hit = $true
      } elseif ($q -eq 'area de trabalho' -and ($normName.Contains('desktop') -or $normUrl.Contains('/desktop'))) {
        $hit = $true
      } elseif ($q -eq 'documentos' -and ($normName.Contains('documents') -or $normUrl.Contains('/documents'))) {
        $hit = $true
      } elseif ($q -eq 'imagens' -and ($normName.Contains('pictures') -or $normUrl.Contains('/pictures'))) {
        $hit = $true
      } elseif (($q -eq 'prints' -or $q -eq 'capturas') -and ($normName.Contains('screenshots') -or $normUrl.Contains('screenshots'))) {
        $hit = $true
      } elseif ($q -eq 'musicas' -and ($normName.Contains('music') -or $normUrl.Contains('/music'))) {
        $hit = $true
      }
    }

    if ($hit) {
      $closed += $(if ($locName) { $locName } else { 'Explorador de Arquivos' })
      $w.Quit()
    } else {
      if ($locName) { $remaining += $locName }
    }
  } catch {}
}

if ($closed.Count -eq 0) {
  @{
    ok = $false
    status = 'NAO_ENCONTRADO'
    error = "Nenhuma janela de pasta aberta encontrada correspondente a '$q'."
    openFoldersNow = $remaining
  } | ConvertTo-Json -Compress
  exit 0
}

@{
  ok = $true
  status = 'PASTA_FECHADA'
  closed = $closed
  count = $closed.Count
  message = "Pronto! Fechei a janela da pasta $($closed -join ', ') com sucesso."
} | ConvertTo-Json -Compress
`;

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      {
        timeout: 8000,
        env: { ...process.env, AURA_CLOSE_FOLDER_QUERY: q }
      },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ ok: false, error: 'Não foi possível fechar a janela da pasta.' });
          return;
        }
        try {
          const lines = stdout
            .trim()
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const lastJson = [...lines].reverse().find((l) => l.startsWith('{'));
          resolve(lastJson ? JSON.parse(lastJson) : { ok: true, status: 'PASTA_FECHADA', message: 'Pasta fechada com sucesso.' });
        } catch {
          resolve({ ok: true, status: 'PASTA_FECHADA', message: 'Pasta fechada com sucesso.' });
        }
      }
    );
  });
}

async function openFolderWindows(rawPath) {
  const resolved = resolveFolderPath(rawPath, false);
  if (!resolved || !fs.existsSync(resolved)) {
    return {
      ok: false,
      error: `Não encontrei a pasta "${rawPath}". Você pode dizer o caminho ou usar Área de Trabalho, Downloads, Documentos, Imagens, Vídeos ou Músicas.`
    };
  }
  const stat = fs.statSync(resolved);
  const dirToOpen = stat.isDirectory() ? resolved : path.dirname(resolved);
  try {
    const child = spawn('explorer.exe', [dirToOpen], {
      detached: true,
      stdio: 'ignore'
    });
    child.on('error', () => {});
    child.unref();
    return {
      ok: true,
      status: 'PASTA_ABERTA',
      path: dirToOpen,
      message: `Pronto! Abri a pasta ${dirToOpen} no Explorador de Arquivos.`
    };
  } catch (err) {
    return { ok: false, error: `Falha ao abrir a pasta: ${err.message}` };
  }
}

async function getOpenExplorerFolders() {
  const res = await psWorker.run('open_explorer_folders', {}, 4500);
  if (!res?.ok || !Array.isArray(res.windows)) return [];
  return res.windows.filter((w) => w && w.path && fs.existsSync(w.path));
}

function summarizeExtensions(files) {
  const counts = {};
  for (const f of files) {
    const ext = f.ext || '(sem extensão)';
    counts[ext] = (counts[ext] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([ext, cnt]) => `${cnt} ${ext}`);
}

function listFolderItems(rawPath, filterText = '') {
  const resolved = resolveFolderPath(rawPath || 'downloads', false);
  if (!resolved || !fs.existsSync(resolved)) {
    return { ok: false, error: `Pasta não encontrada: "${rawPath}".` };
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    return { ok: false, error: `"${resolved}" não é uma pasta.` };
  }
  const q = normalizeText(filterText);
  let entries;
  try {
    entries = fs.readdirSync(resolved, { withFileTypes: true });
  } catch (err) {
    return { ok: false, error: `Sem permissão para ler "${resolved}": ${err.message}` };
  }

  const allFolders = [];
  const allFiles = [];
  const folders = [];
  const files = [];
  for (const e of entries) {
    if (e.name.startsWith('.') && e.name !== '.env' && e.name !== '.gitignore') continue;
    if (e.isDirectory()) {
      allFolders.push(e.name);
      if (!q || normalizeText(e.name).includes(q)) folders.push(e.name);
    } else if (e.isFile()) {
      let sizeKB = 0;
      try {
        sizeKB = Math.round(fs.statSync(path.join(resolved, e.name)).size / 1024);
      } catch {}
      const info = { name: e.name, ext: path.extname(e.name).toLowerCase(), sizeKB };
      allFiles.push(info);
      if (!q || normalizeText(e.name).includes(q) || normalizeText(info.ext).includes(q)) {
        files.push(info);
      }
    }
  }

  const extSummaryAll = summarizeExtensions(allFiles);
  const extSummaryStr = extSummaryAll.length > 0 ? extSummaryAll.join(', ') : 'nenhum arquivo';
  const folderLabel = path.basename(resolved) || resolved;

  let message;
  if (q && files.length === 0 && folders.length === 0) {
    message = `Na pasta "${folderLabel}" (${resolved}) NÃO existe nenhum arquivo ou pasta correspondente a "${filterText}" (0 encontrados). Os ${allFiles.length} arquivos reais nessa pasta são: ${extSummaryStr}${allFolders.length ? ` (além de ${allFolders.length} subpastas)` : ''}.`;
  } else if (q) {
    message = `Na pasta "${folderLabel}" encontrei ${files.length} arquivo(s) e ${folders.length} subpasta(s) com "${filterText}": ${files.slice(0, 12).map((f) => f.name).join(', ')}.`;
  } else {
    message = `A pasta "${folderLabel}" (${resolved}) tem ${allFolders.length} subpastas e ${allFiles.length} arquivos (${extSummaryStr}). Principais arquivos: ${allFiles.slice(0, 15).map((f) => f.name).join(', ') || 'nenhum'}.`;
  }

  return {
    ok: true,
    path: resolved,
    folderName: folderLabel,
    filter: filterText || '',
    folderCount: folders.length,
    fileCount: files.length,
    totalFolders: allFolders.length,
    totalFiles: allFiles.length,
    extensionSummary: extSummaryAll,
    folders: folders.slice(0, 50),
    files: files.slice(0, 60),
    ...(q && files.length === 0 ? { allFilesInFolder: allFiles.slice(0, 30), allFoldersInFolder: allFolders.slice(0, 30) } : {}),
    message
  };
}

async function inspectOpenExplorerFolder(filterText = '') {
  const openWins = await getOpenExplorerFolders();
  if (openWins.length === 0) {
    return {
      ok: false,
      error: 'Nenhuma janela do Explorador de Arquivos está aberta no Windows agora.'
    };
  }
  const active = openWins[0];
  const listed = listFolderItems(active.path, filterText);
  return {
    ...listed,
    via: 'windows_explorer_com',
    selectedItems: active.selected || [],
    openExplorerWindows: openWins.map((w) => ({ title: w.title, path: w.path, isForeground: Boolean(w.isForeground) }))
  };
}

function createFolderSafe(rawPath, parentFolder = '') {
  let target;
  if (parentFolder) {
    const parent = resolveFolderPath(parentFolder, false);
    if (!parent || !fs.existsSync(parent)) {
      return { ok: false, error: `Pasta base "${parentFolder}" não encontrada.` };
    }
    const cleanName = String(rawPath || '').replace(/[<>:"/\\|?*]/g, '_').trim();
    if (!cleanName) return { ok: false, error: 'Informe o nome da nova pasta.' };
    target = path.join(parent, cleanName);
  } else {
    target = resolveFolderPath(rawPath, true);
  }

  if (!target) return { ok: false, error: 'Caminho inválido para criar a pasta.' };
  if (isProtectedFilePath(target)) {
    return { ok: false, error: 'Não é permitido criar pastas dentro de diretórios críticos do Windows.' };
  }

  try {
    const alreadyExists = fs.existsSync(target);
    fs.mkdirSync(target, { recursive: true });
    if (!alreadyExists) {
      undoManager.record({
        type: 'create_folder',
        summary: `Criar pasta ${path.basename(target)}`,
        ops: [{ kind: 'create_dir', path: target }]
      });
    }
    return {
      ok: true,
      status: 'PASTA_CRIADA',
      path: target,
      message: `Pronto! Pasta criada em ${target}.`
    };
  } catch (err) {
    return { ok: false, error: `Erro ao criar pasta: ${err.message}` };
  }
}

function moveFolderItems({ source_folder, destination_folder, item_names, extensions, pattern }) {
  const srcDir = resolveFolderPath(source_folder, false);
  if (!srcDir || !fs.existsSync(srcDir) || !fs.statSync(srcDir).isDirectory()) {
    return { ok: false, error: `Pasta de origem não encontrada: "${source_folder}".` };
  }

  const cleanDest = String(destination_folder || '').trim();
  if (!cleanDest) return { ok: false, error: 'Informe a pasta de destino.' };

  const known = getKnownUserFolders();
  const normDest = normalizeText(cleanDest).replace(/^(a |o |na |no |em |pasta |a pasta |minha pasta )+/g, '').trim();
  let destDir = null;
  if (/^[a-zA-Z]:[\\/]/.test(cleanDest)) {
    destDir = path.resolve(cleanDest);
  } else if (known[normDest]) {
    destDir = known[normDest];
  } else if (!/[\\/]/.test(cleanDest)) {
    // Simple subfolder name (e.g. "PDFs", "Estudos"): place directly inside source_folder!
    destDir = path.join(srcDir, cleanDest.replace(/[<>:"/\\|?*]/g, '_'));
  } else {
    destDir = resolveFolderPath(cleanDest, true);
  }

  if (isProtectedFilePath(srcDir) || isProtectedFilePath(destDir)) {
    return { ok: false, error: 'Operação bloqueada em pasta crítica do sistema Windows.' };
  }

  fs.mkdirSync(destDir, { recursive: true });

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  const wantedNames = Array.isArray(item_names)
    ? item_names.map((n) => normalizeText(n)).filter(Boolean)
    : [];
  const wantedExts = Array.isArray(extensions)
    ? extensions.map((e) => {
        const s = String(e || '').trim().toLowerCase();
        return s.startsWith('.') ? s : '.' + s;
      })
    : [];
  const pat = normalizeText(pattern || '');

  const moved = [];
  const undoOps = [];
  const errors = [];

  for (const e of entries) {
    const fullSrc = path.join(srcDir, e.name);
    if (path.resolve(fullSrc) === path.resolve(destDir)) continue;
    if (e.name.toLowerCase() === 'desktop.ini') continue;

    const normName = normalizeText(e.name);
    const ext = path.extname(e.name).toLowerCase();

    let match = false;
    if (wantedNames.length > 0) {
      match = wantedNames.some(
        (w) => normName === w || normName.includes(w) || fuzzySimilarity(w, normName) >= 0.78
      );
    } else if (wantedExts.length > 0) {
      match = e.isFile() && wantedExts.includes(ext);
    } else if (pat) {
      if (pat === '*' || pat === 'todos' || pat === 'tudo') {
        match = e.isFile() && ext !== '.lnk';
      } else {
        match = normName.includes(pat);
      }
    }

    if (!match) continue;

    try {
      const targetDest = uniqueDestPath(destDir, e.name);
      safeMovePath(fullSrc, targetDest);
      moved.push(e.name);
      undoOps.push({ kind: 'move', from: fullSrc, to: targetDest });
    } catch (err) {
      errors.push(`${e.name}: ${err.message}`);
    }
  }

  if (moved.length === 0) {
    return {
      ok: false,
      error: `Nenhum item correspondente encontrado em "${srcDir}".`,
      errors
    };
  }

  undoManager.record({
    type: 'move_items',
    summary: `Mover ${moved.length} item(ns) para ${path.basename(destDir)}`,
    ops: undoOps
  });

  return {
    ok: true,
    status: 'ITENS_MOVIDOS',
    movedCount: moved.length,
    moved: moved.slice(0, 30),
    destination: destDir,
    errors,
    message: `Pronto! Movi ${moved.length} ${moved.length === 1 ? 'item' : 'itens'} para ${destDir}.`
  };
}

function organizeFolderByCategory(rawPath) {
  const dir = resolveFolderPath(rawPath, false);
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return { ok: false, error: `Pasta não encontrada: "${rawPath}".` };
  }
  if (isProtectedFilePath(dir)) {
    return { ok: false, error: 'Não é permitido organizar pastas críticas do sistema Windows.' };
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const isDesktop = path.resolve(dir).toLowerCase() === path.resolve(path.join(USER_HOME, 'Desktop')).toLowerCase();

  const summary = {};
  const undoOps = [];
  let movedCount = 0;
  let skippedShortcuts = 0;
  const errors = [];

  for (const e of entries) {
    if (!e.isFile()) continue;
    const lowerName = e.name.toLowerCase();
    if (lowerName === 'desktop.ini' || lowerName === 'thumbs.db') continue;
    const ext = path.extname(e.name).toLowerCase();

    // Always keep .lnk and .url shortcuts untouched on Desktop so app/game icons stay in place!
    if (isDesktop && (ext === '.lnk' || ext === '.url')) {
      skippedShortcuts++;
      continue;
    }

    const category = getFileCategory(ext);
    const catDir = path.join(dir, category);
    try {
      const catExisted = fs.existsSync(catDir);
      fs.mkdirSync(catDir, { recursive: true });
      if (!catExisted) undoOps.push({ kind: 'create_dir', path: catDir });
      const srcPath = path.join(dir, e.name);
      const dest = uniqueDestPath(catDir, e.name);
      safeMovePath(srcPath, dest);
      undoOps.push({ kind: 'move', from: srcPath, to: dest });
      summary[category] = (summary[category] || 0) + 1;
      movedCount++;
    } catch (err) {
      errors.push(`${e.name}: ${err.message}`);
    }
  }

  if (movedCount === 0) {
    return {
      ok: true,
      status: 'JA_ORGANIZADA',
      movedCount: 0,
      skippedShortcuts,
      message: `A pasta ${dir} já estava organizada (nenhum arquivo solto para mover${skippedShortcuts ? `; ${skippedShortcuts} atalhos preservados` : ''}).`
    };
  }

  undoManager.record({
    type: 'organize_folder',
    summary: `Organizar ${movedCount} arquivo(s) em ${path.basename(dir)}`,
    ops: undoOps
  });

  const parts = Object.entries(summary).map(([k, v]) => `${v} em ${k}`);
  return {
    ok: true,
    status: 'PASTA_ORGANIZADA',
    path: dir,
    movedCount,
    byCategory: summary,
    skippedShortcuts,
    errors,
    message: `Pronto! Organizei ${movedCount} arquivos em ${dir}: ${parts.join(', ')}.${skippedShortcuts ? ` Mantive ${skippedShortcuts} atalhos no lugar.` : ''}`
  };
}

function renameItemSafe(rawFolder, oldName, newName) {
  const dir = resolveFolderPath(rawFolder, false);
  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, error: `Pasta não encontrada: "${rawFolder}".` };
  }
  if (isProtectedFilePath(dir)) {
    return { ok: false, error: 'Operação bloqueada em pasta crítica do Windows.' };
  }

  const entries = fs.readdirSync(dir);
  const normOld = normalizeText(oldName);
  const found =
    entries.find((e) => normalizeText(e) === normOld) ||
    entries.find((e) => normalizeText(e).includes(normOld));

  if (!found) {
    return { ok: false, error: `Não encontrei "${oldName}" dentro de ${dir}.` };
  }

  const cleanNew = String(newName || '').replace(/[<>:"/\\|?*]/g, '_').trim();
  if (!cleanNew) return { ok: false, error: 'Novo nome inválido.' };

  const src = path.join(dir, found);
  const dest = path.join(dir, cleanNew);
  if (fs.existsSync(dest)) {
    return { ok: false, error: `Já existe um item chamado "${cleanNew}" nessa pasta.` };
  }

  try {
    fs.renameSync(src, dest);
    undoManager.record({
      type: 'rename_item',
      summary: `Renomear "${found}" para "${cleanNew}"`,
      ops: [{ kind: 'rename', from: src, to: dest }]
    });
    return {
      ok: true,
      status: 'RENOMEADO',
      from: found,
      to: cleanNew,
      path: dest,
      message: `Pronto! Renomeei "${found}" para "${cleanNew}".`
    };
  } catch (err) {
    return { ok: false, error: `Erro ao renomear: ${err.message}` };
  }
}

function searchFilesUser(query, rawFolder = '') {
  const q = normalizeText(query);
  if (!q) return { ok: false, error: 'Informe o que procurar.' };

  const known = getKnownUserFolders();
  const results = [];
  const knownAliases = [
    { alias: 'area de trabalho desktop', name: 'Área de Trabalho (Desktop)', path: known.desktop },
    { alias: 'downloads baixar baixados', name: 'Downloads', path: known.downloads },
    { alias: 'documentos documents', name: 'Documentos', path: known.documentos },
    { alias: 'imagens fotos pictures', name: 'Imagens', path: known.imagens },
    { alias: 'videos filmes', name: 'Vídeos', path: known.videos },
    { alias: 'musicas music', name: 'Músicas', path: known.musicas }
  ];
  if (!rawFolder) {
    for (const ka of knownAliases) {
      if (ka.alias.includes(q) && ka.path && fs.existsSync(ka.path)) {
        results.push({ name: ka.name, type: 'pasta', path: ka.path });
      }
    }
  }
  const roots = rawFolder
    ? [resolveFolderPath(rawFolder, false)].filter(Boolean)
    : [known.desktop, known.downloads, known.documentos, known.imagens, known.videos, known.musicas];
  const walk = (dir, depth) => {
    if (depth > 3 || results.length >= 25 || !fs.existsSync(dir)) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (results.length >= 25) break;
      if (e.name === 'node_modules' || e.name === '.venv' || e.name === '.git') continue;
      const full = path.join(dir, e.name);
      if (normalizeText(e.name).includes(q)) {
        results.push({ name: e.name, type: e.isDirectory() ? 'pasta' : 'arquivo', path: full });
      }
      if (e.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  };

  for (const r of roots) walk(r, 0);
  return { ok: true, query, count: results.length, results };
}

// --- YouTube Direct Player, Fast Live Web Search, Site Search & Windows Media Controls ---
async function playYouTubeDirect(query, mode = 'auto') {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'Informe qual música, vídeo ou playlist buscar no YouTube.' };

  const normMode = normalizeText(mode);
  const wantPlaylist =
    normMode === 'playlist' ||
    /\b(playlist|mix|selecao|coletanea|album)\b/.test(normalizeText(q));
  const wantSearchOnly = normMode === 'search';

  const encoded = encodeURIComponent(q);
  const fallbackSearchUrl = wantPlaylist
    ? `https://www.youtube.com/results?search_query=${encoded}&sp=EgIQAw%253D%253D`
    : `https://www.youtube.com/results?search_query=${encoded}`;

  if (wantSearchOnly) {
    const opened = await openExternalTarget(fallbackSearchUrl);
    return opened.ok
      ? { ok: true, status: 'PESQUISA_YOUTUBE_ABERTA', url: fallbackSearchUrl, message: `Pronto! Abri a pesquisa "${q}" no YouTube.` }
      : opened;
  }

  let targetUrl = fallbackSearchUrl;
  let foundType = 'search';

  try {
    const res = await fetch(fallbackSearchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9'
      },
      signal: AbortSignal.timeout(7000)
    });
    if (res.ok) {
      const html = await res.text();
      if (wantPlaylist) {
        // Prefer playlist with a real first video so it starts playing immediately!
        const watchListMatch = html.match(/"watchEndpoint":\{"videoId":"([a-zA-Z0-9_-]{11})","playlistId":"([a-zA-Z0-9_-]{12,})"/);
        const plMatch = html.match(/"playlistId":"(PL[a-zA-Z0-9_-]{10,}|RD[a-zA-Z0-9_-]{8,}|OLAK[a-zA-Z0-9_-]{10,})"/);
        if (watchListMatch) {
          targetUrl = `https://www.youtube.com/watch?v=${watchListMatch[1]}&list=${watchListMatch[2]}`;
          foundType = 'playlist';
        } else if (plMatch) {
          targetUrl = `https://www.youtube.com/playlist?list=${plMatch[1]}`;
          foundType = 'playlist';
        } else {
          const vidMatch = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
          if (vidMatch) {
            targetUrl = `https://www.youtube.com/watch?v=${vidMatch[1]}`;
            foundType = 'video';
          }
        }
      } else {
        const vidMatch = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
        if (vidMatch) {
          targetUrl = `https://www.youtube.com/watch?v=${vidMatch[1]}`;
          foundType = 'video';
        }
      }
    }
  } catch {
    // Fallback to YouTube results page cleanly
  }

  const opened = await openExternalTarget(targetUrl);
  if (!opened.ok) return opened;

  const label =
    foundType === 'playlist'
      ? `Abri a playlist de "${q}" tocando direto no YouTube.`
      : foundType === 'video'
        ? `Abri "${q}" tocando direto no YouTube.`
        : `Abri os resultados de "${q}" no YouTube.`;

  return {
    ok: true,
    status: 'YOUTUBE_ABERTO',
    type: foundType,
    url: targetUrl,
    message: `Pronto! ${label}`
  };
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchDuckDuckGoResults(query) {
  try {
    const res = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=br-pt`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'pt-BR,pt;q=0.9'
        },
        signal: AbortSignal.timeout(8000)
      }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const titles = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/g)].map((m) =>
      decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ''))
    );
    const snips = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/g)].map((m) =>
      decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ''))
    );
    const results = [];
    for (let i = 0; i < Math.min(5, titles.length); i++) {
      if (titles[i]) {
        results.push({ title: titles[i], snippet: snips[i] || '', source: 'DuckDuckGo' });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchBingRssResults(query) {
  try {
    const res = await fetch(
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss&setlang=pt-BR&cc=BR`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Accept-Language': 'pt-BR,pt;q=0.9' },
        signal: AbortSignal.timeout(5500)
      }
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    const results = [];
    for (const item of items.slice(0, 5)) {
      const block = item[1];
      const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
      const desc = decodeHtmlEntities((block.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ''));
      if (title) results.push({ title, snippet: desc.slice(0, 260), source: 'Bing' });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchGoogleNewsRss(query) {
  try {
    const res = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(5500)
      }
    );
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    const results = [];
    for (const item of items.slice(0, 4)) {
      const block = item[1];
      const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, ''));
      const pubDate = decodeHtmlEntities(block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '');
      if (title) {
        results.push({ title, snippet: pubDate ? `Publicado em ${pubDate}` : '', source: 'Google News' });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchLiveCurrencyQuote(query) {
  const norm = normalizeText(query);
  if (!/(dolar|dollar|euro|bitcoin|btc|cotacao|cambio|moeda)/i.test(norm)) return [];
  try {
    const res = await fetch('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,BTC-BRL', {
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) return [];
    const data = await res.json();
    const results = [];
    if (data?.USDBRL && /(dolar|dollar|cotacao|cambio|moeda)/i.test(norm)) {
      const v = Number(data.USDBRL.bid).toFixed(2).replace('.', ',');
      results.push({
        title: `Cotação oficial Dólar Comercial hoje: R$ ${v}`,
        snippet: `Variação ${data.USDBRL.pctChange}% | Atualizado em ${data.USDBRL.create_date}`,
        source: 'AwesomeAPI'
      });
    }
    if (data?.EURBRL && /(euro|cotacao|cambio|moeda)/i.test(norm)) {
      const v = Number(data.EURBRL.bid).toFixed(2).replace('.', ',');
      results.push({
        title: `Cotação Euro hoje: R$ ${v}`,
        snippet: `Variação ${data.EURBRL.pctChange}% | Atualizado em ${data.EURBRL.create_date}`,
        source: 'AwesomeAPI'
      });
    }
    if (data?.BTCBRL && /(bitcoin|btc)/i.test(norm)) {
      const v = Math.round(Number(data.BTCBRL.bid)).toLocaleString('pt-BR');
      results.push({
        title: `Cotação Bitcoin hoje: R$ ${v}`,
        snippet: `Variação ${data.BTCBRL.pctChange}% | Atualizado em ${data.BTCBRL.create_date}`,
        source: 'AwesomeAPI'
      });
    }
    return results;
  } catch {
    return [];
  }
}

let geminiGroundingQuotaBlockedUntil = 0;

async function fetchWikipediaSummary(query) {
  try {
    const res = await fetch(
      `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json&srlimit=2`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.query?.search || []).map((item) => ({
      title: `Wikipedia: ${item.title}`,
      snippet: decodeHtmlEntities(String(item.snippet || '').replace(/<[^>]+>/g, ''))
    }));
  } catch {
    return [];
  }
}

async function performWebSearch(query, openInBrowser = false) {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'Informe o que pesquisar na web.' };

  const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  if (openInBrowser) {
    await openUrlInChromeOrDefault(googleUrl);
  }

  // 1. Live Google Search via Gemini Search Grounding (if available on user's API plan)
  const cfg = getConfig();
  if (cfg.apiKey && Date.now() >= geminiGroundingQuotaBlockedUntil) {
    const searchModels = Array.from(
      new Set([cfg.brainModel, 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))
    );
    for (const searchModel of searchModels) {
      try {
        const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(searchModel)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
        const res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tools: [{ google_search: {} }],
            generationConfig: {
              thinkingConfig: { thinkingBudget: 0 }
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Pesquise na web agora e responda em português do Brasil de forma objetiva, atualizada e natural (3 a 5 frases curtas, sem markdown, ideal para falar em voz alta): ${q}`
                  }
                ]
              }
            ]
          }),
          signal: AbortSignal.timeout(8000)
        });
        if (res.status === 429) {
          // Free-tier grounding quota exhausted: skip for 30 min so searches stay instant via free live web sources!
          geminiGroundingQuotaBlockedUntil = Date.now() + 30 * 60 * 1000;
          break;
        }
        if (res.status === 404 || res.status === 500 || res.status === 503) {
          continue;
        }
        if (res.ok) {
          const data = await res.json();
          const answer = (data?.candidates?.[0]?.content?.parts || [])
            .filter((p) => p && typeof p.text === 'string' && !p.thought)
            .map((p) => p.text)
            .join(' ')
            .replace(/[*_`#]/g, '')
            .trim();
          if (answer && answer.length > 20) {
            return {
              ok: true,
              status: 'PESQUISA_CONCLUIDA',
              via: `google_search:${searchModel}`,
              query: q,
              answer: answer.slice(0, 2600),
              message: answer.slice(0, 2600),
              openedBrowser: Boolean(openInBrowser),
              url: googleUrl
            };
          }
        }
        break;
      } catch {
        // fall through cleanly to next model or free multi-source live search
      }
    }
  }

  // 2. Fast, 100% free live multi-source Brazilian web search (Zero 429 limits!)
  const [quoteResults, bingResults, newsResults, ddgResults, wikiResults] = await Promise.all([
    fetchLiveCurrencyQuote(q),
    fetchBingRssResults(q),
    fetchGoogleNewsRss(q),
    fetchDuckDuckGoResults(q),
    fetchWikipediaSummary(q)
  ]);

  const combined = [...quoteResults, ...bingResults, ...newsResults, ...ddgResults, ...wikiResults].slice(0, 8);
  if (combined.length > 0) {
    const summaryText = combined
      .map((r, i) => `${i + 1}. ${r.title}${r.snippet ? ' — ' + r.snippet : ''}`)
      .join('\n');
    return {
      ok: true,
      status: 'PESQUISA_CONCLUIDA',
      via: 'live_web_multi',
      query: q,
      results: combined,
      answer: summaryText.slice(0, 2800),
      message: summaryText.slice(0, 2800),
      openedBrowser: Boolean(openInBrowser),
      url: googleUrl
    };
  }

  // 3. Last fallback: open Google search directly in Chrome
  if (!openInBrowser) {
    await openUrlInChromeOrDefault(googleUrl);
  }
  return {
    ok: true,
    status: 'PESQUISA_ABERTA_NAVEGADOR',
    query: q,
    url: googleUrl,
    message: `Abri a pesquisa "${q}" direto no Google no seu Chrome.`
  };
}

async function quickSiteSearch(site, query) {
  const q = String(query || '').trim();
  const s = normalizeText(site || 'google');
  if (!q) return { ok: false, error: 'Informe o que pesquisar.' };
  const enc = encodeURIComponent(q);

  let url;
  let label;
  if (s.includes('youtube')) {
    url = `https://www.youtube.com/results?search_query=${enc}`;
    label = 'YouTube';
  } else if (s.includes('mercado')) {
    url = `https://lista.mercadolivre.com.br/${enc}`;
    label = 'Mercado Livre';
  } else if (s.includes('amazon')) {
    url = `https://www.amazon.com.br/s?k=${enc}`;
    label = 'Amazon';
  } else if (s.includes('mapa') || s.includes('maps')) {
    url = `https://www.google.com/maps/search/${enc}`;
    label = 'Google Maps';
  } else if (s.includes('imagen') || s.includes('foto') || s.includes('images')) {
    url = `https://www.google.com/search?tbm=isch&q=${enc}`;
    label = 'Google Imagens';
  } else if (s.includes('wiki')) {
    url = `https://pt.wikipedia.org/w/index.php?search=${enc}`;
    label = 'Wikipedia';
  } else if (s.includes('spotify')) {
    url = `https://open.spotify.com/search/${enc}`;
    label = 'Spotify';
  } else if (s.includes('github')) {
    url = `https://github.com/search?q=${enc}`;
    label = 'GitHub';
  } else if (s.includes('shopee')) {
    url = `https://shopee.com.br/search?keyword=${enc}`;
    label = 'Shopee';
  } else {
    url = `https://www.google.com/search?q=${enc}`;
    label = 'Google';
  }

  const res = await openExternalTarget(url);
  return res.ok
    ? { ok: true, status: 'PESQUISA_SITE_ABERTA', site: label, url, message: `Pronto! Abri a busca por "${q}" no ${label}.` }
    : res;
}

function controlMediaWindows(action, steps = 4, seconds = 0) {
  return new Promise((resolve) => {
    const act = normalizeText(action || '');

    // Dedicated Play/Pause: on YouTube use foreground + 'K' (always toggles both pause & play reliably);
    // on other players (Spotify/VLC) use Windows VK_MEDIA_PLAY_PAUSE.
    if (['play_pause', 'pause', 'play', 'pausar', 'retomar', 'continuar', 'tocar'].includes(act)) {
      const msg =
        act === 'pause' || act === 'pausar'
          ? 'Mídia pausada.'
          : act === 'play' || act === 'retomar' || act === 'continuar' || act === 'tocar'
            ? 'Mídia retomada.'
            : 'Play/Pause acionado.';

      const psPlayPause = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinPlayKey {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle }
$yt = $procs | Where-Object { $_.MainWindowTitle -match 'YouTube' } | Select-Object -First 1
if ($yt) {
  [WinPlayKey]::ShowWindow($yt.MainWindowHandle, 9) | Out-Null
  [WinPlayKey]::SetForegroundWindow($yt.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 130
  # 'K' (0x4B) is YouTube's dedicated Play/Pause hotkey (never scrolls and works even after Electron speaks!)
  [WinPlayKey]::keybd_event(0x4B, 0, 0, [UIntPtr]::Zero)
  [WinPlayKey]::keybd_event(0x4B, 0, 2, [UIntPtr]::Zero)
} else {
  $player = $procs | Where-Object { $_.MainWindowTitle -match 'Spotify|VLC|Netflix|Prime Video|Twitch|Media Player' } | Select-Object -First 1
  if ($player) {
    [WinPlayKey]::ShowWindow($player.MainWindowHandle, 9) | Out-Null
    [WinPlayKey]::SetForegroundWindow($player.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 100
  }
  [WinPlayKey]::keybd_event(0xB3, 0, 0, [UIntPtr]::Zero)
  [WinPlayKey]::keybd_event(0xB3, 0, 2, [UIntPtr]::Zero)
}
`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psPlayPause], { timeout: 7000 }, (err) => {
        if (err) {
          resolve({ ok: false, error: 'Não foi possível pausar/retomar a mídia.' });
          return;
        }
        resolve({ ok: true, status: 'MIDIA_ACIONADA', action: act, message: `Pronto! ${msg}` });
      });
      return;
    }

    // Seek forward / backward by exact seconds (5s per Right/Left arrow in YouTube & media players)
    if (
      ['seek_forward', 'forward', 'avancar', 'avanca', 'pular', 'seek_backward', 'backward', 'rewind', 'voltar', 'retroceder', 'fullscreen', 'tela_cheia', 'captions', 'legendas'].includes(
        act
      )
    ) {
      const isForward = ['seek_forward', 'forward', 'avancar', 'avanca', 'pular'].includes(act);
      const isBackward = ['seek_backward', 'backward', 'rewind', 'voltar', 'retroceder'].includes(act);
      const isFullscreen = ['fullscreen', 'tela_cheia'].includes(act);
      const isCaptions = ['captions', 'legendas'].includes(act);

      const sec = Math.max(5, Math.min(600, Math.round(Number(seconds || steps || 10))));
      const taps = isForward || isBackward ? Math.max(1, Math.min(60, Math.round(sec / 5))) : 1;
      const vk = isForward ? 0x27 : isBackward ? 0x25 : isFullscreen ? 0x46 : 0x43;
      const actualSec = taps * 5;
      const msg = isForward
        ? `Avancei ${actualSec} segundos no vídeo/música.`
        : isBackward
          ? `Voltei ${actualSec} segundos no vídeo/música.`
          : isFullscreen
            ? 'Alternei o modo tela cheia.'
            : 'Alternei as legendas.';

      const psSeek = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinFocusKey {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
$procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle }
$target = $procs | Where-Object { $_.MainWindowTitle -match 'YouTube|Spotify|Netflix|Prime Video|VLC|Twitch|Media Player' } | Select-Object -First 1
if (-not $target) {
  $target = $procs | Where-Object { $_.ProcessName -match '^(vivaldi|chrome|msedge|firefox|brave|opera|vlc|spotify)$' } | Select-Object -First 1
}
if ($target) {
  [WinFocusKey]::ShowWindow($target.MainWindowHandle, 9) | Out-Null
  [WinFocusKey]::SetForegroundWindow($target.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 120
}
for ($i = 0; $i -lt ${taps}; $i++) {
  [WinFocusKey]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero)
  [WinFocusKey]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 45
}
`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psSeek], { timeout: 8000 }, (err) => {
        if (err) {
          resolve({ ok: false, error: 'Não foi possível enviar o comando de avanço/retrocesso para o player.' });
          return;
        }
        resolve({ ok: true, status: 'MIDIA_ACIONADA', action: act, seconds: actualSec, message: `Pronto! ${msg}` });
      });
      return;
    }

    const map = {
      play_pause: { vk: 0xb3, times: 1, msg: 'Play/Pause acionado.' },
      pause: { vk: 0xb3, times: 1, msg: 'Mídia pausada/retomada.' },
      play: { vk: 0xb3, times: 1, msg: 'Mídia reproduzida/retomada.' },
      next: { vk: 0xb0, times: 1, msg: 'Avancei para a próxima faixa.' },
      proxima: { vk: 0xb0, times: 1, msg: 'Avancei para a próxima faixa.' },
      previous: { vk: 0xb1, times: 1, msg: 'Voltei para a faixa anterior.' },
      anterior: { vk: 0xb1, times: 1, msg: 'Voltei para a faixa anterior.' },
      stop: { vk: 0xb2, times: 1, msg: 'Reprodução parada.' },
      volume_up: { vk: 0xaf, times: Math.max(1, Math.min(20, Number(steps) || 5)), msg: 'Aumentei o volume do PC.' },
      volume_down: { vk: 0xae, times: Math.max(1, Math.min(20, Number(steps) || 5)), msg: 'Abaixei o volume do PC.' },
      volume_mute: { vk: 0xad, times: 1, msg: 'Alternei o mudo do som do PC.' }
    };

    const entry = map[act];
    if (!entry) {
      resolve({
        ok: false,
        error:
          'Ação de mídia inválida. Use: play_pause, next, previous, stop, seek_forward, seek_backward, fullscreen, captions, volume_up, volume_down ou volume_mute.'
      });
      return;
    }

    const ps = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MediaKey {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
for ($i = 0; $i -lt ${entry.times}; $i++) {
  [MediaKey]::keybd_event(${entry.vk}, 0, 0, [UIntPtr]::Zero)
  [MediaKey]::keybd_event(${entry.vk}, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 35
}
`;

    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 6000 }, (err) => {
      if (err) {
        resolve({ ok: false, error: 'Não foi possível acionar o controle de mídia do Windows.' });
        return;
      }
      resolve({ ok: true, status: 'MIDIA_ACIONADA', action: act, message: `Pronto! ${entry.msg}` });
    });
  });
}

// --- Simultaneous Live Music Translation (Windows GSMTC + LRCLIB + PT-BR Translator) ---
const NOW_PLAYING_SCRIPT = path.join(__dirname, 'now_playing.ps1');
const lyricsCache = new Map();

function getNowPlayingWindows() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', NOW_PLAYING_SCRIPT],
      { timeout: 6000, maxBuffer: 512 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve({ ok: false, status: 'NO_MEDIA' });
          return;
        }
        try {
          const lines = stdout
            .trim()
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const lastJson = [...lines].reverse().find((l) => l.startsWith('{'));
          resolve(lastJson ? JSON.parse(lastJson) : { ok: false, status: 'NO_MEDIA' });
        } catch {
          resolve({ ok: false, status: 'NO_MEDIA' });
        }
      }
    );
  });
}

function cleanTrackMetadata(rawTitle, rawArtist = '') {
  let title = String(rawTitle || '').trim();
  let artist = String(rawArtist || '').trim();

  // Strip common YouTube noise: (Official Music Video), [HD], (Lyrics), (Audio), etc.
  title = title
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*-\s*YouTube.*$/i, '')
    .replace(/\s*[\(\[](official|music\s*video|lyric\s*video|lyrics|audio|hd|4k|hq|visualizer|videoclipe|clipe\s*oficial|ao\s*vivo|live|remastered|legendado|tradu[cç][aã]o)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s*\|\s*.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove " - Topic" suffix from YouTube Music channels
  artist = artist.replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();

  // If title is "Artist - Song Name", split cleanly
  if (title.includes(' - ')) {
    const [left, ...rest] = title.split(' - ');
    const right = rest.join(' - ').trim();
    if (left.trim() && right) {
      if (!artist || normalizeText(artist).includes(normalizeText(left)) || left.length < 40) {
        artist = left.trim();
        title = right;
      }
    }
  }

  return { title, artist };
}

function parseLrcText(lrc) {
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)/;
  for (const rawLine of String(lrc || '').split(/\r?\n/)) {
    const m = rawLine.match(regex);
    if (!m) continue;
    const mins = Number(m[1]);
    const secs = Number(m[2]);
    const fracStr = (m[3] || '0').padEnd(3, '0').slice(0, 3);
    const timeSec = mins * 60 + secs + Number(fracStr) / 1000;
    const text = m[4].trim();
    if (text) {
      lines.push({ timeSec: Math.round(timeSec * 100) / 100, text });
    }
  }
  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

async function translateLinesFreeGoogle(texts) {
  // Fast, free, zero-quota chunked translation via Google Translate public endpoint
  const out = new Array(texts.length).fill('');
  const sep = '\n###L###\n';
  const batchSize = 25;

  for (let start = 0; start < texts.length; start += batchSize) {
    const slice = texts.slice(start, start + batchSize);
    const joined = slice.join(sep);
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=pt&dt=t&q=${encodeURIComponent(joined)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const data = await res.json();
      const fullTranslated = (data?.[0] || []).map((part) => part?.[0] || '').join('');
      const parts = fullTranslated.split(/\s*###\s*L\s*###\s*/i);
      for (let i = 0; i < slice.length; i++) {
        out[start + i] = (parts[i] || slice[i]).trim();
      }
    } catch {
      for (let i = 0; i < slice.length; i++) {
        out[start + i] = slice[i];
      }
    }
  }
  return out;
}

const SERVER_GEMINI_LADDER = [
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest'
];

async function callServerGeminiLadder(apiKey, bodyObj, timeoutMs = 18000) {
  let lastStatus = 0;
  for (const model of SERVER_GEMINI_LADDER) {
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res.status === 400 && bodyObj?.generationConfig?.thinkingConfig) {
        const { thinkingConfig: _drop, ...cleanGenCfg } = bodyObj.generationConfig;
        res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...bodyObj, generationConfig: cleanGenCfg }),
          signal: AbortSignal.timeout(timeoutMs)
        });
      }
      if (res.ok) return { ok: true, model, data: await res.json() };
      lastStatus = res.status;
      if (![404, 429, 500, 503].includes(res.status)) return { ok: false, status: res.status };
    } catch {
      lastStatus = 0;
    }
  }
  return { ok: false, status: lastStatus };
}

async function translateLyricsLines(texts) {
  if (!texts.length) return [];

  // Try Gemini first for natural poetic translation, fall back cleanly to free Google Translate
  const cfg = getConfig();
  if (cfg.apiKey && texts.length <= 160) {
    try {
      const numbered = texts.map((t, i) => `${i + 1}|${t}`).join('\n');
      const gRes = await callServerGeminiLadder(
        cfg.apiKey,
        {
          generationConfig: {
            temperature: 0.2,
            thinkingConfig: { thinkingBudget: 0 }
          },
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    'Traduza cada verso desta letra de música para português do Brasil natural e fluente. ' +
                    'Se algum verso já estiver em português, mantenha-o como está. ' +
                    'Responda EXATAMENTE no mesmo formato "NUMERO|TRADUCAO", uma linha por verso, sem comentários extras:\n\n' +
                    numbered
                }
              ]
            }
          ]
        },
        12000
      );

      if (gRes.ok) {
        const data = gRes.data;
        const raw = (data?.candidates?.[0]?.content?.parts || [])
          .filter((p) => p && typeof p.text === 'string' && !p.thought)
          .map((p) => p.text)
          .join('\n');
        const map = new Map();
        for (const line of raw.split(/\r?\n/)) {
          const m = line.match(/^\s*(\d+)\s*\|\s*(.+)$/);
          if (m) map.set(Number(m[1]) - 1, m[2].trim());
        }
        if (map.size >= Math.floor(texts.length * 0.7)) {
          return texts.map((orig, idx) => map.get(idx) || orig);
        }
      }
    } catch {
      // fall through to free Google Translate
    }
  }

  return await translateLinesFreeGoogle(texts);
}

async function getTranslatedLyricsForTrack(rawTitle, rawArtist = '') {
  const { title, artist } = cleanTrackMetadata(rawTitle, rawArtist);
  if (!title) {
    return { ok: false, error: 'Nenhuma música identificada.' };
  }

  const cacheKey = normalizeText(`${artist} - ${title}`);
  if (lyricsCache.has(cacheKey)) {
    return lyricsCache.get(cacheKey);
  }

  const queries = [
    artist ? `${artist} ${title}` : title,
    title
  ].filter(Boolean);

  let found = null;
  for (const q of queries) {
    try {
      const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
        headers: { 'User-Agent': 'TattooVoiceAssistant/2.0' },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) continue;
      const list = await res.json();
      if (Array.isArray(list) && list.length > 0) {
        found = list.find((item) => item.syncedLyrics) || list.find((item) => item.plainLyrics) || null;
        if (found) break;
      }
    } catch {
      // try next query
    }
  }

  if (!found) {
    const notFound = {
      ok: false,
      title,
      artist,
      error: `Não encontrei a letra sincronizada de "${artist ? artist + ' - ' : ''}${title}".`
    };
    return notFound;
  }

  let synced = false;
  let lines = [];
  if (found.syncedLyrics) {
    lines = parseLrcText(found.syncedLyrics);
    synced = lines.length > 0;
  }
  if (lines.length === 0 && found.plainLyrics) {
    lines = String(found.plainLyrics)
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text, idx) => ({ timeSec: idx * 3.5, text }));
  }

  const translations = await translateLyricsLines(lines.map((l) => l.text));
  const combinedLines = lines.map((l, idx) => ({
    timeSec: l.timeSec,
    original: l.text,
    translated: translations[idx] || l.text
  }));

  const payload = {
    ok: true,
    title: found.trackName || title,
    artist: found.artistName || artist,
    duration: Number(found.duration || 0),
    synced,
    lines: combinedLines
  };

  if (lyricsCache.size >= 50) {
    const oldestKey = lyricsCache.keys().next().value;
    if (oldestKey !== undefined) lyricsCache.delete(oldestKey);
  }
  lyricsCache.set(cacheKey, payload);
  return payload;
}

async function translateAudioSegmentWav(audioBase64, recentContext = '') {
  const cfg = getConfig();
  if (!cfg.apiKey) {
    return { ok: false, error: 'Chave da Gemini API não configurada.' };
  }
  if (!audioBase64) {
    return { ok: true, silent: true, text: '' };
  }

  const prompt =
    'Você é um tradutor simultâneo de jogos e vídeos para uma criança brasileira chamada Pyetro. ' +
    'Ouça este trecho curto de áudio. ' +
    'Se houver fala humana/de personagem em OUTRO IDIOMA (inglês, espanhol, japonês, etc.), responda APENAS com a tradução natural, curta e divertida em português do Brasil (sem aspas, sem prefixos, sem dizer "ele disse"). ' +
    'Se NÃO houver fala em outro idioma (apenas silêncio, efeitos sonoros, música instrumental ou se já estiver falado em português), responda EXATAMENTE: [SILENCIO]' +
    (recentContext ? `\nContexto das últimas frases já traduzidas (não repita): ${recentContext}` : '');

  const models = Array.from(
    new Set([cfg.brainModel, 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'].filter(Boolean))
  );
  let lastError = 'Erro ao traduzir trecho de áudio.';

  for (const model of models) {
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const baseBody = {
        generationConfig: {
          temperature: 0.15,
          maxOutputTokens: 200,
          thinkingConfig: { thinkingBudget: 0 }
        },
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'audio/wav', data: audioBase64 } },
              { text: prompt }
            ]
          }
        ]
      };
      let res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(baseBody),
        signal: AbortSignal.timeout(12000)
      });
      if (res.status === 400) {
        const retryBody = { ...baseBody, generationConfig: { temperature: 0.15, maxOutputTokens: 200 } };
        res = await fetch(apiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(retryBody),
          signal: AbortSignal.timeout(12000)
        });
      }

      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        lastError = `${model} HTTP ${res.status}${errTxt ? `: ${errTxt.slice(0, 100)}` : ''}`;
        if ([400, 404, 429, 500, 503].includes(res.status)) continue;
        return { ok: false, error: lastError };
      }
      const data = await res.json();
      const raw = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join(' ')
        .trim();

      if (!raw || /\[?\s*SIL[EÊ]NCIO\s*\]?/i.test(raw)) {
        return { ok: true, silent: true, text: '', model };
      }
      return { ok: true, silent: false, text: raw, model };
    } catch (err) {
      lastError = `${model}: ${err?.message || err}`;
    }
  }
  return { ok: false, error: lastError };
}

async function summarizeWhatsAppAudioWav(audioBase64, contact = '') {
  const cfg = getConfig();
  if (!cfg.apiKey) {
    return { ok: false, error: 'Chave da Gemini API não configurada.' };
  }
  if (!audioBase64) {
    return { ok: false, error: 'Nenhum áudio capturado do PC para transcrever.' };
  }

  const prompt =
    `Você acabou de ouvir um áudio recebido no WhatsApp${contact ? ` de "${contact}"` : ''}. ` +
    'Transcreva ou resuma em português do Brasil natural e direto (em 1 a 3 frases curtas, ideal para falar em voz alta) o que a pessoa disse no áudio. ' +
    'Se não houver voz audível (apenas silêncio ou chiado), responda EXATAMENTE: [SILENCIO]';

  try {
    const gRes = await callServerGeminiLadder(
      cfg.apiKey,
      {
        generationConfig: {
          temperature: 0.15,
          thinkingConfig: { thinkingBudget: 0 }
        },
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'audio/wav', data: audioBase64 } },
              { text: prompt }
            ]
          }
        ]
      },
      18000
    );
    if (!gRes.ok) return { ok: false, error: `Falha ao resumir áudio (HTTP ${gRes.status || 'timeout'}).` };
    const data = gRes.data;
    const raw = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join(' ')
      .trim();
    if (!raw || /\[?\s*SIL[EÊ]NCIO\s*\]?/i.test(raw)) {
      return { ok: false, silent: true, error: 'Não consegui captar voz no áudio do WhatsApp (verifique se o som do PC não está mutado e se o áudio tocou).' };
    }
    return {
      ok: true,
      summary: raw,
      message: contact ? `Resumo do áudio de ${contact}: ${raw}` : `Resumo do áudio: ${raw}`
    };
  } catch (err) {
    return { ok: false, error: err?.message || 'Erro ao transcrever áudio do WhatsApp.' };
  }
}

async function readSmartDocument({ filename = '', query = '', folder = '', focus = '' } = {}) {
  const cfg = getConfig();
  const userProfile = process.env.USERPROFILE || '';
  const searchName = normalizeText(filename || query || '');
  const folderHint = normalizeText(folder || '');

  const dirCandidates = [];
  if (folderHint.includes('desktop') || folderHint.includes('area')) {
    dirCandidates.push(path.join(userProfile, 'Desktop'));
  } else if (folderHint.includes('doc')) {
    dirCandidates.push(path.join(userProfile, 'Documents'));
  } else if (folderHint.includes('down')) {
    dirCandidates.push(path.join(userProfile, 'Downloads'));
  } else {
    dirCandidates.push(
      path.join(userProfile, 'Downloads'),
      path.join(userProfile, 'Desktop'),
      path.join(userProfile, 'Documents'),
      cfg.antigravityWorkspace || DEFAULT_WORKSPACE
    );
  }

  const allowedExts = new Set(['.pdf', '.docx', '.xlsx', '.xls', '.pptx', '.html', '.htm', '.zip', '.txt', '.md', '.csv', '.json', '.log', '.png', '.jpg', '.jpeg', '.webp']);
  const ignoredDirs = new Set(['node_modules', '.venv', '.git', 'dist', '__pycache__', '.cache']);
  const candidates = [];

  function scanDocDir(dir, depth = 0) {
    if (!dir || depth > 2 || !fs.existsSync(dir)) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 2 && !ignoredDirs.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          scanDocDir(fullPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (!checkSafeReadPath(fullPath).safe) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!allowedExts.has(ext)) continue;
      try {
        const st = fs.statSync(fullPath);
        if (st.size === 0 || st.size > 12 * 1024 * 1024) continue;
        candidates.push({ name: entry.name, norm: normalizeText(entry.name), fullPath, ext, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
  }

  for (const dir of dirCandidates) {
    scanDocDir(dir, 0);
  }

  let picked = null;
  if (searchName) {
    const scored = candidates
      .filter((c) => c.norm.includes(searchName) || searchName.split(/\s+/).every((t) => t && c.norm.includes(t)))
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    picked = scored[0] || null;
  } else {
    // Default to most recent PDF first, or most recent supported document
    const pdfs = candidates.filter((c) => c.ext === '.pdf').sort((a, b) => b.mtimeMs - a.mtimeMs);
    picked = pdfs[0] || candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)[0] || null;
  }

  if (!picked) {
    return {
      ok: false,
      error: searchName
        ? `Não encontrei nenhum documento/PDF recente chamado "${filename || query}" em Downloads, Desktop ou Documentos.`
        : 'Não encontrei nenhum PDF ou documento recente em Downloads, Desktop ou Documentos.'
    };
  }

  const pickedGuard = checkSafeReadPath(picked.fullPath);
  if (!pickedGuard.safe) {
    return { ok: false, error: pickedGuard.reason };
  }

  const textExts = new Set(['.txt', '.md', '.csv', '.json', '.log']);
  const officeExts = new Set(['.docx', '.xlsx', '.xls', '.pptx', '.html', '.htm', '.zip']);
  if (officeExts.has(picked.ext)) {
    const pyBin = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
    const workerPath = path.join(__dirname, 'media_pro_worker.py');
    if (fs.existsSync(pyBin) && fs.existsSync(workerPath)) {
      const mdRes = await new Promise((resolve) => {
        execFile(
          pyBin,
          [workerPath, '--op', 'markitdown', '--json', JSON.stringify({ inputPath: picked.fullPath, maxChars: 24000 })],
          { timeout: 30000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
          (err, stdout) => {
            if (err || !stdout) return resolve(null);
            try {
              const last = stdout.trim().split(/\r?\n/).filter(Boolean).pop() || '';
              resolve(JSON.parse(last));
            } catch {
              resolve(null);
            }
          }
        );
      });
      if (mdRes?.ok && mdRes.markdown) {
        const mdText = mdRes.markdown;
        if (mdText.length <= 1200 || (!cfg.apiKey && cfg.brainProvider === 'gemini')) {
          return { ok: true, engine: 'markitdown', file: picked.name, path: picked.fullPath, summary: mdText, message: `Conteúdo de ${picked.name}: ${mdText}` };
        }
        const aiSum = await llmProviders.generateText(
          `Resuma o documento "${picked.name}" (convertido via MarkItDown) em português do Brasil natural e objetivo (para falar em voz alta, sem markdown). ` +
            (focus ? `Foco pedido: ${focus}.\n\n` : '\n\n') +
            mdText.slice(0, 18000),
          { temperature: 0.2, maxTokens: 500 }
        ).catch(() => null);
        const summary = aiSum?.ok && aiSum.text ? aiSum.text : mdText.slice(0, 1200);
        return { ok: true, engine: 'markitdown', file: picked.name, path: picked.fullPath, summary, message: `Resumo de ${picked.name}: ${summary}` };
      }
    }
  }

  if (textExts.has(picked.ext)) {
    const content = fs.readFileSync(picked.fullPath, 'utf8').slice(0, 24000);
    if (!cfg.apiKey || content.length <= 1200) {
      return { ok: true, file: picked.name, path: picked.fullPath, summary: content, message: `Conteúdo de ${picked.name}: ${content}` };
    }
    const aiSum = await llmProviders.generateText(
      `Resuma o arquivo "${picked.name}" em português do Brasil natural e objetivo (para falar em voz alta, sem markdown). ` +
        (focus ? `Foco pedido: ${focus}.\n\n` : '\n\n') +
        content,
      { temperature: 0.2, maxTokens: 450 }
    ).catch(() => null);
    const summary = aiSum?.ok && aiSum.text ? aiSum.text : content.slice(0, 1200);
    return { ok: true, file: picked.name, path: picked.fullPath, summary, message: `Resumo de ${picked.name}: ${summary}` };
  }

  // Offline Indra OCR first for PDFs and images (boletos, notas fiscais, fotos, documentos escaneados!)
  if (localOcr.isInstalled()) {
    const ocrRes = await localOcr.ocrFile(picked.fullPath, 6).catch(() => null);
    if (ocrRes?.ok && ocrRes.text) {
      const ent = ocrRes.entities || {};
      let copiedNote = '';
      if (ent.primaryCode) {
        await copyToClipboardWindows(ent.primaryCode).catch(() => {});
        copiedNote = ` Já copiei o ${ent.primaryType === 'boleto' ? 'código do boleto' : 'Pix Copia e Cola'} (${ent.primaryCode.slice(0, 18)}...) na área de transferência!`;
      }
      const valDue = [ent.values?.[0] ? `Valor: ${ent.values[0]}` : '', ent.dates?.[0] ? `Vencimento: ${ent.dates[0]}` : ''].filter(Boolean).join(' · ');

      if (ocrRes.text.length > 700 && (cfg.apiKey || cfg.brainProvider !== 'gemini')) {
        const aiSum = await llmProviders.generateText(
          `Resuma em português do Brasil (curto, claro, para falar em voz alta, sem markdown) o documento "${picked.name}" extraído via OCR:\n` +
            (focus ? `Foco pedido: ${focus}\n\n` : '\n') +
            ocrRes.text.slice(0, 9000),
          { temperature: 0.2, maxTokens: 450 }
        ).catch(() => null);
        if (aiSum?.ok && aiSum.text) {
          return {
            ok: true,
            engine: 'indra-ocr',
            file: picked.name,
            path: picked.fullPath,
            pages: ocrRes.pages,
            latencyMs: ocrRes.latencyMs,
            entities: ent,
            summary: aiSum.text,
            message: `${aiSum.text}${valDue ? ` (${valDue}).` : ''}${copiedNote}`
          };
        }
      }

      const preview = ocrRes.text.slice(0, 900);
      return {
        ok: true,
        engine: 'indra-ocr',
        file: picked.name,
        path: picked.fullPath,
        pages: ocrRes.pages,
        latencyMs: ocrRes.latencyMs,
        entities: ent,
        summary: preview,
        message: `Li ${picked.name} offline com Indra OCR (${ocrRes.pages} pág. em ${ocrRes.latencyMs}ms).${valDue ? ` ${valDue}.` : ''}${copiedNote} Trecho: ${preview.slice(0, 420)}`
      };
    }
  }

  if (!cfg.apiKey) {
    return { ok: false, error: 'Chave da Gemini API necessária para ler PDFs e imagens.' };
  }
  const mimeMap = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp'
  };
  const b64 = fs.readFileSync(picked.fullPath).toString('base64');
  const prompt =
    `Leia e resuma o documento "${picked.name}" em português do Brasil claro e natural (ideal para falar em voz alta, sem markdown). ` +
    'Destaque os pontos principais, datas, valores ou ações importantes.' +
    (focus ? ` Foco específico do usuário: ${focus}.` : '');

  try {
    const gRes = await callServerGeminiLadder(
      cfg.apiKey,
      {
        generationConfig: {
          temperature: 0.2,
          thinkingConfig: { thinkingBudget: 0 }
        },
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: mimeMap[picked.ext] || 'application/pdf', data: b64 } },
              { text: prompt }
            ]
          }
        ]
      },
      22000
    );
    if (!gRes.ok) return { ok: false, error: `Falha ao resumir "${picked.name}" (HTTP ${gRes.status || 'timeout'}).` };
    const data = gRes.data;
    const summary = (data?.candidates?.[0]?.content?.parts || []).filter((p) => p?.text && !p.thought).map((p) => p.text).join('\n').trim();
    return summary
      ? { ok: true, file: picked.name, path: picked.fullPath, summary, message: `Resumo de ${picked.name}: ${summary}` }
      : { ok: false, error: `Não consegui extrair conteúdo legível de "${picked.name}".` };
  } catch (err) {
    return { ok: false, error: `Erro ao ler "${picked.name}": ${err?.message || err}` };
  }
}

async function getDailyBriefing() {
  const now = new Date();
  const dateStr = now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const timeStr = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const data = getData();
  const pendingTasks = (data.tasks || []).filter((t) => !t.done);
  const autoCtx = autonomy.getContextSummary();
  const activeReminders = autoCtx.activeReminders || [];

  const [weatherRes, pcRes, waRes] = await Promise.all([
    fetch('https://wttr.in/?format=j1&lang=pt', { signal: AbortSignal.timeout(3500), headers: { 'User-Agent': 'TattooAssistant/2.0' } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    autonomy.getSystemStatus().catch(() => null),
    callWhatsAppController('/list-chats', { method: 'POST', body: { unreadOnly: true, limit: 6 }, timeoutMs: 2500 }).catch(() => null)
  ]);

  let weatherText = '';
  try {
    const cur = weatherRes?.current_condition?.[0];
    const area = weatherRes?.nearest_area?.[0]?.areaName?.[0]?.value || '';
    const desc = cur?.lang_pt?.[0]?.value || cur?.weatherDesc?.[0]?.value || '';
    if (cur?.temp_C !== undefined) {
      weatherText = `Tempo${area ? ` em ${area}` : ''}: ${cur.temp_C}°C${desc ? ` (${desc})` : ''}, sensação de ${cur.FeelsLikeC || cur.temp_C}°C.`;
    }
  } catch {}

  const parts = [`Hoje é ${dateStr}, agora são ${timeStr}.`];
  if (weatherText) parts.push(weatherText);
  if (pendingTasks.length > 0) {
    parts.push(`Você tem ${pendingTasks.length} tarefa${pendingTasks.length > 1 ? 's' : ''} pendente${pendingTasks.length > 1 ? 's' : ''}: ${pendingTasks.slice(0, 4).map((t) => t.title).join(', ')}.`);
  } else {
    parts.push('Nenhuma tarefa pendente na lista.');
  }
  if (activeReminders.length > 0) {
    parts.push(`${activeReminders.length} lembrete${activeReminders.length > 1 ? 's' : ''} ativo${activeReminders.length > 1 ? 's' : ''}: ${activeReminders.slice(0, 3).map((r) => r.message).join(', ')}.`);
  }
  if (waRes?.ok && Array.isArray(waRes.chats)) {
    if (waRes.chats.length > 0) {
      parts.push(`No WhatsApp, há ${waRes.chats.length} conversa${waRes.chats.length > 1 ? 's' : ''} não lida${waRes.chats.length > 1 ? 's' : ''}: ${waRes.chats.slice(0, 3).map((c) => c.contact).join(', ')}.`);
    } else {
      parts.push('WhatsApp sem mensagens não lidas.');
    }
  }
  if (pcRes?.ok) {
    parts.push(`PC saudável: RAM em ${pcRes.ramPercent}% e ${pcRes.diskCFreeGB} GB livres no disco C.`);
  }

  return {
    ok: true,
    status: 'BRIEFING_DIARIO',
    date: dateStr,
    time: timeStr,
    weather: weatherText || null,
    pendingTasksCount: pendingTasks.length,
    activeRemindersCount: activeReminders.length,
    pcHealth: pcRes?.ok ? { ramPercent: pcRes.ramPercent, diskCFreeGB: pcRes.diskCFreeGB, cpuPercent: pcRes.cpuPercent } : null,
    message: parts.join(' ')
  };
}

const proactiveEvents = [];
const knownGamePatterns = [
  { re: /^robloxplayerbeta$/i, label: 'Roblox' },
  { re: /^(minecraft|javaw)$/i, label: 'Minecraft' },
  { re: /^(gta5|fivem)/i, label: 'GTA / FiveM' },
  { re: /^fortnite/i, label: 'Fortnite' },
  { re: /^valorant/i, label: 'Valorant' },
  { re: /^cs2$/i, label: 'Counter-Strike 2' },
  { re: /^rocketleague$/i, label: 'Rocket League' },
  { re: /^terraria$/i, label: 'Terraria' },
  { re: /^cuphead$/i, label: 'Cuphead' },
  { re: /^palworld/i, label: 'Palworld' },
  { re: /^genshinimpact$/i, label: 'Genshin Impact' },
  { re: /^stardew/i, label: 'Stardew Valley' }
];
const seenGameAlertTs = new Map();
let lastPcHealthAlertTs = 0;
let proactiveMonitorInFlight = false;
const RAM_GUARD_THRESHOLD = 90;
let lastRamGuardReclaim = null;
let agPermWatchInFlight = false;
let lastAgPermSig = '';
let lastAgPermAlertTs = 0;

async function checkAntigravityAuthorizationWatchdog({ notify = true } = {}) {
  if (agPermWatchInFlight) return { ok: true, skipped: true };
  agPermWatchInFlight = true;
  try {
    const res = await psWorker.run('check_antigravity_prompts', {}, 4500);
    if (!res?.ok || !res.hasPrompt) {
      if (res?.ok && !res.hasPrompt) {
        lastAgPermSig = '';
      }
      return { ok: true, running: Boolean(res?.running), hasPrompt: false };
    }
    const now = Date.now();
    const sig = String(res.signature || res.approveButtons?.join(',') || 'prompt');
    const shouldAlert = notify && (sig !== lastAgPermSig || now - lastAgPermAlertTs > 45000);
    if (shouldAlert) {
      lastAgPermSig = sig;
      lastAgPermAlertTs = now;
      const hint = String(res.promptHint || '').trim();
      const btns = Array.isArray(res.approveButtons) ? res.approveButtons.slice(0, 2).join(' / ') : 'Allow';
      const alertText = hint
        ? `O Antigravity está pedindo sua autorização agora: ${hint} (botões: ${btns}).`
        : `O Antigravity está pedindo sua autorização na tela agora (botões: ${btns}).`;
      appendAntigravityLiveEvent({
        text: alertText,
        type: 'permission',
        speak: true,
        tool: 'ag_permission_watchdog'
      });
      pushProactiveEvent('ag_permission', alertText, {
        approveButtons: res.approveButtons || [],
        denyButtons: res.denyButtons || [],
        promptHint: hint
      });
      recordDebugTrace('ag_permission', 'detected', { sig: sig.slice(0, 80), btns });
    }
    return {
      ok: true,
      running: true,
      hasPrompt: true,
      alerted: shouldAlert,
      approveButtons: res.approveButtons || [],
      denyButtons: res.denyButtons || [],
      promptHint: res.promptHint || ''
    };
  } catch (err) {
    return { ok: false, hasPrompt: false, error: err?.message || String(err) };
  } finally {
    agPermWatchInFlight = false;
  }
}

function getLoadedLocalAiWorkers() {
  const loaded = [];
  if (localOcr.getStatus().ready) loaded.push('Indra OCR');
  if (localTts.getStatus().ready) loaded.push('Pocket TTS');
  if (localStt.getStatus().ready) loaded.push('Whisper STT');
  if (edgeTts.getStatus().ready) loaded.push('Edge Neural TTS');
  return loaded;
}

function reclaimIdleLocalAiRam({ reason = 'manual' } = {}) {
  const unloaded = [];
  if (localOcr.getStatus().ready) {
    localOcr.shutdown();
    unloaded.push('Indra OCR');
  }
  if (localTts.getStatus().ready) {
    localTts.shutdown();
    unloaded.push('Pocket TTS');
  }
  if (localStt.getStatus().ready) {
    localStt.shutdown();
    unloaded.push('Whisper STT');
  }
  if (edgeTts.getStatus().ready) {
    edgeTts.shutdown();
    unloaded.push('Edge Neural TTS');
  }
  lastRamGuardReclaim = {
    ts: new Date().toISOString(),
    reason,
    unloaded
  };
  recordDebugTrace('ram_guard', 'reclaim', { reason, unloaded });
  const message =
    unloaded.length > 0
      ? `Pronto! Liberei a RAM descarregando os motores locais: ${unloaded.join(', ')}.`
      : 'Todos os motores locais de IA (Indra OCR, Pocket TTS e Whisper) já estavam descarregados da RAM (0 MB).';
  return { ok: true, unloaded, count: unloaded.length, message };
}

function pushProactiveEvent(kind, text, payload = null) {
  const ev = {
    id: `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    ts: new Date().toISOString(),
    kind,
    text,
    ...(payload ? { payload } : {})
  };
  proactiveEvents.push(ev);
  if (proactiveEvents.length > 30) proactiveEvents.splice(0, proactiveEvents.length - 30);
}

function startProactiveMonitor() {
  setInterval(async () => {
    const cfg = getConfig();
    if (cfg.proactiveMonitor === false || proactiveMonitorInFlight) return;
    proactiveMonitorInFlight = true;
    try {
      const now = Date.now();
      const appsRes = await listOpenAppsWindows();
      if (appsRes?.ok && Array.isArray(appsRes.apps)) {
        for (const app of appsRes.apps) {
          const proc = String(app.processName || '');
          const matched = knownGamePatterns.find((g) => g.re.test(proc));
          if (matched) {
            const lastAlert = seenGameAlertTs.get(matched.label) || 0;
            if (now - lastAlert > 45 * 60 * 1000) {
              seenGameAlertTs.set(matched.label, now);
              pushProactiveEvent(
                'game_detected',
                `Vi que o jogo ${matched.label} acabou de abrir! Quer que eu ative o Modo Jogo e o tradutor simultâneo pro Pyetro?`
              );
            }
          }
        }
      }

      if (now - lastPcHealthAlertTs > 15 * 60 * 1000) {
        const pc = await autonomy.getSystemStatus();
        if (pc?.ok) {
          if (pc.ramPercent >= RAM_GUARD_THRESHOLD) {
            lastPcHealthAlertTs = now;
            const reclaim = reclaimIdleLocalAiRam({ reason: 'ram_guard_90' });
            const topRes = await autonomy.getTopProcesses(3).catch(() => null);
            const topNames = Array.isArray(topRes?.topProcesses)
              ? topRes.topProcesses.slice(0, 3).map((p) => `${p.name} (${p.ramMB} MB)`).join(', ')
              : '';
            const freedNote =
              reclaim.unloaded.length > 0
                ? ` Já liberei automaticamente ${reclaim.unloaded.join(', ')}.`
                : '';
            const hogsNote = topNames ? ` Maiores consumos agora: ${topNames}.` : '';
            pushProactiveEvent(
              'pc_alert',
              `Atenção: a memória RAM do PC chegou em ${pc.ramPercent}%.${freedNote}${hogsNote} Quer que eu feche algum processo pesado?`,
              { ramPercent: pc.ramPercent, unloaded: reclaim.unloaded, topProcesses: topRes?.topProcesses || [] }
            );
          } else if (typeof pc.diskCFreeGB === 'number' && pc.diskCFreeGB > 0 && pc.diskCFreeGB < 10) {
            lastPcHealthAlertTs = now;
            pushProactiveEvent('pc_alert', `Aviso rápido: o disco C está quase cheio, com apenas ${pc.diskCFreeGB} GB livres.`);
          }
        }
      }
    } catch {
      // ignore transient monitor errors
    } finally {
      proactiveMonitorInFlight = false;
    }
  }, 35000);

  // Lightweight Antigravity Authorization Watchdog (checks UIA permission prompts every 5.5s when Antigravity is open)
  if (!process.env.TATTOO_DATA_DIR) {
    setInterval(() => {
      const cfg = getConfig();
      if (cfg.agLiveNarrate === false) return;
      checkAntigravityAuthorizationWatchdog({ notify: true }).catch(() => {});
    }, 5500);
  }
}

// --- Windows Power Controls (Shutdown, Restart, Cancel, Sleep, Lock) ---
function controlSystemPower(action, confirmed = false, delaySeconds = 15) {
  return new Promise((resolve) => {
    const act = normalizeText(action || '');
    const delay = Math.max(5, Math.min(300, Math.round(Number(delaySeconds) || 15)));

    if (['shutdown', 'desligar', 'poweroff'].includes(act)) {
      if (!confirmed) {
        const pending = createPendingConfirmation({
          action: 'shutdown',
          label: `Desligar o PC em ${delay} segundos`,
          execute: () => controlSystemPower('shutdown', true, delay)
        });
        resolve({
          ok: false,
          needsConfirmation: true,
          needsHumanClick: true,
          confirmationId: pending.id,
          action: 'shutdown',
          message:
            'Coloquei o botão de confirmação na tela para desligar o PC. Clique em Confirmar para prosseguir ou peça para cancelar.'
        });
        return;
      }
      execFile('shutdown.exe', ['/s', '/t', String(delay)], { timeout: 5000 }, (err) => {
        if (err) {
          resolve({ ok: false, error: `Não foi possível agendar o desligamento: ${err.message}` });
          return;
        }
        resolve({
          ok: true,
          status: 'DESLIGAMENTO_AGENDADO',
          delaySeconds: delay,
          message: `Beleza! O computador vai desligar em ${delay} segundos. Se mudar de ideia, é só falar "Tattoo, cancela o desligamento"!`
        });
      });
      return;
    }

    if (['restart', 'reboot', 'reiniciar'].includes(act)) {
      if (!confirmed) {
        const pending = createPendingConfirmation({
          action: 'restart',
          label: `Reiniciar o PC em ${delay} segundos`,
          execute: () => controlSystemPower('restart', true, delay)
        });
        resolve({
          ok: false,
          needsConfirmation: true,
          needsHumanClick: true,
          confirmationId: pending.id,
          action: 'restart',
          message:
            'Coloquei o botão de confirmação na tela para reiniciar o PC. Clique em Confirmar para prosseguir.'
        });
        return;
      }
      execFile('shutdown.exe', ['/r', '/t', String(delay)], { timeout: 5000 }, (err) => {
        if (err) {
          resolve({ ok: false, error: `Não foi possível agendar o reinício: ${err.message}` });
          return;
        }
        resolve({
          ok: true,
          status: 'REINICIO_AGENDADO',
          delaySeconds: delay,
          message: `Fechou! O computador vai reiniciar em ${delay} segundos. Se quiser cancelar, é só falar "Tattoo, cancela"!`
        });
      });
      return;
    }

    if (['cancel', 'cancelar', 'abort', 'abortar'].includes(act)) {
      execFile('shutdown.exe', ['/a'], { timeout: 5000 }, (err) => {
        if (err) {
          resolve({
            ok: false,
            error: 'Não havia nenhum desligamento ou reinício agendado para cancelar.'
          });
          return;
        }
        resolve({
          ok: true,
          status: 'ENERGIA_CANCELADA',
          message: 'Tranquilo! Cancelei o desligamento/reinício do computador.'
        });
      });
      return;
    }

    if (['lock', 'bloquear', 'trancar'].includes(act)) {
      execFile('rundll32.exe', ['user32.dll,LockWorkStation'], { timeout: 5000 }, (err) => {
        if (err) {
          resolve({ ok: false, error: 'Não foi possível bloquear a tela.' });
          return;
        }
        resolve({ ok: true, status: 'TELA_BLOQUEADA', message: 'Pronto! Tela do computador bloqueada.' });
      });
      return;
    }

    if (['sleep', 'suspender', 'dormir', 'hibernar'].includes(act)) {
      if (!confirmed) {
        resolve({
          ok: false,
          needsConfirmation: true,
          action: 'sleep',
          message:
            'Confirme rapidamente com o usuário se ele quer suspender o computador agora e então chame system_power com action="sleep" e confirmed=true.'
        });
        return;
      }
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState("Suspend", $false, $false)'
        ],
        { timeout: 6000 },
        (err) => {
          if (err) {
            resolve({ ok: false, error: 'Não foi possível suspender o computador.' });
            return;
          }
          resolve({ ok: true, status: 'SUSPENSO', message: 'Colocando o computador para suspender agora!' });
        }
      );
      return;
    }

    resolve({
      ok: false,
      error: 'Ação de energia inválida. Use: shutdown, restart, cancel, sleep ou lock.'
    });
  });
}

function createTextFileInNotepad({ filename, content, folder = 'desktop', open_in_notepad = true, append = false }) {
  const text = String(content ?? '');
  if (!text.trim()) {
    return { ok: false, error: 'O conteúdo do texto está vazio.' };
  }

  let dir = resolveFolderPath(folder || 'desktop', false);
  if (!dir) {
    dir = path.join(USER_HOME, 'Desktop');
  }
  if (isProtectedFilePath(dir)) {
    return { ok: false, error: 'Não é permitido salvar arquivos dentro de pastas críticas do Windows.' };
  }

  let cleanName = String(filename || 'texto_tattoo.txt')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim();
  if (!cleanName) cleanName = `texto_tattoo_${Date.now()}.txt`;
  if (!/\.(txt|md|log|csv|json)$/i.test(cleanName)) {
    cleanName += '.txt';
  }

  try {
    fs.mkdirSync(dir, { recursive: true });
    let targetPath;
    if (append) {
      targetPath = path.join(dir, cleanName);
      const prefix = fs.existsSync(targetPath) ? '\r\n\r\n' : '';
      fs.appendFileSync(targetPath, prefix + text.replace(/\r?\n/g, '\r\n'), 'utf8');
    } else {
      targetPath = uniqueDestPath(dir, cleanName);
      fs.writeFileSync(targetPath, text.replace(/\r?\n/g, '\r\n'), 'utf8');
      undoManager.record({
        type: 'create_text_file',
        summary: `Criar arquivo ${path.basename(targetPath)}`,
        ops: [{ kind: 'create_file', path: targetPath }]
      });
    }

    if (open_in_notepad !== false) {
      try {
        const child = spawn('notepad.exe', [targetPath], {
          detached: true,
          stdio: 'ignore'
        });
        child.on('error', () => {});
        child.unref();
        child.unref();
      } catch {
        // ignore launch error, file is already saved
      }
    }

    return {
      ok: true,
      status: 'TEXTO_CRIADO',
      path: targetPath,
      filename: path.basename(targetPath),
      openedInNotepad: open_in_notepad !== false,
      message:
        open_in_notepad !== false
          ? `Pronto! Criei o texto em ${path.basename(targetPath)} e já abri no Bloco de Notas pra você.`
          : `Pronto! Salvei o arquivo ${path.basename(targetPath)} em ${dir}.`
    };
  } catch (err) {
    return { ok: false, error: `Erro ao criar arquivo de texto: ${err.message}` };
  }
}

function readTextFileUser(filename, folder = 'desktop') {
  const rawName = String(filename || '').trim();
  if (!rawName) return { ok: false, error: 'Informe o nome do arquivo para ler.' };

  let fullPath = null;
  if (/^[a-zA-Z]:[\\/]/.test(rawName) && fs.existsSync(rawName)) {
    fullPath = path.resolve(rawName);
  } else {
    const dir = resolveFolderPath(folder || 'desktop', false) || path.join(USER_HOME, 'Desktop');
    if (fs.existsSync(dir)) {
      const entries = fs.readdirSync(dir);
      const normQ = normalizeText(rawName);
      const found =
        entries.find((e) => normalizeText(e) === normQ || normalizeText(e) === normQ + '.txt') ||
        entries.find((e) => normalizeText(e).includes(normQ));
      if (found) fullPath = path.join(dir, found);
    }
  }

  if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return { ok: false, error: `Não encontrei o arquivo "${rawName}".` };
  }
  const readSafety = checkSafeReadPath(fullPath);
  if (!readSafety.safe) {
    return { ok: false, blocked: true, error: readSafety.reason };
  }
  try {
    const content = fs.readFileSync(fullPath, 'utf8');
    return {
      ok: true,
      path: fullPath,
      filename: path.basename(fullPath),
      content: content.slice(0, 6000),
      truncated: content.length > 6000
    };
  } catch (err) {
    return { ok: false, error: `Erro ao ler o arquivo: ${err.message}` };
  }
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, JSON.stringify(fallback, null, 2), 'utf8');
      return structuredClone(fallback);
    }
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    return { ...structuredClone(fallback), ...parsed };
  } catch {
    return structuredClone(fallback);
  }
}

function writeJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

let cachedConfigValue = null;
let cachedConfigMtimeMs = -1;
let cachedConfigCheckedAt = 0;

function getConfig() {
  const now = Date.now();
  if (cachedConfigValue && now - cachedConfigCheckedAt < 2000) {
    return { ...cachedConfigValue };
  }
  cachedConfigCheckedAt = now;
  try {
    const stat = fs.statSync(CONFIG_PATH);
    if (cachedConfigValue && stat.mtimeMs === cachedConfigMtimeMs) {
      return { ...cachedConfigValue };
    }
    cachedConfigMtimeMs = stat.mtimeMs;
  } catch {
    if (cachedConfigValue && cachedConfigMtimeMs === 0) {
      return { ...cachedConfigValue };
    }
    cachedConfigMtimeMs = 0;
  }
  cachedConfigValue = readJsonFile(CONFIG_PATH, DEFAULT_CONFIG);
  return { ...cachedConfigValue };
}

function saveConfig(partial) {
  const current = getConfig();
  const next = {
    ...current,
    ...(typeof partial.apiKey === 'string' ? { apiKey: partial.apiKey.trim() } : {}),
    ...(typeof partial.assistantName === 'string' && partial.assistantName.trim()
      ? { assistantName: partial.assistantName.trim().slice(0, 40) }
      : {}),
    ...(typeof partial.voiceName === 'string' && partial.voiceName.trim()
      ? { voiceName: partial.voiceName.trim() }
      : {}),
    ...(typeof partial.model === 'string' && partial.model.trim()
      ? { model: partial.model.trim() }
      : {}),
    ...(typeof partial.brainModel === 'string' && partial.brainModel.trim()
      ? { brainModel: partial.brainModel.trim() }
      : {}),
    ...(typeof partial.hybridBrainMode === 'boolean'
      ? { hybridBrainMode: partial.hybridBrainMode }
      : {}),
    ...(typeof partial.antigravityModel === 'string' && partial.antigravityModel.trim()
      ? { antigravityModel: partial.antigravityModel.trim() }
      : {}),
    ...(typeof partial.antigravityWorkspace === 'string' && partial.antigravityWorkspace.trim()
      ? { antigravityWorkspace: partial.antigravityWorkspace.trim() }
      : {}),
    ...(typeof partial.enableGoogleSearch === 'boolean'
      ? { enableGoogleSearch: partial.enableGoogleSearch }
      : {}),
    ...(typeof partial.startWithWindows === 'boolean'
      ? { startWithWindows: partial.startWithWindows }
      : {}),
    ...(typeof partial.voiceVolume === 'number' && Number.isFinite(partial.voiceVolume)
      ? { voiceVolume: Math.max(0, Math.min(1.5, Math.round(partial.voiceVolume * 100) / 100)) }
      : {}),
    ...(typeof partial.listenMode === 'string' && ['wakeword', 'ptt', 'always'].includes(partial.listenMode)
      ? { listenMode: partial.listenMode }
      : {}),
    ...(typeof partial.noiseGate === 'number' && Number.isFinite(partial.noiseGate)
      ? { noiseGate: Math.max(0, Math.min(100, Math.round(partial.noiseGate))) }
      : {}),
    ...(typeof partial.nearFieldMic === 'boolean'
      ? { nearFieldMic: partial.nearFieldMic }
      : {}),
    ...(typeof partial.systemAudioCancel === 'boolean'
      ? { systemAudioCancel: partial.systemAudioCancel }
      : {}),
    ...(typeof partial.micDeviceId === 'string'
      ? { micDeviceId: partial.micDeviceId.trim() }
      : {}),
    ...(typeof partial.soundEffects === 'boolean'
      ? { soundEffects: partial.soundEffects }
      : {}),
    ...(typeof partial.agLiveNarrate === 'boolean'
      ? { agLiveNarrate: partial.agLiveNarrate }
      : {}),
    ...(typeof partial.agFocusMode === 'boolean'
      ? { agFocusMode: partial.agFocusMode }
      : {}),
    ...(typeof partial.waAutoRead === 'boolean'
      ? { waAutoRead: partial.waAutoRead }
      : {}),
    ...(typeof partial.waConfirmBeforeSend === 'boolean'
      ? { waConfirmBeforeSend: partial.waConfirmBeforeSend }
      : {}),
    ...(typeof partial.proactiveMonitor === 'boolean'
      ? { proactiveMonitor: partial.proactiveMonitor }
      : {}),
    ...(typeof partial.autoLiveVision === 'boolean'
      ? { autoLiveVision: partial.autoLiveVision }
      : {}),
    ...(typeof partial.visionIntervalMs === 'number' && Number.isFinite(partial.visionIntervalMs)
      ? { visionIntervalMs: Math.max(800, Math.min(8000, Math.round(partial.visionIntervalMs))) }
      : {}),
    ...(typeof partial.visionSourceId === 'string'
      ? { visionSourceId: partial.visionSourceId.trim() }
      : {}),
    ...(typeof partial.brainProvider === 'string' && partial.brainProvider.trim()
      ? { brainProvider: partial.brainProvider.trim().toLowerCase() }
      : {}),
    ...(typeof partial.customLlmBaseUrl === 'string'
      ? { customLlmBaseUrl: partial.customLlmBaseUrl.trim() }
      : {}),
    ...(typeof partial.customLlmApiKey === 'string'
      ? { customLlmApiKey: partial.customLlmApiKey.trim() }
      : {}),
    ...(typeof partial.customLlmModel === 'string'
      ? { customLlmModel: partial.customLlmModel.trim() }
      : {}),
    ...(typeof partial.fallbackLlmEnabled === 'boolean'
      ? { fallbackLlmEnabled: partial.fallbackLlmEnabled }
      : {}),
    ...(typeof partial.fallbackLlmProvider === 'string' && partial.fallbackLlmProvider.trim()
      ? { fallbackLlmProvider: partial.fallbackLlmProvider.trim().toLowerCase() }
      : {}),
    ...(typeof partial.mobileRemoteEnabled === 'boolean'
      ? { mobileRemoteEnabled: partial.mobileRemoteEnabled }
      : {}),
    ...(typeof partial.mobileToken === 'string' && partial.mobileToken.trim().length >= 16
      ? { mobileToken: partial.mobileToken.trim() }
      : {}),
    ...(typeof partial.timelineEnabled === 'boolean'
      ? { timelineEnabled: partial.timelineEnabled }
      : {}),
    ...(typeof partial.usePocketTtsTranslator === 'boolean'
      ? { usePocketTtsTranslator: partial.usePocketTtsTranslator }
      : {}),
    ...(typeof partial.pocketTtsVoice === 'string' && partial.pocketTtsVoice.trim()
      ? { pocketTtsVoice: partial.pocketTtsVoice.trim().toLowerCase() }
      : {}),
    ...(typeof partial.systemPrompt === 'string' && partial.systemPrompt.trim()
      ? { systemPrompt: partial.systemPrompt.trim() }
      : {})
  };
  writeJsonFile(CONFIG_PATH, next);
  cachedConfigValue = { ...next };
  cachedConfigCheckedAt = Date.now();
  try {
    cachedConfigMtimeMs = fs.statSync(CONFIG_PATH).mtimeMs;
  } catch {
    cachedConfigMtimeMs = -1;
  }

  if (
    current.apiKey !== next.apiKey ||
    current.antigravityWorkspace !== next.antigravityWorkspace ||
    current.antigravityModel !== next.antigravityModel
  ) {
    antigravity.reset().catch(() => {});
  }

  return next;
}

function getData() {
  const d = readJsonFile(DATA_PATH, DEFAULT_DATA);
  if (!Array.isArray(d.tasks)) d.tasks = [];
  if (!Array.isArray(d.notes)) d.notes = [];
  return d;
}

function saveData(data) {
  writeJsonFile(DATA_PATH, data);
  return data;
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

async function readClipboardWindows() {
  const fast = await psWorker.run('read_clipboard', {}, 4000);
  if (fast && fast.ok) {
    delete fast.id;
    return fast;
  }

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-STA',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw'
      ],
      { timeout: 5000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve({ ok: false, error: fast?.error || 'Não foi possível ler a área de transferência.' });
          return;
        }
        const text = (stdout || '').trim();
        resolve({
          ok: true,
          text: text.slice(0, 8000),
          truncated: text.length > 8000,
          empty: text.length === 0
        });
      }
    );
  });
}

async function writeClipboardWindows(text) {
  const str = String(text || '');
  const fast = await psWorker.run('write_clipboard', { text: str }, 4000);
  if (fast && fast.ok) {
    delete fast.id;
    return fast;
  }

  return new Promise((resolve) => {
    const child = spawn(
      'powershell.exe',
      [
        '-STA',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t'
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] }
    );

    let errOut = '';
    child.stderr.on('data', (chunk) => {
      errOut += chunk.toString('utf8');
    });
    child.on('error', () => {
      resolve({ ok: false, error: 'Falha ao acessar a área de transferência.' });
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ ok: true, message: 'Texto copiado para a área de transferência com sucesso.' });
      } else {
        resolve({ ok: false, error: errOut.trim() || fast?.error || 'Erro ao copiar para a área de transferência.' });
      }
    });
    child.stdin.write(str, 'utf8');
    child.stdin.end();
  });
}

function openExternalTarget(target) {
  return new Promise((resolve) => {
    const str = String(target || '').trim();
    if (!str) {
      resolve({ ok: false, error: 'Destino vazio.' });
      return;
    }

    const cleanEnv = { ...process.env };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

    // Store / StartApps AUMIDs (shell:AppsFolder\...) MUST be launched via explorer.exe on Windows
    if (/^shell:/i.test(str)) {
      try {
        let settled = false;
        const child = spawn('explorer.exe', [str], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: cleanEnv
        });
        child.on('error', (err) => {
          if (!settled) {
            settled = true;
            resolve({ ok: false, error: `Falha ao abrir via shell do Windows: ${err.message}` });
          }
        });
        child.unref();
        setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve({ ok: true });
          }
        }, 120);
      } catch (err) {
        resolve({ ok: false, error: `Não foi possível iniciar o aplicativo: ${err.message}` });
      }
      return;
    }

    // Direct .exe, .lnk shortcuts, URLs, ms-settings:, calc.exe, notepad.exe:
    // Always use Windows ShellExecute via Start-Process so UAC/elevated game launchers & .lnk args work cleanly!
    const isDirectExe = /^[a-zA-Z]:\\.*\.exe$/i.test(str) && fs.existsSync(str);
    const workDir = isDirectExe ? path.dirname(str) : '';
    const psCmd = workDir
      ? 'Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; Start-Process -FilePath $env:AURA_TARGET -WorkingDirectory $env:AURA_WORKDIR'
      : 'Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue; Start-Process -FilePath $env:AURA_TARGET';

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      {
        env: { ...cleanEnv, AURA_TARGET: str, AURA_WORKDIR: workDir },
        timeout: 8000
      },
      (err, _stdout, stderr) => {
        if (err) {
          const detail = (stderr || err.message || '').trim().slice(0, 180);
          resolve({
            ok: false,
            error: detail
              ? `Não foi possível abrir "${str}": ${detail}`
              : 'Não foi possível abrir o recurso solicitado.'
          });
          return;
        }
        resolve({ ok: true });
      }
    );
  });
}

async function executeTool(name, args = {}) {
  const data = getData();

  switch (name) {
    // --- Tattoo Hybrid Voice Surface Tools (Voice -> Smart Brain / Instant Control) ---
    case 'executar_tarefa': {
      return await brainOrchestrator.execute({
        pedido: args.pedido || args.goal || args.query || args.instruction || '',
        contexto_visual: args.contexto_visual || args.context || '',
        recentTurns: Array.isArray(args.recentTurns) ? args.recentTurns : []
      });
    }

    case 'controle_rapido': {
      const act = normalizeText(args.acao || args.action || '');
      const val = args.valor ?? args.value ?? args.percent;
      if (['volume_up', 'aumentar_volume', 'subir_volume'].includes(act)) {
        return await executeTool('control_media', { action: 'volume_up' });
      }
      if (['volume_down', 'diminuir_volume', 'abaixar_volume'].includes(act)) {
        return await executeTool('control_media', { action: 'volume_down' });
      }
      if (['volume_set', 'set_volume', 'definir_volume'].includes(act)) {
        return await executeTool('control_media', { action: 'set_volume', volume_percent: Number(val) || 50 });
      }
      if (['mute', 'mutar', 'silenciar'].includes(act)) {
        return await executeTool('control_media', { action: 'mute' });
      }
      if (['play_pause', 'pausar', 'tocar', 'continuar'].includes(act)) {
        return await executeTool('control_media', { action: 'play_pause' });
      }
      if (['next_track', 'proxima', 'avancar'].includes(act)) {
        return await executeTool('control_media', { action: 'next' });
      }
      if (['prev_track', 'anterior', 'voltar'].includes(act)) {
        return await executeTool('control_media', { action: 'prev' });
      }
      if (['get_time', 'hora', 'horas', 'data'].includes(act)) {
        return await executeTool('pc_system', { action: 'datetime' });
      }
      if (['who_is_speaking', 'quem_fala', 'locutor', 'identificar_voz'].includes(act)) {
        const last = speakerId.getLastIdentified();
        const st = speakerId.getState();
        const names = (st.profiles || []).map((p) => p.name);
        if (!st.profiles?.length) {
          return { ok: true, identified: false, message: 'Ainda não há vozes cadastradas na biometria.' };
        }
        if (last?.identified) {
          return {
            ok: true,
            identified: true,
            speaker: last.speaker,
            role: last.role,
            percent: last.percent,
            message: `Estou reconhecendo a voz de ${last.speaker} (${last.percent}% de confiança).`
          };
        }
        return {
          ok: true,
          identified: false,
          speaker: 'Desconhecido',
          percent: last?.percent || 0,
          profiles: names,
          message: `A última voz analisada não bateu com os perfis cadastrados (${names.join(', ')}).`
        };
      }
      if (['lock_screen', 'bloquear', 'bloquear_tela'].includes(act)) {
        return await executeTool('pc_system', { action: 'lock' });
      }
      if (['cancel_task', 'cancelar', 'parar'].includes(act)) {
        computerAgent.cancel();
        return brainOrchestrator.cancel();
      }
      if (['undo_last', 'desfazer', 'desfazer_ultima'].includes(act)) {
        return undoManager.undoLast();
      }
      if (['free_ram', 'liberar_ram', 'limpar_ram', 'reclaim_ram'].includes(act)) {
        const reclaim = reclaimIdleLocalAiRam({ reason: 'voice_command' });
        const pc = await autonomy.getSystemStatus().catch(() => null);
        return {
          ...reclaim,
          ramPercent: pc?.ramPercent ?? null,
          message: `${reclaim.message}${pc?.ramPercent ? ` RAM atual do PC em ${pc.ramPercent}%.` : ''}`
        };
      }
      if (['list_printers', 'printers', 'impressoras'].includes(act)) {
        return await listWindowsPrinters();
      }
      if (['read_clipboard', 'ler_copiado', 'ler_clipboard'].includes(act)) {
        const clipRes = await executeTool('pc_system', { action: 'read_clipboard' });
        return { ...clipRes, readAloud: Boolean(clipRes?.ok) };
      }
      if (['shortcut', 'atalho', 'press_key', 'tecla'].includes(act)) {
        const keyCombo = String(args.key || args.tecla || args.shortcut || (typeof val === 'string' ? val : '') || '').trim();
        if (!keyCombo) return { ok: false, error: 'Informe qual atalho ou tecla pressionar (ex: ctrl+p, enter, esc).' };
        return await autonomy.keyboardAction({
          action: 'press_key',
          key: keyCombo,
          target_app: args.target_app || ''
        });
      }
      if (['next_tab', 'proxima_aba', 'mudar_aba', 'trocar_aba'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'next', cdpBrowser });
      }
      if (['prev_tab', 'aba_anterior', 'voltar_aba'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'prev', cdpBrowser });
      }
      if (['close_tab', 'fechar_aba'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'close', cdpBrowser });
      }
      if (['new_tab', 'nova_aba'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'new', cdpBrowser });
      }
      if (['reopen_tab', 'reabrir_aba'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'reopen', cdpBrowser });
      }
      if (['browser_back', 'voltar_pagina'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'back', cdpBrowser });
      }
      if (['browser_forward', 'avancar_pagina'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'forward', cdpBrowser });
      }
      if (['browser_refresh', 'recarregar_pagina'].includes(act)) {
        return await autonomy.browserTabAction({ action: 'refresh', cdpBrowser });
      }
      if (['scroll_down', 'rolar_baixo', 'descer_pagina'].includes(act)) {
        return await autonomy.mouseAction({ action: 'scroll_down', amount: Number(val) || 6 });
      }
      if (['scroll_up', 'rolar_cima', 'subir_pagina'].includes(act)) {
        return await autonomy.mouseAction({ action: 'scroll_up', amount: Number(val) || 6 });
      }
      return { ok: false, error: `Ação rápida desconhecida: ${act}` };
    }

    case 'browser_tabs': {
      return await autonomy.browserTabAction({
        action: args.action || 'next',
        query: args.query || args.tab_name || args.title || '',
        index: args.index ?? args.tab_number ?? null,
        url: args.url || '',
        cdpBrowser
      });
    }

    // --- Consolidated Super-Tool Routers (used by Brain Orchestrator & MCP) ---
    case 'app_control': {
      const act = normalizeText(args.action || 'open');
      if (['close', 'fechar', 'encerrar'].includes(act)) return await executeTool('close_windows_app', { app_name: args.app_name || '' });
      if (['list_open', 'list_running', 'abertos', 'listar_abertos'].includes(act)) return await executeTool('list_open_apps', { query: args.app_name || args.query || '' });
      if (['list_installed', 'instalados', 'listar_instalados'].includes(act)) return await executeTool('list_installed_apps', { query: args.app_name || args.query || '' });
      return await executeTool('open_windows_app', { app_name: args.app_name || '' });
    }

    case 'window_control': {
      const act = normalizeText(args.action || 'focus');
      const appName = String(args.app_name || args.app || '').trim();
      if (['app_volume', 'volume_app', 'volume'].includes(act)) {
        const resVol = await psWorker.run('app_volume', {
          app: appName,
          percent: args.percent !== undefined ? Number(args.percent) : undefined,
          mute: typeof args.mute === 'boolean' ? args.mute : undefined
        }, 7000);
        if (!resVol?.ok) return resVol || { ok: false, error: 'Não foi possível ajustar o volume do app.' };
        if (resVol.sessions) {
          return { ok: true, sessions: resVol.sessions, message: `Apps com áudio ativo: ${resVol.sessions.join(', ') || 'nenhum'}.` };
        }
        return {
          ok: true,
          ...resVol,
          message: `Volume de ${resVol.app} ajustado para ${resVol.volumePercent}%${resVol.muted ? ' (mutado)' : ''}.`
        };
      }
      if (['snap_left', 'snap_right', 'esquerda', 'direita', 'move_monitor', 'monitor', 'close_except'].includes(act)) {
        if (act === 'close_except' && !args.confirmed) {
          const preview = await psWorker.run('window_control', { action: 'close_except', app: appName, dryRun: true }, 7000);
          const names = (preview?.targets || []).map((t) => t.process).join(', ');
          return {
            ok: false,
            needsConfirmation: true,
            targets: preview?.targets || [],
            message: preview?.count
              ? `Confirme antes de fechar ${preview.count} janela(s): ${names}.`
              : 'Nenhuma outra janela aberta para fechar.'
          };
        }
        const resWin = await psWorker.run('window_control', {
          action: act,
          app: appName,
          monitor: args.monitor != null ? String(args.monitor) : ''
        }, 8000);
        if (!resWin?.ok) return resWin || { ok: false, error: 'Falha ao controlar janela.' };
        return {
          ok: true,
          ...resWin,
          message: act === 'move_monitor'
            ? `Movi ${resWin.app} para o monitor ${resWin.monitor}.`
            : act === 'close_except'
              ? `Fechei ${resWin.closedCount} janela(s) mantendo ${appName || 'o foco'}.`
              : `Janela ${resWin.app} ajustada (${act}).`
        };
      }
      return await executeTool('control_window', { action: args.action || 'focus', app_name: appName });
    }

    case 'keyboard_and_mouse': {
      const act = normalizeText(args.action || (args.text ? 'type_text' : args.key ? 'press_key' : 'type_text'));
      const mouseActs = new Set([
        'click', 'clicar', 'left_click',
        'double_click', 'duplo_clique',
        'right_click', 'botao_direito',
        'middle_click', 'clique_meio', 'botao_meio',
        'click_element', 'clicar_elemento',
        'move', 'mover', 'hover',
        'drag', 'arrastar',
        'scroll', 'rolar', 'scroll_down', 'rolar_baixo', 'scroll_up', 'rolar_cima',
        'position'
      ]);
      const kbdActs = new Set([
        'type_text', 'digitar', 'escrever', 'type_and_search', 'pesquisar_digitando',
        'press_key', 'atalho', 'shortcut', 'key', 'tecla', 'send_key'
      ]);
      if (mouseActs.has(act) || (args.target_element && !kbdActs.has(act))) {
        return await executeTool('mouse_action', args);
      }
      return await executeTool('keyboard_action', args);
    }

    case 'files_and_folders': {
      const act = normalizeText(args.action || 'open');
      const targetFolder = args.folder || args.folder_path || args.folder_name || args.filename || args.query || '';
      if (['create_text_file', 'create_note_file', 'criar_texto', 'bloco_de_notas', 'create_file', 'save_file', 'save_text', 'salvar', 'salvar_texto', 'salvar_arquivo', 'escrever_texto', 'write_file', 'write_text'].includes(act)) return await executeTool('create_text_file', args);
      if (['read_text_file', 'read_file', 'ler_texto'].includes(act)) return await executeTool('read_text_file', args);
      if (['read_document', 'resumir_pdf', 'resumir_documento', 'ler_pdf', 'ler_documento'].includes(act)) {
        return await readSmartDocument({
          filename: args.filename || '',
          query: args.query || '',
          folder: args.folder || args.folder_name || '',
          focus: args.focus || ''
        });
      }
      if (['print', 'print_file', 'imprimir', 'imprimir_arquivo'].includes(act)) {
        return await printFileWindows({
          file_path: args.file_path || args.path || '',
          filename: args.filename || args.query || args.name || '',
          folder: args.folder || args.folder_name || '',
          printer_name: args.printer_name || args.printer || '',
          copies: args.copies || 1,
          dry_run: Boolean(args.dry_run)
        });
      }
      if (['inspect_open_folder', 'pasta_aberta', 'current_folder', 'open_explorer', 'ler_pasta_aberta'].includes(act)) {
        return await inspectOpenExplorerFolder(args.query || '');
      }
      if (['close', 'fechar'].includes(act)) {
        return await executeTool('close_folder', { folder_name: targetFolder, folder_path: targetFolder, folder: targetFolder });
      }
      if (['list', 'listar'].includes(act)) {
        const tfNorm = normalizeText(targetFolder);
        if (!tfNorm || /^(aberta|atual|tela|essa|essa pasta|pasta aberta|explorador|aqui)$/.test(tfNorm)) {
          const openRes = await inspectOpenExplorerFolder(args.query || '');
          if (openRes?.ok) return openRes;
        }
        const direct = await executeTool('list_folder', { folder_path: targetFolder || 'downloads', folder: targetFolder || 'downloads', filter: args.query || '' });
        if (!direct?.ok && targetFolder) {
          // If folder name was misheard by ASR (e.g. "MEC" instead of "Mark-LVII"), check open Explorer windows!
          const openRes = await inspectOpenExplorerFolder(args.query || '');
          if (openRes?.ok) {
            return {
              ...openRes,
              note: `Não encontrei uma pasta chamada "${targetFolder}", mas li a pasta realmente aberta na tela: "${openRes.folderName}".`
            };
          }
        }
        return direct;
      }
      if (['create_folder', 'criar_pasta'].includes(act)) {
        return await executeTool('create_folder', {
          folder_path: args.folder || args.folder_name || args.filename || args.name || '',
          name: args.folder || args.folder_name || args.filename || args.name || '',
          parent_folder: args.destination || 'desktop'
        });
      }
      if (['move', 'mover'].includes(act)) {
        return await executeTool('move_items', {
          source_folder: args.source || args.folder || args.folder_name || args.source_folder || 'desktop',
          destination_folder: args.destination || args.destination_folder || '',
          item_names: args.item_names || (args.filename ? [args.filename] : undefined),
          pattern: args.query || args.pattern || ''
        });
      }
      if (['organize', 'organizar'].includes(act)) {
        return await executeTool('organize_folder', { folder_path: targetFolder || 'downloads', folder: targetFolder || 'downloads' });
      }
      if (['rename', 'renomear'].includes(act)) {
        return await executeTool('rename_item', {
          folder_path: args.folder || args.folder_name || 'desktop',
          folder: args.folder || args.folder_name || 'desktop',
          old_name: args.old_name || args.current_name || args.filename || args.query || '',
          new_name: args.new_name || ''
        });
      }
      if (['search', 'buscar', 'procurar'].includes(act)) {
        return await executeTool('search_files', {
          query: args.query || args.filename || args.folder || args.folder_name || '',
          folder_path: (args.folder || args.folder_name) && (args.query || args.filename) ? (args.folder || args.folder_name) : ''
        });
      }
      return await executeTool('open_folder', {
        folder_path: targetFolder || 'desktop',
        folder: targetFolder || 'desktop',
        folder_name: targetFolder || 'desktop'
      });
    }

    case 'web_and_media': {
      const act = normalizeText(args.action || 'web_search');
      if (['open_url', 'abrir_site', 'site'].includes(act)) return await executeTool('open_website', { url: args.url || args.query || '' });
      if (['play_youtube', 'youtube', 'tocar'].includes(act)) return await executeTool('play_youtube', { query: args.query || '', mode: args.mode || 'auto' });
      if (['site_search', 'pesquisar_site'].includes(act)) return await executeTool('quick_site_search', { site: args.site || 'google', query: args.query || '' });
      if (['media', 'media_control', 'midia', 'volume'].includes(act)) {
        return await executeTool('control_media', {
          action: args.media_action || args.query || 'play_pause',
          seconds: args.seconds,
          volume_percent: args.volume_percent
        });
      }
      if (['google_workspace', 'agenda', 'gmail', 'drive'].includes(act)) return await executeTool('open_google_workspace', { service: args.service || act, query: args.query || '' });
      if (['whatsapp', 'mandar_whatsapp'].includes(act)) {
        const hasMsg = Boolean(String(args.message || args.query || '').trim());
        const hasTarget = Boolean(String(args.contact || args.phone || '').trim());
        if (!hasMsg && !hasTarget) {
          return await handleWhatsAppTool({ action: 'open_browser' });
        }
        return await handleWhatsAppTool({
          action: hasMsg ? 'send_text' : 'open_chat',
          contact: args.contact || '',
          phone: args.phone || '',
          message: args.message || args.query || ''
        });
      }
      const rawQ = normalizeText(args.query || '');
      if (rawQ === 'whatsapp' || rawQ === 'whatsapp web' || rawQ === 'abrir whatsapp' || rawQ === 'abrir whatsapp web') {
        return await handleWhatsAppTool({ action: 'open_browser' });
      }
      return await executeTool('web_search', { query: args.query || '' });
    }

    case 'tasks_and_notes': {
      const act = normalizeText(args.action || 'list_tasks');
      if (['add_task', 'adicionar_tarefa'].includes(act)) {
        const next = { ...(args || {}) };
        if (next.title) next.title = (await proofreadOutgoingText(next.title, 'document')).text;
        return await executeTool('add_task', next);
      }
      if (['complete_task', 'concluir_tarefa'].includes(act)) return await executeTool('complete_task', { query: args.query || args.title || '' });
      if (['delete_task', 'remover_tarefa'].includes(act)) return await executeTool('delete_task', { query: args.query || args.title || '' });
      if (['save_note', 'salvar_nota'].includes(act)) {
        const rev = await proofreadOutgoingText(args.content || args.query || '', 'document');
        return await executeTool('save_note', { title: cleanSpokenTranscript(args.title || 'Anotação'), content: rev.text });
      }
      if (['list_notes', 'listar_notas'].includes(act)) return await executeTool('list_notes', {});
      return await executeTool('list_tasks', { filter: args.filter || 'pending' });
    }

    case 'memory_and_history': {
      const act = normalizeText(args.action || 'list');
      if (['remember', 'lembrar', 'salvar'].includes(act)) return await executeTool('remember_fact', { fact: args.fact || args.query || '', category: args.category || 'geral' });
      if (['forget', 'esquecer', 'apagar'].includes(act)) return await executeTool('forget_fact', { query: args.query || args.fact || '' });
      if (['search_history', 'recent_history', 'historico', 'conversas'].includes(act)) return await executeTool('search_conversation_history', { query: args.query || '', date_hint: args.date_hint || '' });
      return await executeTool('list_memories', {});
    }

    case 'reminders': {
      const act = normalizeText(args.action || 'set');
      if (['list', 'listar'].includes(act)) return await executeTool('list_reminders', {});
      if (['cancel', 'cancelar', 'apagar'].includes(act)) return await executeTool('cancel_reminder', { query: args.query || args.message || '' });
      if (['snooze', 'adiar', 'soneca'].includes(act)) {
        return autonomy.snoozeReminder({ query: args.query || args.message || '', minutes: args.minutes || 15 });
      }
      return await executeTool('set_reminder', args);
    }

    case 'routines': {
      const act = normalizeText(args.action || 'run');
      if (['list', 'listar'].includes(act)) return await executeTool('list_routines', {});
      if (['daily_briefing', 'bom_dia', 'resumo_diario', 'briefing'].includes(act)) return await getDailyBriefing();
      if (['save', 'salvar', 'criar'].includes(act)) return await executeTool('save_routine', args);
      if (['delete', 'remover', 'apagar'].includes(act)) return await executeTool('delete_routine', { name: args.name || '' });
      return await executeTool('run_routine', { name: args.name || '' });
    }

    case 'pc_system': {
      const act = normalizeText(args.action || 'health');
      if (['scam_check', 'golpe', 'e_golpe', 'verificar_golpe'].includes(act)) {
        let txt = String(args.text || args.target || '').trim();
        if (!txt) {
          const clip = await psWorker.run('read_clipboard', {}, 4000).catch(() => null);
          txt = String(clip?.text || '').trim();
        }
        return checkScamMessage(txt);
      }
      if (['deep_health', 'saude_ssd', 'saude_profunda', 'ssd'].includes(act)) {
        return await getDeepPcHealth();
      }
      if (['net_dns', 'dns', 'rede', 'teste_dns', 'diagnostico_rede'].includes(act)) {
        return await runNetworkDnsDiag();
      }
      if (['clean_temp', 'limpar_temp', 'limpar_temporarios', 'limpeza'].includes(act)) {
        return cleanTempSafe();
      }
      if (['quick_repair', 'reparo', 'flush_dns'].includes(act)) {
        return await quickWindowsRepair(args.target || args.text || 'flush_dns');
      }
      if (['power_plan', 'plano_energia', 'energia_plano'].includes(act)) {
        const mode = String(args.target || args.text || '').trim();
        if (!mode || mode === 'list') return await listPowerPlans();
        return await setPowerPlan(mode);
      }
      if (['winget_list', 'atualizacoes', 'verificar_atualizacoes'].includes(act)) {
        return await wingetListUpgrades();
      }
      if (['winget_install', 'winget_upgrade', 'winget_run'].includes(act)) {
        const mode = act === 'winget_upgrade' ? (args.target ? 'upgrade' : 'upgrade_all') : 'install';
        return await wingetInstallOrUpgrade({ mode, query: args.target || args.text || '' });
      }
      if (['find_duplicates', 'duplicados', 'arquivos_duplicados'].includes(act)) {
        return findDuplicateFiles(args.target || args.text || 'downloads');
      }
      if (['top_processes', 'processos', 'ram_hogs', 'quem_gasta_ram'].includes(act)) {
        return await autonomy.getTopProcesses(args.limit || 8);
      }
      if (['kill_process', 'matar_processo', 'encerrar_processo'].includes(act)) {
        return await autonomy.killProcessSafe(args.target || args.text || '');
      }
      if (['brightness', 'brilho', 'set_brightness'].includes(act)) {
        return await autonomy.setMonitorBrightness(args.percent ?? args.value ?? 70);
      }
      if (['list_printers', 'printers', 'impressoras'].includes(act)) {
        return await listWindowsPrinters();
      }
      if (['read_clipboard', 'ler_copiado', 'ler_clipboard'].includes(act)) {
        const clipRes = await executeTool('pc_system', { action: 'read_clipboard' });
        return { ...clipRes, readAloud: Boolean(clipRes?.ok) };
      }
      if (['print_file', 'imprimir', 'imprimir_arquivo'].includes(act)) {
        return await printFileWindows({
          file_path: args.file_path || args.path || '',
          filename: args.filename || args.text || args.target || '',
          folder: args.folder || '',
          printer_name: args.printer_name || args.printer || '',
          copies: args.copies || 1,
          dry_run: Boolean(args.dry_run)
        });
      }
      if (['shutdown', 'desligar', 'restart', 'reiniciar', 'sleep', 'suspender', 'lock', 'bloquear', 'cancel_power', 'cancelar'].includes(act)) {
        const mapped = act === 'cancel_power' ? 'cancel' : act;
        return await executeTool('system_power', { action: mapped, delay_seconds: args.delay_seconds, confirmed: Boolean(args.confirmed) });
      }
      if (['empty_recycle_bin', 'lixeira'].includes(act)) return await executeTool('empty_recycle_bin', { confirmed: Boolean(args.confirmed) });
      if (['screenshot', 'print'].includes(act)) return await executeTool('take_screenshot', { name: args.text || '' });
      if (['datetime', 'hora', 'data'].includes(act)) return await executeTool('get_current_datetime', {});
      if (['read_clipboard', 'ler_copiado'].includes(act)) return await executeTool('read_clipboard', {});
      if (['copy_clipboard', 'copiar'].includes(act)) return await executeTool('copy_to_clipboard', { text: args.text || '' });
      if (['daily_briefing', 'bom_dia', 'resumo_diario', 'briefing'].includes(act)) return await getDailyBriefing();
      return await executeTool('get_system_status', {});
    }

    case 'translate_and_vision': {
      const act = normalizeText(args.action || 'translate_screen');
      if (['extract_code', 'ler_codigo', 'codigo_tela', 'boleto', 'pix', 'copiar_codigo'].includes(act)) {
        return await autonomy.extractCodeFromScreen(args.focus || '');
      }
      if (['read_tab', 'ler_aba', 'ler_site', 'ler_pagina', 'ler_materia'].includes(act)) {
        return await readActiveTabOrScreen({
          query: args.query || '',
          focus: args.focus || '',
          translate: Boolean(args.translate)
        });
      }
      if (['translate_tab', 'traduzir_aba', 'traduzir_site', 'traduzir_pagina'].includes(act)) {
        return await readActiveTabOrScreen({
          query: args.query || '',
          focus: args.focus || '',
          translate: true
        });
      }
      if (['read_screen', 'ler_tela', 'modo_leitura', 'ler_texto', 'ler_antigravity', 'read_antigravity'].includes(act)) {
        const focusHint =
          args.focus ||
          (['ler_antigravity', 'read_antigravity'].includes(act)
            ? 'a última resposta ou mensagem visível na janela do Antigravity (ignore menus e bastidores)'
            : '');
        return await autonomy.readScreenTextAloud({ focus: focusHint, translateToPtBr: false });
      }
      return await autonomy.readScreenTextAloud({ focus: args.focus || '', translateToPtBr: true });
    }

    case 'ask_antigravity': {
      const mode = normalizeText(args.mode || 'app');
      const instruction = String(args.instruction || args.prompt || '').trim();
      const cfg = getConfig();

      if (['approve', 'allow', 'proceed', 'accept', 'aprovar', 'permitir', 'continuar'].includes(mode)) {
        return await actOnAntigravityPrompt('approve');
      }
      if (['reject', 'deny', 'cancel', 'recusar', 'rejeitar', 'cancelar'].includes(mode)) {
        return await actOnAntigravityPrompt('reject');
      }

      if (mode === 'status' || mode === 'progresso' || (!instruction && mode !== 'background')) {
        return getAntigravityLiveStatusSummary();
      }

      if (mode === 'background' || mode === 'sdk') {
        if (!instruction) return { ok: false, error: 'Instrução para o Antigravity está vazia.' };
        if (args.wait === true) {
          return await antigravity.chat(instruction, cfg);
        }
        // Non-blocking execution: never freeze Tattoo's voice/WebSocket while the SDK agent works!
        antigravity.chat(instruction, cfg).catch((err) => {
          appendAntigravityLiveEvent({
            text: `Erro na ponte Antigravity: ${err?.message || err}`,
            type: 'error',
            speak: true,
            tool: 'antigravity_sdk'
          });
        });
        return {
          ok: true,
          async: true,
          queued: true,
          mode: 'background',
          message:
            'Tarefa enviada ao Antigravity em segundo plano! Vou acompanhando os passos ao vivo e te aviso por voz assim que terminar — pode continuar conversando comigo normalmente.'
        };
      }

      const shouldRefine = args.refine === true || (cfg.agFocusMode === true && args.refine !== false);
      const finalInstruction = shouldRefine ? await refineAntigravityPrompt(instruction) : instruction;
      // Default 'app' mode: open/focus the real visible Antigravity desktop app and submit the task directly into its chat canvas!
      const sendRes = await sendTaskToAntigravityApp({
        instruction: finalInstruction,
        new_conversation: Boolean(args.new_conversation)
      });
      return {
        ...sendRes,
        refined: Boolean(shouldRefine && finalInstruction !== instruction),
        ...(shouldRefine && finalInstruction !== instruction ? { refinedInstruction: finalInstruction } : {})
      };
    }

    case 'add_task': {
      const title = String(args.title || '').trim();
      if (!title) return { ok: false, error: 'Título da tarefa vazio.' };
      const priority = ['alta', 'normal', 'baixa'].includes(args.priority) ? args.priority : 'normal';
      const task = {
        id: crypto.randomUUID().slice(0, 8),
        title,
        priority,
        done: false,
        createdAt: new Date().toISOString()
      };
      data.tasks.unshift(task);
      saveData(data);
      return { ok: true, task, totalPending: data.tasks.filter((t) => !t.done).length };
    }

    case 'list_tasks': {
      const filter = args.filter || 'pending';
      let tasks = data.tasks;
      if (filter === 'pending') tasks = tasks.filter((t) => !t.done);
      if (filter === 'done') tasks = tasks.filter((t) => t.done);
      return { ok: true, filter, count: tasks.length, tasks };
    }

    case 'complete_task': {
      const query = normalizeText(args.query || args.id || '');
      if (!query) return { ok: false, error: 'Informe qual tarefa concluir.' };
      const task = data.tasks.find(
        (t) =>
          !t.done &&
          (normalizeText(t.id) === query || normalizeText(t.title).includes(query))
      );
      if (!task) {
        return { ok: false, error: 'Não encontrei nenhuma tarefa pendente com esse nome.' };
      }
      task.done = true;
      saveData(data);
      return { ok: true, task };
    }

    case 'delete_task': {
      const query = normalizeText(args.query || args.id || '');
      if (!query) return { ok: false, error: 'Informe qual tarefa remover.' };
      const idx = data.tasks.findIndex(
        (t) => normalizeText(t.id) === query || normalizeText(t.title).includes(query)
      );
      if (idx === -1) {
        return { ok: false, error: 'Não encontrei nenhuma tarefa com esse nome.' };
      }
      const [removed] = data.tasks.splice(idx, 1);
      saveData(data);
      return { ok: true, removed };
    }

    case 'save_note': {
      const title = String(args.title || 'Anotação').trim();
      const content = String(args.content || '').trim();
      if (!content) return { ok: false, error: 'Conteúdo da anotação está vazio.' };
      const note = {
        id: crypto.randomUUID().slice(0, 8),
        title,
        content,
        createdAt: new Date().toISOString()
      };
      data.notes.unshift(note);
      saveData(data);
      return { ok: true, note };
    }

    case 'list_notes': {
      return { ok: true, count: data.notes.length, notes: data.notes.slice(0, 20) };
    }

    case 'open_website': {
      let rawUrl = String(args.url || '').trim();
      if (!rawUrl) return { ok: false, error: 'URL não informada.' };
      if (!/^https?:\/\//i.test(rawUrl)) {
        rawUrl = 'https://' + rawUrl;
      }
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return { ok: false, error: 'URL inválida.' };
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Apenas URLs http ou https são permitidas.' };
      }
      const res = await openExternalTarget(parsed.href);
      return res.ok ? { ok: true, openedUrl: parsed.href } : res;
    }

    case 'open_windows_app': {
      const rawName = String(args.app_name || '').trim();
      if (!rawName) return { ok: false, error: 'Informe o nome do aplicativo.' };
      const normApp = normalizeText(rawName);
      if (['whatsapp web', 'zap web', 'whats web'].includes(normApp)) {
        return await handleWhatsAppTool({ action: 'open_browser' });
      }
      // 1. Check if the app is ALREADY running in Task Manager before trying to open it
      const alreadyRunning = await listOpenAppsWindows(rawName).catch(() => ({ apps: [] }));
      if (alreadyRunning?.apps?.length > 0) {
        const focusRes = await controlWindow('focus', rawName).catch(() => ({ ok: false }));
        const hasVisibleWin = alreadyRunning.apps.some((a) => a.title && a.title.trim().length > 0);
        if (hasVisibleWin || focusRes?.ok) {
          return {
            ok: true,
            alreadyOpen: true,
            status: 'JA_ABERTO_E_FOCADO',
            app: rawName,
            processes: alreadyRunning.apps.map((a) => a.processName),
            openCount: alreadyRunning.apps.length,
            message: `${rawName} já estava aberto no Gerenciador de Tarefas — trouxe a janela existente para frente sem abrir duplicado.`
          };
        }
      }

      const match = await resolveWindowsApp(rawName);
      if (!match) {
        if (['whatsapp', 'whats', 'zap'].includes(normApp)) {
          return await handleWhatsAppTool({ action: 'open_browser' });
        }
        return {
          ok: false,
          error: `Não encontrei nenhum aplicativo instalado ou em execução chamado "${rawName}". Use list_installed_apps para conferir o nome exato.`
        };
      }

      const res = await openExternalTarget(match.target);
      if (!res.ok) {
        // Fallback check: verify active processes in Task Manager before reporting a generic open error
        const fallbackCheck = await listOpenAppsWindows(rawName).catch(() => ({ apps: [] }));
        if (fallbackCheck?.apps?.length > 0) {
          await controlWindow('focus', rawName).catch(() => {});
          return {
            ok: true,
            alreadyOpen: true,
            status: 'JA_ABERTO_NO_GERENCIADOR',
            app: match.name,
            processes: fallbackCheck.apps.map((a) => a.processName),
            message: `${match.name} já está ativo no Gerenciador de Tarefas (${fallbackCheck.apps.map((a) => a.processName).join(', ')}).`
          };
        }
        return res;
      }

      // 2. Post-open verification: confirm the app actually appeared in running processes
      await new Promise((r) => setTimeout(r, 450));
      const checkAfter = await listOpenAppsWindows(rawName).catch(() => ({ apps: [] }));
      const verified = Boolean(checkAfter?.apps?.length > 0);
      return {
        ok: true,
        status: 'ABERTO_COM_SUCESSO',
        app: match.name,
        source: match.source,
        verifiedOpen: verified,
        openCount: checkAfter?.apps?.length || 0,
        message: verified
          ? `Pronto! ${match.name} foi aberto e confirmado em execução.`
          : `Comando enviado para abrir ${match.name} (aguardando inicialização da janela).`
      };
    }

    case 'list_installed_apps': {
      const q = cleanAppQuery(args.query || '');
      const apps = await getInstalledApps();
      const seen = new Set();
      const filtered = [];
      for (const a of apps) {
        if (a.isWebUrl) continue;
        if (/(uninstall|desinstalar|readme|manual|documentation)/.test(a.norm)) continue;
        if (q && !a.norm.includes(q)) continue;
        if (seen.has(a.norm)) continue;
        seen.add(a.norm);
        filtered.push(a.name);
      }
      filtered.sort((a, b) => a.localeCompare(b, 'pt-BR'));
      return { ok: true, count: filtered.length, apps: filtered.slice(0, 40) };
    }

    case 'close_windows_app': {
      const rawName = String(args.app_name || '').trim();
      const normName = normalizeText(rawName);
      if (
        /(pasta|explorador|explorer|downloads|documentos|imagens|videos|musicas|prints|capturas|area de trabalho)/.test(
          normName
        )
      ) {
        const folderRes = await closeFolderWindows(rawName);
        if (folderRes.ok) return folderRes;
      }
      return await closeWindowsApp(rawName);
    }

    case 'list_open_apps': {
      return await listOpenAppsWindows(args.query || args.app_name || '');
    }

    case 'take_screenshot': {
      return await takeScreenshotWindows(args.name || '');
    }

    case 'obs_control': {
      return await controlObs(args.action || 'start_recording');
    }

    case 'open_folder': {
      return await openFolderWindows(args.folder_path || args.folder || args.folder_name || '');
    }

    case 'close_folder': {
      return await closeFolderWindows(args.folder_name || args.folder_path || args.folder || '');
    }

    case 'list_folder': {
      return listFolderItems(args.folder_path || args.folder || args.folder_name || args.path || 'downloads', args.filter || '');
    }

    case 'create_folder': {
      return createFolderSafe(args.folder_path || args.name || args.folder_name || args.folder || '', args.parent_folder || '');
    }

    case 'move_items': {
      return moveFolderItems(args);
    }

    case 'organize_folder': {
      return organizeFolderByCategory(args.folder_path || args.folder || args.folder_name || 'downloads');
    }

    case 'rename_item': {
      return renameItemSafe(args.folder_path || args.folder || '', args.old_name || args.current_name || '', args.new_name || '');
    }

    case 'search_files': {
      return searchFilesUser(args.query || '', args.folder_path || args.folder || '');
    }

    case 'play_youtube': {
      return await playYouTubeDirect(args.query || '', args.mode || 'auto');
    }

    case 'web_search': {
      return await performWebSearch(args.query || '', Boolean(args.open_in_browser));
    }

    case 'quick_site_search': {
      return await quickSiteSearch(args.site || 'google', args.query || '');
    }

    case 'control_media': {
      return await controlMediaWindows(args.action || 'play_pause', args.steps, args.seconds);
    }

    case 'system_power': {
      return await controlSystemPower(args.action || '', Boolean(args.confirmed), args.delay_seconds);
    }

    case 'create_text_file': {
      const nextArgs = { ...(args || {}) };
      nextArgs.content = String(nextArgs.content ?? nextArgs.text ?? nextArgs.body ?? '');
      nextArgs.filename = nextArgs.filename || nextArgs.name || nextArgs.title || nextArgs.file_name || '';
      nextArgs.folder = nextArgs.folder || nextArgs.folder_name || nextArgs.destination || 'desktop';
      if (nextArgs.content && !nextArgs.raw_text) {
        const rev = await proofreadOutgoingText(nextArgs.content, 'document');
        nextArgs.content = rev.text;
      }
      return createTextFileInNotepad(nextArgs);
    }

    case 'read_text_file': {
      return readTextFileUser(args.filename || args.path || '', args.folder || args.folder_name || 'desktop');
    }

    case 'remember_fact': {
      return autonomy.rememberFact(args.fact, args.category);
    }

    case 'forget_fact': {
      return autonomy.forgetFact(args.query);
    }

    case 'list_memories': {
      return autonomy.listMemories();
    }

    case 'save_memory': {
      return autonomy.saveStructuredMemory(
        args.category || 'notes',
        args.key || '',
        args.value || '',
        { speaker: args.speaker || null }
      );
    }

    case 'recall_memory': {
      const q = String(args.query || '').trim();
      const limit = Number(args.limit || 8);
      return {
        ok: true,
        result: autonomy.searchStructuredMemory(q, limit)
      };
    }

    case 'set_reminder': {
      return autonomy.setReminder(args);
    }

    case 'list_reminders': {
      return autonomy.listReminders();
    }

    case 'cancel_reminder': {
      return autonomy.cancelReminder(args.query || '');
    }

    case 'list_routines': {
      return autonomy.listRoutines();
    }

    case 'save_routine': {
      return autonomy.saveRoutine(args);
    }

    case 'delete_routine': {
      return autonomy.deleteRoutine(args.name || '');
    }

    case 'run_routine': {
      return await autonomy.runRoutine(args.name || '');
    }

    case 'control_window': {
      return await autonomy.controlWindow(args.action || 'focus', args.app_name || args.target || '');
    }

    case 'keyboard_action': {
      const nextArgs = { ...(args || {}) };
      const kAct = normalizeText(nextArgs.action || (nextArgs.text ? 'type_text' : ''));
      if (nextArgs.text && !nextArgs.raw_text && ['type_text', 'digitar', 'escrever'].includes(kAct)) {
        const rev = await proofreadOutgoingText(nextArgs.text, 'typing');
        nextArgs.text = rev.text;
      }
      return await autonomy.keyboardAction(nextArgs);
    }

    case 'mouse_action': {
      return await autonomy.mouseAction(args);
    }

    case 'self_diagnose': {
      return await runSelfDiagnosis();
    }

    case 'translate_screen_text': {
      return await autonomy.translateScreenText(args.focus || '');
    }

    case 'get_system_status': {
      return await autonomy.getSystemStatus();
    }

    case 'empty_recycle_bin': {
      if (!args.confirmed) {
        const pending = createPendingConfirmation({
          action: 'empty_recycle_bin',
          label: 'Esvaziar toda a Lixeira do Windows permanentemente',
          execute: () => autonomy.emptyRecycleBin(true)
        });
        return {
          ok: false,
          needsConfirmation: true,
          needsHumanClick: true,
          confirmationId: pending.id,
          message:
            'Coloquei o botão de confirmação na tela para esvaziar a Lixeira permanentemente. Clique em Confirmar para prosseguir.'
        };
      }
      return await autonomy.emptyRecycleBin(true);
    }

    case 'search_conversation_history': {
      return autonomy.searchHistory(args.query || '', args.date_hint || '');
    }

    case 'whatsapp': {
      const nextArgs = { ...(args || {}) };
      if (nextArgs.contact) autonomyEngine.recordHabit('contacts', nextArgs.contact);
      const waAct = normalizeText(nextArgs.action || (nextArgs.message ? 'send_text' : 'open'));
      if (nextArgs.message && !nextArgs.raw_text && ['send_text', 'enviar', 'mandar', 'mensagem'].includes(waAct)) {
        const rev = await proofreadOutgoingText(nextArgs.message, 'whatsapp');
        nextArgs.message = rev.text;
      }
      return await handleWhatsAppTool(nextArgs);
    }

    case 'autonomy_rules': {
      const act = normalizeText(args.action || 'status');
      if (['add_schedule', 'criar_agendamento', 'agendar'].includes(act)) {
        return autonomyEngine.addSchedule(args);
      }
      if (['list_schedules', 'listar_agendamentos', 'agendamentos'].includes(act)) {
        return autonomyEngine.listSchedules();
      }
      if (['toggle_schedule', 'alternar_agendamento', 'ativar_agendamento', 'desativar_agendamento'].includes(act)) {
        return autonomyEngine.toggleSchedule(args);
      }
      if (['delete_schedule', 'remover_agendamento', 'apagar_agendamento'].includes(act)) {
        return autonomyEngine.deleteSchedule(args);
      }
      if (['start_focus', 'ativar_foco', 'modo_foco', 'pomodoro'].includes(act)) {
        return autonomyEngine.startFocusMode(args);
      }
      if (['stop_focus', 'desativar_foco', 'sair_foco'].includes(act)) {
        return autonomyEngine.stopFocusMode();
      }
      if (['focus_status', 'status_foco'].includes(act)) {
        return autonomyEngine.getFocusStatus();
      }
      if (['add_vip', 'adicionar_vip'].includes(act)) {
        return autonomyEngine.addVipContact(args.contact || args.name || '');
      }
      if (['remove_vip', 'remover_vip'].includes(act)) {
        return autonomyEngine.removeVipContact(args.contact || args.name || '');
      }
      if (['list_vip', 'listar_vip', 'vips'].includes(act)) {
        return autonomyEngine.listVipContacts();
      }
      if (['list_habits', 'habitos', 'preferencias'].includes(act)) {
        return autonomyEngine.getHabitsSummary();
      }
      if (['check_heavy_apps', 'processos_pesados', 'guardiao_pc', 'performance'].includes(act)) {
        return await autonomyEngine.checkHeavyApps();
      }
      if (['set_quiet_hours', 'horario_silencio', 'silencio'].includes(act)) {
        return autonomyEngine.setQuietHours({
          enabled: typeof args.enabled === 'boolean' ? args.enabled : true,
          start: args.start || args.start_time,
          end: args.end || args.end_time
        });
      }
      if (['quiet_hours_status', 'status_silencio'].includes(act)) {
        const qh = autonomyEngine.getDashboardState().quietHours;
        return {
          ok: true,
          quietHours: qh,
          message: qh?.enabled
            ? `Horário de silêncio ativo das ${qh.start} às ${qh.end} (${qh.activeNow ? 'em vigor agora' : 'fora do horário agora'}).`
            : 'Horário de silêncio está desativado.'
        };
      }
      if (['list_triggers', 'listar_regras', 'gatilhos'].includes(act)) {
        return autonomyEngine.listTriggers();
      }
      if (['add_trigger', 'criar_regra', 'criar_gatilho'].includes(act)) {
        return autonomyEngine.addTrigger(args);
      }
      if (['toggle_trigger', 'alternar_regra'].includes(act)) {
        return autonomyEngine.toggleTrigger(args);
      }
      if (['delete_trigger', 'remover_regra'].includes(act)) {
        return autonomyEngine.deleteTrigger(args.id || '');
      }
      return autonomyEngine.getDashboardState();
    }

    case 'autonomous_task': {
      const act = normalizeText(args.action || 'run_goal');
      if (['cancel', 'cancelar', 'parar'].includes(act)) {
        return computerAgent.cancel();
      }
      if (['status', 'progresso'].includes(act)) {
        return computerAgent.getStatus();
      }
      if (['browser_cdp_status', 'cdp_status', 'status_cdp'].includes(act)) {
        return await cdpBrowser.getStatus();
      }
      if (['enable_vivaldi_cdp', 'ativar_cdp', 'iniciar_cdp'].includes(act)) {
        return await cdpBrowser.launchBrowserWithCdp({
          restart: Boolean(args.restart),
          openUrl: args.url || ''
        });
      }
      if (['list_browser_tabs', 'listar_abas', 'abas'].includes(act)) {
        return await cdpBrowser.listTabs();
      }
      if (['read_browser_tab', 'ler_aba', 'ler_pagina'].includes(act)) {
        return await cdpBrowser.readTabText(args.query || args.tab || '');
      }
      if (['index_browser_elements', 'index_elements', 'dom_index'].includes(act)) {
        return await cdpBrowser.indexElements(args.query || args.tab || '', { showBadges: Boolean(args.show_badges) });
      }
      if (['click_browser_index', 'click_index'].includes(act)) {
        return await cdpBrowser.clickElementByIndex({ query: args.query || args.tab || '', index: args.index });
      }
      if (['type_browser_index', 'type_index'].includes(act)) {
        return await cdpBrowser.typeElementByIndex({
          query: args.query || args.tab || '',
          index: args.index,
          text: args.text || '',
          pressEnter: Boolean(args.press_enter)
        });
      }
      return await computerAgent.runGoal({
        goal: args.goal || args.instruction || args.query || '',
        max_steps: args.max_steps || 7
      });
    }

    case 'send_whatsapp_message': {
      return await handleWhatsAppTool({
        action: 'send_text',
        contact: args.contact || '',
        phone: args.phone || '',
        message: args.message || ''
      });
    }

    case 'open_google_workspace': {
      const svc = normalizeText(args.service || 'calendar');
      const query = String(args.query || '').trim();
      let url = 'https://calendar.google.com/';
      let label = 'Google Agenda';

      if (/(gmail|email|e-mail|correio|caixa)/.test(svc)) {
        label = 'Gmail';
        url = query
          ? `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(query)}`
          : 'https://mail.google.com/mail/u/0/#inbox';
      } else if (/(drive|arquivos)/.test(svc)) {
        label = 'Google Drive';
        url = query
          ? `https://drive.google.com/drive/search?q=${encodeURIComponent(query)}`
          : 'https://drive.google.com/drive/my-drive';
      } else if (/(docs|documento|texto)/.test(svc)) {
        label = 'Google Docs';
        url = 'https://docs.google.com/document/u/0/';
      } else if (/(sheets|planilha)/.test(svc)) {
        label = 'Google Planilhas';
        url = 'https://docs.google.com/spreadsheets/u/0/';
      } else if (/(meet|reuniao)/.test(svc)) {
        label = 'Google Meet';
        url = 'https://meet.google.com/';
      } else {
        label = 'Google Agenda';
        url = query
          ? `https://calendar.google.com/calendar/u/0/r/search?q=${encodeURIComponent(query)}`
          : 'https://calendar.google.com/calendar/u/0/r';
      }

      const opened = await openExternalTarget(url);
      return opened.ok
        ? { ok: true, status: 'WORKSPACE_ABERTO', service: label, url, message: `Pronto! Abri o ${label} no navegador.` }
        : opened;
    }

    case 'read_clipboard': {
      return await readClipboardWindows();
    }

    case 'copy_to_clipboard': {
      const text = String(args.text || '');
      if (!text) return { ok: false, error: 'Nenhum texto informado para copiar.' };
      return await writeClipboardWindows(text);
    }

    case 'get_current_datetime': {
      const now = new Date();
      return {
        ok: true,
        iso: now.toISOString(),
        formatted: now.toLocaleString('pt-BR', {
          dateStyle: 'full',
          timeStyle: 'short'
        })
      };
    }

    default:
      return { ok: false, error: `Ferramenta desconhecida: ${name}` };
  }
}

const waIncomingEvents = [];

async function callWhatsAppController(endpoint, { method = 'POST', body = undefined, timeoutMs = 45000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const opts = { method, headers: { Accept: 'application/json' }, signal: controller.signal };
    if (body !== undefined && method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`http://127.0.0.1:${WA_CONTROL_PORT}${endpoint}`, opts);
    const data = await res.json();
    return data;
  } catch (err) {
    return {
      ok: false,
      unavailable: true,
      error:
        err?.name === 'AbortError'
          ? 'Tempo esgotado ao comunicar com o WhatsApp integrado.'
          : 'Controlador integrado do WhatsApp não está ativo (reinicie o Tattoo pelo aplicativo desktop).'
    };
  } finally {
    clearTimeout(timer);
  }
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function openUrlInChromeOrDefault(url) {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pfx86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  const chromePaths = [
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pfx86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  const chromeExe = chromePaths.find((p) => p && fs.existsSync(p));
  if (!chromeExe) {
    return openExternalTarget(url);
  }
  return new Promise((resolve) => {
    const cleanEnv = { ...process.env };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:AURA_CHROME -ArgumentList $env:AURA_URL'],
      { env: { ...cleanEnv, AURA_CHROME: chromeExe, AURA_URL: String(url) }, timeout: 8000 },
      (err) => {
        if (err) resolve(openExternalTarget(url));
        else resolve({ ok: true, browser: 'Google Chrome' });
      }
    );
  });
}

async function isWhatsAppForegroundNow() {
  const fg = await autonomy.getForegroundWindowInfo().catch(() => null);
  const title = String(fg?.title || '').toLowerCase();
  const proc = String(fg?.processName || '').toLowerCase();
  const isBrowserOrWa = /^(chrome|vivaldi|msedge|brave|firefox|opera|whatsapp)$/.test(proc);
  return {
    ok: Boolean(isBrowserOrWa && title.includes('whatsapp')),
    title: fg?.title || '',
    processName: fg?.processName || ''
  };
}

async function focusBrowserWhatsApp({ openIfMissing = true } = {}) {
  const focused = await autonomy.controlWindow('focus', 'whatsapp');
  const winTitle = String(focused?.window || '').toLowerCase();
  if (focused?.ok && winTitle.includes('whatsapp') && !focused.isMinimized) {
    await sleepMs(260);
    const fgCheck = await isWhatsAppForegroundNow();
    if (fgCheck.ok) {
      return { ok: true, focused: true, window: fgCheck.title || focused.window, rect: focused.rect || null };
    }
  }
  // Try Windows-MCP UIA App switcher (reliable on Win11 even when foreground lock resists SetForegroundWindow!)
  if (windowsMcp?.isAvailable?.()) {
    await windowsMcp.callTool('App', { mode: 'switch', name: 'WhatsApp' }).catch(() => null);
    await sleepMs(350);
    const fgMcp = await isWhatsAppForegroundNow();
    if (fgMcp.ok) {
      return { ok: true, focused: true, viaMcp: true, window: fgMcp.title, rect: null };
    }
  }
  // Try switching to an already-open WhatsApp tab inside Chrome/Vivaldi/Edge before opening a new tab!
  const switched = await executeTool('browser_tabs', { action: 'switch', query: 'WhatsApp' }).catch(() => null);
  if (switched?.ok) {
    await sleepMs(380);
    const focAfterSwitch = await autonomy.controlWindow('focus', 'whatsapp').catch(() => null);
    const fgSw = await isWhatsAppForegroundNow();
    if (fgSw.ok) {
      return {
        ok: true,
        focused: true,
        switchedTab: true,
        window: fgSw.title || focAfterSwitch?.window || 'WhatsApp Web',
        rect: focAfterSwitch?.rect || null
      };
    }
  }
  if (!openIfMissing) {
    const curFg = await isWhatsAppForegroundNow();
    return {
      ok: false,
      error: `O WhatsApp Web não está em primeiro plano agora (janela ativa: "${curFg.title || curFg.processName || 'Área de Trabalho'}"). Traga o WhatsApp Web para a frente ou ative o Chrome CDP para eu controlar direto pelo DOM.`
    };
  }
  const opened = await openUrlInChromeOrDefault('https://web.whatsapp.com/');
  if (!opened.ok) return opened;
  await sleepMs(2600);
  const focusedAfter = await autonomy.controlWindow('focus', 'whatsapp').catch(() => null);
  const fgEnd = await isWhatsAppForegroundNow();
  if (!fgEnd.ok) {
    return {
      ok: false,
      error: `Tentei abrir/trazer o WhatsApp Web para frente, mas a janela ativa continua sendo "${fgEnd.title || fgEnd.processName || 'Área de Trabalho'}". Clique no Chrome ou ative o Chrome CDP para eu controlar o WhatsApp direto pelo DOM sem falhas.`
    };
  }
  return { ok: true, openedBrowser: true, window: fgEnd.title, rect: focusedAfter?.rect || null, message: 'Abri o WhatsApp Web no Google Chrome!' };
}

function getSafeWhatsAppPoints(rect) {
  if (!rect || !Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 400 || rect.height < 300) {
    return {
      composer: { x_percent: 62, y_percent: 91.5 },
      mic: { x_percent: 95.5, y_percent: 91.5 }
    };
  }
  const sw = rect.screenWidth || 1920;
  const sh = rect.screenHeight || 1080;
  // Clamp bottom strictly above the Windows Taskbar (sh - 56) so we NEVER touch the taskbar!
  const safeBottom = Math.min(rect.bottom, sh - 52);
  const safeY = Math.max(rect.top + 120, safeBottom - 36);
  const composerX = Math.round(rect.left + rect.width * 0.62);
  const micX = Math.min(sw - 38, Math.round(rect.right - 44));
  return {
    composer: { x: composerX, y: Math.round(safeY) },
    mic: { x: micX, y: Math.round(safeY) }
  };
}

async function openContactInBrowserWhatsApp(contact = '', phone = '') {
  const cleanPhone = String(phone || '').replace(/\D+/g, '');
  const cleanContact = String(contact || '').trim();

  if (cleanPhone.length >= 8) {
    const fullPhone = cleanPhone.length <= 11 ? `55${cleanPhone}` : cleanPhone;
    const opened = await openUrlInChromeOrDefault(`https://web.whatsapp.com/send?phone=${encodeURIComponent(fullPhone)}`);
    if (!opened.ok) return opened;
    await sleepMs(2800);
    return { ok: true, via: 'browser', contact: cleanContact || fullPhone, message: `Abri a conversa de ${cleanContact || fullPhone} no WhatsApp Web.` };
  }

  const foc = await focusBrowserWhatsApp({ openIfMissing: true });
  if (!foc.ok) return foc;
  if (!cleanContact) {
    return { ok: true, via: 'browser', contact: 'conversa atual', message: 'Foquei o WhatsApp Web no navegador.' };
  }

  // 1. Try clicking the contact directly in the visible left chat list
  const directRow = await autonomy.locateElementOnScreenPercent(
    `item da conversa do contato "${cleanContact}" na lista lateral esquerda de conversas do WhatsApp Web`
  );
  if (directRow?.ok && directRow.x_percent >= 4 && directRow.x_percent <= 38 && directRow.y_percent >= 14 && directRow.y_percent <= 92) {
    await autonomy.mouseAction({ action: 'click', x_percent: directRow.x_percent, y_percent: directRow.y_percent });
    await sleepMs(550);
    return { ok: true, via: 'browser', contact: cleanContact, rect: foc.rect || null, message: `Abri a conversa com ${cleanContact} no WhatsApp Web.` };
  }

  // 2. Otherwise use the WhatsApp Web search box on the top left (strict left-side safe-zone guard!)
  let searchBox = await autonomy.locateElementOnScreenPercent(
    'campo de busca "Pesquisar ou começar uma nova conversa" na parte superior esquerda do WhatsApp Web'
  );
  const searchInSafeZone =
    searchBox?.ok &&
    searchBox.x_percent >= 4 &&
    searchBox.x_percent <= 38 &&
    searchBox.y_percent >= 8 &&
    searchBox.y_percent <= 32;
  if (!searchInSafeZone) {
    // Fallback to safe WhatsApp Web top-left search box coordinates when window is already focused!
    searchBox = { ok: true, x_percent: 16, y_percent: 17, fallback: true };
  }
  await autonomy.mouseAction({ action: 'click', x_percent: searchBox.x_percent, y_percent: searchBox.y_percent });
  await sleepMs(240);
  await autonomy.keyboardAction({
    action: 'type_text',
    text: cleanContact,
    raw_text: true,
    clear_first: true,
    use_clipboard: true,
    paste_delay_ms: 85,
    press_enter: false
  });
  await sleepMs(950);

  const searchResult = await autonomy.locateElementOnScreenPercent(
    `primeiro resultado da busca para o contato "${cleanContact}" na coluna esquerda do WhatsApp Web abaixo da barra de pesquisa`
  );
  if (searchResult?.ok && searchResult.x_percent >= 4 && searchResult.x_percent <= 38 && searchResult.y_percent >= 18 && searchResult.y_percent <= 88) {
    await autonomy.mouseAction({ action: 'click', x_percent: searchResult.x_percent, y_percent: searchResult.y_percent });
    await sleepMs(650);
  } else {
    await autonomy.keyboardAction({ action: 'enter' });
    await sleepMs(650);
  }

  // Mandatory post-action verification: NEVER lie that the contact opened unless confirmed on screen!
  const fgCheck = await isWhatsAppForegroundNow();
  if (!fgCheck.ok) {
    return {
      ok: false,
      error: `O WhatsApp Web saiu de primeiro plano (janela ativa: "${fgCheck.title || fgCheck.processName || 'Área de Trabalho'}") — não consegui abrir "${cleanContact}". Ative o Chrome CDP para controle direto pelo DOM.`
    };
  }
  const headerConfirm = await autonomy.locateElementOnScreenPercent(
    `cabeçalho superior da conversa aberta no painel direito do WhatsApp Web mostrando o nome "${cleanContact}"`
  );
  if (headerConfirm?.ok && headerConfirm.x_percent >= 30 && headerConfirm.y_percent <= 24) {
    return {
      ok: true,
      verified: true,
      via: 'browser',
      contact: cleanContact,
      rect: foc.rect || null,
      message: `Confirmado na tela! Abri a conversa com ${cleanContact} no WhatsApp Web.`
    };
  }
  return {
    ok: false,
    verified: false,
    via: 'browser',
    contact: cleanContact,
    error: `Pesquisei por "${cleanContact}" no WhatsApp Web, mas não consegui confirmar o cabeçalho da conversa aberto na tela. Dica: ative o Chrome CDP (ou diga "Tattoo, ativa o Chrome CDP") para eu abrir contatos e enviar mensagens direto pelo DOM sem depender de cliques.`
  };
}

let lastWaSendDedup = { key: '', ts: 0 };

async function handleWhatsAppTool(args = {}) {
  const act = normalizeText(args.action || 'send_text');
  const contact = String(args.contact || '').trim();
  const phone = String(args.phone || '').replace(/\D+/g, '');
  const message = String(args.message || args.text || '').trim();
  const durationSeconds = Number(args.duration_seconds || args.duration || 7);
  const count = Number(args.count || 6);
  const preferBrowser = Boolean(args.browser) || ['open_browser', 'navegador', 'abrir_navegador', 'web'].includes(act);

  if (['status', 'estado'].includes(act)) {
    return await callWhatsAppController('/status', { method: 'GET', timeoutMs: 5000 });
  }

  if (['open_qr', 'qr', 'conectar', 'integrado', 'open_integrated'].includes(act)) {
    const res = await callWhatsAppController('/open', { method: 'POST', body: { show: true }, timeoutMs: 8000 });
    if (!res.unavailable) return res;
    return await focusBrowserWhatsApp({ openIfMissing: true });
  }

  if (['open_browser', 'navegador', 'abrir_navegador', 'web', 'open', 'abrir', 'mostrar'].includes(act)) {
    const cdpWaTab = await cdpBrowser.findWhatsAppTab().catch(() => null);
    if (cdpWaTab) {
      await cdpBrowser.activateTab(cdpWaTab).catch(() => {});
      await autonomy.controlWindow('focus', 'whatsapp').catch(() => {});
      return { ok: true, via: 'cdp', status: 'WHATSAPP_CDP', message: 'Pronto! Trouxe a janela do WhatsApp Web no Google Chrome CDP pra frente.' };
    }
    if (!preferBrowser && ['open', 'abrir', 'mostrar'].includes(act)) {
      const st = await callWhatsAppController('/status', { method: 'GET', timeoutMs: 2500 });
      if (st?.connected) {
        return await callWhatsAppController('/open', { method: 'POST', body: { show: true }, timeoutMs: 6000 });
      }
    }
    const foc = await focusBrowserWhatsApp({ openIfMissing: true });
    return foc.ok
      ? { ok: true, via: 'browser', status: 'WHATSAPP_NAVEGADOR', message: foc.openedBrowser ? 'Pronto! Abri o WhatsApp Web no navegador.' : 'Pronto! Foquei o WhatsApp Web no navegador.' }
      : foc;
  }

  if (['open_chat', 'abrir_conversa', 'abrir_contato', 'conversa'].includes(act)) {
    const cdpOpen = await cdpBrowser.waOpenChat({ contact }).catch(() => null);
    if (cdpOpen && !cdpOpen.unavailable) {
      if (cdpOpen.ok) await autonomy.controlWindow('focus', 'whatsapp').catch(() => {});
      return cdpOpen;
    }
    if (!preferBrowser) {
      const res = await callWhatsAppController('/open-chat', {
        method: 'POST',
        body: { contact, phone },
        timeoutMs: 14000
      });
      if (res?.ok) return res;
    }
    return await openContactInBrowserWhatsApp(contact, phone);
  }

  if (['play_audio', 'ouvir_audio', 'tocar_audio', 'reproduzir_audio'].includes(act)) {
    const cdpPlay = await cdpBrowser.waPlayAudio({ contact }).catch(() => null);
    if (cdpPlay?.ok) return cdpPlay;
    if (contact || phone) {
      const opened = await openContactInBrowserWhatsApp(contact, phone);
      if (!opened?.ok) return opened;
    } else {
      const foc = await focusBrowserWhatsApp({ openIfMissing: false });
      if (!foc.ok) return foc;
    }
    const playBtn = await autonomy.locateElementOnScreenPercent(
      'botão play (ícone de triângulo) da mensagem de áudio mais recente na conversa aberta do WhatsApp Web'
    );
    if (!playBtn?.ok) {
      return { ok: false, error: 'Não encontrei nenhum botão de play de áudio visível na conversa aberta do WhatsApp Web.' };
    }
    await autonomy.mouseAction({ action: 'click', x_percent: playBtn.x_percent, y_percent: playBtn.y_percent });
    return { ok: true, via: 'browser', status: 'AUDIO_TOCANDO', message: 'Pronto! Dei play no áudio do WhatsApp.' };
  }

  if (['send_audio', 'audio', 'nota_de_voz', 'gravar_audio', 'mandar_audio'].includes(act)) {
    const cfg = getConfig();
    if (cfg.waConfirmBeforeSend && !args.confirmed) {
      return {
        ok: true,
        needsConfirmation: true,
        action: 'send_audio',
        contact: contact || phone || 'conversa atual',
        durationSeconds,
        message: `Modo confirmação ativo! Pergunte ao usuário em voz alta se ele confirma gravar e enviar um áudio de ${Math.round(durationSeconds || 7)} segundos para ${contact || phone || 'a conversa atual'}. Só chame novamente com confirmed=true após o usuário confirmar.`
      };
    }
    // 1. Prefer Google Chrome CDP direct DOM audio recording (zero blind clicks, never opens a second Chrome!)
    const cdpAudio = await cdpBrowser
      .waSendAudio({
        contact,
        durationSeconds,
        onStartBeep: () => psWorker.run('play_beep', { kind: 'start_record' }, 2500),
        onStopBeep: () => psWorker.run('play_beep', { kind: 'stop_record' }, 2000)
      })
      .catch(() => null);
    if (cdpAudio && !cdpAudio.unavailable) {
      return cdpAudio;
    }

    if (!preferBrowser) {
      const res = await callWhatsAppController('/send-audio', {
        method: 'POST',
        body: { contact, phone, durationSeconds },
        timeoutMs: Math.max(25000, (durationSeconds + 20) * 1000)
      });
      if (res?.ok) return res;
    }
    const dur = Math.max(3, Math.min(35, Math.round(Number(durationSeconds) || 7)));
    let winRect = null;
    if (contact || phone) {
      const opened = await openContactInBrowserWhatsApp(contact, phone);
      if (!opened?.ok) return opened;
      winRect = opened.rect || null;
    } else {
      const foc = await focusBrowserWhatsApp({ openIfMissing: false });
      if (!foc.ok) return foc;
      winRect = foc.rect || null;
    }
    const safePts = getSafeWhatsAppPoints(winRect);
    // Clear any leftover draft text in composer first so the Microphone icon (not Send Text) is visible!
    await autonomy.mouseAction({ action: 'click', ...safePts.composer });
    await sleepMs(160);
    await autonomy.keyboardAction({ action: 'select_all' });
    await sleepMs(80);
    await autonomy.keyboardAction({ action: 'backspace' });
    await sleepMs(220);

    const micBtn = await autonomy.locateElementOnScreenPercent(
      'ícone de microfone para gravar mensagem de voz na barra inferior direita da conversa aberta do WhatsApp Web'
    );
    const micInSafeZone = micBtn?.ok && micBtn.x_percent >= 78 && micBtn.x_percent <= 97.5 && micBtn.y_percent >= 78 && micBtn.y_percent <= 95.5;
    const micTarget = micInSafeZone
      ? { action: 'click', x_percent: micBtn.x_percent, y_percent: micBtn.y_percent }
      : { action: 'click', ...safePts.mic };
    recordDebugTrace('server', 'wa_audio_mic_click', { visionOk: Boolean(micInSafeZone), micTarget });
    await autonomy.mouseAction(micTarget);
    // Wait 550ms for WhatsApp Web's audio recorder to initialize, THEN beep so the user starts speaking right on time!
    await sleepMs(550);
    await psWorker.run('play_beep', { kind: 'start_record' }, 2500).catch(() => {});
    await sleepMs(dur * 1000);
    await psWorker.run('play_beep', { kind: 'stop_record' }, 2000).catch(() => {});
    await sleepMs(220);
    const sendBtn = await autonomy.locateElementOnScreenPercent(
      'botão circular verde com seta branca de enviar áudio na extremidade inferior direita da barra de gravação do WhatsApp Web'
    );
    const sendInSafeZone = sendBtn?.ok && sendBtn.x_percent >= 78 && sendBtn.x_percent <= 97.5 && sendBtn.y_percent >= 78 && sendBtn.y_percent <= 95.5;
    const sendTarget = sendInSafeZone
      ? { action: 'click', x_percent: sendBtn.x_percent, y_percent: sendBtn.y_percent }
      : { action: 'click', ...safePts.mic };
    recordDebugTrace('server', 'wa_audio_send_click', { visionOk: Boolean(sendInSafeZone), sendTarget });
    await autonomy.mouseAction(sendTarget);
    return {
      ok: true,
      via: 'browser',
      status: 'WHATSAPP_AUDIO_ENVIADO',
      contact: contact || 'conversa atual',
      durationSeconds: dur,
      message: `Pronto! Gravei ${dur} segundos de áudio e enviei no WhatsApp Web${contact ? ` para ${contact}` : ''}.`
    };
  }

  if (['read_unread', 'nao_lidas', 'novas', 'mensagens_novas'].includes(act)) {
    const cdpUnread = await cdpBrowser.waListChats({ unreadOnly: true, limit: 12 }).catch(() => null);
    if (cdpUnread?.ok) {
      if (cdpUnread.count === 0) {
        return { ok: true, via: 'cdp', count: 0, chats: [], message: 'Você não tem nenhuma mensagem não lida no WhatsApp agora!' };
      }
      const summary = cdpUnread.chats
        .map((c) => `${c.contact} (${c.unreadCount} não lida${c.unreadCount > 1 ? 's' : ''}): "${c.preview || 'nova mensagem'}"`)
        .join('; ');
      return { ok: true, via: 'cdp', count: cdpUnread.count, chats: cdpUnread.chats, message: `Mensagens não lidas no WhatsApp (via CDP): ${summary}` };
    }
    if (!preferBrowser) {
      const res = await callWhatsAppController('/list-chats', {
        method: 'POST',
        body: { unreadOnly: true, limit: 12 },
        timeoutMs: 12000
      });
      if (res?.ok) {
        if (res.count === 0) {
          return { ok: true, count: 0, chats: [], message: 'Você não tem nenhuma mensagem não lida no WhatsApp agora!' };
        }
        const summary = res.chats
          .map((c) => `${c.contact} (${c.unreadCount} não lida${c.unreadCount > 1 ? 's' : ''}): "${c.preview || 'nova mensagem'}"`)
          .join('; ');
        return { ok: true, count: res.count, chats: res.chats, message: `Mensagens não lidas no WhatsApp: ${summary}` };
      }
    }
    const foc = await focusBrowserWhatsApp({ openIfMissing: false });
    if (!foc.ok) return foc;
    const vision = await autonomy.translateScreenText(
      'Olhe a lista lateral esquerda do WhatsApp Web e liste apenas as conversas que têm bolinha verde de mensagem não lida, dizendo o nome do contato, quantas não lidas e a prévia visível. Se não houver nenhuma bolinha verde, diga que não há mensagens não lidas visíveis.'
    );
    return vision?.ok
      ? { ok: true, via: 'browser_vision', message: vision.translation || vision.message }
      : vision;
  }

  if (['list_chats', 'conversas', 'listar'].includes(act)) {
    const cdpChats = await cdpBrowser.waListChats({ unreadOnly: false, limit: Math.max(5, Math.min(20, count || 10)) }).catch(() => null);
    if (cdpChats?.ok) return cdpChats;
    if (!preferBrowser) {
      const res = await callWhatsAppController('/list-chats', {
        method: 'POST',
        body: { unreadOnly: false, limit: Math.max(5, Math.min(20, count || 10)) },
        timeoutMs: 12000
      });
      if (res?.ok) return res;
    }
    const foc = await focusBrowserWhatsApp({ openIfMissing: false });
    if (!foc.ok) return foc;
    const vision = await autonomy.translateScreenText(
      'Liste de forma curta as conversas mais recentes visíveis na lista lateral esquerda do WhatsApp Web, com o nome do contato e a prévia da última mensagem.'
    );
    return vision?.ok
      ? { ok: true, via: 'browser_vision', message: vision.translation || vision.message }
      : vision;
  }

  if (['read_chat', 'ler', 'ler_conversa', 'ler_mensagens'].includes(act)) {
    const cdpRead = await cdpBrowser.waReadChat({ contact, count }).catch(() => null);
    if (cdpRead && !cdpRead.unavailable) return cdpRead;
    if (!preferBrowser) {
      const res = await callWhatsAppController('/read-chat', {
        method: 'POST',
        body: { contact, phone, count },
        timeoutMs: 15000
      });
      if (res?.ok) return res;
    }
    if (contact || phone) {
      const opened = await openContactInBrowserWhatsApp(contact, phone);
      if (!opened?.ok) return opened;
      await sleepMs(450);
    } else {
      const foc = await focusBrowserWhatsApp({ openIfMissing: false });
      if (!foc.ok) return foc;
    }
    const vision = await autonomy.translateScreenText(
      `Leia em português as últimas mensagens visíveis na área principal da conversa do WhatsApp Web${contact ? ` com ${contact}` : ''}, indicando quais foram enviadas pelo usuário (balões à direita/verdes) e quais foram recebidas (balões à esquerda), incluindo se há áudios ou imagens.`
    );
    return vision?.ok
      ? { ok: true, via: 'browser_vision', contact: contact || 'conversa atual', message: vision.translation || vision.message }
      : vision;
  }

  // Default: send_text (or open if message is empty)
  if (!message) {
    if (contact || phone) {
      const cdpOpen = !phone ? await cdpBrowser.waOpenChat({ contact }).catch(() => null) : null;
      if (cdpOpen && !cdpOpen.unavailable) return cdpOpen;
      return await openContactInBrowserWhatsApp(contact, phone);
    }
    const foc = await focusBrowserWhatsApp({ openIfMissing: true });
    return foc.ok
      ? { ok: true, via: 'browser', status: 'WHATSAPP_NAVEGADOR', message: 'Pronto! WhatsApp Web aberto no navegador.' }
      : foc;
  }

  const cfgWa = getConfig();
  if (cfgWa.waConfirmBeforeSend && !args.confirmed) {
    return {
      ok: true,
      needsConfirmation: true,
      action: 'send_text',
      contact: contact || phone || 'conversa atual',
      draftMessage: message,
      message: `Modo confirmação ativo! Leia o rascunho em voz alta e pergunte se pode enviar para ${contact || phone || 'a conversa atual'}: "${message}". Só chame whatsapp(action="send_text", confirmed=true) depois que o usuário confirmar.`
    };
  }

  const dedupKey = `${normalizeText(contact || phone || 'current')}::${normalizeText(message)}`;
  if (lastWaSendDedup.key === dedupKey && Date.now() - lastWaSendDedup.ts < 8000) {
    return {
      ok: true,
      deduplicated: true,
      contact: contact || phone || 'conversa atual',
      message: `Essa mesma mensagem já acabou de ser enviada para ${contact || phone || 'o contato'} — bloqueado envio duplicado.`
    };
  }
  lastWaSendDedup = { key: dedupKey, ts: Date.now() };

  const cdpSent = !phone ? await cdpBrowser.waSendText({ contact, message }).catch(() => null) : null;
  if (cdpSent && !cdpSent.unavailable) return cdpSent;

  if (!preferBrowser) {
    const sent = await callWhatsAppController('/send-text', {
      method: 'POST',
      body: { contact, phone, message },
      timeoutMs: 18000
    });
    if (sent?.ok) return sent;
  }

  // Browser WhatsApp Web send_text flow (works seamlessly in Vivaldi/Chrome/Edge!)
  if (phone.length >= 8 && !contact) {
    const fullPhone = phone.length <= 11 ? `55${phone}` : phone;
    const url = `https://web.whatsapp.com/send?phone=${encodeURIComponent(fullPhone)}&text=${encodeURIComponent(message)}`;
    const opened = await openUrlInChromeOrDefault(url);
    if (!opened.ok) return opened;
    await sleepMs(3200);
    await autonomy.keyboardAction({ action: 'enter' });
    return {
      ok: true,
      via: 'browser',
      status: 'WHATSAPP_ENVIADO',
      contact: fullPhone,
      message: `Pronto! Enviei a mensagem no WhatsApp Web para ${fullPhone}: "${message}".`
    };
  }

  let winRect = null;
  if (contact || phone) {
    const opened = await openContactInBrowserWhatsApp(contact, phone);
    if (!opened?.ok) return opened;
    winRect = opened.rect || null;
  } else {
    const foc = await focusBrowserWhatsApp({ openIfMissing: false });
    if (!foc.ok) return foc;
    winRect = foc.rect || null;
  }

  const safePts = getSafeWhatsAppPoints(winRect);
  const composer = await autonomy.locateElementOnScreenPercent(
    'campo de texto "Digite uma mensagem" na barra inferior central da conversa aberta no WhatsApp Web'
  );
  const composerInSafeZone =
    composer?.ok &&
    composer.x_percent >= 34 &&
    composer.x_percent <= 90 &&
    composer.y_percent >= 78 &&
    composer.y_percent <= 94.5;

  const fgBeforeSend = await isWhatsAppForegroundNow();
  if (!fgBeforeSend.ok) {
    return {
      ok: false,
      error: `Envio cancelado por segurança: o WhatsApp Web não está em primeiro plano (janela ativa: "${fgBeforeSend.title || fgBeforeSend.processName || 'Área de Trabalho'}").`
    };
  }
  const clickRes = await autonomy.mouseAction(
    composerInSafeZone
      ? { action: 'click', x_percent: composer.x_percent, y_percent: composer.y_percent }
      : { action: 'click', ...safePts.composer }
  );
  if (!clickRes?.ok) {
    return clickRes;
  }
  await sleepMs(260);
  const typed = await autonomy.keyboardAction({
    action: 'type_text',
    text: message,
    raw_text: true,
    use_clipboard: true,
    paste_delay_ms: 95,
    press_enter: true
  });
  if (!typed?.ok) return typed;
  return {
    ok: true,
    via: 'browser',
    status: 'WHATSAPP_ENVIADO',
    contact: contact || 'conversa atual',
    message: `Pronto! Enviei a mensagem no WhatsApp Web${contact ? ` para ${contact}` : ''}: "${message}".`
  };
}

const AG_FEED_PATH = path.join(DATA_DIR, 'ag_live_feed.json');
const AG_CONFIG_DIR = path.join(process.env.USERPROFILE || '', '.gemini', 'config');

function checkAntigravityInteropConfig() {
  let hookRegistered = false;
  let mcpRegistered = false;
  try {
    const hooksPath = path.join(AG_CONFIG_DIR, 'hooks.json');
    if (fs.existsSync(hooksPath)) {
      const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
      hookRegistered = Boolean(hooks?.['tattoo-live-narrator']?.enabled);
    }
  } catch {}
  try {
    const mcpPath = path.join(AG_CONFIG_DIR, 'mcp_config.json');
    if (fs.existsSync(mcpPath)) {
      const mcp = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
      mcpRegistered = Boolean(mcp?.mcpServers?.['tattoo-assistant']);
    }
  } catch {}
  return { hookRegistered, mcpRegistered };
}

function appendAntigravityLiveEvent({ text, type = 'direct', speak = true, conversationId = '', tool = 'tattoo_notify' }) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, error: 'Mensagem vazia para o feed ao vivo.' };
  const feed = readAntigravityLiveFeed();
  const nowIso = new Date().toISOString();
  const ev = {
    id: `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
    ts: nowIso,
    type,
    speak: Boolean(speak),
    conversationId: conversationId || feed.conversationId || '',
    tool,
    text: cleanText.slice(0, 320)
  };
  const nextFeed = {
    running: type === 'start' ? true : type === 'done' ? false : feed.running,
    conversationId: ev.conversationId,
    lastUserInput: feed.lastUserInput || '',
    currentAction: ev.text,
    updatedAt: nowIso,
    events: [...(feed.events || []), ev].slice(-60)
  };
  fs.writeFileSync(AG_FEED_PATH, JSON.stringify(nextFeed, null, 2), 'utf8');
  return { ok: true, event: ev };
}

function readAntigravityLiveFeed() {
  try {
    if (!fs.existsSync(AG_FEED_PATH)) {
      return { ok: true, running: false, conversationId: '', lastUserInput: '', currentAction: '', updatedAt: '', events: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(AG_FEED_PATH, 'utf8'));
    return {
      ok: true,
      running: Boolean(parsed.running),
      conversationId: parsed.conversationId || '',
      lastUserInput: parsed.lastUserInput || '',
      currentAction: parsed.currentAction || '',
      updatedAt: parsed.updatedAt || '',
      events: Array.isArray(parsed.events) ? parsed.events : []
    };
  } catch {
    return { ok: true, running: false, conversationId: '', lastUserInput: '', currentAction: '', updatedAt: '', events: [] };
  }
}

function getAntigravityLiveStatusSummary() {
  const feed = readAntigravityLiveFeed();
  const recent = feed.events.slice(-6).map((e) => e.text);
  if (!feed.currentAction && recent.length === 0) {
    return {
      ok: true,
      running: false,
      message: 'Ainda não recebi atividade recente do Antigravity nesta sessão — assim que ele começar uma tarefa aqui, eu acompanho e narro tudo em tempo real!'
    };
  }
  return {
    ok: true,
    running: feed.running,
    lastUserInput: feed.lastUserInput,
    currentAction: feed.currentAction,
    updatedAt: feed.updatedAt,
    recentSteps: recent,
    message: feed.running
      ? `O Antigravity está trabalhando agora! Último passo: ${feed.currentAction}`
      : `O Antigravity terminou a última tarefa. ${feed.currentAction}`
  };
}

async function refineAntigravityPrompt(rawInstruction) {
  const clean = String(rawInstruction || '').trim();
  if (!clean || clean.length < 10) return clean;
  const cfg = getConfig();
  if (!cfg.apiKey && cfg.brainProvider === 'gemini') return clean;
  try {
    const res = await llmProviders.generateText(
      `Reescreva o pedido falado abaixo do usuário como um prompt técnico claro, direto e acionável para o agente de código Antigravity, em português do Brasil.\n` +
        `Regras: preserve exatamente nomes de arquivos, pastas, erros e intenções do usuário; NÃO invente requisitos nem adicione preâmbulos; devolva APENAS o prompt refinado pronto para envio.\n\n` +
        `Pedido falado: ${clean}`,
      { temperature: 0.15, maxTokens: 320 }
    );
    const refined = String(res?.text || '').trim();
    if (res?.ok && refined && refined.length >= 6 && refined.length <= 1800) {
      return refined;
    }
  } catch {}
  return clean;
}

async function actOnAntigravityPrompt(decision = 'approve') {
  const isApprove = decision !== 'reject';
  await executeTool('window_control', { action: 'focus', app_name: 'Antigravity' }).catch(() => {});
  await new Promise((r) => setTimeout(r, 180));
  const targetDesc = isApprove
    ? 'botão Allow, Run, Accept, Proceed ou Permitir/Continuar na janela do Antigravity'
    : 'botão Reject, Deny, Cancel ou Recusar/Cancelar na janela do Antigravity';
  try {
    const clickRes = await autonomy.clickElementByVision(targetDesc);
    if (clickRes?.ok) {
      return {
        ok: true,
        decision: isApprove ? 'approve' : 'reject',
        via: 'vision',
        message: isApprove
          ? 'Aprovado no Antigravity! Cliquei em Allow/Proceed.'
          : 'Rejeitado no Antigravity! Cliquei em Reject/Cancel.'
      };
    }
  } catch {}

  const keyRes = await executeTool('keyboard_and_mouse', {
    action: 'press_key',
    key: isApprove ? 'alt+enter' : 'escape',
    target_app: 'Antigravity'
  }).catch(() => null);
  if (keyRes?.ok) {
    return {
      ok: true,
      decision: isApprove ? 'approve' : 'reject',
      via: 'hotkey',
      message: isApprove
        ? 'Enviei confirmação (Alt+Enter) para a janela do Antigravity.'
        : 'Enviei cancelamento (Esc) para a janela do Antigravity.'
    };
  }
  return {
    ok: false,
    error: 'Não encontrei o botão de confirmação visível na janela do Antigravity.'
  };
}

async function sendTaskToAntigravityApp({ instruction, new_conversation = false }) {
  const clean = String(instruction || '').trim();
  if (!clean) return { ok: false, error: 'Informe qual tarefa enviar para o Antigravity.' };

  // Try sending directly to the visible Antigravity window first
  let res = await psWorker.run('send_to_antigravity_app', { text: clean, new_conversation: Boolean(new_conversation) }, 8000);

  // If Antigravity isn't open yet, launch Antigravity.exe cleanly and wait for its window!
  if (res && res.notOpen) {
    const agTarget = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity', 'Antigravity.exe');
    await openExternalTarget(agTarget);
    const startWait = Date.now();
    while (Date.now() - startWait < 8000) {
      await new Promise((r) => setTimeout(r, 700));
      res = await psWorker.run('send_to_antigravity_app', { text: clean, new_conversation: Boolean(new_conversation) }, 8000);
      if (res?.ok) break;
    }
  }

  if (res?.ok) {
    delete res.id;
    return res;
  }
  return {
    ok: false,
    error: res?.error || 'Não consegui enviar a tarefa para a janela do Antigravity.'
  };
}

async function runSelfDiagnosis() {
  const cfg = getConfig();
  const data = getData();
  const ctx = autonomy.getContextSummary();
  const hist = autonomy.getRecentHistory(5);
  const issues = [];

  // 1. Persistent PowerShell Worker ping + latency
  const psStart = performance.now();
  const psPing = await psWorker.run('ping', {}, 5000);
  const psLatencyMs = Math.round(performance.now() - psStart);
  const psOk = Boolean(psPing?.ok);
  if (!psOk) issues.push('Worker rápido do Windows (PowerShell) não respondeu ao ping.');

  // 2. Antigravity Python SDK bridge check
  const agInstalled = antigravity.isInstalled();
  let agBridgeOk = false;
  if (agInstalled) {
    const agPing = await antigravity.ping();
    agBridgeOk = Boolean(agPing?.ok);
    if (!agBridgeOk) issues.push('Ponte do agente Antigravity está offline.');
  } else {
    issues.push('SDK Python do Antigravity não encontrado na .venv.');
  }

  // 3. API Key & config check
  const apiKeyOk = Boolean(cfg.apiKey && cfg.apiKey.trim().length > 20);
  if (!apiKeyOk) issues.push('Chave da Gemini API não está configurada.');

  // 4. PC Health snapshot
  const pcStatus = await autonomy.getSystemStatus();
  if (pcStatus?.ramPercent >= 90) {
    issues.push(`Memória RAM do PC está bem alta (${pcStatus.ramPercent}%).`);
  }
  if (typeof pcStatus?.diskCFreeGB === 'number' && pcStatus.diskCFreeGB > 0 && pcStatus.diskCFreeGB < 10) {
    issues.push(`Espaço livre no disco C: está baixo (${pcStatus.diskCFreeGB} GB).`);
  }

  const interop = checkAntigravityInteropConfig();
  const uptimeMinutes = Math.max(0, Math.round((Date.now() - SERVER_BOOT_TIME) / 60000));
  const healthy = issues.length === 0;

  return {
    ok: true,
    healthy,
    status: healthy ? 'TUDO_OPERACIONAL' : 'COM_ALERTAS',
    assistantName: cfg.assistantName || 'Tattoo',
    liveVoiceModel: cfg.model,
    brainModel: cfg.brainModel || 'gemini-3.5-flash-lite',
    brainProvider: cfg.brainProvider || 'gemini',
    hybridBrainMode: cfg.hybridBrainMode !== false,
    windowsMcp: windowsMcp.getStatus(),
    voiceId: speakerId.getState(),
    liveVision: getLiveVisionStatus(false),
    undoCount: undoManager.list(5).count,
    pluginsCount: pluginLoader.getState().count,
    canonicalFlowsCount: canonicalFlows.list().count,
    timelineCount: screenTimeline.getRecent(1).total,
    mcpHubToolsCount: mcpHub.getState().toolsCount,
    whatsappRemoteEnabled: whatsappRemote.getState().enabled,
    localOcr: localOcr.getStatus(),
    localTts: localTts.getStatus(),
    localStt: localStt.getStatus(),
    mobileRemoteRunning: mobileBridge.isRunning(),
    quietHours: autonomyEngine.getDashboardState().quietHours,
    voiceName: cfg.voiceName,
    listenMode: cfg.listenMode,
    apiKeyConfigured: apiKeyOk,
    serverUptimeMinutes: uptimeMinutes,
    psWorker: { ok: psOk, latencyMs: psLatencyMs },
    antigravity: {
      installed: agInstalled,
      bridgeReady: agBridgeOk,
      model: cfg.antigravityModel,
      hookRegistered: interop.hookRegistered,
      mcpRegistered: interop.mcpRegistered
    },
    stats: {
      memories: ctx.memories.length,
      activeReminders: ctx.activeReminders.length,
      routines: ctx.routines.length,
      pendingTasks: (data.tasks || []).filter((t) => !t.done).length,
      savedHistoryMessages: hist.count
    },
    pcHealth: pcStatus?.ok
      ? {
          ramUsedGB: pcStatus.ramUsedGB,
          ramTotalGB: pcStatus.ramTotalGB,
          ramPercent: pcStatus.ramPercent,
          diskCFreeGB: pcStatus.diskCFreeGB,
          cpuPercent: pcStatus.cpuPercent
        }
      : null,
    issues,
    summary: healthy
      ? `Tudo 100% operacional! Servidor no ar há ${uptimeMinutes} min, worker do Windows respondendo em ${psLatencyMs}ms, Antigravity conectado, ${ctx.memories.length} memórias, ${ctx.activeReminders.length} alarmes ativos, ${ctx.routines.length} rotinas e PC com ${pcStatus?.ramPercent || 0}% de RAM e ${pcStatus?.diskCFreeGB || 0} GB livres no disco C.`
      : `Encontrei ${issues.length} ponto(s) de atenção: ${issues.join(' ')}`
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readRequestBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        const err = new Error('Payload muito grande');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('JSON inválido');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const fullPath = path.resolve(PUBLIC_DIR, '.' + relPath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  const { pathname } = urlObj;
  const method = req.method || 'GET';

  try {
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        port: PORT,
        antigravityInstalled: antigravity.isInstalled()
      });
    }

    if (pathname === '/api/music/now-playing' && method === 'GET') {
      const np = await getNowPlayingWindows();
      return sendJson(res, 200, np);
    }

    if (pathname === '/api/music/lyrics' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await getTranslatedLyricsForTrack(body.title || '', body.artist || '');
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/translate-audio' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await translateAudioSegmentWav(body.audioBase64 || '', body.recentContext || '');
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/whatsapp/transcribe-audio' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await summarizeWhatsAppAudioWav(body.audioBase64 || '', body.contact || '');
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/briefing' && method === 'GET') {
      const result = await getDailyBriefing();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/proactive/events' && method === 'GET') {
      const sinceId = urlObj.searchParams.get('since') || '';
      let events = proactiveEvents;
      if (sinceId) {
        const idx = events.findIndex((e) => e.id === sinceId);
        events = idx >= 0 ? events.slice(idx + 1) : events.slice(-2);
      } else {
        events = events.slice(-5);
      }
      return sendJson(res, 200, { ok: true, events });
    }

    if (pathname === '/api/autonomy/state' && method === 'GET') {
      return sendJson(res, 200, { ok: true, ...autonomy.getContextSummary() });
    }

    if (pathname === '/api/diagnose' && method === 'GET') {
      const report = await runSelfDiagnosis();
      return sendJson(res, 200, report);
    }

    if (pathname === '/api/autonomy/memory' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomy.rememberFact(body.fact, body.category);
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname.startsWith('/api/autonomy/memory/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/autonomy/memory/'.length));
      const result = autonomy.forgetFact(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/autonomy/reminder' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomy.setReminder(body);
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname.startsWith('/api/autonomy/reminder/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/autonomy/reminder/'.length));
      const result = autonomy.cancelReminder(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/autonomy/routine/run' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await autonomy.runRoutine(body.name || '');
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname.startsWith('/api/autonomy/routine/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/autonomy/routine/'.length));
      const result = autonomy.deleteRoutine(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/history' && method === 'GET') {
      const limit = Number(urlObj.searchParams.get('limit') || 35);
      return sendJson(res, 200, autonomy.getRecentHistory(limit));
    }

    if (pathname === '/api/history' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, autonomy.appendHistory(body.role, body.text));
    }

    if (pathname === '/api/history' && method === 'DELETE') {
      return sendJson(res, 200, autonomy.clearHistory());
    }

    if (pathname === '/api/reminders/due' && method === 'GET') {
      return sendJson(res, 200, { ok: true, due: autonomy.popDueReminders() });
    }

    if (pathname === '/api/ui-version' && method === 'GET') {
      const mtime = (dir, name) => {
        try {
          return Math.round(fs.statSync(path.join(dir, name)).mtimeMs);
        } catch {
          return 0;
        }
      };
      const serverMtime = Math.max(
        mtime(__dirname, 'server.mjs'),
        mtime(__dirname, 'brain_orchestrator.mjs'),
        mtime(__dirname, 'windows_mcp_bridge.mjs'),
        mtime(__dirname, 'speaker_id.mjs'),
        mtime(__dirname, 'speaker_id_worker.py'),
        mtime(__dirname, 'undo_manager.mjs'),
        mtime(__dirname, 'llm_providers.mjs'),
        mtime(__dirname, 'deep_research.mjs'),
        mtime(__dirname, 'plugin_loader.mjs'),
        mtime(__dirname, 'mobile_bridge.mjs'),
        mtime(__dirname, 'canonical_flows.mjs'),
        mtime(__dirname, 'plugin_forge.mjs'),
        mtime(__dirname, 'screen_timeline.mjs'),
        mtime(__dirname, 'semantic_memory.mjs'),
        mtime(__dirname, 'mcp_hub.mjs'),
        mtime(__dirname, 'whatsapp_remote.mjs'),
        mtime(__dirname, 'local_ocr.mjs'),
        mtime(__dirname, 'local_tts.mjs'),
        mtime(__dirname, 'indra_ocr_worker.py'),
        mtime(__dirname, 'pocket_tts_worker.py'),
        mtime(__dirname, 'autonomy.mjs'),
        mtime(__dirname, 'autonomy_engine.mjs'),
        mtime(__dirname, 'cdp_browser.mjs'),
        mtime(__dirname, 'computer_agent.mjs'),
        mtime(__dirname, 'ps_worker.mjs'),
        mtime(__dirname, 'ps_worker.ps1')
      );
      return sendJson(res, 200, {
        css: mtime(PUBLIC_DIR, 'styles.css'),
        html: mtime(PUBLIC_DIR, 'index.html'),
        js: mtime(PUBLIC_DIR, 'app.js'),
        serverBootTime: SERVER_BOOT_TIME,
        serverMtime
      });
    }

    if (pathname === '/api/shutdown' && method === 'POST') {
      sendJson(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => {
        shutdownAllWorkers();
        process.exit(0);
      }, 80);
      return;
    }

    if (pathname === '/api/voice-id/state' && method === 'GET') {
      return sendJson(res, 200, speakerId.getState());
    }

    if (pathname === '/api/voice-id/enroll' && method === 'POST') {
      const body = await readRequestBody(req, 6 * 1024 * 1024);
      const result = await speakerId.enroll(body || {});
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/voice-id/identify' && method === 'POST') {
      const body = await readRequestBody(req, 4 * 1024 * 1024);
      const result = await speakerId.identify(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/voice-id/settings' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = speakerId.updateSettings(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname.startsWith('/api/voice-id/profile/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/voice-id/profile/'.length));
      const result = speakerId.deleteProfile(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/brain/execute' && method === 'POST') {
      const body = await readRequestBody(req, 6 * 1024 * 1024);
      const result = await brainOrchestrator.execute(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/vision/frame' && method === 'POST') {
      const body = await readRequestBody(req, 4 * 1024 * 1024);
      if (body?.active === false) {
        liveVisionState.active = false;
        liveVisionState.base64 = '';
        liveVisionState.updatedAt = 0;
        recordDebugTrace('vision', 'eyes_stopped', { frameCount: liveVisionState.frameCount });
        return sendJson(res, 200, getLiveVisionStatus(false));
      }
      if (typeof body?.base64 === 'string' && body.base64.length > 64) {
        const wasActive = liveVisionState.active;
        liveVisionState.active = true;
        liveVisionState.base64 = body.base64;
        liveVisionState.mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg';
        liveVisionState.width = Number(body.width || 0);
        liveVisionState.height = Number(body.height || 0);
        liveVisionState.sourceName = String(body.sourceName || '').slice(0, 80);
        liveVisionState.updatedAt = Date.now();
        liveVisionState.frameCount += 1;
        if (!wasActive) {
          recordDebugTrace('vision', 'eyes_started', {
            width: liveVisionState.width,
            height: liveVisionState.height,
            sourceName: liveVisionState.sourceName
          });
        }
      }
      return sendJson(res, 200, getLiveVisionStatus(false));
    }

    if (pathname === '/api/vision/status' && method === 'GET') {
      const includeFrame = urlObj.searchParams.get('includeFrame') === '1';
      return sendJson(res, 200, getLiveVisionStatus(includeFrame));
    }

    if (pathname === '/api/brain/cancel' && method === 'POST') {
      return sendJson(res, 200, brainOrchestrator.cancel());
    }

    if (pathname === '/api/brain/status' && method === 'GET') {
      return sendJson(res, 200, brainOrchestrator.getStatus());
    }

    if (pathname === '/api/windows-mcp/status' && method === 'GET') {
      return sendJson(res, 200, windowsMcp.getStatus());
    }

    if (pathname === '/api/antigravity/status' && method === 'GET') {
      const cfg = getConfig();
      const interop = checkAntigravityInteropConfig();
      let bridgeOk = false;
      if (antigravity.isInstalled()) {
        const ping = await antigravity.ping();
        bridgeOk = Boolean(ping?.ok);
      }
      return sendJson(res, 200, {
        ok: true,
        sdkInstalled: antigravity.isInstalled(),
        bridgeReady: bridgeOk,
        hookRegistered: interop.hookRegistered,
        mcpRegistered: interop.mcpRegistered,
        workspace: cfg.antigravityWorkspace,
        model: cfg.antigravityModel
      });
    }

    if (pathname === '/api/antigravity/notify' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = appendAntigravityLiveEvent({
        text: body.text || body.message || '',
        type: body.type || 'direct',
        speak: body.speak !== false,
        conversationId: body.conversationId || '',
        tool: body.tool || 'tattoo_mcp'
      });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/antigravity/reset' && method === 'POST') {
      const result = await antigravity.reset();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/antigravity/chat' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await executeTool('ask_antigravity', body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/whatsapp/status' && method === 'GET') {
      const st = await callWhatsAppController('/status', { method: 'GET', timeoutMs: 5000 });
      return sendJson(res, 200, st);
    }

    if (pathname === '/api/whatsapp/open' && method === 'POST') {
      const st = await callWhatsAppController('/open', { method: 'POST', body: { show: true }, timeoutMs: 6000 });
      return sendJson(res, 200, st);
    }

    if (pathname === '/api/autonomy-engine/state' && method === 'GET') {
      const [cdpSt] = await Promise.all([cdpBrowser.getStatus().catch(() => ({ ok: true, connected: false }))]);
      return sendJson(res, 200, {
        ...autonomyEngine.getDashboardState(),
        cdp: cdpSt,
        agent: computerAgent.getStatus()
      });
    }

    if (pathname === '/api/autonomy-engine/focus' && method === 'POST') {
      const body = await readRequestBody(req);
      const result =
        body.action === 'stop'
          ? autonomyEngine.stopFocusMode()
          : autonomyEngine.startFocusMode(body);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/autonomy-engine/vip' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.addVipContact(body.contact || '');
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname.startsWith('/api/autonomy-engine/vip/') && method === 'DELETE') {
      const name = decodeURIComponent(pathname.slice('/api/autonomy-engine/vip/'.length));
      const result = autonomyEngine.removeVipContact(name);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/autonomy-engine/schedule' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.addSchedule(body);
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname === '/api/autonomy-engine/schedule/toggle' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.toggleSchedule(body);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname.startsWith('/api/autonomy-engine/schedule/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/autonomy-engine/schedule/'.length));
      const result = autonomyEngine.deleteSchedule({ id });
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/autonomy-engine/quiet-hours' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.setQuietHours(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/autonomy-engine/triggers' && method === 'GET') {
      return sendJson(res, 200, autonomyEngine.listTriggers());
    }

    if (pathname === '/api/autonomy-engine/trigger' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.addTrigger(body || {});
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname === '/api/autonomy-engine/trigger/toggle' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomyEngine.toggleTrigger(body || {});
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname.startsWith('/api/autonomy-engine/trigger/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/autonomy-engine/trigger/'.length));
      const result = autonomyEngine.deleteTrigger(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/undo' && method === 'GET') {
      return sendJson(res, 200, undoManager.list(15));
    }

    if (pathname === '/api/undo/last' && method === 'POST') {
      const result = undoManager.undoLast();
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname.startsWith('/api/undo/') && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/undo/'.length));
      const result = undoManager.undoById(id);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/confirmations/pending' && method === 'GET') {
      return sendJson(res, 200, { ok: true, pending: getPendingConfirmations() });
    }

    if (pathname.startsWith('/api/confirmations/') && pathname.endsWith('/approve') && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/confirmations/'.length, -'/approve'.length));
      const result = await approvePendingConfirmation(id);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname.startsWith('/api/confirmations/') && pathname.endsWith('/cancel') && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/confirmations/'.length, -'/cancel'.length));
      const result = cancelPendingConfirmation(id);
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/research/jobs' && method === 'GET') {
      return sendJson(res, 200, deepResearch.listJobs(15));
    }

    if (pathname === '/api/research/start' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = deepResearch.startResearch(body.topic || '');
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/research/cancel' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = deepResearch.cancelJob(body.id || '');
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/research/reports' && method === 'GET') {
      return sendJson(res, 200, deepResearch.listReports());
    }

    if (pathname === '/api/research/report' && method === 'GET') {
      const name = urlObj.searchParams.get('name') || '';
      const result = deepResearch.readReport(name);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/llm/providers' && method === 'GET') {
      const cfg = getConfig();
      return sendJson(res, 200, {
        ok: true,
        activeProvider: cfg.brainProvider || 'gemini',
        fallbackEnabled: Boolean(cfg.fallbackLlmEnabled),
        fallbackProvider: cfg.fallbackLlmProvider || 'ollama',
        presets: Object.values(llmProviders.presets)
      });
    }

    if (pathname === '/api/llm/test' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await llmProviders.testConnection(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/llm/lmstudio/status' && method === 'GET') {
      const cfg = getConfig();
      const base = cfg.brainProvider === 'lmstudio' && cfg.customLlmBaseUrl ? cfg.customLlmBaseUrl : 'http://127.0.0.1:1234/v1';
      const st = await llmProviders.listLocalModels(base);
      return sendJson(res, 200, {
        ...st,
        activeInTattoo: cfg.brainProvider === 'lmstudio',
        configuredModel: cfg.customLlmModel || 'ling-3.0-tiny'
      });
    }

    if (pathname === '/api/llm/lmstudio/start' && method === 'POST') {
      const st = await llmProviders.ensureLmStudioServer(1234);
      return sendJson(res, st.ok ? 200 : 500, st);
    }

    if (pathname === '/api/llm/ollama/status' && method === 'GET') {
      const cfg = getConfig();
      const st = await llmProviders.listLocalModels('http://127.0.0.1:11434/v1');
      return sendJson(res, 200, {
        ...st,
        activeInTattoo: cfg.brainProvider === 'ollama',
        fallbackActive: Boolean(cfg.fallbackLlmEnabled && cfg.fallbackLlmProvider === 'ollama'),
        configuredModel: cfg.customLlmModel || 'qwen2.5:7b'
      });
    }

    if (pathname === '/api/llm/ollama/start' && method === 'POST') {
      const st = await llmProviders.ensureOllamaServer();
      return sendJson(res, st.ok ? 200 : 500, st);
    }

    if (pathname === '/api/llm/ollama/stop' && method === 'POST') {
      const st = await llmProviders.stopOllamaServer();
      return sendJson(res, 200, st);
    }

    // Learned Rules & Teachable SKILL.md APIs
    if (pathname === '/api/rules' && method === 'GET') {
      return sendJson(res, 200, { ok: true, rules: learnedRules.listRules(false), hasObsidianRules: Boolean(learnedRules.readObsidianLivingRules()) });
    }
    if (pathname === '/api/rules' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, learnedRules.addRule(body.rule || '', { category: body.category || 'geral', origin: 'api' }));
    }
    if (pathname === '/api/rules' && method === 'DELETE') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, learnedRules.deleteRule(body.id || body.rule || urlObj.searchParams.get('id') || ''));
    }
    if (pathname === '/api/skills' && method === 'GET') {
      return sendJson(res, 200, { ok: true, skills: learnedRules.listSkills() });
    }
    if (pathname === '/api/skills' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, learnedRules.saveSkill(body || {}));
    }
    if (pathname === '/api/skills' && method === 'DELETE') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, learnedRules.deleteSkill(body.name || body.slug || urlObj.searchParams.get('name') || ''));
    }

    // Parallel Crew Subagents + Price/Uptime Sentinels
    if (pathname === '/api/crew' && method === 'GET') {
      return sendJson(res, 200, crewAndSentinels.listSubagents());
    }
    if (pathname === '/api/crew/dispatch' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, crewAndSentinels.dispatchSubagent(body || {}));
    }
    if (pathname === '/api/sentinels' && method === 'GET') {
      return sendJson(res, 200, crewAndSentinels.listSentinels());
    }
    if (pathname === '/api/sentinels' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, crewAndSentinels.addSentinel(body || {}));
    }
    if (pathname === '/api/sentinels' && method === 'DELETE') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, crewAndSentinels.removeSentinel(body.id || body.target || urlObj.searchParams.get('id') || ''));
    }

    // Optional Remote Bots (Telegram + Discord — 0 MB when disabled)
    if (pathname === '/api/remote-bots' && method === 'GET') {
      return sendJson(res, 200, remoteBots.getState());
    }
    if (pathname === '/api/remote-bots' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, remoteBots.configure(body || {}));
    }

    // Jarvis-style Screen Pointer Highlight Ring
    if (pathname === '/api/screen-highlight' && method === 'POST') {
      const body = await readRequestBody(req);
      const x = Math.max(2, Math.min(98, Number(body.xPercent ?? body.x_percent ?? 50)));
      const y = Math.max(2, Math.min(98, Number(body.yPercent ?? body.y_percent ?? 50)));
      const label = String(body.label || 'Aqui!').slice(0, 60);
      const durationMs = Math.max(1500, Math.min(12000, Number(body.durationMs || 4500)));
      pushProactiveEvent('screen_highlight', label, { xPercent: x, yPercent: y, label, durationMs });
      return sendJson(res, 200, { ok: true, xPercent: x, yPercent: y, label });
    }

    // Meeting / Class Minutes -> Whisper + Gemini Summary -> Obsidian 04-Transcricoes
    if (pathname === '/api/meeting/minutes' && method === 'POST') {
      const body = await readRequestBody(req);
      let transcript = String(body.transcript || '').trim();
      if (!transcript && body.pcm_b64) {
        const sttRes = await localStt.transcribe(body.pcm_b64, { language: body.language || 'pt' });
        if (!sttRes?.ok) return sendJson(res, 400, { ok: false, error: sttRes?.error || 'Falha na transcrição da reunião.' });
        transcript = String(sttRes.text || '').trim();
      }
      if (!transcript) return sendJson(res, 400, { ok: false, error: 'Informe transcript ou pcm_b64 da reunião.' });
      const title = String(body.title || `Ata_Reuniao_${new Date().toISOString().slice(0, 10)}`).trim();
      let summaryMd = transcript;
      const aiRes = await llmProviders.generateText(
        `Crie uma ATA DE REUNIÃO clara em português do Brasil (Markdown com seções: Resumo Executivo, Decisões e Tarefas/Próximos Passos) a partir desta transcrição:\n\n${transcript.slice(0, 22000)}`,
        { temperature: 0.2, maxTokens: 900 }
      ).catch(() => null);
      if (aiRes?.ok && aiRes.text) summaryMd = aiRes.text;
      const outDir = path.join(os.homedir(), 'Documents', 'SegundoCerebro', '04-Transcricoes');
      let savedPath = '';
      try {
        fs.mkdirSync(outDir, { recursive: true });
        const safe = title.replace(/[^a-zA-Z0-9 _-]/g, '_').slice(0, 65).trim() || `Ata_${Date.now()}`;
        savedPath = path.join(outDir, `${safe}.md`);
        fs.writeFileSync(
          savedPath,
          `---\ntitulo: "${safe}"\ndata: "${new Date().toISOString()}"\ntags: [ata, reuniao]\n---\n\n# ${title}\n\n${summaryMd}\n\n---\n\n## Transcrição Bruta\n\n${transcript}\n`,
          'utf8'
        );
      } catch {}
      return sendJson(res, 200, { ok: true, title, summary: summaryMd, savedPath });
    }

    if (pathname === '/api/plugins' && method === 'GET') {
      return sendJson(res, 200, pluginLoader.getState());
    }

    if (pathname === '/api/plugins/reload' && method === 'POST') {
      const state = await pluginLoader.reload();
      return sendJson(res, 200, state);
    }

    if (pathname === '/api/plugins/forge' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await pluginForge.forge(body || {});
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/plugins/drafts' && method === 'GET') {
      return sendJson(res, 200, pluginForge.listDrafts());
    }

    if (pathname === '/api/flows' && method === 'GET') {
      return sendJson(res, 200, canonicalFlows.list());
    }

    if (pathname === '/api/flows/toggle' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = canonicalFlows.toggle(body.id || '', body.enabled);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname.startsWith('/api/flows/') && pathname.endsWith('/replay') && method === 'POST') {
      const id = decodeURIComponent(pathname.slice('/api/flows/'.length, -'/replay'.length));
      const result = await canonicalFlows.replay(id, (tool, args) => executeTool(tool, args));
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname.startsWith('/api/flows/') && method === 'DELETE') {
      const id = decodeURIComponent(pathname.slice('/api/flows/'.length));
      const result = canonicalFlows.remove(id);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/timeline' && method === 'GET') {
      const limit = Number(urlObj.searchParams.get('limit') || 20);
      return sendJson(res, 200, screenTimeline.getRecent(limit));
    }

    if (pathname === '/api/timeline/search' && method === 'GET') {
      const q = urlObj.searchParams.get('q') || '';
      return sendJson(res, 200, screenTimeline.search(q));
    }

    if (pathname === '/api/timeline' && method === 'DELETE') {
      return sendJson(res, 200, screenTimeline.clear());
    }

    if (pathname === '/api/memory/save' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = autonomy.saveStructuredMemory(
        body.category || 'notes',
        body.key || '',
        body.value || '',
        { speaker: body.speaker || null }
      );
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/memory/recall' && method === 'GET') {
      const q = urlObj.searchParams.get('q') || '';
      const topK = Number(urlObj.searchParams.get('k') || 6);
      return sendJson(res, 200, {
        ...autonomy.recallMemories(q, topK),
        structured: autonomy.searchStructuredMemory(q, topK)
      });
    }

    if (pathname === '/api/autonomy/session-summary' && method === 'POST') {
      const body = await readRequestBody(req);
      let summary = String(body.summary || '').trim();
      if (!summary && Array.isArray(body.turns) && body.turns.length >= 2) {
        const convo = body.turns
          .slice(-30)
          .map((t) => `${t.role === 'user' ? 'Usuário' : 'Tattoo'}: ${t.text}`)
          .join('\n');
        const cfg = loadConfig();
        if (cfg.apiKey) {
          try {
            const model = cfg.brainModel || 'gemini-3-flash-preview';
            const r = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text:
                            'Resuma esta conversa em 1 a 2 frases curtas em Português do Brasil, focando no que o usuário fez ou discutiu. Responda APENAS o texto do resumo:\n\n' +
                            convo
                        }
                      ]
                    }
                  ],
                  generationConfig: { temperature: 0.2, maxOutputTokens: 120 }
                })
              }
            );
            if (r.ok) {
              const j = await r.json();
              summary = j?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
            }
          } catch {}
        }
        if (!summary) {
          const lastUser = [...body.turns].reverse().find((t) => t.role === 'user')?.text || '';
          summary = lastUser ? `Última conversa sobre: ${lastUser.slice(0, 180)}` : '';
        }
      }
      const saved = autonomy.saveSessionSummary(summary, body.language || 'pt-BR');
      return sendJson(res, 200, { ok: true, summary, ...saved });
    }

    if (pathname === '/api/mcp/servers' && method === 'GET') {
      const hub = mcpHub.getState();
      const wm = windowsMcp.getStatus();
      return sendJson(res, 200, {
        ...hub,
        builtInMcp: [
          {
            name: 'Windows-MCP (Nativo Windows 11)',
            enabled: true,
            connected: Boolean(wm.running),
            installed: Boolean(wm.installed),
            toolsCount: wm.toolCount || (wm.tools ? wm.tools.length : 0),
            description: 'Controla qualquer programa do Windows 11 via UI Automation (Snapshot, Click, Type, App, Shortcut, Scroll, Scrape)'
          },
          {
            name: 'Antigravity MCP (tattoo-assistant)',
            enabled: true,
            connected: Boolean(antigravity.isInstalled()),
            installed: Boolean(antigravity.isInstalled()),
            toolsCount: 8,
            description: 'Ponte bidirecional com o Google Antigravity para projetos e código'
          }
        ]
      });
    }

    if (pathname === '/api/mcp/server' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = mcpHub.upsertServer(body || {});
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname === '/api/mcp/server/toggle' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await mcpHub.toggleServer(body.name || '', body.enabled);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname.startsWith('/api/mcp/server/') && method === 'DELETE') {
      const name = decodeURIComponent(pathname.slice('/api/mcp/server/'.length));
      const result = await mcpHub.removeServer(name);
      return sendJson(res, result.ok ? 200 : 404, result);
    }

    if (pathname === '/api/mcp/reload' && method === 'POST') {
      const state = await mcpHub.reload();
      return sendJson(res, 200, state);
    }

    if (pathname === '/api/whatsapp-remote/state' && method === 'GET') {
      return sendJson(res, 200, whatsappRemote.getState());
    }

    if (pathname === '/api/whatsapp-remote/settings' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, whatsappRemote.updateSettings(body || {}));
    }

    if (pathname === '/api/whatsapp-remote/test' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await whatsappRemote.processIncomingMessage({
        id: body.id || '',
        contact: body.contact || 'Você',
        text: body.text || '',
        dryRun: body.dryRun !== false
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/local-ai/status' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        indraOcr: localOcr.getStatus(),
        pocketTts: localTts.getStatus(),
        whisperStt: localStt.getStatus()
      });
    }

    if (pathname === '/api/system/ram-guard' && method === 'GET') {
      const pc = await autonomy.getSystemStatus().catch(() => null);
      return sendJson(res, 200, {
        ok: true,
        threshold: RAM_GUARD_THRESHOLD,
        ramPercent: pc?.ramPercent ?? null,
        ramUsedGB: pc?.ramUsedGB ?? null,
        ramTotalGB: pc?.ramTotalGB ?? null,
        loadedLocalWorkers: getLoadedLocalAiWorkers(),
        lastReclaim: lastRamGuardReclaim
      });
    }

    if (pathname === '/api/system/ram-reclaim' && method === 'POST') {
      const reclaim = reclaimIdleLocalAiRam({ reason: 'manual_ui' });
      const pc = await autonomy.getSystemStatus().catch(() => null);
      return sendJson(res, 200, {
        ...reclaim,
        threshold: RAM_GUARD_THRESHOLD,
        ramPercent: pc?.ramPercent ?? null,
        ramUsedGB: pc?.ramUsedGB ?? null,
        ramTotalGB: pc?.ramTotalGB ?? null,
        loadedLocalWorkers: getLoadedLocalAiWorkers()
      });
    }

    if (pathname === '/api/system/printers' && method === 'GET') {
      const printers = await listWindowsPrinters();
      return sendJson(res, printers.ok ? 200 : 500, printers);
    }

    if (pathname === '/api/system/print' && method === 'POST') {
      const body = await readRequestBody(req);
      const printRes = await printFileWindows(body || {});
      return sendJson(res, printRes.ok ? 200 : 400, printRes);
    }

    if (pathname === '/api/antigravity/check-permission' && method === 'GET') {
      const chk = await checkAntigravityAuthorizationWatchdog({ notify: false });
      return sendJson(res, 200, chk);
    }

    if (pathname === '/api/vision/read-text' && method === 'POST') {
      const body = await readRequestBody(req);
      const mode = normalizeText(body.mode || 'read');
      if (mode === 'subtitle_tick' || mode === 'subtitles') {
        const resTick = await autonomy.readScreenSubtitleTick({
          recentLines: Array.isArray(body.recentLines) ? body.recentLines : [],
          focus: body.focus || ''
        });
        return sendJson(res, resTick.ok ? 200 : 400, resTick);
      }
      if (mode === 'tab' || mode === 'translate_tab') {
        const resTab = await readActiveTabOrScreen({
          query: body.query || '',
          focus: body.focus || '',
          translate: mode === 'translate_tab' || Boolean(body.translate)
        });
        return sendJson(res, resTab.ok ? 200 : 400, resTab);
      }
      const resScreen = await autonomy.readScreenTextAloud({
        focus: body.focus || '',
        translateToPtBr: mode === 'translate' || Boolean(body.translate)
      });
      return sendJson(res, resScreen.ok ? 200 : 400, resScreen);
    }

    if (pathname === '/api/local-stt/transcribe' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await localStt.transcribe(body.pcm_b64 || '', { language: body.language || 'pt' });
      if (result?.ok && result.text) {
        const tqCfg = getConfig().textQuality || {};
        const cw = Array.isArray(tqCfg.customWords) && tqCfg.customWords.length ? tqCfg.customWords : DEFAULT_CUSTOM_WORDS;
        const thr = Number.isFinite(Number(tqCfg.threshold)) ? Number(tqCfg.threshold) : 0.18;
        result.rawText = result.text;
        result.text = cleanSpokenTranscript(result.text, { customWords: cw, threshold: thr });
      }
      return sendJson(res, result?.ok ? 200 : 400, result || { ok: false, error: 'Falha no STT local.' });
    }

    if (pathname === '/api/local-stt/stop' && method === 'POST') {
      localStt.shutdown();
      return sendJson(res, 200, { ok: true, status: localStt.getStatus() });
    }

    // PT-BR Hearing & Spelling Quality (Parakeet TDT v3 + Handy custom_words + Auto-Proofread for WhatsApp/Typing/Notes)
    if (pathname === '/api/text-quality/status' && method === 'GET') {
      const cfg = getConfig();
      const tq = cfg.textQuality || {};
      return sendJson(res, 200, {
        ok: true,
        stt: localStt.getStatus(),
        autoProofread: tq.autoProofread !== false,
        customWords: Array.isArray(tq.customWords) && tq.customWords.length ? tq.customWords : DEFAULT_CUSTOM_WORDS,
        threshold: Number.isFinite(Number(tq.threshold)) ? Number(tq.threshold) : 0.18
      });
    }

    if (pathname === '/api/text-quality/settings' && method === 'POST') {
      const body = await readRequestBody(req);
      const cfg = getConfig();
      const cur = cfg.textQuality || {};
      const next = {
        autoProofread: typeof body.autoProofread === 'boolean' ? body.autoProofread : cur.autoProofread !== false,
        customWords: Array.isArray(body.customWords)
          ? body.customWords.map((w) => String(w || '').trim()).filter(Boolean).slice(0, 120)
          : Array.isArray(cur.customWords) && cur.customWords.length
            ? cur.customWords
            : DEFAULT_CUSTOM_WORDS,
        threshold: Number.isFinite(Number(body.threshold)) ? Math.max(0.05, Math.min(0.45, Number(body.threshold))) : (cur.threshold ?? 0.18)
      };
      saveConfig({ ...cfg, textQuality: next });
      return sendJson(res, 200, { ok: true, textQuality: next });
    }

    if (pathname === '/api/text-quality/proofread' && method === 'POST') {
      const body = await readRequestBody(req);
      const rev = await proofreadOutgoingText(body.text || '', body.context || 'message', {
        enableAi: body.enableAi !== false
      });
      return sendJson(res, 200, { ok: true, ...rev });
    }

    if (pathname === '/api/offline/chat' && method === 'POST') {
      const body = await readRequestBody(req);
      const cfg = getConfig();
      let userText = String(body.text || '').trim();
      let speaker = body.speaker || null;
      let sttLatencyMs = 0;

      if (!userText && body.pcm_b64) {
        const sttRes = await localStt.transcribe(body.pcm_b64, { language: body.language || 'pt' });
        if (!sttRes?.ok) {
          return sendJson(res, 400, { ok: false, error: sttRes?.error || 'Falha ao transcrever voz offline.' });
        }
        userText = String(sttRes.text || '').trim();
        sttLatencyMs = Number(sttRes.latencyMs || 0);
        if (!userText) {
          return sendJson(res, 200, { ok: true, empty: true, transcript: '', sttLatencyMs });
        }
        if (body.requireWakeWord) {
          const normWake = userText
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          const wakeName = String(cfg.assistantName || 'Tattoo')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();
          const wakeOk =
            !wakeName || wakeName === 'tattoo' || wakeName === 'tatu'
              ? /\b(tatt?oo|tatt?oos|tatu|tatuo|tatuu|tato|tatos|tatto|tattu|tatou|tatoo|tatuagem|tatuar|ta\s+tu|ta\s+too|ta\s+tudo|that\s+too|that\s+two|statue|te\s+tu|da\s+tu|pra\s+tu|catu|katu)\b/i.test(normWake)
              : new RegExp(`\\b${wakeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(normWake);
          if (!wakeOk) {
            return sendJson(res, 200, { ok: true, ignoredWakeWord: true, transcript: userText, sttLatencyMs });
          }
        }
        // Best-effort offline biometric check on same PCM
        if (!speaker && speakerId?.getState?.().enabled && (speakerId.getState().profiles || []).length > 0) {
          try {
            const idRes = await speakerId.identifyBase64Pcm(body.pcm_b64, 16000);
            if (idRes?.ok && !idRes.skipped) {
              speaker = {
                name: idRes.speaker || 'Desconhecido',
                role: idRes.role || 'guest',
                identified: Boolean(idRes.identified),
                percent: Number(idRes.percent || 0)
              };
            }
          } catch {}
        }
      }

      if (!userText) {
        return sendJson(res, 400, { ok: false, error: 'Informe text ou pcm_b64.' });
      }

      const brainRes = await brainOrchestrator.execute({
        pedido: userText,
        recentTurns: Array.isArray(body.recentTurns) ? body.recentTurns : [],
        speaker,
        forceOffline: true
      });
      const replyText = String(brainRes?.spokenSummary || brainRes?.message || brainRes?.error || 'Concluído no modo offline.').trim();

      let ttsAudio = null;
      if (body.speak !== false && replyText) {
        try {
          const ttsRes = await localTts.speak(replyText.slice(0, 500), {
            voice: body.voice || cfg.pocketTtsVoice || 'rafael',
            format: 'pcm24k'
          });
          if (ttsRes?.ok && ttsRes.audioBase64) {
            ttsAudio = {
              audioBase64: ttsRes.audioBase64,
              sampleRate: ttsRes.sampleRate || 24000,
              voice: ttsRes.voice || 'rafael',
              latencyMs: ttsRes.latencyMs || 0
            };
          }
        } catch {}
      }

      return sendJson(res, 200, {
        ok: brainRes?.ok !== false,
        offline: true,
        transcript: userText,
        sttLatencyMs,
        speaker,
        model: brainRes?.model || cfg.customLlmModel || 'qwen2.5:7b',
        steps: brainRes?.steps || [],
        reply: replyText,
        tts: ttsAudio
      });
    }

    if (pathname === '/api/local-ocr/scan' && method === 'POST') {
      const body = await readRequestBody(req, 8 * 1024 * 1024);
      let ocrRes;
      if (body.path) {
        ocrRes = await localOcr.ocrFile(String(body.path), Number(body.maxPages || 6));
      } else if (body.imageBase64) {
        ocrRes = await localOcr.ocrImageBase64(String(body.imageBase64), body.ext || '.png');
      } else {
        const pngB64 = await autonomy.captureScreenPngBase64();
        if (!pngB64) return sendJson(res, 500, { ok: false, error: 'Não consegui capturar a tela.' });
        ocrRes = await localOcr.ocrImageBase64(pngB64, '.png');
      }
      if (ocrRes?.ok && ocrRes.entities?.primaryCode && body.autoCopy !== false) {
        await copyToClipboardWindows(ocrRes.entities.primaryCode).catch(() => {});
        ocrRes.copiedToClipboard = true;
      }
      return sendJson(res, ocrRes?.ok ? 200 : 400, ocrRes || { ok: false, error: 'Falha no OCR local.' });
    }

    if (pathname === '/api/windows' && method === 'GET') {
      const winRes = await psWorker.run('window_control', { action: 'list' }, 7000);
      return sendJson(res, winRes?.ok ? 200 : 500, winRes || { ok: false, error: 'Falha ao listar janelas.' });
    }

    if (pathname === '/api/windows/action' && method === 'POST') {
      const body = await readRequestBody(req);
      const act = String(body.action || 'focus').trim().toLowerCase();
      if (act === 'app_volume') {
        const volRes = await psWorker.run('app_volume', {
          app: String(body.app || ''),
          percent: body.percent !== undefined ? Number(body.percent) : undefined,
          mute: typeof body.mute === 'boolean' ? body.mute : undefined
        }, 7000);
        return sendJson(res, volRes?.ok ? 200 : 400, volRes || { ok: false, error: 'Falha ao ajustar volume do app.' });
      }
      const winRes = await psWorker.run('window_control', {
        action: act,
        app: String(body.app || ''),
        monitor: body.monitor != null ? String(body.monitor) : '',
        dryRun: Boolean(body.dryRun)
      }, 8000);
      return sendJson(res, winRes?.ok ? 200 : 400, winRes || { ok: false, error: 'Falha ao controlar janela.' });
    }

    if (pathname === '/api/apps/installed' && method === 'GET') {
      const q = String(urlObj.searchParams.get('q') || '').trim();
      const appRes = await psWorker.run('installed_apps', { action: q ? 'search' : 'list', query: q }, 9000);
      return sendJson(res, appRes?.ok ? 200 : 500, appRes || { ok: false, error: 'Falha ao listar apps instalados.' });
    }

    if (pathname === '/api/apps/launch' && method === 'POST') {
      const body = await readRequestBody(req);
      const q = String(body.query || body.app || '').trim();
      if (!q) return sendJson(res, 400, { ok: false, error: 'Informe o nome do aplicativo.' });
      const launchRes = await psWorker.run('installed_apps', { action: 'launch', query: q }, 9000);
      return sendJson(res, launchRes?.ok ? 200 : 404, launchRes || { ok: false, error: 'App não encontrado.' });
    }

    if (pathname === '/api/screen/annotate' && method === 'POST') {
      const body = await readRequestBody(req);
      const shapes = Array.isArray(body.shapes)
        ? body.shapes
        : [{
            type: body.type || 'box',
            x_percent: Number(body.x_percent ?? 50),
            y_percent: Number(body.y_percent ?? 50),
            w_percent: Number(body.w_percent ?? 12),
            h_percent: Number(body.h_percent ?? 10),
            to_x_percent: body.to_x_percent != null ? Number(body.to_x_percent) : undefined,
            to_y_percent: body.to_y_percent != null ? Number(body.to_y_percent) : undefined,
            color: body.color || 'cyan',
            label: String(body.label || '').slice(0, 60)
          }];
      const annRes = await psWorker.run('screen_annotate', {
        shapes,
        durationMs: Number(body.durationMs || body.duration_ms || 3800)
      }, 6000);
      return sendJson(res, annRes?.ok ? 200 : 500, annRes || { ok: false, error: 'Falha ao desenhar anotação na tela.' });
    }

    if (pathname === '/api/screen/area-ask' && method === 'POST') {
      const body = await readRequestBody(req);
      const capRes = await psWorker.run('capture_region', {
        interactive: body.interactive !== false && body.x_percent === undefined,
        x_percent: body.x_percent,
        y_percent: body.y_percent,
        w_percent: body.w_percent,
        h_percent: body.h_percent
      }, 30000);
      if (!capRes?.ok || !capRes.base64) {
        return sendJson(res, capRes?.cancelled ? 200 : 400, capRes || { ok: false, error: 'Captura de área cancelada ou falhou.' });
      }
      const question = String(body.question || 'Explique ou leia o que está nesta área selecionada da tela em português.').trim();
      let ocrRes = await localOcr.extractFromBase64(capRes.base64).catch(() => null);
      if (!ocrRes?.ok || !ocrRes.text) {
        ocrRes = await windowsNativeOcrFromBase64(capRes.base64).catch(() => null);
      }
      return sendJson(res, 200, {
        ok: true,
        region: capRes.region,
        question,
        ocrEngine: ocrRes?.engine || 'none',
        ocrText: ocrRes?.ok ? ocrRes.text : '',
        imageBase64: capRes.base64
      });
    }

    if (pathname === '/api/zeus/scam-check' && method === 'POST') {
      const body = await readRequestBody(req);
      let txt = String(body.text || '').trim();
      if (!txt) {
        const clip = await psWorker.run('read_clipboard', {}, 4000).catch(() => null);
        txt = String(clip?.text || '').trim();
      }
      const result = checkScamMessage(txt);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/health' && method === 'GET') {
      const result = await getDeepPcHealth();
      return sendJson(res, result.ok ? 200 : 500, result);
    }

    if (pathname === '/api/zeus/net-dns' && method === 'GET') {
      const result = await runNetworkDnsDiag();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/zeus/clean-temp' && method === 'POST') {
      const result = cleanTempSafe();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/zeus/repair' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await quickWindowsRepair(body.action || 'flush_dns');
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/power' && method === 'GET') {
      const result = await listPowerPlans();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/zeus/power' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await setPowerPlan(body.mode || body.guid || '');
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/winget/list' && method === 'GET') {
      const result = await wingetListUpgrades();
      return sendJson(res, result.ok ? 200 : 500, result);
    }

    if (pathname === '/api/zeus/winget/run' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await wingetInstallOrUpgrade({ mode: body.mode || 'install', query: body.query || '' });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/duplicates' && method === 'GET') {
      const folder = String(urlObj.searchParams.get('folder') || 'downloads');
      const result = findDuplicateFiles(folder);
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/profile' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await runEnvironmentProfile(body.profile || body.id || '');
      if (result.ok) {
        if (result.focusMinutes) {
          autonomyEngine.startFocusMode({ minutes: result.focusMinutes, label: result.profile });
        } else if (result.stopFocus) {
          autonomyEngine.stopFocusMode({ silent: true });
        }
      }
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/startup' && method === 'GET') {
      const result = await listStartupPrograms();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/zeus/catalog' && method === 'GET') {
      return sendJson(res, 200, { ok: true, catalog: WINGET_CATALOG });
    }

    if (pathname === '/api/zeus/password' && method === 'GET') {
      const len = Number(urlObj.searchParams.get('length') || 16);
      return sendJson(res, 200, generateStrongPassword(len));
    }

    if (pathname === '/api/zeus/backup' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await quickBackupFolder({ source: body.source || 'documentos', destination: body.destination || '' });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/zeus/meds' && method === 'GET') {
      return sendJson(res, 200, manageMedications(DATA_DIR, { action: 'list' }));
    }

    if (pathname === '/api/zeus/meds' && method === 'POST') {
      const body = await readRequestBody(req);
      const resMed = manageMedications(DATA_DIR, {
        action: body.action || 'add',
        name: body.name,
        time: body.time,
        note: body.note,
        id: body.id
      });
      if (resMed.ok && (body.action || 'add') === 'add' && resMed.item) {
        try {
          autonomyEngine.addSchedule({
            name: `💊 Remédio: ${resMed.item.name}`,
            timeHHMM: resMed.item.time,
            days: 'everyday',
            actionType: 'speak',
            target: `Hora do remédio: ${resMed.item.name}${resMed.item.note ? ` (${resMed.item.note})` : ''}.`,
            enabled: true
          });
        } catch {}
      }
      return sendJson(res, resMed.ok ? 200 : 400, resMed);
    }

    if (pathname === '/api/weather' && method === 'GET') {
      const city = String(urlObj.searchParams.get('city') || getConfig().city || 'São Paulo').trim();
      try {
        const ua = { 'User-Agent': 'TattooAssistant/2.0 (local desktop assistant)' };
        const geoRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(city)}`, { headers: ua });
        const geo = await geoRes.json();
        if (!Array.isArray(geo) || !geo.length) {
          return sendJson(res, 404, { ok: false, error: `Cidade não encontrada: ${city}` });
        }
        const lat = Number(geo[0].lat).toFixed(4);
        const lon = Number(geo[0].lon).toFixed(4);
        const placeName = String(geo[0].display_name || city).split(',').slice(0, 2).join(', ');
        const metRes = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, { headers: ua });
        const met = await metRes.json();
        const ts = met?.properties?.timeseries?.[0];
        const inst = ts?.data?.instant?.details || {};
        const sym = ts?.data?.next_1_hours?.summary?.symbol_code || ts?.data?.next_6_hours?.summary?.symbol_code || '';
        const precip = ts?.data?.next_1_hours?.details?.precipitation_amount ?? null;
        return sendJson(res, 200, {
          ok: true,
          source: 'MET Norway',
          city: placeName,
          lat: Number(lat),
          lon: Number(lon),
          temperatureC: inst.air_temperature ?? null,
          humidityPercent: inst.relative_humidity ?? null,
          windSpeedMs: inst.wind_speed ?? null,
          conditionCode: sym,
          precipitationNext1hMm: precip,
          summary: `${placeName}: ${inst.air_temperature ?? '?'}°C, umidade ${inst.relative_humidity ?? '?'}%, vento ${inst.wind_speed ?? '?'} m/s${sym ? ` (${sym.replace(/_/g, ' ')})` : ''}.`
        });
      } catch (err) {
        return sendJson(res, 502, { ok: false, error: `Erro ao consultar clima MET Norway: ${err?.message || err}` });
      }
    }

    if (pathname === '/api/local-tts/speak' && method === 'POST') {
      const body = await readRequestBody(req);
      const cfg = getConfig();
      const result = await localTts.speak(body.text || '', {
        voice: body.voice || cfg.pocketTtsVoice || 'rafael',
        format: body.format || 'pcm24k'
      });
      return sendJson(res, result?.ok ? 200 : 400, result || { ok: false, error: 'Falha no Pocket TTS.' });
    }

    if (pathname === '/api/clipboard/action' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await runClipboardAction(body.mode || body.action || 'translate');
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    if (pathname === '/api/mobile/info' && method === 'GET') {
      const info = await mobileBridge.getInfo();
      return sendJson(res, 200, info);
    }

    if (pathname === '/api/mobile/toggle' && method === 'POST') {
      const body = await readRequestBody(req);
      const wantOn = Boolean(body.enabled);
      const cfg = getConfig();
      saveConfig({ ...cfg, mobileRemoteEnabled: wantOn });
      const info = wantOn ? await mobileBridge.start() : (await mobileBridge.stop(), await mobileBridge.getInfo());
      return sendJson(res, 200, info);
    }

    if (pathname === '/api/cdp/status' && method === 'GET') {
      const st = await cdpBrowser.getStatus();
      return sendJson(res, 200, st);
    }

    if (pathname === '/api/cdp/launch' && method === 'POST') {
      const body = await readRequestBody(req);
      const st = await cdpBrowser.launchBrowserWithCdp(body || {});
      return sendJson(res, 200, st);
    }

    if (pathname === '/api/agent/status' && method === 'GET') {
      return sendJson(res, 200, computerAgent.getStatus());
    }

    if (pathname === '/api/agent/run' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await computerAgent.runGoal(body || {});
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/agent/cancel' && method === 'POST') {
      return sendJson(res, 200, computerAgent.cancel());
    }

    if (pathname === '/api/whatsapp/incoming' && method === 'POST') {
      const body = await readRequestBody(req);
      const ev = {
        id: `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
        ts: new Date().toISOString(),
        contact: String(body.contact || 'Contato').trim(),
        unreadCount: Number(body.unreadCount || 1),
        preview: String(body.preview || '').trim().slice(0, 260),
        time: String(body.time || '').trim()
      };
      const triage = autonomyEngine.triageWhatsAppIncoming(ev);
      ev.triage = triage;
      waIncomingEvents.push(ev);
      if (waIncomingEvents.length > 50) waIncomingEvents.splice(0, waIncomingEvents.length - 50);

      if (triage.autoReplyMessage && ev.contact) {
        callWhatsAppController('/send-text', {
          method: 'POST',
          body: { contact: ev.contact, message: triage.autoReplyMessage },
          timeoutMs: 12000
        }).catch(() => {});
      }
      if (triage.detectedAppointment) {
        pushProactiveEvent(
          'appointment_detected',
          `A mensagem de ${ev.contact} mencionou "${triage.detectedAppointment}". Quer que eu crie um lembrete pra você?`
        );
      }
      // OpenClaw-style Remote PC Command via authorized WhatsApp chat (when enabled + prefix/PIN match)
      whatsappRemote
        .processIncomingMessage({ id: ev.id, contact: ev.contact, text: ev.preview })
        .catch(() => {});
      return sendJson(res, 200, { ok: true, event: ev });
    }

    if (pathname === '/api/whatsapp/events' && method === 'GET') {
      const sinceId = urlObj.searchParams.get('since') || '';
      let events = waIncomingEvents;
      if (sinceId) {
        const idx = events.findIndex((e) => e.id === sinceId);
        events = idx >= 0 ? events.slice(idx + 1) : events.slice(-3);
      } else {
        events = events.slice(-5);
      }
      return sendJson(res, 200, { ok: true, events });
    }

    if (pathname === '/api/antigravity/live-feed' && method === 'GET') {
      const feed = readAntigravityLiveFeed();
      const sinceId = urlObj.searchParams.get('since') || '';
      let events = feed.events;
      if (sinceId) {
        const idx = events.findIndex((e) => e.id === sinceId);
        events = idx >= 0 ? events.slice(idx + 1) : events.slice(-3);
      } else {
        events = events.slice(-10);
      }
      return sendJson(res, 200, { ...feed, events });
    }

    if (pathname === '/api/config' && method === 'GET') {
      return sendJson(res, 200, getConfig());
    }

    if (pathname === '/api/config' && method === 'POST') {
      const body = await readRequestBody(req);
      return sendJson(res, 200, saveConfig(body));
    }

    if (pathname === '/api/state' && method === 'GET') {
      return sendJson(res, 200, getData());
    }

    if (pathname === '/api/tasks' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await executeTool('add_task', body);
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname.startsWith('/api/tasks/') && method === 'PATCH') {
      const id = pathname.slice('/api/tasks/'.length);
      const body = await readRequestBody(req);
      const data = getData();
      const task = data.tasks.find((t) => t.id === id);
      if (!task) return sendJson(res, 404, { ok: false, error: 'Tarefa não encontrada.' });
      if (typeof body.done === 'boolean') task.done = body.done;
      if (typeof body.title === 'string' && body.title.trim()) task.title = body.title.trim();
      saveData(data);
      return sendJson(res, 200, { ok: true, task });
    }

    if (pathname.startsWith('/api/tasks/') && method === 'DELETE') {
      const id = pathname.slice('/api/tasks/'.length);
      const data = getData();
      const idx = data.tasks.findIndex((t) => t.id === id);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Tarefa não encontrada.' });
      data.tasks.splice(idx, 1);
      saveData(data);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/notes' && method === 'POST') {
      const body = await readRequestBody(req);
      const result = await executeTool('save_note', body);
      return sendJson(res, result.ok ? 201 : 400, result);
    }

    if (pathname.startsWith('/api/notes/') && method === 'DELETE') {
      const id = pathname.slice('/api/notes/'.length);
      const data = getData();
      const idx = data.notes.findIndex((n) => n.id === id);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Nota não encontrada.' });
      data.notes.splice(idx, 1);
      saveData(data);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/debug/event' && method === 'POST') {
      const body = await readRequestBody(req);
      const entry = recordDebugTrace(body.source || 'client', body.event || 'log', body.detail || {});
      return sendJson(res, 200, { ok: true, entry });
    }

    if (pathname === '/api/debug/trace' && method === 'GET') {
      const limit = Math.max(10, Math.min(300, Number(urlObj.searchParams.get('limit') || 80)));
      return sendJson(res, 200, { ok: true, count: liveDebugEvents.length, events: liveDebugEvents.slice(-limit) });
    }

    if (pathname === '/api/tool' && method === 'POST') {
      const body = await readRequestBody(req);
      const t0 = Date.now();
      recordDebugTrace('server', 'tool_start', { name: body.name, action: body.args?.action || '' });
      const result = await executeTool(body.name, body.args || {});
      recordDebugTrace('server', 'tool_done', {
        name: body.name,
        action: body.args?.action || '',
        ms: Date.now() - t0,
        ok: result?.ok !== false,
        error: result?.ok === false ? String(result?.error || '').slice(0, 120) : undefined
      });
      return sendJson(res, 200, result);
    }

    if (method === 'GET') {
      return serveStatic(req, res, pathname);
    }

    sendJson(res, 404, { ok: false, error: 'Rota não encontrada.' });
  } catch (err) {
    const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    sendJson(res, status, { ok: false, error: err?.message || 'Erro interno.' });
  }
});

process.on('uncaughtException', (err) => {
  recordDebugTrace('server', 'uncaught_exception', { message: String(err?.message || err).slice(0, 200) });
  console.error('[Aura] Erro não tratado capturado (servidor mantido ativo):', err?.message || err);
});
process.on('unhandledRejection', (reason) => {
  recordDebugTrace('server', 'unhandled_rejection', { message: String(reason?.message || reason).slice(0, 200) });
  console.error('[Aura] Promise rejeitada capturada:', reason);
});

function shutdownAllWorkers() {
  try { mobileBridge.stop().catch(() => {}); } catch {}
  try { screenTimeline.stop(); } catch {}
  try { mcpHub.shutdown(); } catch {}
  try { localOcr.shutdown(); } catch {}
  try { localTts.shutdown(); } catch {}
  try { localStt.shutdown(); } catch {}
  try { autonomyEngine.shutdown(); } catch {}
  try { antigravity.shutdown(); } catch {}
  try { psWorker.shutdown(); } catch {}
  try { windowsMcp.shutdown(); } catch {}
  try { speakerId.shutdown(); } catch {}
}

process.on('SIGINT', () => {
  shutdownAllWorkers();
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdownAllWorkers();
  process.exit(0);
});

server.listen(PORT, HOST, () => {
  console.log(`[Aura] Assistente de Voz + Antigravity rodando em http://${HOST}:${PORT}`);
  startProactiveMonitor();
  autonomyEngine.start();
  if (getConfig().screenTimelineEnabled === true) {
    screenTimeline.start();
  }
  pluginLoader.reload().catch(() => {});
  mcpHub.reload().catch(() => {});
  // Pre-warm neural Speaker ID ONNX worker, Windows-MCP & installed apps cache at boot!
  setTimeout(() => {
    getInstalledApps().catch(() => {});
  }, 2500).unref();
  if (speakerId.getState().profiles?.length > 0) {
    speakerId.ensureStarted().catch(() => {});
  }
  if (windowsMcp.isInstalled()) {
    windowsMcp.ensureStarted().catch(() => {});
  }
  if (getConfig().mobileRemoteEnabled) {
    mobileBridge.start().catch(() => {});
  }
  // Self-healing Watchdog: checks psWorker health every 90s and revives silently if stalled
  setInterval(async () => {
    try {
      const ping = await psWorker.run('ping', {}, 4000);
      if (!ping?.ok) {
        recordDebugTrace('watchdog', 'ps_worker_revive', { error: ping?.error || 'no_pong' });
        psWorker.shutdown();
        psWorker.warmUp();
      }
    } catch {}
  }, 90000).unref();
});

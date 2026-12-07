import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PARAKEET_SCRIPT = path.join(__dirname, 'parakeet_stt_worker.py');
const WHISPER_SCRIPT = path.join(__dirname, 'whisper_stt_worker.py');
const MCP_VENV_PYTHON = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
const ALT_VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');

const DEFAULT_IDLE_UNLOAD_MS = 5 * 60 * 1000; // 5 min idle auto-unload (matching Handy -> 0 MB RAM idle!)

function findParakeetModelDir() {
  const candidates = [
    process.env.TATTOO_PARAKEET_DIR || '',
    path.join(__dirname, 'models', 'parakeet-tdt-0.6b-v3-int8'),
    path.join(os.homedir(), 'Desktop', 'Handy', 'Data', 'models', 'parakeet-tdt-0.6b-v3-int8'),
    path.join(os.homedir(), 'AppData', 'Roaming', 'com.pais.handy', 'models', 'parakeet-tdt-0.6b-v3-int8')
  ].filter(Boolean);
  const required = ['nemo128.onnx', 'encoder-model.int8.onnx', 'decoder_joint-model.int8.onnx', 'vocab.txt'];
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && required.every((f) => fs.existsSync(path.join(dir, f)))) {
        return dir;
      }
    } catch {}
  }
  return '';
}

/**
 * Persistent Local Offline STT Manager for Tattoo (Hands-Free Dictation + Offline Mode).
 * Automatically prefers NVIDIA Parakeet TDT 0.6B v3 INT8 ONNX (~105-240ms PT-BR, reusing Handy's local model)
 * and falls back gracefully to faster-whisper int8 CPU if Parakeet is unavailable.
 * Auto-unloads after 5 minutes of inactivity to keep idle RAM at 0 MB.
 */
export function createLocalSttManager({
  model = 'auto',
  language = 'pt',
  idleUnloadMs = DEFAULT_IDLE_UNLOAD_MS,
  onLog = null
} = {}) {
  let proc = null;
  let ready = false;
  let startPromise = null;
  let nextId = 1;
  let stdoutBuf = '';
  let stderrTail = '';
  let lastError = '';
  let activeEngine = 'none';
  let activeModel = model;
  let idleTimer = null;
  const pending = new Map();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('local_stt', event, detail);
      } catch {}
    }
  }

  function resolvePython() {
    if (fs.existsSync(MCP_VENV_PYTHON)) return MCP_VENV_PYTHON;
    if (fs.existsSync(ALT_VENV_PYTHON)) return ALT_VENV_PYTHON;
    return null;
  }

  function resolveBackend() {
    const parakeetDir = findParakeetModelDir();
    if (model !== 'whisper' && parakeetDir && fs.existsSync(PARAKEET_SCRIPT)) {
      return {
        engine: 'parakeet-tdt-0.6b-v3',
        script: PARAKEET_SCRIPT,
        args: [PARAKEET_SCRIPT, parakeetDir],
        modelDir: parakeetDir
      };
    }
    if (fs.existsSync(WHISPER_SCRIPT)) {
      return {
        engine: 'faster-whisper',
        script: WHISPER_SCRIPT,
        args: [WHISPER_SCRIPT, model === 'auto' ? 'base' : model, language],
        modelDir: ''
      };
    }
    return null;
  }

  function isInstalled() {
    return Boolean(resolvePython() && resolveBackend());
  }

  function armIdleUnload() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!idleUnloadMs || idleUnloadMs <= 0) return;
    idleTimer = setTimeout(() => {
      if (proc && !proc.killed && pending.size === 0) {
        log('idle_unload', { engine: activeEngine, idleMs: idleUnloadMs });
        shutdown();
      }
    }, idleUnloadMs);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function rejectAll(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  }

  async function ensureStarted() {
    if (ready && proc && !proc.killed) {
      armIdleUnload();
      return { ok: true, engine: activeEngine, model: activeModel };
    }
    if (startPromise) return startPromise;

    startPromise = new Promise((resolve) => {
      const py = resolvePython();
      const backend = resolveBackend();
      if (!py || !backend) {
        lastError = 'Ambiente .venv-mcp ou worker STT local não encontrado.';
        resolve({ ok: false, error: lastError });
        return;
      }

      const cleanEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

      stdoutBuf = '';
      stderrTail = '';
      lastError = '';
      let settled = false;

      const bootTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          lastError = `Timeout ao carregar ${backend.engine}.${stderrTail ? ` ${stderrTail.slice(-180)}` : ''}`;
          shutdown();
          resolve({ ok: false, error: lastError });
        }
      }, 90000);

      proc = spawn(py, backend.args, {
        cwd: __dirname,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: cleanEnv
      });

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk;
        while (stdoutBuf.includes('\n')) {
          const idx = stdoutBuf.indexOf('\n');
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          if (!line.startsWith('{')) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (!settled && Object.prototype.hasOwnProperty.call(msg, 'ready')) {
            clearTimeout(bootTimer);
            settled = true;
            if (msg.ready) {
              ready = true;
              activeEngine = msg.engine || backend.engine;
              activeModel = msg.model || backend.engine;
              armIdleUnload();
              log('ready', { engine: activeEngine, model: activeModel, loadMs: msg.loadMs });
              resolve({ ok: true, engine: activeEngine, model: activeModel, loadMs: msg.loadMs });
            } else {
              lastError = msg.error || `Falha ao iniciar ${backend.engine}.`;
              shutdown();
              resolve({ ok: false, error: lastError });
            }
            continue;
          }
          if (msg.id !== undefined && pending.has(msg.id)) {
            const entry = pending.get(msg.id);
            pending.delete(msg.id);
            clearTimeout(entry.timer);
            armIdleUnload();
            entry.resolve(msg);
          }
        }
      });

      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-800);
      });

      proc.on('error', (err) => {
        lastError = err?.message || String(err);
        ready = false;
        rejectAll(lastError);
        if (!settled) {
          clearTimeout(bootTimer);
          settled = true;
          resolve({ ok: false, error: lastError });
        }
      });

      proc.on('exit', () => {
        ready = false;
        activeEngine = 'none';
        rejectAll('Worker STT encerrado.');
        if (!settled) {
          clearTimeout(bootTimer);
          settled = true;
          resolve({ ok: false, error: lastError || 'Worker STT encerrou inesperadamente.' });
        }
      });
    });

    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  async function transcribe(pcm_b64, { language: lang = language } = {}) {
    const clean = String(pcm_b64 || '').trim();
    if (!clean) return { ok: false, error: 'Áudio vazio.' };
    const boot = await ensureStarted();
    if (!boot.ok) return { ok: false, error: boot.error };

    return new Promise((resolve) => {
      if (!proc?.stdin || proc.stdin.destroyed) {
        resolve({ ok: false, error: 'STT local parado.' });
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: 'Timeout na transcrição local.' });
      }, 25000);
      pending.set(id, { resolve, reject: (err) => resolve({ ok: false, error: err?.message || String(err) }), timer });
      try {
        proc.stdin.write(JSON.stringify({ id, op: 'transcribe', pcm_b64: clean, language: lang }) + '\n', 'utf8');
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  function getStatus() {
    const backend = resolveBackend();
    return {
      ok: true,
      installed: isInstalled(),
      ready: Boolean(ready && proc && !proc.killed),
      engine: ready ? activeEngine : backend?.engine || 'none',
      parakeetAvailable: Boolean(findParakeetModelDir()),
      model: ready ? activeModel : backend?.engine || model,
      language,
      idleUnloadSec: Math.round(idleUnloadMs / 1000),
      lastError: lastError || null
    };
  }

  function shutdown() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    ready = false;
    activeEngine = 'none';
    rejectAll('STT local desligado.');
    if (proc) {
      try {
        proc.kill();
      } catch {}
      proc = null;
    }
  }

  return {
    isInstalled,
    ensureStarted,
    transcribe,
    getStatus,
    shutdown
  };
}

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKER_SCRIPT = path.join(__dirname, 'edge_tts_worker.py');
const MCP_VENV_PYTHON = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
const ALT_VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');

/**
 * Studio-Quality Neural PT-BR TTS Manager (Microsoft Edge Neural Voices: pt-BR-AntonioNeural / FranciscaNeural).
 * Zero API key, zero 429 quota, zero ML model RAM, auto-unloads after 5 min idle.
 */
export function createEdgeTtsManager({
  defaultVoice = 'pt-BR-AntonioNeural',
  defaultRate = '+6%',
  idleUnloadMs = 5 * 60 * 1000,
  onLog = null
} = {}) {
  let proc = null;
  let ready = false;
  let startPromise = null;
  let nextId = 1;
  let stdoutBuf = '';
  let stderrTail = '';
  let lastError = '';
  let idleTimer = null;
  const pending = new Map();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('edge_tts', event, detail);
      } catch {}
    }
  }

  function armIdleUnload() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!idleUnloadMs || idleUnloadMs <= 0) return;
    idleTimer = setTimeout(() => {
      if (proc && !proc.killed) {
        if (pending.size === 0) {
          log('idle_unload', { idleMs: idleUnloadMs });
          shutdown();
        } else {
          armIdleUnload();
        }
      }
    }, idleUnloadMs);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function resolvePython() {
    if (fs.existsSync(MCP_VENV_PYTHON)) return MCP_VENV_PYTHON;
    if (fs.existsSync(ALT_VENV_PYTHON)) return ALT_VENV_PYTHON;
    return null;
  }

  function isInstalled() {
    return Boolean(resolvePython() && fs.existsSync(WORKER_SCRIPT));
  }

  function rejectAll(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  }

  async function ensureStarted() {
    if (ready && proc && !proc.killed) return { ok: true };
    if (startPromise) return startPromise;

    startPromise = new Promise((resolve) => {
      const py = resolvePython();
      if (!py || !fs.existsSync(WORKER_SCRIPT)) {
        lastError = 'Ambiente Python .venv-mcp ou edge_tts_worker.py não encontrado.';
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
          lastError = `Timeout ao inicializar Edge Neural TTS.${stderrTail ? ` ${stderrTail.slice(-160)}` : ''}`;
          shutdown();
          resolve({ ok: false, error: lastError });
        }
      }, 15000);

      proc = spawn(py, [WORKER_SCRIPT], {
        cwd: __dirname,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: cleanEnv
      });

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk;
        while (true) {
          const nl = stdoutBuf.indexOf('\n');
          if (nl === -1) break;
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (!line.startsWith('{')) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.ready && !settled) {
            settled = true;
            clearTimeout(bootTimer);
            ready = true;
            armIdleUnload();
            log('ready', { voice: msg.defaultVoice });
            resolve({ ok: true });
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
        stderrTail = (stderrTail + chunk).slice(-1200);
      });

      proc.on('error', (err) => {
        lastError = err?.message || String(err);
        ready = false;
        rejectAll(lastError);
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          resolve({ ok: false, error: lastError });
        }
      });

      proc.on('exit', (code) => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
        ready = false;
        proc = null;
        rejectAll(`Edge Neural TTS encerrou (code=${code}).`);
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          lastError = `Edge Neural TTS encerrou (code=${code}). ${stderrTail.slice(-160)}`.trim();
          resolve({ ok: false, error: lastError });
        }
      });
    });

    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  async function speak(text, { voice = defaultVoice, rate = defaultRate } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: 'Texto vazio.' };
    const boot = await ensureStarted();
    if (!boot.ok) return { ok: false, error: boot.error };
    armIdleUnload();

    return new Promise((resolve) => {
      if (!proc?.stdin || proc.stdin.destroyed) {
        resolve({ ok: false, error: 'Edge Neural TTS parado.' });
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        armIdleUnload();
        resolve({ ok: false, error: 'Timeout no Edge Neural TTS.' });
      }, 14000);
      pending.set(id, { resolve, reject: (err) => resolve({ ok: false, error: err?.message || String(err) }), timer });
      try {
        proc.stdin.write(JSON.stringify({ id, op: 'speak', text: clean, voice: voice || defaultVoice, rate: rate || defaultRate }) + '\n', 'utf8');
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  function getStatus() {
    return {
      ok: true,
      installed: isInstalled(),
      ready: Boolean(ready && proc && !proc.killed),
      defaultVoice,
      idleUnloadMs,
      lastError: lastError || null
    };
  }

  function shutdown() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    ready = false;
    rejectAll('Edge Neural TTS encerrado.');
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
    speak,
    getStatus,
    shutdown
  };
}

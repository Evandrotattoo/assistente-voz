import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKER_SCRIPT = path.join(__dirname, 'pocket_tts_worker.py');
const MCP_VENV_PYTHON = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
const ALT_VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');

/**
 * Local Offline Kyutai Pocket TTS Manager (PT-BR native, 24kHz CPU voice) for Tattoo.
 * Powers natural local PT-BR voice for Pyetro's Game Audio Translator (Alt+P),
 * proactive speech, and offline voice fallback without cloud API dependency.
 */
export function createLocalTtsManager({
  language = 'portuguese',
  defaultVoice = 'rafael',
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
  let sampleRate = 24000;
  let idleTimer = null;
  const pending = new Map();

  function armIdleUnload() {
    if (idleTimer) clearTimeout(idleTimer);
    if (!idleUnloadMs || idleUnloadMs <= 0) return;
    idleTimer = setTimeout(() => {
      if (proc && !proc.killed && pending.size === 0) {
        log('idle_unload', { idleMs: idleUnloadMs });
        shutdown();
      }
    }, idleUnloadMs);
    if (typeof idleTimer.unref === 'function') idleTimer.unref();
  }

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('pocket_tts', event, detail);
      } catch {}
    }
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
    if (ready && proc && !proc.killed) return { ok: true, sampleRate };
    if (startPromise) return startPromise;

    startPromise = new Promise((resolve) => {
      const py = resolvePython();
      if (!py || !fs.existsSync(WORKER_SCRIPT)) {
        lastError = 'Ambiente Python .venv-mcp ou pocket_tts_worker.py não encontrado.';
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
          lastError = `Timeout ao carregar Pocket TTS.${stderrTail ? ` ${stderrTail.slice(-180)}` : ''}`;
          shutdown();
          resolve({ ok: false, error: lastError });
        }
      }, 90000);

      proc = spawn(py, [WORKER_SCRIPT, language, defaultVoice], {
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
            sampleRate = Number(msg.sampleRate || 24000);
            log('ready', { loadMs: msg.loadMs, language: msg.language, voice: msg.defaultVoice, sampleRate });
            resolve({ ok: true, loadMs: msg.loadMs, sampleRate });
            continue;
          }
          if (msg.ok === false && msg.id === undefined && !settled) {
            settled = true;
            clearTimeout(bootTimer);
            lastError = msg.error || 'Erro ao carregar Pocket TTS.';
            resolve({ ok: false, error: lastError });
            continue;
          }
          if (msg.id !== undefined && pending.has(msg.id)) {
            const entry = pending.get(msg.id);
            pending.delete(msg.id);
            clearTimeout(entry.timer);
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
        ready = false;
        proc = null;
        rejectAll(`Pocket TTS encerrou (code=${code}).`);
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          lastError = `Pocket TTS encerrou (code=${code}). ${stderrTail.slice(-180)}`.trim();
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

  async function speak(text, { voice = defaultVoice, format = 'pcm24k' } = {}) {
    const clean = String(text || '').trim();
    if (!clean) return { ok: false, error: 'Informe um texto para sintetizar.' };
    const boot = await ensureStarted();
    if (!boot.ok) return { ok: false, error: boot.error };
    armIdleUnload();

    return new Promise((resolve) => {
      if (!proc?.stdin || proc.stdin.destroyed) {
        resolve({ ok: false, error: 'Pocket TTS parado.' });
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: 'Timeout na síntese Pocket TTS.' });
      }, 25000);
      pending.set(id, { resolve, reject: (err) => resolve({ ok: false, error: err?.message || String(err) }), timer });
      try {
        proc.stdin.write(JSON.stringify({ id, op: 'speak', text: clean, voice, format }) + '\n', 'utf8');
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
      language,
      defaultVoice,
      sampleRate,
      lastError: lastError || null
    };
  }

  function shutdown() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    ready = false;
    rejectAll('Pocket TTS encerrado.');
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

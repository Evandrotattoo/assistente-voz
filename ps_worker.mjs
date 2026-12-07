import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_PS1 = path.join(__dirname, 'ps_worker.ps1');

export function createPsWorker() {
  let proc = null;
  let readyPromise = null;
  const pending = new Map();
  let shuttingDown = false;

  function failAll(reason) {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: reason });
    }
    pending.clear();
  }

  function ensureStarted() {
    if (shuttingDown) return Promise.resolve(false);
    if (proc && !proc.killed && readyPromise) return readyPromise;

    readyPromise = new Promise((resolveReady) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolveReady(val);
        }
      };

      const cleanEnv = { ...process.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

      proc = spawn(
        'powershell.exe',
        ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WORKER_PS1],
        {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
          env: cleanEnv
        }
      );

      const bootTimeout = setTimeout(() => done(false), 10000);

      const rl = readline.createInterface({ input: proc.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('{')) return;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          clearTimeout(bootTimeout);
          done(true);
          return;
        }
        if (msg.id && pending.has(msg.id)) {
          const entry = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(entry.timer);
          entry.resolve(msg);
        }
      });

      proc.on('error', () => {
        clearTimeout(bootTimeout);
        proc = null;
        readyPromise = null;
        failAll('Worker PowerShell indisponível.');
        done(false);
      });

      proc.on('exit', () => {
        clearTimeout(bootTimeout);
        proc = null;
        readyPromise = null;
        failAll('Worker PowerShell encerrado.');
        done(false);
      });
    });

    return readyPromise;
  }

  async function run(op, payload = {}, timeoutMs = 8000) {
    const ok = await ensureStarted();
    if (!ok || !proc || proc.killed) {
      return { ok: false, error: 'Worker PowerShell não respondeu.' };
    }

    const id = crypto.randomUUID().slice(0, 10);
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: 'Tempo esgotado no worker Windows.' });
      }, timeoutMs);

      pending.set(id, { resolve, timer });
      try {
        proc.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n', 'utf8');
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, error: 'Falha ao enviar comando ao worker Windows.' });
      }
    });
  }

  function warmUp() {
    ensureStarted().catch(() => {});
  }

  function shutdown() {
    shuttingDown = true;
    if (proc && !proc.killed) {
      try {
        proc.stdin.write(JSON.stringify({ id: 'bye', op: 'shutdown' }) + '\n', 'utf8');
      } catch {}
      setTimeout(() => {
        try {
          if (proc && !proc.killed) proc.kill();
        } catch {}
      }, 150);
    }
  }

  return { run, warmUp, shutdown };
}

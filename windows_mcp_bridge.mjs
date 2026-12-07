import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Pure Node.js JSON-RPC 2.0 stdio MCP client for CursorTouch/Windows-MCP.
 * Gives Tattoo's Smart Brain real Windows 10/11 UI Automation (accessibility tree + DOM)
 * instead of blind screenshot coordinate guessing.
 */
export function createWindowsMcpBridge({ onLog = null } = {}) {
  let proc = null;
  let ready = false;
  let startPromise = null;
  let cachedTools = [];
  let lastError = '';
  let nextId = 1;
  let stdoutBuf = '';
  let stderrTail = '';
  const pending = new Map();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('windows_mcp', event, detail);
      } catch {}
    }
  }

  function resolveLaunchCommand() {
    const home = process.env.USERPROFILE || os.homedir();
    const serveArgs = ['serve', '--transport', 'stdio', '--no-control', '--exclude-tools', 'Registry'];
    const candidates = [
      {
        cmd: path.join(__dirname, '.venv-mcp', 'Scripts', 'windows-mcp.exe'),
        args: serveArgs,
        label: '.venv-mcp/windows-mcp.exe'
      },
      {
        cmd: path.join(home, '.local', 'bin', 'windows-mcp.exe'),
        args: serveArgs,
        label: '~/.local/bin/windows-mcp.exe'
      },
      {
        cmd: path.join(__dirname, '.venv-mcp', 'Scripts', 'uvx.exe'),
        args: ['--offline', 'windows-mcp', ...serveArgs],
        fallbackArgs: ['windows-mcp', ...serveArgs],
        label: '.venv-mcp/uvx windows-mcp'
      }
    ];

    for (const c of candidates) {
      if (fs.existsSync(c.cmd)) {
        return c;
      }
    }
    return null;
  }

  function isInstalled() {
    return Boolean(resolveLaunchCommand());
  }

  function rejectAllPending(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  }

  function handleJsonMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  function processStdoutBuffer() {
    while (stdoutBuf.length > 0) {
      // Support Content-Length framing if present
      if (stdoutBuf.startsWith('Content-Length:')) {
        const headerEnd = stdoutBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const header = stdoutBuf.slice(0, headerEnd);
        const match = header.match(/Content-Length:\s*(\d+)/i);
        const len = match ? Number(match[1]) : 0;
        const bodyStart = headerEnd + 4;
        if (Buffer.byteLength(stdoutBuf.slice(bodyStart), 'utf8') < len) return;
        const bodyBuf = Buffer.from(stdoutBuf.slice(bodyStart), 'utf8');
        const jsonStr = bodyBuf.subarray(0, len).toString('utf8');
        stdoutBuf = bodyBuf.subarray(len).toString('utf8');
        try {
          handleJsonMessage(JSON.parse(jsonStr));
        } catch {}
        continue;
      }

      // Standard MCP stdio newline-delimited JSON-RPC
      const nl = stdoutBuf.indexOf('\n');
      if (nl === -1) return;
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line || !line.startsWith('{')) continue;
      try {
        handleJsonMessage(JSON.parse(line));
      } catch {}
    }
  }

  function sendNotification(method, params = {}) {
    if (!proc || !proc.stdin || proc.stdin.destroyed) return;
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    proc.stdin.write(payload, 'utf8');
  }

  function sendRequest(method, params = {}, timeoutMs = 25000) {
    return new Promise((resolve, reject) => {
      if (!proc || !proc.stdin || proc.stdin.destroyed) {
        reject(new Error('Windows-MCP não está em execução.'));
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout (${Math.round(timeoutMs / 1000)}s) em Windows-MCP.${method}`));
      }, timeoutMs);

      pending.set(id, { resolve, reject, timer });
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      try {
        proc.stdin.write(payload, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  async function ensureStarted() {
    if (ready && proc && !proc.killed) {
      return { ok: true, tools: cachedTools };
    }
    if (startPromise) return startPromise;

    startPromise = (async () => {
      const launch = resolveLaunchCommand();
      if (!launch) {
        lastError = 'Windows-MCP não está instalado neste PC.';
        return { ok: false, error: lastError };
      }

      const cleanEnv = {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        FASTMCP_LOG_LEVEL: 'ERROR',
        ANONYMIZED_TELEMETRY: 'false'
      };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

      stdoutBuf = '';
      stderrTail = '';
      lastError = '';

      const trySpawn = async (args) => {
        proc = spawn(launch.cmd, args, {
          cwd: __dirname,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: cleanEnv
        });

        proc.stdout.setEncoding('utf8');
        proc.stdout.on('data', (chunk) => {
          stdoutBuf += chunk;
          processStdoutBuffer();
        });

        proc.stderr.setEncoding('utf8');
        proc.stderr.on('data', (chunk) => {
          stderrTail = (stderrTail + chunk).slice(-1200);
        });

        proc.on('error', (err) => {
          lastError = err?.message || String(err);
          ready = false;
          rejectAllPending(`Windows-MCP erro: ${lastError}`);
        });

        proc.on('exit', (code, signal) => {
          ready = false;
          proc = null;
          rejectAllPending(`Windows-MCP encerrou (code=${code}, signal=${signal || ''}).`);
          log('exit', { code, signal, stderrTail: stderrTail.slice(-240) });
        });

        await sendRequest(
          'initialize',
          {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'tattoo-hybrid', version: '2.1.0' }
          },
          30000
        );
        sendNotification('notifications/initialized', {});

        const listed = await sendRequest('tools/list', {}, 15000);
        cachedTools = Array.isArray(listed?.tools) ? listed.tools : [];
        ready = true;
        log('started', { launcher: launch.label, toolCount: cachedTools.length, tools: cachedTools.map((t) => t.name) });
        return { ok: true, tools: cachedTools };
      };

      try {
        return await trySpawn(launch.args);
      } catch (err) {
        shutdown();
        if (launch.fallbackArgs) {
          try {
            return await trySpawn(launch.fallbackArgs);
          } catch (err2) {
            shutdown();
            lastError = `${err2?.message || err2}${stderrTail ? ` | ${stderrTail.slice(-220)}` : ''}`;
            log('start_failed', { error: lastError });
            return { ok: false, error: lastError };
          }
        }
        lastError = `${err?.message || err}${stderrTail ? ` | ${stderrTail.slice(-220)}` : ''}`;
        log('start_failed', { error: lastError });
        return { ok: false, error: lastError };
      }
    })();

    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  function extractToolResultText(result) {
    if (!result) return '';
    if (typeof result === 'string') return result;
    if (Array.isArray(result.content)) {
      const texts = [];
      for (const item of result.content) {
        if (item?.type === 'text' && item.text) {
          texts.push(item.text);
        } else if (item?.type === 'image') {
          texts.push('[imagem capturada pela UI Automation]');
        }
      }
      return texts.join('\n').trim();
    }
    try {
      return JSON.stringify(result);
    } catch {
      return String(result);
    }
  }

  async function callTool(name, args = {}, timeoutMs = 28000) {
    const boot = await ensureStarted();
    if (!boot.ok) {
      return { ok: false, error: boot.error || 'Windows-MCP indisponível.' };
    }
    const cleanArgs = args && typeof args === 'object' ? args : {};
    log('call_start', { name, argsPreview: JSON.stringify(cleanArgs).slice(0, 180) });
    try {
      const raw = await sendRequest('tools/call', { name, arguments: cleanArgs }, timeoutMs);
      const text = extractToolResultText(raw);
      const isError = Boolean(raw?.isError);
      log('call_done', { name, ok: !isError, textLen: text.length });
      return {
        ok: !isError,
        tool: name,
        text: text.slice(0, 8000),
        ...(isError ? { error: text.slice(0, 500) || `Erro em ${name}` } : {})
      };
    } catch (err) {
      const msg = err?.message || String(err);
      log('call_error', { name, error: msg });
      return { ok: false, tool: name, error: msg };
    }
  }

  function listCachedTools() {
    return cachedTools.slice();
  }

  function getStatus() {
    const launch = resolveLaunchCommand();
    return {
      ok: true,
      installed: Boolean(launch),
      launcher: launch?.label || null,
      running: Boolean(ready && proc && !proc.killed),
      toolCount: cachedTools.length,
      tools: cachedTools.map((t) => t.name),
      lastError: lastError || null
    };
  }

  function shutdown() {
    ready = false;
    rejectAllPending('Windows-MCP encerrado.');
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
    callTool,
    listCachedTools,
    getStatus,
    shutdown
  };
}

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * Universal External MCP Client Hub for Tattoo v3
 * (Inspired by OpenClaw & Ari-VoiceCommand).
 *
 * Reads `mcp_servers.json` in DATA_DIR and connects via pure Node JSON-RPC 2.0 stdio
 * to ANY external MCP server (Google Calendar, Gmail, Spotify, Notion, GitHub, Home Assistant, etc.),
 * dynamically exposing their tools to Tattoo's Brain Orchestrator as `mcp_<server>_<tool>`.
 */

const DEFAULT_MCP_CONFIG = {
  servers: [
    {
      name: 'filesystem_extra',
      enabled: false,
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\Tattoo\\Documents'],
      env: {},
      description: 'Exemplo: acesso MCP extra a pastas específicas'
    },
    {
      name: 'github',
      enabled: false,
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: '' },
      description: 'Exemplo: consultar repositórios, issues e PRs no GitHub'
    }
  ]
};

function sanitizeIdent(str) {
  return String(str || 'srv')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28) || 'srv';
}

function jsonSchemaToGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'OBJECT', properties: {} };
  const rawType = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') || 'string' : schema.type || 'object';
  const map = { object: 'OBJECT', string: 'STRING', number: 'NUMBER', integer: 'INTEGER', boolean: 'BOOLEAN', array: 'ARRAY' };
  const out = { type: map[String(rawType).toLowerCase()] || 'STRING' };
  if (schema.description) out.description = String(schema.description).slice(0, 220);
  if (out.type === 'OBJECT') {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties || {})) {
      out.properties[k] = jsonSchemaToGeminiSchema(v);
    }
    if (Array.isArray(schema.required) && schema.required.length) out.required = schema.required;
  } else if (out.type === 'ARRAY') {
    out.items = schema.items ? jsonSchemaToGeminiSchema(schema.items) : { type: 'STRING' };
  }
  return out;
}

class StdioMcpConnection {
  constructor(spec) {
    this.spec = spec;
    this.safeName = sanitizeIdent(spec.name);
    this.proc = null;
    this.ready = false;
    this.tools = [];
    this.lastError = null;
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutBuf = '';
  }

  rejectPending(reason) {
    for (const [id, p] of this.pending.entries()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  sendRaw(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) throw new Error('MCP stdin fechado.');
    this.proc.stdin.write(JSON.stringify(obj) + '\n', 'utf8');
  }

  request(method, params = {}, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout MCP (${this.spec.name}:${method})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async connect() {
    this.disconnect();
    const cleanEnv = { ...process.env, ...(this.spec.env || {}) };
    delete cleanEnv.ELECTRON_RUN_AS_NODE;
    delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

    try {
      this.proc = spawn(this.spec.command, Array.isArray(this.spec.args) ? this.spec.args : [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: process.platform === 'win32' && /^(npx|npm|uvx)$/i.test(String(this.spec.command || '')),
        env: cleanEnv
      });

      this.proc.stdout.setEncoding('utf8');
      this.proc.stdout.on('data', (chunk) => {
        this.stdoutBuf += chunk;
        while (true) {
          const nl = this.stdoutBuf.indexOf('\n');
          if (nl === -1) break;
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          if (!line.startsWith('{')) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.id !== undefined && this.pending.has(msg.id)) {
              const p = this.pending.get(msg.id);
              this.pending.delete(msg.id);
              clearTimeout(p.timer);
              if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
              else p.resolve(msg.result);
            }
          } catch {}
        }
      });

      this.proc.on('exit', () => {
        this.ready = false;
        this.rejectPending(`MCP ${this.spec.name} encerrado.`);
      });
      this.proc.on('error', (err) => {
        this.lastError = err?.message || String(err);
        this.ready = false;
        this.rejectPending(this.lastError);
      });

      await this.request(
        'initialize',
        {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'tattoo-v3-hub', version: '3.0.0' }
        },
        15000
      );
      this.sendRaw({ jsonrpc: '2.0', method: 'notifications/initialized' });
      const listed = await this.request('tools/list', {}, 12000);
      this.tools = Array.isArray(listed?.tools) ? listed.tools : [];
      this.ready = true;
      this.lastError = null;
      return { ok: true, toolsCount: this.tools.length };
    } catch (err) {
      this.lastError = err?.message || String(err);
      this.disconnect();
      return { ok: false, error: this.lastError };
    }
  }

  async callTool(rawToolName, args = {}) {
    if (!this.ready) {
      const boot = await this.connect();
      if (!boot.ok) return { ok: false, error: boot.error };
    }
    try {
      const res = await this.request('tools/call', { name: rawToolName, arguments: args || {} }, 25000);
      const texts = (res?.content || [])
        .filter((c) => c && c.type === 'text')
        .map((c) => c.text)
        .join('\n')
        .trim();
      return { ok: !res?.isError, text: texts || JSON.stringify(res).slice(0, 2000), raw: res };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  disconnect() {
    this.ready = false;
    this.rejectPending('Desconectado.');
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
  }
}

export function createMcpHub({ baseDir, onLog = null } = {}) {
  const configPath = path.join(baseDir || process.cwd(), 'mcp_servers.json');
  const connections = new Map();
  const toolIndex = new Map(); // namespacedToolName -> { serverName, rawToolName, declaration }

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('mcp_hub', event, detail);
      } catch {}
    }
  }

  function loadConfig() {
    try {
      if (!fs.existsSync(configPath)) {
        fs.mkdirSync(path.dirname(configPath), { recursive: true });
        fs.writeFileSync(configPath, JSON.stringify(DEFAULT_MCP_CONFIG, null, 2), 'utf8');
        return structuredClone(DEFAULT_MCP_CONFIG);
      }
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return { servers: Array.isArray(parsed?.servers) ? parsed.servers : [] };
    } catch {
      return structuredClone(DEFAULT_MCP_CONFIG);
    }
  }

  function saveConfig(cfg) {
    try {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8');
    } catch {}
  }

  function rebuildToolIndex() {
    toolIndex.clear();
    for (const [srvName, conn] of connections.entries()) {
      if (!conn.ready) continue;
      for (const t of conn.tools || []) {
        const nsName = `mcp_${sanitizeIdent(srvName)}_${sanitizeIdent(t.name)}`.slice(0, 62);
        toolIndex.set(nsName, {
          serverName: srvName,
          rawToolName: t.name,
          declaration: {
            name: nsName,
            description: `[MCP ${srvName}] ${String(t.description || t.name).slice(0, 220)}`,
            parameters: jsonSchemaToGeminiSchema(t.inputSchema)
          }
        });
      }
    }
  }

  async function reload() {
    shutdown();
    const cfg = loadConfig();
    for (const spec of cfg.servers || []) {
      if (!spec?.name || !spec?.command) continue;
      const conn = new StdioMcpConnection(spec);
      connections.set(spec.name, conn);
      if (spec.enabled) {
        await conn.connect();
      }
    }
    rebuildToolIndex();
    log('reloaded', { servers: connections.size, tools: toolIndex.size });
    return getState();
  }

  function upsertServer({ name, command, args = [], env = {}, description = '', enabled = false } = {}) {
    const cleanName = sanitizeIdent(name);
    const cleanCmd = String(command || '').trim();
    if (!cleanName || !cleanCmd) {
      return { ok: false, error: 'Informe nome e comando do servidor MCP (ex: npx, python, node).' };
    }
    const cfg = loadConfig();
    const parsedArgs = Array.isArray(args)
      ? args.map(String)
      : String(args || '').trim()
        ? String(args).trim().split(/\s+/)
        : [];
    const entry = {
      name: cleanName,
      enabled: Boolean(enabled),
      command: cleanCmd,
      args: parsedArgs,
      env: env && typeof env === 'object' ? env : {},
      description: String(description || '').slice(0, 180)
    };
    const idx = cfg.servers.findIndex((s) => sanitizeIdent(s.name) === cleanName);
    if (idx >= 0) cfg.servers[idx] = entry;
    else cfg.servers.push(entry);
    saveConfig(cfg);
    return { ok: true, server: entry, message: `Servidor MCP "${cleanName}" salvo em mcp_servers.json.` };
  }

  async function toggleServer(name, enabled) {
    const cfg = loadConfig();
    const srv = cfg.servers.find((s) => s.name === name || sanitizeIdent(s.name) === sanitizeIdent(name));
    if (!srv) return { ok: false, error: `Servidor MCP "${name}" não encontrado.` };
    srv.enabled = typeof enabled === 'boolean' ? enabled : !srv.enabled;
    saveConfig(cfg);
    await reload();
    return { ok: true, server: srv, state: getState(), message: `Servidor MCP "${srv.name}" ${srv.enabled ? 'ativado' : 'desativado'}.` };
  }

  async function removeServer(name) {
    const cfg = loadConfig();
    const idx = cfg.servers.findIndex((s) => s.name === name || sanitizeIdent(s.name) === sanitizeIdent(name));
    if (idx === -1) return { ok: false, error: `Servidor MCP "${name}" não encontrado.` };
    const [removed] = cfg.servers.splice(idx, 1);
    saveConfig(cfg);
    await reload();
    return { ok: true, removed, message: `Servidor MCP "${removed.name}" removido.` };
  }

  function hasTool(name) {
    return toolIndex.has(name);
  }

  function getToolDeclarations() {
    return [...toolIndex.values()].map((t) => t.declaration);
  }

  async function callTool(namespacedName, args = {}) {
    const entry = toolIndex.get(namespacedName);
    if (!entry) return { ok: false, error: `Ferramenta MCP "${namespacedName}" não encontrada.` };
    const conn = connections.get(entry.serverName);
    if (!conn) return { ok: false, error: `Servidor MCP "${entry.serverName}" desconectado.` };
    return await conn.callTool(entry.rawToolName, args);
  }

  function getState() {
    const cfg = loadConfig();
    return {
      ok: true,
      configPath,
      toolsCount: toolIndex.size,
      servers: (cfg.servers || []).map((s) => {
        const conn = connections.get(s.name);
        return {
          name: s.name,
          enabled: Boolean(s.enabled),
          connected: Boolean(conn?.ready),
          toolsCount: conn?.tools?.length || 0,
          command: s.command,
          args: s.args || [],
          description: s.description || '',
          lastError: conn?.lastError || null
        };
      })
    };
  }

  function shutdown() {
    for (const conn of connections.values()) {
      conn.disconnect();
    }
    connections.clear();
    toolIndex.clear();
  }

  return {
    reload,
    upsertServer,
    toggleServer,
    removeServer,
    hasTool,
    getToolDeclarations,
    callTool,
    getState,
    shutdown
  };
}

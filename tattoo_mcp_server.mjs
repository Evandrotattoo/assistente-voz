import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TATTOO_BASE_URL = (process.env.TATTOO_URL || 'http://127.0.0.1:3456').replace(/\/+$/, '');
const FEED_PATH = path.join(__dirname, 'ag_live_feed.json');
const DEFAULT_TIMEOUT_MS = 25000;

function writeJsonRpc(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  writeJsonRpc({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  writeJsonRpc({ jsonrpc: '2.0', id, error: err });
}

async function tattooFetch(endpoint, { method = 'GET', body = undefined, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const opts = {
      method,
      headers: { Accept: 'application/json' },
      signal: controller.signal
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`${TATTOO_BASE_URL}${endpoint}`, opts);
    const text = await res.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    return { ok: res.ok, status: res.status, data: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err?.name === 'AbortError'
        ? `Timeout (${timeoutMs}ms) ao conectar no Tattoo (${TATTOO_BASE_URL}${endpoint})`
        : `Falha ao conectar no Tattoo (${TATTOO_BASE_URL}${endpoint}): ${err?.message || err}`
    };
  } finally {
    clearTimeout(timer);
  }
}

function appendDirectFeedFallback({ text, type = 'direct', speak = true, conversationId = '' }) {
  try {
    let feed = { running: false, conversationId: '', lastUserInput: '', currentAction: '', updatedAt: '', events: [] };
    if (fs.existsSync(FEED_PATH)) {
      try {
        feed = JSON.parse(fs.readFileSync(FEED_PATH, 'utf8')) || feed;
      } catch {}
    }
    if (!Array.isArray(feed.events)) feed.events = [];
    const nowIso = new Date().toISOString();
    const ev = {
      id: `${Date.now()}-mcp`,
      ts: nowIso,
      type,
      speak: Boolean(speak),
      conversationId: conversationId || feed.conversationId || '',
      tool: 'tattoo_speak',
      text: String(text || '').trim()
    };
    feed.currentAction = ev.text;
    feed.updatedAt = nowIso;
    feed.events.push(ev);
    feed.events = feed.events.slice(-60);
    fs.writeFileSync(FEED_PATH, JSON.stringify(feed, null, 2), 'utf8');
    return { ok: true, via: 'feed_file_fallback', event: ev };
  } catch (err) {
    return { ok: false, error: `Falha ao gravar ag_live_feed.json: ${err?.message || err}` };
  }
}

const TOOLS = [
  {
    name: 'tattoo_diagnose',
    description: 'Verifica a saúde completa do assistente virtual Tattoo (servidor HTTP, voz ativa, worker PowerShell, ponte Antigravity SDK, hooks e MCP).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_speak',
    description: 'Envia uma mensagem direta do Antigravity para o Tattoo falar ao usuário usando a voz real do Tattoo e exibir no chat ao vivo.',
    inputSchema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'Mensagem curta e natural em português do Brasil para o Tattoo comunicar ao usuário.'
        },
        speak: {
          type: 'boolean',
          description: 'Se true (padrão), o Tattoo fala em voz alta; se false, apenas registra no chat/feed.'
        },
        type: {
          type: 'string',
          enum: ['direct', 'done', 'error', 'start', 'update'],
          description: 'Tipo de evento visual/prioridade (padrão: direct).'
        }
      },
      required: ['message'],
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_get_state',
    description: 'Obtém o estado completo do Tattoo: tarefas, anotações, memórias, lembretes, rotinas e histórico recente.',
    inputSchema: {
      type: 'object',
      properties: {
        includeHistory: {
          type: 'boolean',
          description: 'Se true, inclui também as mensagens recentes do histórico do Tattoo.'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_manage_tasks',
    description: 'Cria, lista, conclui ou exclui tarefas no assistente Tattoo.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'add', 'complete', 'delete'],
          description: 'Ação na lista de tarefas.'
        },
        title: { type: 'string', description: 'Título da nova tarefa (para action=add).' },
        priority: { type: 'string', enum: ['alta', 'normal', 'baixa'], description: 'Prioridade (para action=add).' },
        query: { type: 'string', description: 'ID ou trecho do título da tarefa (para complete/delete).' },
        filter: { type: 'string', enum: ['pending', 'done', 'all'], description: 'Filtro (para action=list).' }
      },
      required: ['action'],
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_manage_notes',
    description: 'Salva ou lista anotações no assistente Tattoo.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'save'], description: 'Ação desejada.' },
        title: { type: 'string', description: 'Título da anotação (para action=save).' },
        content: { type: 'string', description: 'Conteúdo da anotação (para action=save).' }
      },
      required: ['action'],
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_manage_memory',
    description: 'Salva uma memória persistente ou cria um lembrete no módulo de autonomia do Tattoo.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['memory', 'reminder'], description: 'Se é uma memória permanente ou um lembrete.' },
        text: { type: 'string', description: 'Conteúdo da memória ou texto do lembrete.' },
        category: { type: 'string', description: 'Categoria opcional da memória (ex: preferencia, projeto, rotina).' },
        dueAt: { type: 'string', description: 'Data/hora ISO opcional para lembrete (ou delayMinutes).' },
        delayMinutes: { type: 'number', description: 'Minutos a partir de agora para disparar o lembrete.' }
      },
      required: ['kind', 'text'],
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_run_tool',
    description: 'Executa qualquer ferramenta interna do Tattoo via POST /api/tool (ex: app_control, pc_system, window_control, media_control, open_website, translate_and_vision, obs_control).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome exato da ferramenta no Tattoo (ex: pc_system, app_control, media_control).' },
        args: { type: 'object', description: 'Objeto de argumentos para a ferramenta.' }
      },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'tattoo_live_feed',
    description: 'Lê o feed sincronizado de eventos ao vivo entre o Antigravity e o Tattoo.',
    inputSchema: {
      type: 'object',
      properties: {
        since: { type: 'string', description: 'ID opcional do último evento lido.' }
      },
      additionalProperties: false
    }
  }
];

async function executeMcpTool(name, args = {}) {
  switch (name) {
    case 'tattoo_diagnose': {
      const [health, diag, agStatus] = await Promise.all([
        tattooFetch('/api/health', { timeoutMs: 5000 }),
        tattooFetch('/api/diagnose', { timeoutMs: 12000 }),
        tattooFetch('/api/antigravity/status', { timeoutMs: 12000 })
      ]);
      return {
        ok: health.ok && diag.ok,
        baseUrl: TATTOO_BASE_URL,
        health: health.ok ? health.data : { error: health.error, status: health.status },
        diagnose: diag.ok ? diag.data : { error: diag.error, status: diag.status },
        antigravityStatus: agStatus.ok ? agStatus.data : { error: agStatus.error, status: agStatus.status }
      };
    }

    case 'tattoo_speak': {
      const message = String(args.message || '').trim();
      if (!message) return { ok: false, error: 'O campo message é obrigatório.' };
      const type = args.type || 'direct';
      const speak = args.speak !== false;

      const res = await tattooFetch('/api/antigravity/notify', {
        method: 'POST',
        body: { text: message, type, speak },
        timeoutMs: 6000
      });
      if (res.ok && res.data?.ok) {
        return { ok: true, via: 'http_api', ...res.data };
      }
      // Fallback if running Tattoo server has not been restarted yet
      return appendDirectFeedFallback({ text: message, type: type === 'direct' ? 'done' : type, speak });
    }

    case 'tattoo_get_state': {
      const calls = [
        tattooFetch('/api/state', { timeoutMs: 8000 }),
        tattooFetch('/api/autonomy/state', { timeoutMs: 8000 })
      ];
      if (args.includeHistory) {
        calls.push(tattooFetch('/api/history', { timeoutMs: 8000 }));
      }
      const [state, autonomy, history] = await Promise.all(calls);
      return {
        ok: state.ok || autonomy.ok,
        state: state.ok ? state.data : { error: state.error },
        autonomy: autonomy.ok ? autonomy.data : { error: autonomy.error },
        ...(args.includeHistory ? { history: history?.ok ? history.data : { error: history?.error } } : {})
      };
    }

    case 'tattoo_manage_tasks': {
      const action = args.action;
      if (action === 'list') {
        const res = await tattooFetch('/api/tool', {
          method: 'POST',
          body: { name: 'list_tasks', args: { filter: args.filter || 'pending' } }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      if (action === 'add') {
        const res = await tattooFetch('/api/tool', {
          method: 'POST',
          body: { name: 'add_task', args: { title: args.title || '', priority: args.priority || 'normal' } }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      if (action === 'complete') {
        const res = await tattooFetch('/api/tool', {
          method: 'POST',
          body: { name: 'complete_task', args: { query: args.query || '' } }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      if (action === 'delete') {
        const res = await tattooFetch('/api/tool', {
          method: 'POST',
          body: { name: 'delete_task', args: { query: args.query || '' } }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      return { ok: false, error: `Ação de tarefa inválida: ${action}` };
    }

    case 'tattoo_manage_notes': {
      const toolName = args.action === 'save' ? 'save_note' : 'list_notes';
      const toolArgs = args.action === 'save' ? { title: args.title || 'Anotação', content: args.content || '' } : {};
      const res = await tattooFetch('/api/tool', {
        method: 'POST',
        body: { name: toolName, args: toolArgs }
      });
      return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
    }

    case 'tattoo_manage_memory': {
      if (args.kind === 'memory') {
        const res = await tattooFetch('/api/autonomy/memory', {
          method: 'POST',
          body: { text: args.text, category: args.category || 'geral' }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      if (args.kind === 'reminder') {
        const dueAt = args.dueAt || (
          typeof args.delayMinutes === 'number'
            ? new Date(Date.now() + Math.max(1, args.delayMinutes) * 60000).toISOString()
            : undefined
        );
        const res = await tattooFetch('/api/autonomy/reminder', {
          method: 'POST',
          body: { message: args.text, text: args.text, dueAt, delayMinutes: args.delayMinutes }
        });
        return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
      }
      return { ok: false, error: `Tipo inválido: ${args.kind}` };
    }

    case 'tattoo_run_tool': {
      const toolName = String(args.name || '').trim();
      if (!toolName) return { ok: false, error: 'Informe o nome da ferramenta do Tattoo.' };
      if (toolName === 'ask_antigravity') {
        return { ok: false, error: 'Evite recursão chamando ask_antigravity de dentro do próprio Antigravity.' };
      }
      const res = await tattooFetch('/api/tool', {
        method: 'POST',
        body: { name: toolName, args: args.args || {} },
        timeoutMs: 30000
      });
      return res.ok ? res.data : { ok: false, error: res.error || res.data?.error };
    }

    case 'tattoo_live_feed': {
      const q = args.since ? `?since=${encodeURIComponent(args.since)}` : '';
      const res = await tattooFetch(`/api/antigravity/live-feed${q}`, { timeoutMs: 6000 });
      if (res.ok) return res.data;
      // Fallback to local file if server offline
      try {
        if (fs.existsSync(FEED_PATH)) {
          return { ok: true, via: 'local_file', ...JSON.parse(fs.readFileSync(FEED_PATH, 'utf8')) };
        }
      } catch {}
      return { ok: false, error: res.error };
    }

    default:
      return { ok: false, error: `Ferramenta MCP desconhecida: ${name}` };
  }
}

async function handleRequest(msg) {
  const { id, method, params } = msg;

  // Notifications have no id and must not receive a response
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      const clientVersion = params?.protocolVersion || '2024-11-05';
      return sendResult(id, {
        protocolVersion: clientVersion,
        capabilities: {
          tools: { listChanged: false }
        },
        serverInfo: {
          name: 'tattoo-assistant',
          version: '1.0.0'
        }
      });
    }

    if (method === 'ping') {
      return sendResult(id, {});
    }

    if (method === 'tools/list') {
      return sendResult(id, { tools: TOOLS });
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      const result = await executeMcpTool(toolName, toolArgs);
      return sendResult(id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(result, null, 2)
          }
        ],
        isError: result?.ok === false
      });
    }

    return sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    return sendError(id, -32603, err?.message || 'Internal error');
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  handleRequest(parsed).catch((err) => {
    console.error('[tattoo-mcp] Unhandled error:', err);
  });
});

process.on('uncaughtException', (err) => {
  console.error('[tattoo-mcp] uncaughtException:', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[tattoo-mcp] unhandledRejection:', err);
});

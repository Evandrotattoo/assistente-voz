import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FEED_PATH = path.join(__dirname, 'ag_live_feed.json');

function readStdinSync() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function loadFeed() {
  try {
    if (!fs.existsSync(FEED_PATH)) {
      return { running: false, conversationId: '', lastUserInput: '', currentAction: '', updatedAt: '', events: [] };
    }
    const parsed = JSON.parse(fs.readFileSync(FEED_PATH, 'utf8'));
    if (!Array.isArray(parsed.events)) parsed.events = [];
    return parsed;
  } catch {
    return { running: false, conversationId: '', lastUserInput: '', currentAction: '', updatedAt: '', events: [] };
  }
}

function saveFeed(feed) {
  try {
    feed.events = (feed.events || []).slice(-60);
    fs.writeFileSync(FEED_PATH, JSON.stringify(feed, null, 2), 'utf8');
  } catch {
    // never block Antigravity
  }
}

function basenameSafe(p) {
  if (!p) return '';
  const str = String(p).trim();
  const parts = str.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || str;
}

function describeToolPtBr(toolCall, err) {
  const rawName = String(toolCall?.name || '').toLowerCase();
  const args = toolCall?.args || {};
  const mcpToolName = rawName === 'call_mcp_tool'
    ? String(args.ToolName || args.toolName || '').toLowerCase()
    : '';
  const name = mcpToolName || rawName;
  const mcpArgs = rawName === 'call_mcp_tool' && args.Arguments && typeof args.Arguments === 'object'
    ? args.Arguments
    : args;
  const file = basenameSafe(args.Path || args.path || args.FilePath || '');
  const summary = String(args.toolSummary || args.Description || '').trim();

  if (err) {
    return { kind: 'error', speak: true, urgent: true, text: `Deu um erro ao executar ${summary || name}: ${String(err).slice(0, 100)}` };
  }
  if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content') {
    return { kind: 'edit', speak: true, urgent: false, text: `Editou o arquivo ${file || 'do projeto'}` };
  }
  if (name === 'write_file' || name === 'write_to_file') {
    return { kind: 'write', speak: true, urgent: false, text: `Atualizou o arquivo ${file || 'no projeto'}` };
  }
  if (name === 'run_command') {
    return { kind: 'cmd', speak: false, urgent: false, text: summary ? `Executou: ${summary}` : 'Executou um comando no terminal' };
  }
  if (name === 'search_web') {
    return { kind: 'web', speak: false, urgent: false, text: `Pesquisou na web: ${String(args.query || '').slice(0, 60)}` };
  }
  if (name === 'update_focus' && args.focus) {
    return { kind: 'focus', speak: false, urgent: false, text: `Foco: ${String(args.focus).slice(0, 90)}` };
  }
  if (name === 'update_steps' && Array.isArray(args.steps)) {
    const active = args.steps.find((s) => s.status === 'in_progress');
    const doneCount = args.steps.filter((s) => s.status === 'done').length;
    if (active) {
      return { kind: 'step', speak: false, urgent: false, text: `Etapa (${doneCount}/${args.steps.length}): ${active.title}` };
    }
    return { kind: 'step', speak: false, urgent: false, text: `Progresso (${doneCount}/${args.steps.length} concluídas)` };
  }
  if (name === 'read_file' || name === 'view_file') {
    return { kind: 'read', speak: false, urgent: false, text: `Analisando ${file || 'arquivos do projeto'}` };
  }
  if (name === 'invoke_subagent') {
    return { kind: 'agent', speak: true, urgent: false, text: `Acionou um subagente (${args.Role || args.TypeName || 'auxiliar'})` };
  }
  if (name.includes('tattoo_speak')) {
    return { kind: 'tool', speak: false, urgent: false, text: 'Enviou recado direto ao Tattoo via MCP' };
  }
  if (name.includes('tattoo_diagnose')) {
    return { kind: 'tool', speak: false, urgent: false, text: 'Verificou diagnóstico do Tattoo via MCP' };
  }
  if (name.includes('tattoo_run_tool')) {
    return { kind: 'tool', speak: false, urgent: false, text: `Acionou ferramenta do Tattoo (${mcpArgs.name || 'ação'}) via MCP` };
  }
  if (name.includes('tattoo_manage_')) {
    return { kind: 'tool', speak: false, urgent: false, text: `Atualizou dados no Tattoo (${name.replace(/^.*tattoo_manage_/, '')})` };
  }
  if (name.includes('tattoo_')) {
    return { kind: 'tool', speak: false, urgent: false, text: `Consultou o Tattoo via MCP (${name})` };
  }
  return { kind: 'tool', speak: false, urgent: false, text: `Executou ferramenta ${name || 'interna'}` };
}

function extractLastAssistantSnippet(transcriptPath) {
  try {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return '';
    const stat = fs.statSync(transcriptPath);
    const readSize = Math.min(stat.size, 48 * 1024);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean).reverse();
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        const text =
          obj?.text ||
          obj?.content ||
          obj?.message?.content ||
          obj?.plannerResponse?.response ||
          obj?.assistantMessage ||
          '';
        if (typeof text === 'string' && text.trim().length > 10) {
          const clean = text
            .replace(/```[\s\S]*?```/g, '')
            .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/[#*_`>]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (clean.length > 10) return clean.slice(0, 260);
        }
      } catch {
        // skip partial/non-json line
      }
    }
  } catch {
    // ignore
  }
  return '';
}

const raw = readStdinSync();
let payload = {};
try {
  payload = raw ? JSON.parse(raw) : {};
} catch {
  payload = {};
}

const eventName = String(payload.hookEventName || '');
const nowIso = new Date().toISOString();
const feed = loadFeed();
const convId = String(payload.conversationId || feed.conversationId || '');
const userInput = String(payload.lastUserInput || '').trim();

const nowMs = Date.now();
const INTERMEDIATE_SPEAK_COOLDOWN_MS = 25000;

if (eventName === 'PreInvocation') {
  const isNewTurn = !feed.running || (userInput && userInput !== feed.lastUserInput);
  feed.running = true;
  feed.conversationId = convId;
  if (userInput) feed.lastUserInput = userInput.slice(0, 220);
  feed.updatedAt = nowIso;
  if (isNewTurn) {
    const desc = userInput
      ? `Comecei a trabalhar no pedido: "${userInput.slice(0, 110)}"`
      : 'Antigravity começou uma nova tarefa.';
    const shouldSpeakStart = !feed.lastSpokenMs || nowMs - Number(feed.lastSpokenMs) >= 8000;
    if (shouldSpeakStart) feed.lastSpokenMs = nowMs;
    feed.currentAction = desc;
    feed.events.push({
      id: `${nowMs}-start`,
      ts: nowIso,
      type: 'start',
      speak: shouldSpeakStart,
      conversationId: convId,
      text: desc
    });
  }
  saveFeed(feed);
  process.stdout.write('{}');
} else if (eventName === 'PostToolUse') {
  const info = describeToolPtBr(payload.toolCall, payload.error);
  const canSpeakNow =
    Boolean(info.speak) &&
    (Boolean(info.urgent) || !feed.lastSpokenMs || nowMs - Number(feed.lastSpokenMs) >= INTERMEDIATE_SPEAK_COOLDOWN_MS);
  if (canSpeakNow) {
    feed.lastSpokenMs = nowMs;
  }
  feed.running = true;
  feed.conversationId = convId;
  feed.currentAction = info.text;
  feed.updatedAt = nowIso;
  feed.events.push({
    id: `${nowMs}-${payload.stepIdx || 0}`,
    ts: nowIso,
    type: info.kind,
    speak: canSpeakNow,
    conversationId: convId,
    tool: payload.toolCall?.name || '',
    text: info.text
  });
  saveFeed(feed);
  process.stdout.write('{}');
} else if (eventName === 'Stop') {
  feed.running = false;
  feed.conversationId = convId;
  feed.updatedAt = nowIso;
  feed.lastSpokenMs = nowMs;
  const snippet = extractLastAssistantSnippet(payload.transcriptPath);
  const reason = String(payload.terminationReason || '');
  const text = payload.error
    ? `Antigravity parou com um aviso: ${String(payload.error).slice(0, 140)}`
    : reason === 'USER_CANCELED'
      ? 'A tarefa no Antigravity foi cancelada.'
      : snippet
        ? `Antigravity concluiu a tarefa: ${snippet}`
        : 'Antigravity terminou a tarefa atual aqui no aplicativo!';
  feed.currentAction = text;
  feed.events.push({
    id: `${nowMs}-stop`,
    ts: nowIso,
    type: 'done',
    speak: true,
    conversationId: convId,
    text
  });
  saveFeed(feed);
  process.stdout.write(JSON.stringify({ decision: 'allow' }));
} else {
  process.stdout.write('{}');
}

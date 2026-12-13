#!/usr/bin/env node
/**
 * Obsidian Vault — Standard MCP Server (JSON-RPC 2.0 over stdio)
 * Shared Second Brain on C:\Users\Tattoo\Documents\SegundoCerebro for Tattoo Assistant,
 * Mark-LVII, Antigravity, Claude Desktop, or any MCP client.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const VAULT_DIR = path.resolve(process.env.OBSIDIAN_VAULT_DIR || 'C:\\Users\\Tattoo\\Documents\\SegundoCerebro');
const OBSIDIAN_EXE_CANDIDATES = [
  process.env.OBSIDIAN_EXE,
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Obsidian\\Obsidian.exe',
  'C:\\Users\\Tattoo\\AppData\\Local\\Obsidian\\Obsidian.exe',
  'C:\\Program Files\\Obsidian\\Obsidian.exe',
].filter(Boolean);

const DEFAULT_FOLDERS = [
  '00-Inbox',
  '01-Diario',
  '02-Estudio-Tattoo',
  '03-Projetos',
  '04-Transcricoes',
  '05-Pesquisas',
  '99-Anexos',
];

function ensureVaultStructure() {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
  for (const f of DEFAULT_FOLDERS) {
    fs.mkdirSync(path.join(VAULT_DIR, f), { recursive: true });
  }
}

function resolveObsidianExe() {
  for (const c of OBSIDIAN_EXE_CANDIDATES) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function safeVaultPath(relPath, { defaultFolder = '00-Inbox', ensureMd = true } = {}) {
  let clean = String(relPath || '').trim().replace(/^[/\\]+/, '');
  if (!clean) throw new Error('Caminho da nota vazio.');
  if (!clean.includes('/') && !clean.includes('\\') && defaultFolder) {
    clean = path.join(defaultFolder, clean);
  }
  if (ensureMd && !clean.toLowerCase().endsWith('.md')) {
    clean += '.md';
  }
  const full = path.resolve(VAULT_DIR, clean);
  const rel = path.relative(VAULT_DIR, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('Caminho fora do cofre do Obsidian não é permitido.');
  }
  return { full, rel: rel.replace(/\\/g, '/') };
}

function walkMarkdown(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdown(full, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const st = fs.statSync(full);
      out.push({
        path: path.relative(VAULT_DIR, full).replace(/\\/g, '/'),
        full,
        size: st.size,
        mtimeMs: st.mtimeMs,
      });
    }
  }
  return out;
}

function localDateIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localTimeHM() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const TOOLS = [
  {
    name: 'obsidian_status',
    description: 'Mostra o status do cofre SegundoCerebro no Obsidian (caminho no drive C:, total de notas, pastas e se o Obsidian.exe está instalado).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'obsidian_list_notes',
    description: 'Lista notas Markdown do cofre do Obsidian (opcionalmente filtrando por pasta ou #tag).',
    inputSchema: {
      type: 'object',
      properties: {
        folder: { type: 'string', description: 'Subpasta opcional (ex: 01-Diario, 02-Estudio-Tattoo, 03-Projetos, 04-Transcricoes, 05-Pesquisas)' },
        tag: { type: 'string', description: 'Filtrar por tag opcional (ex: #tattoo ou tattoo)' },
        limit: { type: 'number', description: 'Limite de resultados (padrão 30)' },
      },
    },
  },
  {
    name: 'obsidian_read_note',
    description: 'Lê o conteúdo completo de uma nota Markdown do cofre do Obsidian.',
    inputSchema: {
      type: 'object',
      properties: {
        notePath: { type: 'string', description: 'Caminho relativo ou nome da nota (ex: Inicio.md ou 02-Estudio-Tattoo/Cliente Joao.md)' },
      },
      required: ['notePath'],
    },
  },
  {
    name: 'obsidian_write_note',
    description: 'Cria, substitui ou acrescenta conteúdo a uma nota Markdown no cofre do Obsidian (suporta #tags e [[links]]).',
    inputSchema: {
      type: 'object',
      properties: {
        notePath: { type: 'string', description: 'Nome ou caminho relativo (ex: 02-Estudio-Tattoo/Orcamento Joao.md ou Ideias)' },
        content: { type: 'string', description: 'Conteúdo em Markdown da nota' },
        folder: { type: 'string', description: 'Pasta padrão se notePath não incluir pasta (padrão 00-Inbox)' },
        mode: { type: 'string', description: 'append (acrescenta ao final, padrão se existir), overwrite (substitui) ou create' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Lista opcional de tags (ex: ["tattoo", "cliente"])' },
      },
      required: ['notePath', 'content'],
    },
  },
  {
    name: 'obsidian_daily_note',
    description: 'Adiciona uma anotação com horário na Nota Diária de hoje (01-Diario/AAAA-MM-DD.md) ou lê a nota de hoje se content vier vazio.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Texto para acrescentar à nota de hoje (omita ou deixe vazio para apenas ler a nota de hoje)' },
        date: { type: 'string', description: 'Data opcional AAAA-MM-DD (padrão: hoje)' },
      },
    },
  },
  {
    name: 'obsidian_search',
    description: 'Busca por palavra-chave, assunto ou #tag dentro de todas as notas do cofre SegundoCerebro no Obsidian.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca ou #tag' },
        limit: { type: 'number', description: 'Máximo de notas retornadas (padrão 15)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'obsidian_open_app',
    description: 'Abre o aplicativo Obsidian no Windows (opcionalmente já abrindo direto uma nota específica via URI obsidian://).',
    inputSchema: {
      type: 'object',
      properties: {
        notePath: { type: 'string', description: 'Nota opcional para abrir diretamente no Obsidian (ex: Inicio.md)' },
      },
    },
  },
];

async function executeTool(name, args = {}) {
  ensureVaultStructure();

  switch (name) {
    case 'obsidian_status': {
      const notes = walkMarkdown(VAULT_DIR);
      const exe = resolveObsidianExe();
      return {
        ok: true,
        vaultDir: VAULT_DIR,
        obsidianExe: exe,
        installed: Boolean(exe),
        notesCount: notes.length,
        folders: DEFAULT_FOLDERS,
        recentNotes: notes.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 8).map((n) => n.path),
      };
    }

    case 'obsidian_list_notes': {
      const folder = String(args.folder || '').trim().replace(/^[/\\]+/, '');
      const tagRaw = String(args.tag || '').trim().replace(/^#/, '').toLowerCase();
      const limit = Math.max(1, Math.min(100, Number(args.limit || 30)));
      const startDir = folder ? path.resolve(VAULT_DIR, folder) : VAULT_DIR;
      let notes = walkMarkdown(startDir).sort((a, b) => b.mtimeMs - a.mtimeMs);
      if (tagRaw) {
        notes = notes.filter((n) => {
          try {
            const body = fs.readFileSync(n.full, 'utf8').toLowerCase();
            return body.includes(`#${tagRaw}`);
          } catch {
            return false;
          }
        });
      }
      return {
        ok: true,
        vaultDir: VAULT_DIR,
        count: notes.length,
        notes: notes.slice(0, limit).map((n) => ({ path: n.path, size: n.size })),
      };
    }

    case 'obsidian_read_note': {
      const target = String(args.notePath || '').trim();
      if (!target) return { ok: false, error: 'Informe notePath.' };
      // Try exact path first, then search by basename
      let resolved = null;
      try {
        const direct = safeVaultPath(target, { defaultFolder: '' });
        if (fs.existsSync(direct.full)) resolved = direct;
      } catch {}
      if (!resolved) {
        const low = target.toLowerCase().replace(/\.md$/, '');
        const hit = walkMarkdown(VAULT_DIR).find((n) => {
          const base = path.basename(n.path, '.md').toLowerCase();
          return base === low || n.path.toLowerCase() === target.toLowerCase() || n.path.toLowerCase().endsWith(`/${low}.md`);
        });
        if (hit) resolved = { full: hit.full, rel: hit.path };
      }
      if (!resolved || !fs.existsSync(resolved.full)) {
        return { ok: false, error: `Nota não encontrada no Obsidian: ${target}` };
      }
      const content = fs.readFileSync(resolved.full, 'utf8');
      return { ok: true, path: resolved.rel, fullPath: resolved.full, content };
    }

    case 'obsidian_write_note': {
      const target = String(args.notePath || '').trim();
      const content = String(args.content || '');
      const folder = String(args.folder || '00-Inbox').trim();
      const mode = String(args.mode || 'append').toLowerCase();
      const tags = Array.isArray(args.tags) ? args.tags.map((t) => `#${String(t).replace(/^#/, '').trim()}`).filter((t) => t.length > 1) : [];

      const { full, rel } = safeVaultPath(target, { defaultFolder: folder });
      if (/^_raw(\/|$)/i.test(rel.replace(/\\/g, '/'))) {
        return {
          ok: false,
          blocked: 'raw_readonly',
          error: 'A pasta _raw do Segundo Cérebro é somente leitura (regra fixa de segurança). Salve em 00-Inbox ou _research.'
        };
      }
      fs.mkdirSync(path.dirname(full), { recursive: true });

      const tagFooter = tags.length ? `\n\n${tags.join(' ')}` : '';
      if (mode === 'overwrite' || !fs.existsSync(full)) {
        const title = path.basename(rel, '.md');
        const body = content.trim().startsWith('#') ? `${content.trim()}${tagFooter}\n` : `# ${title}\n\n${content.trim()}${tagFooter}\n`;
        fs.writeFileSync(full, body, 'utf8');
        return { ok: true, action: 'written', path: rel, fullPath: full, message: `Nota salva no Obsidian: ${rel}` };
      }
      fs.appendFileSync(full, `\n\n${content.trim()}${tagFooter}\n`, 'utf8');
      return { ok: true, action: 'appended', path: rel, fullPath: full, message: `Conteúdo adicionado à nota no Obsidian: ${rel}` };
    }

    case 'obsidian_daily_note': {
      const dateStr = String(args.date || localDateIso()).trim();
      const { full, rel } = safeVaultPath(`01-Diario/${dateStr}.md`, { defaultFolder: '' });
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (!fs.existsSync(full)) {
        fs.writeFileSync(full, `# 📅 ${dateStr}\n\n## 📝 Notas do Dia\n\n---\n#diario\n`, 'utf8');
      }
      const content = String(args.content || '').trim();
      if (!content) {
        return { ok: true, action: 'read', path: rel, content: fs.readFileSync(full, 'utf8') };
      }
      const line = `- **[${localTimeHM()}]** ${content}\n`;
      const existing = fs.readFileSync(full, 'utf8');
      const updated = existing.includes('\n---\n#diario')
        ? existing.replace('\n---\n#diario', `\n${line}\n---\n#diario`)
        : `${existing.trimEnd()}\n${line}`;
      fs.writeFileSync(full, updated, 'utf8');
      return { ok: true, action: 'appended', path: rel, fullPath: full, message: `Anotado na nota diária (${rel}).` };
    }

    case 'obsidian_search': {
      const q = String(args.query || '').trim().toLowerCase();
      if (!q) return { ok: false, error: 'Informe query para buscar.' };
      const limit = Math.max(1, Math.min(50, Number(args.limit || 15)));
      const matches = [];
      for (const n of walkMarkdown(VAULT_DIR)) {
        try {
          const text = fs.readFileSync(n.full, 'utf8');
          const low = text.toLowerCase();
          if (n.path.toLowerCase().includes(q) || low.includes(q)) {
            const idx = low.indexOf(q);
            const snippet = idx >= 0
              ? text.slice(Math.max(0, idx - 60), Math.min(text.length, idx + 140)).replace(/\s+/g, ' ').trim()
              : text.slice(0, 140).replace(/\s+/g, ' ').trim();
            matches.push({ path: n.path, snippet });
            if (matches.length >= limit) break;
          }
        } catch {}
      }
      return { ok: true, query: args.query, count: matches.length, matches };
    }

    case 'obsidian_open_app': {
      const exe = resolveObsidianExe();
      const note = String(args.notePath || '').trim();
      if (note) {
        const uri = `obsidian://open?vault=${encodeURIComponent(path.basename(VAULT_DIR))}&file=${encodeURIComponent(note)}`;
        const child = spawn('cmd', ['/c', 'start', '', uri], { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        return { ok: true, uri, message: `Abrindo nota '${note}' no Obsidian.` };
      }
      if (!exe) {
        return { ok: false, error: 'Obsidian.exe não encontrado no sistema.' };
      }
      const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return { ok: true, exe, vaultDir: VAULT_DIR, message: 'Obsidian aberto com o cofre SegundoCerebro.' };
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
        serverInfo: { name: 'obsidian-mcp', version: '1.0.0' },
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

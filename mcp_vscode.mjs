#!/usr/bin/env node
/**
 * VS Code — Standard MCP Server (JSON-RPC 2.0 over stdio)
 * Lets Tattoo Assistant open projects/files at exact lines, show diffs,
 * inspect project structure + Git status/commits, search code, and manage VS Code extensions.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, spawn } from 'node:child_process';

const CODE_CANDIDATES = [
  process.env.VSCODE_CLI,
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd',
  'C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd',
  'code.cmd',
  'code',
].filter(Boolean);

const IGNORE_DIRS = new Set(['node_modules', '.git', '.venv', '.venv-mcp', 'dist', 'build', '__pycache__', '.next', '.cache', 'tools']);

function resolveCodeCli() {
  for (const c of CODE_CANDIDATES) {
    if (!c.includes('\\') && !c.includes('/')) return c;
    if (fs.existsSync(c)) return c;
  }
  return 'code';
}

function runCmd(bin, args, { cwd = undefined, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    const isCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin);
    execFile(isCmd ? 'cmd.exe' : bin, isCmd ? ['/c', bin, ...args] : args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        error: err ? (err.message || String(err)) : null,
      });
    });
  });
}

function launchCodeDetached(args) {
  const cli = resolveCodeCli();
  const isCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cli);
  const child = spawn(isCmd ? 'cmd.exe' : cli, isCmd ? ['/c', cli, ...args] : args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
}

function listProjectFiles(rootDir, maxDepth = 2, maxItems = 80) {
  const out = [];
  function walk(dir, depth) {
    if (out.length >= maxItems || depth > maxDepth) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= maxItems) break;
      if (e.isDirectory() && IGNORE_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      out.push(e.isDirectory() ? `${rel}/` : rel);
      if (e.isDirectory() && depth < maxDepth) walk(full, depth + 1);
    }
  }
  walk(rootDir, 0);
  return out;
}

function searchCodeInDir(rootDir, query, maxMatches = 25) {
  const needle = String(query || '').toLowerCase();
  if (!needle) return [];
  const matches = [];
  const textExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.json', '.html', '.css', '.md', '.ps1', '.yaml', '.yml', '.txt']);

  function walk(dir, depth) {
    if (matches.length >= maxMatches || depth > 5) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (matches.length >= maxMatches) break;
      if (e.isDirectory()) {
        if (!IGNORE_DIRS.has(e.name)) walk(path.join(dir, e.name), depth + 1);
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (!textExts.has(ext)) continue;
        const full = path.join(dir, e.name);
        try {
          const st = fs.statSync(full);
          if (st.size > 512 * 1024) continue;
          const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(needle)) {
              matches.push({
                file: path.relative(rootDir, full).replace(/\\/g, '/'),
                line: i + 1,
                preview: lines[i].trim().slice(0, 140),
              });
              if (matches.length >= maxMatches) break;
            }
          }
        } catch {}
      }
    }
  }
  walk(rootDir, 0);
  return matches;
}

const TOOLS = [
  {
    name: 'vscode_open_folder',
    description: 'Abre uma pasta ou projeto no Visual Studio Code (ex: projeto do Tattoo, 2T Draw, 2TStudio ou qualquer diretório).',
    inputSchema: {
      type: 'object',
      properties: {
        folderPath: { type: 'string', description: 'Caminho absoluto da pasta do projeto' },
        newWindow: { type: 'boolean', description: 'Se true, abre em nova janela do VS Code' },
      },
      required: ['folderPath'],
    },
  },
  {
    name: 'vscode_open_file',
    description: 'Abre um arquivo específico no Visual Studio Code, opcionalmente já posicionando o cursor em uma linha exata.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Caminho absoluto do arquivo' },
        line: { type: 'number', description: 'Número da linha opcional (ex: 120)' },
        column: { type: 'number', description: 'Coluna opcional (padrão 1)' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'vscode_diff',
    description: 'Abre a comparação visual (diff) lado a lado entre dois arquivos no Visual Studio Code.',
    inputSchema: {
      type: 'object',
      properties: {
        leftFile: { type: 'string', description: 'Caminho do primeiro arquivo' },
        rightFile: { type: 'string', description: 'Caminho do segundo arquivo' },
      },
      required: ['leftFile', 'rightFile'],
    },
  },
  {
    name: 'vscode_project_status',
    description: 'Analisa um projeto de código no disco: lista estrutura de arquivos principais, lê package.json/pyproject.toml e mostra git branch, arquivos alterados e últimos commits.',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Caminho absoluto da pasta do projeto' },
      },
      required: ['projectPath'],
    },
  },
  {
    name: 'vscode_search_code',
    description: 'Pesquisa por função, texto, erro ou variável dentro dos arquivos de código de um projeto (ignorando node_modules/.venv/.git).',
    inputSchema: {
      type: 'object',
      properties: {
        projectPath: { type: 'string', description: 'Caminho absoluto da pasta do projeto' },
        query: { type: 'string', description: 'Texto ou nome de função a procurar' },
      },
      required: ['projectPath', 'query'],
    },
  },
  {
    name: 'vscode_extensions',
    description: 'Lista as extensões instaladas no Visual Studio Code ou instala uma extensão pelo ID (ex: google.geminicodeassist).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'list (padrão) ou install' },
        extensionId: { type: 'string', description: 'ID da extensão para action=install' },
      },
    },
  },
];

async function executeTool(name, args = {}) {
  switch (name) {
    case 'vscode_open_folder': {
      const folder = path.resolve(String(args.folderPath || '').trim());
      if (!fs.existsSync(folder)) return { ok: false, error: `Pasta não encontrada: ${folder}` };
      launchCodeDetached(args.newWindow ? ['-n', folder] : [folder]);
      return { ok: true, folderPath: folder, message: `Abrindo ${folder} no Visual Studio Code.` };
    }
    case 'vscode_open_file': {
      const fp = path.resolve(String(args.filePath || '').trim());
      if (!fs.existsSync(fp)) return { ok: false, error: `Arquivo não encontrado: ${fp}` };
      const goto = args.line ? `${fp}:${Number(args.line)}:${Number(args.column || 1)}` : fp;
      launchCodeDetached(['-g', goto]);
      return { ok: true, filePath: fp, line: args.line || null, message: `Abrindo ${path.basename(fp)}${args.line ? ` na linha ${args.line}` : ''} no VS Code.` };
    }
    case 'vscode_diff': {
      const a = path.resolve(String(args.leftFile || '').trim());
      const b = path.resolve(String(args.rightFile || '').trim());
      if (!fs.existsSync(a) || !fs.existsSync(b)) return { ok: false, error: 'Um dos arquivos para diff não foi encontrado.' };
      launchCodeDetached(['--diff', a, b]);
      return { ok: true, leftFile: a, rightFile: b, message: 'Comparação visual (diff) aberta no VS Code.' };
    }
    case 'vscode_project_status': {
      const dir = path.resolve(String(args.projectPath || '').trim());
      if (!fs.existsSync(dir)) return { ok: false, error: `Projeto não encontrado: ${dir}` };
      const files = listProjectFiles(dir, 2, 70);
      let manifest = null;
      const pkgPath = path.join(dir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
          manifest = { type: 'node', name: pkg.name, version: pkg.version, scripts: pkg.scripts || {}, depsCount: Object.keys(pkg.dependencies || {}).length };
        } catch {}
      } else if (fs.existsSync(path.join(dir, 'requirements.txt'))) {
        manifest = { type: 'python', hasRequirements: true };
      }
      const gitBranch = await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, timeoutMs: 5000 });
      const gitStatus = await runCmd('git', ['status', '--short'], { cwd: dir, timeoutMs: 5000 });
      const gitLog = await runCmd('git', ['log', '-n', '5', '--oneline'], { cwd: dir, timeoutMs: 5000 });
      return {
        ok: true,
        projectPath: dir,
        manifest,
        filesCountListed: files.length,
        files,
        git: gitBranch.ok
          ? {
              branch: gitBranch.stdout,
              changedFiles: gitStatus.stdout ? gitStatus.stdout.split(/\r?\n/).slice(0, 25) : [],
              recentCommits: gitLog.stdout ? gitLog.stdout.split(/\r?\n/) : [],
            }
          : { isGitRepo: false },
      };
    }
    case 'vscode_search_code': {
      const dir = path.resolve(String(args.projectPath || '').trim());
      if (!fs.existsSync(dir)) return { ok: false, error: `Pasta não encontrada: ${dir}` };
      const matches = searchCodeInDir(dir, args.query, 25);
      return { ok: true, projectPath: dir, query: args.query, count: matches.length, matches };
    }
    case 'vscode_extensions': {
      const act = String(args.action || 'list').toLowerCase();
      const cli = resolveCodeCli();
      if (act === 'install') {
        const extId = String(args.extensionId || '').trim();
        if (!extId) return { ok: false, error: 'Informe extensionId.' };
        const res = await runCmd(cli, ['--install-extension', extId], { timeoutMs: 60000 });
        return { ok: res.ok, extensionId: extId, output: res.stdout || res.stderr };
      }
      const res = await runCmd(cli, ['--list-extensions'], { timeoutMs: 15000 });
      const exts = res.stdout ? res.stdout.split(/\r?\n/).filter(Boolean) : [];
      return { ok: res.ok, count: exts.length, extensions: exts };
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
        serverInfo: { name: 'vscode-mcp', version: '1.0.0' },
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

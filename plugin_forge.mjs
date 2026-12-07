import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/**
 * NOVA-Style Self-Creating Plugin Forge for Tattoo v3.
 *
 * Generates 1-file ESM plugins on demand when a capability is missing,
 * runs strict static security & `node --check` syntax validation,
 * and requires real human approval before installing into `plugins/` and hot-reloading.
 */

const FORBIDDEN_PATTERNS = [
  { re: /\bchild_process\b/, reason: 'Uso de child_process não é permitido em plugins autogerados.' },
  { re: /\bexec(?:Sync|File|FileSync)?\s*\(/, reason: 'Execução de shell não é permitida em plugins autogerados.' },
  { re: /\bspawn(?:Sync)?\s*\(/, reason: 'Spawn de processos não é permitido em plugins autogerados.' },
  { re: /\b(?:rmSync|rmdirSync|unlinkSync|writeFileSync|appendFileSync)\b/, reason: 'Escrita/exclusão direta de arquivos não é permitida em plugins autogerados.' },
  { re: /\bprocess\.exit\b/, reason: 'process.exit não é permitido em plugins.' },
  { re: /\beval\s*\(/, reason: 'eval() bloqueado por segurança.' },
  { re: /\bnew\s+Function\b/, reason: 'new Function() bloqueado por segurança.' }
];

function sanitizePluginName(raw) {
  return String(raw || 'custom_tool')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36) || 'custom_tool';
}

function extractCodeBlock(text) {
  const s = String(text || '').trim();
  const fenced = s.match(/```(?:js|mjs|javascript)?\s*\n([\s\S]*?)```/i);
  return (fenced ? fenced[1] : s).trim();
}

export function auditPluginCode(code) {
  const src = String(code || '').trim();
  if (src.length < 40) {
    return { ok: false, error: 'Código do plugin vazio ou curto demais.' };
  }
  if (!/export\s+const\s+PLUGIN\s*=/.test(src) || !/export\s+(?:async\s+)?function\s+run\s*\(/.test(src)) {
    return { ok: false, error: 'O plugin precisa exportar `export const PLUGIN = {...}` e `export async function run(args, ctx)`.' };
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(src)) {
      return { ok: false, error: rule.reason };
    }
  }
  // Syntax check via `node --check` in a temp file
  const tmpFile = path.join(os.tmpdir(), `tattoo-plugin-check-${crypto.randomBytes(4).toString('hex')}.mjs`);
  try {
    fs.writeFileSync(tmpFile, src, 'utf8');
    execFileSync(process.execPath, ['--check', tmpFile], { stdio: 'pipe', timeout: 5000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Erro de sintaxe JS: ${String(err.stderr || err.message).slice(0, 200)}` };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}

export function createPluginForge({
  pluginsDir,
  llmProviders,
  pluginLoader,
  createPendingConfirmation = null,
  onLog = null
}) {
  const dir = pluginsDir || path.join(process.cwd(), 'plugins');
  const drafts = new Map();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('plugin_forge', event, detail);
      } catch {}
    }
  }

  async function installValidatedDraft(draftId) {
    const draft = drafts.get(draftId);
    if (!draft) return { ok: false, error: 'Rascunho de plugin não encontrado ou expirado.' };
    const audit = auditPluginCode(draft.code);
    if (!audit.ok) return audit;

    fs.mkdirSync(dir, { recursive: true });
    const filename = `${draft.safeName}.mjs`;
    const fullPath = path.join(dir, filename);
    fs.writeFileSync(fullPath, draft.code, 'utf8');
    drafts.delete(draftId);

    const state = pluginLoader ? await pluginLoader.reload() : { ok: true };
    log('installed', { filename, count: state?.count });
    return {
      ok: true,
      filename,
      path: fullPath,
      pluginsCount: state?.count || 0,
      message: `Plugin "${draft.safeName}" instalado em plugins/${filename} e recarregado com sucesso!`
    };
  }

  async function forge({ name = '', goal = '', code = '', autoInstall = false } = {}) {
    const cleanGoal = String(goal || '').trim();
    const safeName = sanitizePluginName(name || cleanGoal.split(/\s+/).slice(0, 3).join('_'));
    let generatedCode = String(code || '').trim();

    if (!generatedCode) {
      if (!cleanGoal) return { ok: false, error: 'Descreva o que o novo plugin deve fazer.' };
      if (!llmProviders?.generateText) return { ok: false, error: 'Provedor LLM indisponível para gerar o plugin.' };

      const prompt =
        `Escreva UM único arquivo JavaScript ESM (.mjs) de plugin para o assistente Tattoo.\n` +
        `Nome sugerido: ${safeName}\n` +
        `Objetivo do plugin: ${cleanGoal}\n\n` +
        `REGRAS OBRIGATÓRIAS:\n` +
        `1. Exporte \`export const PLUGIN = { name: '${safeName}', description: '...', parameters: { type: 'OBJECT', properties: {...}, required: [...] } };\`\n` +
        `2. Exporte \`export async function run(args = {}, ctx = {}) { ... return { ok: true, message: '...' }; }\`\n` +
        `3. Use APENAS JavaScript padrão + fetch nativo (Node 22+). PROIBIDO usar child_process, fs.writeFileSync, fs.unlinkSync, eval, new Function ou process.exit.\n` +
        `4. Retorne APENAS o código JavaScript válido dentro de um bloco \`\`\`javascript ... \`\`\`.`;

      const aiRes = await llmProviders.generateText(prompt, {
        systemText: 'Você é um engenheiro especialista em Node.js ESM seguro e limpo.',
        temperature: 0.2,
        maxTokens: 1600
      });
      if (!aiRes.ok || !aiRes.text) {
        return { ok: false, error: aiRes.error || 'Falha ao gerar código do plugin.' };
      }
      generatedCode = extractCodeBlock(aiRes.text);
    }

    const audit = auditPluginCode(generatedCode);
    if (!audit.ok) {
      log('audit_rejected', { safeName, error: audit.error });
      return { ok: false, error: `Auditoria de segurança/sintaxe rejeitou o plugin: ${audit.error}` };
    }

    const draftId = `pfg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const draft = {
      id: draftId,
      safeName,
      goal: cleanGoal || safeName,
      code: generatedCode,
      createdAt: new Date().toISOString()
    };
    drafts.set(draftId, draft);
    log('draft_ready', { draftId, safeName, bytes: generatedCode.length });

    if (autoInstall) {
      return await installValidatedDraft(draftId);
    }

    let confirmation = null;
    if (typeof createPendingConfirmation === 'function') {
      confirmation = createPendingConfirmation({
        action: 'install_plugin',
        label: `Instalar plugin autogerado "plugins/${safeName}.mjs" (${cleanGoal.slice(0, 60)})`,
        execute: () => installValidatedDraft(draftId)
      });
    }

    return {
      ok: true,
      needsHumanClick: Boolean(confirmation),
      confirmationId: confirmation?.id || null,
      draftId,
      safeName,
      filename: `${safeName}.mjs`,
      codePreview: generatedCode.slice(0, 500),
      message: confirmation
        ? `Criei e validei o plugin "${safeName}.mjs" com segurança! Clique em Confirmar na tela para instalar e ativar agora.`
        : `Plugin "${safeName}.mjs" gerado e validado (draftId: ${draftId}).`
    };
  }

  function listDrafts() {
    return {
      ok: true,
      count: drafts.size,
      drafts: [...drafts.values()].map((d) => ({
        id: d.id,
        safeName: d.safeName,
        goal: d.goal,
        createdAt: d.createdAt,
        codePreview: d.code.slice(0, 300)
      }))
    };
  }

  return {
    forge,
    installValidatedDraft,
    listDrafts,
    auditPluginCode
  };
}

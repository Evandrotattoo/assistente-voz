import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Self-Improving Canonical Flows Engine for Tattoo v3
 * (Inspired by stephenprasetyachrismawan/self-improvement-computer-use).
 *
 * Automatically distills successful multi-step Brain tool executions into reusable
 * "Canonical Flows" so repeated tasks replay in <1s without spending LLM turns
 * re-exploring the desktop from scratch. Falls back automatically if any step fails.
 */

const STOP_WORDS = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no',
  'para', 'pra', 'por', 'com', 'que', 'e', 'ou', 'me', 'meu', 'minha', 'por', 'favor',
  'tattoo', 'tatu', 'oi', 'ola', 'ei', 'ai', 'porfavor'
]);

const NON_CACHEABLE_TOOLS = new Set([
  'google_search',
  'deep_research',
  'look_at_screen',
  'undo_action',
  'plugin_forge',
  'windows_ui_inspect',
  'windows_ui_action'
]);

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str) {
  return normalizeText(str)
    .split(' ')
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function jaccardSim(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let inter = 0;
  for (const t of setA) {
    if (setB.has(t)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

export function createCanonicalFlowManager({ baseDir, maxFlows = 60, onLog = null } = {}) {
  const storePath = path.join(baseDir || process.cwd(), 'canonical_flows.json');
  let flows = load();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('flows', event, detail);
      } catch {}
    }
  }

  function load() {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        if (Array.isArray(parsed)) return parsed.slice(-maxFlows);
      }
    } catch {}
    return [];
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify(flows.slice(-maxFlows), null, 2), 'utf8');
    } catch {}
  }

  function isCacheableSteps(steps = []) {
    if (!Array.isArray(steps) || steps.length < 2 || steps.length > 8) return false;
    return steps.every((s) => {
      if (!s || !s.tool || s.ok === false) return false;
      if (NON_CACHEABLE_TOOLS.has(s.tool)) return false;
      // Never cache destructive power/delete/recycle operations
      const act = normalizeText(s.args?.action || '');
      if (['shutdown', 'restart', 'empty_recycle_bin', 'delete_schedule', 'delete_routine'].includes(act)) {
        return false;
      }
      return true;
    });
  }

  function record({ pedido, steps = [], spokenSummary = '', autoReplay = true } = {}) {
    const cleanPedido = String(pedido || '').trim();
    const tokens = tokenize(cleanPedido);
    if (tokens.length < 2 || !isCacheableSteps(steps)) return null;

    const cleanSteps = steps.map((s) => ({
      tool: String(s.tool),
      args: s.args && typeof s.args === 'object' ? structuredClone(s.args) : {}
    }));

    // Merge if a very similar flow already exists
    const existing = flows.find((f) => jaccardSim(tokenize(f.trigger), tokens) >= 0.82);
    const nowIso = new Date().toISOString();
    if (existing) {
      existing.steps = cleanSteps;
      existing.successCount = (existing.successCount || 1) + 1;
      existing.lastUsedAt = nowIso;
      if (spokenSummary) existing.lastSummary = String(spokenSummary).slice(0, 220);
      if (!existing.aliases.includes(cleanPedido) && existing.aliases.length < 6) {
        existing.aliases.push(cleanPedido);
      }
      save();
      log('reinforced', { id: existing.id, trigger: existing.trigger, count: existing.successCount });
      return existing;
    }

    const entry = {
      id: `flow_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      trigger: cleanPedido.slice(0, 140),
      aliases: [cleanPedido.slice(0, 140)],
      steps: cleanSteps,
      enabled: Boolean(autoReplay),
      successCount: 1,
      failCount: 0,
      lastSummary: String(spokenSummary || '').slice(0, 220),
      createdAt: nowIso,
      lastUsedAt: nowIso
    };
    flows.push(entry);
    if (flows.length > maxFlows) flows = flows.slice(-maxFlows);
    save();
    log('learned', { id: entry.id, trigger: entry.trigger, stepCount: cleanSteps.length });
    return entry;
  }

  function match(pedido) {
    const tokens = tokenize(pedido);
    if (tokens.length < 2) return null;

    let best = null;
    let bestScore = 0;
    for (const f of flows) {
      if (!f.enabled) continue;
      if ((f.failCount || 0) >= 3) continue;
      const phrases = Array.isArray(f.aliases) && f.aliases.length ? f.aliases : [f.trigger];
      for (const phrase of phrases) {
        const score = jaccardSim(tokens, tokenize(phrase));
        if (score > bestScore) {
          bestScore = score;
          best = f;
        }
      }
    }

    if (best && bestScore >= 0.8) {
      return { flow: best, score: Number(bestScore.toFixed(3)) };
    }
    return null;
  }

  async function replay(flowIdOrObj, dispatchTool) {
    const flow = typeof flowIdOrObj === 'string' ? flows.find((f) => f.id === flowIdOrObj) : flowIdOrObj;
    if (!flow) return { ok: false, error: 'Fluxo aprendido não encontrado.' };
    if (typeof dispatchTool !== 'function') return { ok: false, error: 'Dispatcher indisponível.' };

    const t0 = Date.now();
    const results = [];
    for (const st of flow.steps || []) {
      const res = await dispatchTool(st.tool, st.args || {});
      results.push({ tool: st.tool, action: st.args?.action || '', ok: res?.ok !== false, message: res?.message || res?.error || '' });
      if (res?.ok === false) {
        flow.failCount = (flow.failCount || 0) + 1;
        save();
        log('replay_failed', { id: flow.id, step: st.tool, error: res?.error });
        return { ok: false, flowId: flow.id, failedStep: st.tool, results, error: res?.error || 'Etapa falhou no replay.' };
      }
    }

    flow.successCount = (flow.successCount || 0) + 1;
    flow.failCount = 0;
    flow.lastUsedAt = new Date().toISOString();
    save();
    const ms = Date.now() - t0;
    log('replayed', { id: flow.id, steps: results.length, ms });

    const lastMsg = [...results].reverse().find((r) => r.message)?.message || flow.lastSummary || `Fluxo "${flow.trigger}" executado em ${ms}ms.`;
    return {
      ok: true,
      replayedFlow: true,
      flowId: flow.id,
      ms,
      steps: results,
      spokenSummary: lastMsg,
      message: lastMsg
    };
  }

  function list() {
    return {
      ok: true,
      count: flows.length,
      flows: [...flows].reverse()
    };
  }

  function toggle(id, enabled) {
    const f = flows.find((x) => x.id === id);
    if (!f) return { ok: false, error: 'Fluxo não encontrado.' };
    f.enabled = typeof enabled === 'boolean' ? enabled : !f.enabled;
    if (f.enabled) f.failCount = 0;
    save();
    return { ok: true, flow: f, message: `Fluxo "${f.trigger}" ${f.enabled ? 'ativado' : 'pausado'}.` };
  }

  function remove(id) {
    const idx = flows.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, error: 'Fluxo não encontrado.' };
    const [removed] = flows.splice(idx, 1);
    save();
    return { ok: true, removed, message: `Fluxo "${removed.trigger}" removido.` };
  }

  return {
    record,
    match,
    replay,
    list,
    toggle,
    remove
  };
}

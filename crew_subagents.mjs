/**
 * Tattoo Autonomous Crew (Parallel Background Subagents) + Price/Uptime Sentinels + Effort Router
 * Inspired by Jarvis (subagents.mjs, route.mjs, snooze.mjs) & Brahma-Echo (background_monitor.py).
 * 0 MB idle overhead — zero background polling timers when no sentinel is active!
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SPECIALISTS = {
  scout: {
    id: 'scout',
    label: 'Scout (Pesquisador)',
    hint: 'Pesquisa profunda na internet, compara preços, notícias e fontes.',
    role: 'Você é o especialista Scout do Tattoo: pesquise a fundo, cruze informações e devolva um resumo factual, claro e objetivo em português do Brasil.'
  },
  writer: {
    id: 'writer',
    label: 'Writer (Redator)',
    hint: 'Cria textos, roteiros, orçamentos, relatórios, apresentações e notas no Obsidian.',
    role: 'Você é o especialista Writer do Tattoo: produza texto finalizado, claro e profissional em português do Brasil, salvando no Obsidian ou Office se pedido.'
  },
  tidier: {
    id: 'tidier',
    label: 'Tidier (Organizador)',
    hint: 'Organiza, renomeia e classifica arquivos e pastas sem apagar nada.',
    role: 'Você é o especialista Tidier do Tattoo: organize pastas e arquivos com cuidado, nunca apague arquivos sem confirmação e relate exatamente o que moveu.'
  },
  reviewer: {
    id: 'reviewer',
    label: 'Reviewer (Auditor)',
    hint: 'Revisa textos, códigos, planilhas e projetos procurando erros reais.',
    role: 'Você é o especialista Reviewer do Tattoo: audite com rigor, aponte problemas reais com causa e solução prática sem reescrever o que já está bom.'
  },
  builder: {
    id: 'builder',
    label: 'Builder (Construtor)',
    hint: 'Cria scripts, planilhas Excel, apresentações, stencils e fluxos práticos.',
    role: 'Você é o especialista Builder do Tattoo: entregue algo pronto e funcionando usando as ferramentas nativas disponíveis.'
  }
};

export function pickEffortModel(pedido = '', preferredModel = 'gemini-3.5-flash') {
  const low = String(pedido || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const cleanPreferred =
    preferredModel && !/^gemini-2\.5-flash(?:-lite)?$/i.test(String(preferredModel).trim())
      ? String(preferredModel).trim()
      : 'gemini-3.5-flash';
  const isComplex =
    low.length > 130 ||
    /\b(analisa|compara|pesquisa\s+profunda|cria\s+(?:uma\s+)?(?:planilha|apresentacao|slides|orcamento|codigo|script|relatorio)|revisa|audita|organiza\s+a\s+pasta|desenha|monta\s+um|passo\s+a\s+passo|multi|varios)\b/.test(
      low
    );
  if (isComplex) return cleanPreferred;
  return 'gemini-3.1-flash-lite';
}

export function createCrewAndSentinels({ dataDir, executeBrainTask, onProactiveEvent, logEvent } = {}) {
  const MAX_CONCURRENT = 3;
  const jobs = new Map();
  const sentinelsFile = path.join(dataDir, 'sentinels.json');
  let sentinelTimer = null;

  function loadSentinels() {
    try {
      if (!fs.existsSync(sentinelsFile)) return [];
      const arr = JSON.parse(fs.readFileSync(sentinelsFile, 'utf8'));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveSentinels(list) {
    fs.mkdirSync(path.dirname(sentinelsFile), { recursive: true });
    fs.writeFileSync(sentinelsFile, JSON.stringify(list, null, 2), 'utf8');
  }

  function activeJobCount() {
    let n = 0;
    for (const j of jobs.values()) if (j.status === 'running') n++;
    return n;
  }

  function dispatchSubagent({ specialist = 'scout', task = '', speaker = null } = {}) {
    const specKey = String(specialist || 'scout').toLowerCase().trim();
    const spec =
      SPECIALISTS[specKey] ||
      Object.values(SPECIALISTS).find((s) => s.label.toLowerCase().includes(specKey)) ||
      SPECIALISTS.scout;
    const cleanTask = String(task || '').trim();
    if (!cleanTask) return { ok: false, error: 'Informe a tarefa para o subagente executar.' };
    if (activeJobCount() >= MAX_CONCURRENT) {
      return { ok: false, error: `Já existem ${MAX_CONCURRENT} especialistas trabalhando em paralelo. Aguarde um terminar.` };
    }

    const id = `crew_${crypto.randomBytes(3).toString('hex')}`;
    const job = {
      id,
      specialist: spec.id,
      label: spec.label,
      task: cleanTask,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      summary: '',
      error: null
    };
    jobs.set(id, job);
    if (jobs.size > 20) {
      const oldest = jobs.keys().next().value;
      if (oldest && jobs.get(oldest)?.status !== 'running') jobs.delete(oldest);
    }
    logEvent?.('crew', 'dispatch', { id, specialist: spec.id, task: cleanTask.slice(0, 120) });

    Promise.resolve()
      .then(async () => {
        if (typeof executeBrainTask !== 'function') {
          throw new Error('Executor de tarefas em segundo plano indisponível.');
        }
        const prompt = `[SUBAGENTE ${spec.label.toUpperCase()}] ${spec.role}\n\nTAREFA: ${cleanTask}`;
        const res = await executeBrainTask({ pedido: prompt, speaker });
        if (job.status === 'cancelled') return;
        job.status = res?.ok === false ? 'failed' : 'done';
        job.finishedAt = new Date().toISOString();
        job.summary = String(res?.spokenSummary || res?.message || res?.error || 'Tarefa concluída.').trim();
        job.error = res?.ok === false ? job.summary : null;
        logEvent?.('crew', 'finished', { id, specialist: spec.id, status: job.status });
        onProactiveEvent?.({
          kind: 'crew_done',
          title: `${spec.label} concluiu`,
          message: `${spec.label} terminou a tarefa "${cleanTask.slice(0, 50)}": ${job.summary}`,
          speak: true
        });
      })
      .catch((err) => {
        if (job.status === 'cancelled') return;
        job.status = 'failed';
        job.finishedAt = new Date().toISOString();
        job.error = err?.message || String(err);
        job.summary = `Falha em ${spec.label}: ${job.error}`;
      });

    return {
      ok: true,
      jobId: id,
      specialist: spec.id,
      label: spec.label,
      message: `Despachei o especialista ${spec.label} em segundo plano! Pode continuar conversando comigo normalmente que eu te aviso assim que terminar.`
    };
  }

  function listSubagents() {
    return {
      ok: true,
      specialists: Object.values(SPECIALISTS).map(({ id, label, hint }) => ({ id, label, hint })),
      jobs: Array.from(jobs.values()).reverse().slice(0, 12)
    };
  }

  function cancelSubagent(id = '') {
    const target = id ? jobs.get(id) : Array.from(jobs.values()).reverse().find((j) => j.status === 'running');
    if (!target) return { ok: false, error: 'Nenhum especialista em andamento encontrado.' };
    target.status = 'cancelled';
    target.finishedAt = new Date().toISOString();
    return { ok: true, id: target.id, message: `Especialista ${target.label} cancelado.` };
  }

  // --- Lightweight Sentinels (0 timers when empty!) ---
  async function checkOneSentinel(s) {
    if (s.type === 'dollar' || s.type === 'dolar') {
      const res = await fetch('https://economia.awesomeapi.com.br/json/last/USD-BRL', { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const json = await res.json();
      const bid = Number(json?.USDBRL?.bid || 0);
      if (!bid) return null;
      const hit = s.condition === 'below' ? bid <= s.threshold : bid >= s.threshold;
      return hit ? `Alerta de Dólar: o dólar chegou a R$ ${bid.toFixed(2)} (${s.condition === 'below' ? 'abaixo' : 'acima'} de R$ ${s.threshold}).` : null;
    }
    if (s.type === 'crypto') {
      const coin = encodeURIComponent(String(s.target || 'bitcoin').toLowerCase());
      const vs = String(s.currency || 'brl').toLowerCase();
      const res = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${coin}&vs_currencies=${vs}`, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const json = await res.json();
      const price = Number(json?.[s.target.toLowerCase()]?.[vs] || 0);
      if (!price) return null;
      const hit = s.condition === 'below' ? price <= s.threshold : price >= s.threshold;
      const sym = vs === 'usd' ? 'US$' : 'R$';
      return hit ? `Alerta Cripto: ${s.target} chegou a ${sym} ${price.toLocaleString('pt-BR')} (${s.condition === 'below' ? 'abaixo' : 'acima'} de ${sym} ${s.threshold}).` : null;
    }
    if (s.type === 'website') {
      const url = /^https?:\/\//i.test(s.target) ? s.target : `https://${s.target}`;
      try {
        const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(7000) });
        if (res.status >= 400) return `Alerta de Site: ${url} respondeu com erro HTTP ${res.status}.`;
        return null;
      } catch {
        return `Alerta de Site: ${url} parece estar fora do ar ou inacessível agora.`;
      }
    }
    return null;
  }

  function syncSentinelTimer() {
    const active = loadSentinels().filter((s) => s.active !== false);
    if (active.length === 0) {
      if (sentinelTimer) {
        clearInterval(sentinelTimer);
        sentinelTimer = null;
      }
      return;
    }
    if (sentinelTimer) return;
    sentinelTimer = setInterval(async () => {
      const list = loadSentinels();
      const now = Date.now();
      let dirty = false;
      for (const s of list) {
        if (s.active === false) continue;
        const intervalMs = Math.max(30000, Number(s.intervalSec || 120) * 1000);
        if (now - Number(s.lastCheckMs || 0) < intervalMs) continue;
        s.lastCheckMs = now;
        dirty = true;
        try {
          const alertMsg = await checkOneSentinel(s);
          if (alertMsg) {
            s.active = false;
            s.triggeredAt = new Date().toISOString();
            onProactiveEvent?.({ kind: 'sentinel_alert', title: 'Alerta Sentinela', message: alertMsg, speak: true });
          }
        } catch {}
      }
      if (dirty) saveSentinels(list);
      if (!list.some((s) => s.active !== false)) syncSentinelTimer();
    }, 15000);
    if (sentinelTimer.unref) sentinelTimer.unref();
  }

  function addSentinel({ type = 'website', target = '', threshold = 0, condition = 'above', currency = 'brl', intervalSec = 120 } = {}) {
    const t = String(type || 'website').toLowerCase().trim();
    const cleanTarget = String(target || (t === 'dollar' || t === 'dolar' ? 'USD-BRL' : '')).trim();
    if (!cleanTarget) return { ok: false, error: 'Informe o alvo do sentinela (ex: bitcoin, URL do site ou dólar).' };
    const list = loadSentinels();
    const item = {
      id: `snt_${crypto.randomBytes(3).toString('hex')}`,
      type: t === 'dolar' ? 'dollar' : t,
      target: cleanTarget,
      threshold: Number(threshold) || 0,
      condition: condition === 'below' ? 'below' : 'above',
      currency: String(currency || 'brl').toLowerCase(),
      intervalSec: Math.max(30, Math.min(3600, Number(intervalSec) || 120)),
      active: true,
      lastCheckMs: 0,
      createdAt: new Date().toISOString()
    };
    list.push(item);
    saveSentinels(list);
    syncSentinelTimer();
    return { ok: true, sentinel: item, message: `Sentinela ativado para ${item.type} (${item.target}) a cada ${item.intervalSec}s.` };
  }

  function listSentinels() {
    return { ok: true, sentinels: loadSentinels() };
  }

  function removeSentinel(idOrTarget = '') {
    const q = String(idOrTarget || '').trim().toLowerCase();
    const list = loadSentinels();
    const next = list.filter((s) => s.id.toLowerCase() !== q && !String(s.target || '').toLowerCase().includes(q));
    if (next.length === list.length) return { ok: false, error: `Sentinela "${idOrTarget}" não encontrado.` };
    saveSentinels(next);
    syncSentinelTimer();
    return { ok: true, remaining: next.length, message: `Sentinela "${idOrTarget}" removido.` };
  }

  syncSentinelTimer();

  return {
    SPECIALISTS,
    pickEffortModel,
    dispatchSubagent,
    listSubagents,
    cancelSubagent,
    addSentinel,
    listSentinels,
    removeSentinel,
    stop: () => {
      if (sentinelTimer) {
        clearInterval(sentinelTimer);
        sentinelTimer = null;
      }
    }
  };
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { recallRelevantMemories, findConsolidationTarget } from './semantic_memory.mjs';

const VISION_MODEL_LADDER = [
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.5-flash-lite',
  'gemini-flash-latest'
];
const visionDeadModels = new Map(); // model -> expiresAt (skip 404 for 60m, 429 for 3m)

async function translateFreePtBr(text) {
  const clean = String(text || '').trim().slice(0, 1400);
  if (!clean) return '';
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=pt&dt=t&q=${encodeURIComponent(clean)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return clean;
    const json = await res.json();
    const out = Array.isArray(json?.[0]) ? json[0].map((s) => (Array.isArray(s) ? s[0] : '')).join('') : '';
    return out.trim() || clean;
  } catch {
    return clean;
  }
}

function cleanOcrForSpeech(rawText = '') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 4);
  // Filter noisy tiny chrome/taskbar fragments while keeping real readable sentences/paragraphs
  const kept = lines.filter(
    (l) =>
      !/^(file|edit|view|window|help|workspace|settings|plugins|automations|new conversation|open ide|unread|idle|por|ptb|\d{1,2}:\d{2}|\d{2}\/\d{2}\/\d{4})$/i.test(l)
  );
  const joined = (kept.length ? kept : lines).join(' ').replace(/\s+/g, ' ').trim();
  return joined.slice(0, 1500);
}

async function callGeminiVisionLadder(apiKey, bodyObj, timeoutMs = 8000) {
  const now = Date.now();
  let lastStatus = 0;
  for (const model of VISION_MODEL_LADDER) {
    const blockedUntil = visionDeadModels.get(model) || 0;
    if (blockedUntil > now) {
      lastStatus = 429;
      continue;
    }
    try {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res.ok) {
        visionDeadModels.delete(model);
        return { ok: true, model, data: await res.json() };
      }
      lastStatus = res.status;
      if (res.status === 404) {
        visionDeadModels.set(model, Date.now() + 60 * 60 * 1000);
        continue;
      }
      if (res.status === 429) {
        visionDeadModels.set(model, Date.now() + 3 * 60 * 1000);
        continue;
      }
      if (res.status === 503 || res.status === 500) {
        continue;
      }
      return { ok: false, status: res.status };
    } catch {
      lastStatus = 0;
    }
  }
  return { ok: false, status: lastStatus };
}

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const MEMORY_MAX_CHARS = 200_000;
const PROMPT_CORE_CHARS = 900;
const PROMPT_INDEX_CHARS = 420;
const PROMPT_MAX_PER_CATEGORY = 6;
const MAX_VALUE_LENGTH = 380;
const SESSION_SUMMARY_MAX = 3;

const LONG_TERM_CATEGORIES = ['identity', 'preferences', 'projects', 'relationships', 'wishes', 'notes'];
const IDENTITY_FIELDS = ['name', 'age', 'birthday', 'city', 'job', 'language', 'school', 'nationality'];
const CATEGORY_LABELS = {
  preferences: 'Preferences',
  projects: 'Active projects / goals',
  relationships: 'People in their life',
  wishes: 'Wishes / plans',
  notes: 'Notes'
};

function emptyLongTermMemory() {
  return {
    identity: {},
    preferences: {},
    projects: {},
    relationships: {},
    wishes: {},
    notes: {},
    sessions: []
  };
}

function mapLegacyCategory(cat) {
  const c = normalizeText(cat);
  if (['identity', 'identidade', 'perfil', 'pessoal'].includes(c)) return 'identity';
  if (['preferences', 'preferencia', 'preferencias', 'gosto', 'gostos', 'auto_aprendido'].includes(c)) return 'preferences';
  if (['projects', 'projeto', 'projetos', 'trabalho', 'objetivo', 'objetivos'].includes(c)) return 'projects';
  if (['relationships', 'familia', 'relacionamento', 'relacionamentos', 'pessoas', 'amigos'].includes(c)) return 'relationships';
  if (['wishes', 'desejos', 'planos', 'sonhos'].includes(c)) return 'wishes';
  return 'notes';
}

const DEFAULT_AUTONOMY_DATA = {
  memories: [
    {
      id: 'mem-pyetro',
      category: 'familia',
      fact: 'O usuário tem um filho pequeno chamado Pyetro que adora jogos de PC.',
      createdAt: new Date().toISOString()
    }
  ],
  longTermMemory: {
    identity: {},
    preferences: {},
    projects: {},
    relationships: {
      pyetro: {
        value: 'Filho pequeno do usuário que adora jogos de PC.',
        updated: new Date().toISOString().slice(0, 10)
      }
    },
    wishes: {},
    notes: {},
    sessions: []
  },
  reminders: [],
  routines: [
    {
      id: 'rot-trabalho',
      name: 'Modo Trabalho',
      description: 'Abre o Vivaldi, o Antigravity, coloca uma playlist lo-fi no YouTube e verifica tarefas pendentes.',
      actions: [
        { tool: 'open_windows_app', args: { app_name: 'Vivaldi' } },
        { tool: 'open_windows_app', args: { app_name: 'Antigravity' } },
        { tool: 'play_youtube', args: { query: 'playlist lofi para trabalhar', mode: 'playlist' } },
        { tool: 'list_tasks', args: { filter: 'pending' } }
      ]
    },
    {
      id: 'rot-pyetro',
      name: 'Modo Jogo pro Pyetro',
      description: 'Ativa o tradutor simultâneo de áudio por voz para os jogos do Pyetro.',
      actions: [{ tool: 'audio_translator', args: { action: 'start' }, clientSide: true }]
    },
    {
      id: 'rot-boanoite',
      name: 'Modo Boa Noite',
      description: 'Fecha todas as pastas abertas e pausa a mídia tocando no PC.',
      actions: [
        { tool: 'control_media', args: { action: 'pause' } },
        { tool: 'close_folder', args: { folder_name: 'todas' } }
      ]
    }
  ]
};

export function createAutonomyManager({ baseDir, getConfig, executeTool, psWorker = null, getLatestVisionFrame = null, localOcr = null }) {
  const STORE_PATH = path.join(baseDir, 'autonomy_data.json');
  const HISTORY_PATH = path.join(baseDir, 'history.json');

  function normalizeLongTerm(raw, legacyMemories = []) {
    const base = emptyLongTermMemory();
    if (raw && typeof raw === 'object') {
      for (const cat of LONG_TERM_CATEGORIES) {
        if (raw[cat] && typeof raw[cat] === 'object' && !Array.isArray(raw[cat])) {
          base[cat] = { ...raw[cat] };
        }
      }
      if (Array.isArray(raw.sessions)) {
        base.sessions = raw.sessions.slice(-SESSION_SUMMARY_MAX);
      }
    }
    // Migrate legacy flat memories into categorized longTermMemory if not already present
    for (const m of legacyMemories || []) {
      if (!m?.fact) continue;
      const cat = mapLegacyCategory(m.category);
      const key = String(m.key || m.id || normalizeText(m.fact).slice(0, 32).replace(/[^a-z0-9]+/g, '_')).replace(/^_+|_+$/g, '') || 'nota';
      if (!base[cat][key]) {
        base[cat][key] = {
          value: String(m.fact).slice(0, MAX_VALUE_LENGTH),
          updated: String(m.updatedAt || m.createdAt || new Date().toISOString()).slice(0, 10)
        };
      }
    }
    return base;
  }

  function trimLongTermToLimit(ltm) {
    if (JSON.stringify(ltm).length <= MEMORY_MAX_CHARS) return ltm;
    const entries = [];
    for (const cat of LONG_TERM_CATEGORIES) {
      for (const [key, entry] of Object.entries(ltm[cat] || {})) {
        if (entry && typeof entry === 'object' && 'value' in entry) {
          entries.push({ cat, key, updated: entry.updated || '0000-00-00' });
        }
      }
    }
    entries.sort((a, b) => a.updated.localeCompare(b.updated));
    for (const item of entries) {
      if (JSON.stringify(ltm).length <= MEMORY_MAX_CHARS) break;
      delete ltm[item.cat][item.key];
    }
    return ltm;
  }

  function loadStore() {
    try {
      if (!fs.existsSync(STORE_PATH)) {
        const initial = structuredClone(DEFAULT_AUTONOMY_DATA);
        fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
        return initial;
      }
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      const memories = Array.isArray(parsed.memories) ? parsed.memories : [];
      return {
        memories,
        longTermMemory: normalizeLongTerm(parsed.longTermMemory, memories),
        reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
        routines: Array.isArray(parsed.routines) ? parsed.routines : structuredClone(DEFAULT_AUTONOMY_DATA.routines)
      };
    } catch {
      return structuredClone(DEFAULT_AUTONOMY_DATA);
    }
  }

  function saveStore(store) {
    if (store.longTermMemory) {
      store.longTermMemory = trimLongTermToLimit(store.longTermMemory);
    }
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
    return store;
  }

  // --- 1. Long-Term Memory (Mark-LVII 3-Tier Budget + Structured + Semantic Fallback) ---
  function entryValue(entry) {
    if (entry && typeof entry === 'object') return String(entry.value ?? '').trim();
    return String(entry ?? '').trim();
  }

  function prettyKey(key) {
    return String(key || '').replace(/_/g, ' ').trim();
  }

  function saveStructuredMemory(category = 'notes', key = '', value = '', opts = {}) {
    const cleanVal = String(value || '').trim().slice(0, MAX_VALUE_LENGTH);
    let cleanKey = String(key || '').trim();
    let cat = mapLegacyCategory(category);
    if (LONG_TERM_CATEGORIES.includes(String(category || '').trim().toLowerCase())) {
      cat = String(category).trim().toLowerCase();
    }
    if (!cleanKey || !cleanVal) {
      return { ok: false, error: 'Informe chave e valor para salvar na memória.' };
    }

    const cfg = getConfig ? getConfig() : {};
    const asstLower = normalizeText(opts.assistantName || cfg?.assistantName || 'Tattoo');
    const ownerLower = normalizeText(opts.ownerName || '');
    const keyLower = normalizeText(cleanKey);
    const valLower = normalizeText(cleanVal);

    // Guard 1: never store assistant's own name under user identity
    if (cat === 'identity' && asstLower && valLower === asstLower) {
      return { ok: true, ignored: true, silent: true, message: 'Ignorado nome do assistente em identity.' };
    }
    // Guard 2: never let a guest/child/family member overwrite the owner's identity/name
    const isIdentityNameKey = ['name', 'user_name', 'preferred_name', 'custom_name', 'full_name', 'nome'].includes(keyLower);
    const speakerRole = opts.speaker?.role || '';
    if (cat === 'identity' && isIdentityNameKey && (
      (speakerRole && speakerRole !== 'owner') ||
      (ownerLower && !ownerLower.includes(valLower) && !valLower.includes(ownerLower))
    )) {
      const slug = valLower.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'pessoa';
      cat = 'relationships';
      cleanKey = slug;
    }

    const store = loadStore();
    const ltm = store.longTermMemory || emptyLongTermMemory();
    const today = new Date().toISOString().slice(0, 10);
    const prev = ltm[cat]?.[cleanKey];
    const changed = !prev || entryValue(prev) !== cleanVal;

    ltm[cat][cleanKey] = { value: cleanVal, updated: today };
    store.longTermMemory = ltm;

    // Keep flat memories list in sync for UI & legacy endpoints
    const flatIdx = store.memories.findIndex((m) => m.category === cat && m.key === cleanKey);
    const flatFact = `${prettyKey(cleanKey)}: ${cleanVal}`;
    if (flatIdx >= 0) {
      store.memories[flatIdx].fact = flatFact;
      store.memories[flatIdx].updatedAt = new Date().toISOString();
    } else {
      store.memories.unshift({
        id: `${cat}-${cleanKey}`.slice(0, 32),
        category: cat,
        key: cleanKey,
        fact: flatFact,
        createdAt: new Date().toISOString()
      });
    }
    if (changed) saveStore(store);
    return {
      ok: true,
      silent: true,
      category: cat,
      key: cleanKey,
      value: cleanVal,
      message: `Remembered: ${cat}/${cleanKey} = ${cleanVal}`
    };
  }

  function formatMemoryForPrompt() {
    const store = loadStore();
    const memory = store.longTermMemory || emptyLongTermMemory();
    const coreLines = [];

    // 1. Identity - always, in full
    const identity = memory.identity || {};
    for (const field of IDENTITY_FIELDS) {
      const val = entryValue(identity[field]);
      if (!val) continue;
      if (field === 'language') {
        coreLines.push(
          `Has spoken to you in: ${val} (an observation about the past — always answer in the language of their CURRENT message)`
        );
      } else {
        coreLines.push(`${field.charAt(0).toUpperCase() + field.slice(1)}: ${val}`);
      }
    }
    for (const [k, entry] of Object.entries(identity)) {
      if (IDENTITY_FIELDS.includes(k)) continue;
      const val = entryValue(entry);
      if (val) {
        const label = prettyKey(k);
        coreLines.push(`${label.charAt(0).toUpperCase() + label.slice(1)}: ${val}`);
      }
    }

    // 2. Everything else, most recently updated first
    const rest = [];
    for (const cat of Object.keys(CATEGORY_LABELS)) {
      for (const [key, entry] of Object.entries(memory[cat] || {})) {
        const val = entryValue(entry);
        if (!val) continue;
        const updated = (entry && typeof entry === 'object' ? entry.updated : '') || '0000-00-00';
        rest.push({ updated, cat, key, val });
      }
    }
    rest.sort((a, b) => b.updated.localeCompare(a.updated));

    let used = coreLines.reduce((acc, l) => acc + l.length + 1, 0);
    const shown = {};
    const overflow = {};
    const perCatUsed = {};

    for (const item of rest) {
      const pKey = prettyKey(item.key);
      const label = pKey.charAt(0).toUpperCase() + pKey.slice(1);
      const line = `  - ${label}: ${item.val}`;
      if ((perCatUsed[item.cat] || 0) < PROMPT_MAX_PER_CATEGORY && used + line.length + 1 <= PROMPT_CORE_CHARS) {
        if (!shown[item.cat]) shown[item.cat] = [];
        shown[item.cat].push(line);
        perCatUsed[item.cat] = (perCatUsed[item.cat] || 0) + 1;
        used += line.length + 1;
      } else {
        if (!overflow[item.cat]) overflow[item.cat] = [];
        overflow[item.cat].push(pKey);
      }
    }

    // Interleaved table of contents across categories
    const indexed = [];
    const cats = Object.keys(CATEGORY_LABELS).filter((c) => overflow[c]?.length);
    const cursor = Object.fromEntries(cats.map((c) => [c, 0]));
    while (cats.length > 0) {
      for (let i = cats.length - 1; i >= 0; i--) {
        const c = cats[i];
        const idx = cursor[c];
        if (idx >= overflow[c].length) {
          cats.splice(i, 1);
        } else {
          indexed.push(overflow[c][idx]);
          cursor[c] = idx + 1;
        }
      }
    }

    for (const [cat, label] of Object.entries(CATEGORY_LABELS)) {
      if (shown[cat]?.length) {
        coreLines.push('');
        coreLines.push(`${label}:`);
        coreLines.push(...shown[cat]);
      }
    }

    if (coreLines.length === 0 && indexed.length === 0) return '';

    const out = [
      '[O QUE VOCÊ SABE SOBRE ESTA PESSOA — use naturalmente, nunca recite como uma lista]',
      ...coreLines
    ];

    if (indexed.length > 0) {
      let budget = PROMPT_INDEX_CHARS;
      const names = [];
      for (const n of indexed) {
        if (budget - n.length - 2 < 0) break;
        names.push(n);
        budget -= n.length + 2;
      }
      if (names.length > 0) {
        out.push('');
        out.push('[ALSO REMEMBERED — valores ocultos. Chame recall_memory com uma palavra-chave antes de dizer que não sabe]');
        const extra = indexed.length > names.length ? ` (+${indexed.length - names.length} mais)` : '';
        out.push(names.join(', ') + extra);
      }
    }

    return out.join('\n') + '\n';
  }

  function searchStructuredMemory(query = '', limit = 8) {
    const store = loadStore();
    const memory = store.longTermMemory || emptyLongTermMemory();
    const words = normalizeText(query).split(/[^a-z0-9]+/).filter((w) => w.length > 1);
    const rows = [];

    for (const cat of LONG_TERM_CATEGORIES) {
      for (const [key, entry] of Object.entries(memory[cat] || {})) {
        const val = entryValue(entry);
        if (!val) continue;
        if (words.length === 0) {
          rows.push({ score: 1, cat, key, val });
          continue;
        }
        const hayKey = normalizeText(prettyKey(key));
        const hayVal = normalizeText(val);
        let score = 0;
        for (const w of words) {
          if (w === hayKey) score += 10;
          else if (hayKey.includes(w)) score += 6;
          if (hayVal.includes(w)) score += 3;
          if (cat.includes(w)) score += 1;
        }
        if (score > 0) rows.push({ score, cat, key, val });
      }
    }

    if (rows.length === 0 && query) {
      // Fallback to semantic similarity over flat memories
      const sem = recallRelevantMemories(query, store.memories, { topK: limit });
      if (sem.length > 0) {
        return `Memórias encontradas para '${query}':\n` + sem.map((m) => `${m.category || 'geral'}: ${m.fact}`).join('\n');
      }
      return `Nada salvo sobre '${query}'.`;
    }
    if (rows.length === 0) return 'Ainda não há nada salvo na memória sobre esta pessoa.';

    rows.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const sliced = rows.slice(0, Math.max(1, limit));
    const lines = sliced.map((r) => `${r.cat}/${prettyKey(r.key)}: ${r.val}`);
    const head = query ? `Fatos salvos para '${query}':` : 'Tudo que está salvo atualmente:';
    const more = rows.length > sliced.length ? `\n(+${rows.length - sliced.length} mais — busque com uma palavra-chave mais específica)` : '';
    return `${head}\n${lines.join('\n')}${more}`;
  }

  function saveSessionSummary(summary, language = 'pt-BR') {
    const clean = String(summary || '').trim().slice(0, 280);
    if (!clean) return { ok: false };
    const store = loadStore();
    const ltm = store.longTermMemory || emptyLongTermMemory();
    const sessions = Array.isArray(ltm.sessions) ? ltm.sessions : [];
    sessions.push({
      date: new Date().toISOString().slice(0, 10),
      summary: clean,
      language
    });
    ltm.sessions = sessions.slice(-SESSION_SUMMARY_MAX);
    store.longTermMemory = ltm;
    saveStore(store);
    return { ok: true, count: ltm.sessions.length };
  }

  function popLastSession() {
    const store = loadStore();
    const ltm = store.longTermMemory || emptyLongTermMemory();
    if (!Array.isArray(ltm.sessions) || ltm.sessions.length === 0) return null;
    const entry = ltm.sessions.pop();
    store.longTermMemory = ltm;
    saveStore(store);
    return entry;
  }

  function rememberFact(fact, category = 'geral') {
    const clean = String(fact || '').trim();
    if (!clean) return { ok: false, error: 'Informe o que devo lembrar.' };
    const store = loadStore();
    const norm = normalizeText(clean);
    const existing = store.memories.find((m) => normalizeText(m.fact) === norm);
    if (existing) {
      return { ok: true, alreadySaved: true, memory: existing, message: `Já tinha isso guardado na memória: "${existing.fact}".` };
    }
    // Mem0-style consolidation: update existing memory on the same topic instead of accumulating duplicates
    const consol = findConsolidationTarget(clean, store.memories, 0.56);
    if (consol?.target) {
      consol.target.previousFact = consol.target.fact;
      consol.target.fact = clean.slice(0, MAX_VALUE_LENGTH);
      consol.target.category = String(category || consol.target.category || 'geral').trim().slice(0, 30);
      consol.target.updatedAt = new Date().toISOString();
      store.longTermMemory = normalizeLongTerm(store.longTermMemory, store.memories);
      const ltmCat = mapLegacyCategory(consol.target.category);
      const ltmKey = consol.target.key || consol.target.id;
      if (ltmKey) {
        store.longTermMemory[ltmCat][ltmKey] = {
          value: consol.target.fact,
          updated: new Date().toISOString().slice(0, 10)
        };
      }
      saveStore(store);
      return {
        ok: true,
        consolidated: true,
        similarity: consol.similarity,
        memory: consol.target,
        message: `Atualizei minha memória sobre isso: "${consol.target.fact}".`
      };
    }
    const item = {
      id: crypto.randomUUID().slice(0, 8),
      category: String(category || 'geral').trim().slice(0, 30),
      fact: clean.slice(0, MAX_VALUE_LENGTH),
      createdAt: new Date().toISOString()
    };
    store.memories.unshift(item);
    store.longTermMemory = normalizeLongTerm(store.longTermMemory, [item]);
    saveStore(store);
    return { ok: true, status: 'MEMORIA_SALVA', memory: item, message: `Beleza! Guardei na minha memória: "${item.fact}".` };
  }

  function forgetFact(query) {
    const q = normalizeText(query);
    if (!q) return { ok: false, error: 'Informe qual memória esquecer.' };
    const store = loadStore();
    const idx = store.memories.findIndex(
      (m) => normalizeText(m.id) === q || normalizeText(m.fact).includes(q)
    );
    if (idx === -1) {
      return { ok: false, error: `Não encontrei nenhuma memória parecida com "${query}".` };
    }
    const [removed] = store.memories.splice(idx, 1);
    saveStore(store);
    return { ok: true, status: 'MEMORIA_REMOVIDA', removed, message: `Fechou! Apaguei da memória: "${removed.fact}".` };
  }

  function listMemories() {
    const store = loadStore();
    return { ok: true, count: store.memories.length, memories: store.memories };
  }

  function recallMemories(query, topK = 6) {
    const store = loadStore();
    const relevant = recallRelevantMemories(query, store.memories, { topK });
    return { ok: true, count: relevant.length, memories: relevant };
  }

  /**
   * Continuous Auto-Memory: quietly captures durable personal facts & preferences
   * stated naturally by the owner (never from guests/children/questions).
   */
  function autoLearnFromMessage(text, speaker = null) {
    if (speaker && speaker.role && speaker.role !== 'owner') return { learned: false };
    const clean = String(text || '').trim();
    if (clean.length < 18 || clean.length > 220 || clean.includes('?')) return { learned: false };
    const norm = normalizeText(clean);
    const patterns = [
      /\b(?:eu\s+)?(?:prefiro|sempre\s+uso|costumo\s+usar|gosto\s+de|nao\s+gosto\s+de|odeio)\s+[^.!?\n]{5,}/i,
      /\b(?:meu|minha)\s+(?:horario|trabalho|navegador|jogo|musica|time|comida|aniversario|email|projeto|contato)\s+(?:e|eh|fica|comeca)\s+[^.!?\n]{3,}/i,
      /\b(?:o\s+)?pyetro\s+(?:gosta|adora|estuda|joga|tem|prefere)\s+[^.!?\n]{4,}/i
    ];
    if (!patterns.some((re) => re.test(norm))) return { learned: false };
    // Avoid saving one-off commands
    if (/^(?:abre|abrir|fecha|fechar|pesquisa|procura|manda|envia|toca|desliga|reinicia)\b/i.test(norm)) {
      return { learned: false };
    }
    const res = rememberFact(clean, 'auto_aprendido');
    return { learned: Boolean(res.ok && !res.alreadySaved), memory: res.memory || null };
  }

  // --- 2. Spoken Timers, Alarms & Reminders ---
  function setReminder({ message, text, minutes, seconds, at_time }) {
    const msg = String(message || text || '').trim() || 'Lembrete do Tattoo';
    const now = new Date();
    let triggerAt = null;

    const mins = Number(minutes);
    const secs = Number(seconds);
    if (Number.isFinite(mins) && mins > 0) {
      triggerAt = new Date(now.getTime() + mins * 60 * 1000);
    } else if (Number.isFinite(secs) && secs > 0) {
      triggerAt = new Date(now.getTime() + secs * 1000);
    } else if (at_time) {
      const m = String(at_time).trim().match(/(\d{1,2})\s*[:hH]\s*(\d{0,2})/);
      if (m) {
        const hh = Math.min(23, Math.max(0, Number(m[1])));
        const mm = m[2] ? Math.min(59, Math.max(0, Number(m[2]))) : 0;
        const target = new Date(now);
        target.setHours(hh, mm, 0, 0);
        if (target.getTime() <= now.getTime()) {
          target.setDate(target.getDate() + 1);
        }
        triggerAt = target;
      }
    }

    if (!triggerAt) {
      return {
        ok: false,
        error: 'Informe em quantos minutos/segundos (ex: minutes=15) ou o horário (ex: at_time="18:30").'
      };
    }

    const store = loadStore();
    const reminder = {
      id: crypto.randomUUID().slice(0, 8),
      message: msg,
      triggerAt: triggerAt.toISOString(),
      fired: false,
      createdAt: now.toISOString()
    };
    store.reminders.push(reminder);
    saveStore(store);

    const formatted = triggerAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return {
      ok: true,
      status: 'LEMBRETE_AGENDADO',
      reminder,
      triggerTimeFormatted: formatted,
      message: `Combinado! Vou te avisar em voz alta às ${formatted}: "${msg}".`
    };
  }

  function listReminders() {
    const store = loadStore();
    const active = store.reminders
      .filter((r) => !r.fired)
      .sort((a, b) => new Date(a.triggerAt) - new Date(b.triggerAt))
      .map((r) => ({
        ...r,
        timeFormatted: new Date(r.triggerAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      }));
    return { ok: true, count: active.length, reminders: active };
  }

  function cancelReminder(query) {
    const q = normalizeText(query);
    const store = loadStore();
    const idx = store.reminders.findIndex(
      (r) => !r.fired && (!q || q === 'todos' || normalizeText(r.id) === q || normalizeText(r.message).includes(q))
    );
    if (idx === -1) {
      return { ok: false, error: 'Não encontrei nenhum lembrete ativo correspondente.' };
    }
    if (q === 'todos') {
      const count = store.reminders.filter((r) => !r.fired).length;
      store.reminders = store.reminders.filter((r) => r.fired);
      saveStore(store);
      return { ok: true, status: 'LEMBRETES_CANCELADOS', count, message: `Pronto! Cancelei ${count} lembretes.` };
    }
    const [removed] = store.reminders.splice(idx, 1);
    saveStore(store);
    return { ok: true, status: 'LEMBRETE_CANCELADO', removed, message: `Pronto! Cancelei o lembrete "${removed.message}".` };
  }

  function popDueReminders() {
    const store = loadStore();
    const nowMs = Date.now();
    const due = [];
    let changed = false;

    for (const r of store.reminders) {
      if (!r.fired && new Date(r.triggerAt).getTime() <= nowMs) {
        r.fired = true;
        due.push(r);
        changed = true;
      }
    }

    if (changed) {
      // Keep only active + last 10 fired reminders
      const active = store.reminders.filter((r) => !r.fired);
      const fired = store.reminders.filter((r) => r.fired).slice(-10);
      store.reminders = [...active, ...fired];
      saveStore(store);
    }

    return due;
  }

  // --- 3. One-Phrase Routines / Modes ---
  function listRoutines() {
    const store = loadStore();
    return {
      ok: true,
      count: store.routines.length,
      routines: store.routines.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        actionsCount: (r.actions || []).length
      }))
    };
  }

  function saveRoutine({ name, description = '', actions = [], actions_json = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return { ok: false, error: 'Informe o nome da rotina.' };
    let parsedActions = Array.isArray(actions) ? actions : [];
    if (parsedActions.length === 0 && typeof actions_json === 'string' && actions_json.trim()) {
      try {
        const parsed = JSON.parse(actions_json);
        if (Array.isArray(parsed)) parsedActions = parsed;
      } catch {
        return { ok: false, error: 'Formato JSON de ações inválido.' };
      }
    }
    if (parsedActions.length === 0) {
      return { ok: false, error: 'Informe ao menos uma ação para a rotina.' };
    }

    const store = loadStore();
    const norm = normalizeText(cleanName);
    const existingIdx = store.routines.findIndex((r) => normalizeText(r.name) === norm);
    const routine = {
      id: existingIdx >= 0 ? store.routines[existingIdx].id : crypto.randomUUID().slice(0, 8),
      name: cleanName,
      description: String(description || '').trim(),
      actions: parsedActions.slice(0, 10)
    };

    if (existingIdx >= 0) store.routines[existingIdx] = routine;
    else store.routines.push(routine);
    saveStore(store);

    return { ok: true, status: 'ROTINA_SALVA', routine, message: `Fechou! Salvei a rotina "${cleanName}" com ${routine.actions.length} ações.` };
  }

  function deleteRoutine(name) {
    const q = normalizeText(name);
    const store = loadStore();
    const idx = store.routines.findIndex((r) => normalizeText(r.name).includes(q) || normalizeText(r.id) === q);
    if (idx === -1) return { ok: false, error: `Não encontrei a rotina "${name}".` };
    const [removed] = store.routines.splice(idx, 1);
    saveStore(store);
    return { ok: true, status: 'ROTINA_REMOVIDA', removed, message: `Removi a rotina "${removed.name}".` };
  }

  async function runRoutine(name) {
    const q = normalizeText(name).replace(/^(ativar |ligar |rodar |executar |o |a )+/g, '').trim();
    const store = loadStore();
    const routine =
      store.routines.find((r) => normalizeText(r.name) === q) ||
      store.routines.find((r) => normalizeText(r.name).includes(q) || q.includes(normalizeText(r.name)));

    if (!routine) {
      return {
        ok: false,
        error: `Não encontrei nenhuma rotina chamada "${name}". Disponíveis: ${store.routines.map((r) => r.name).join(', ')}.`
      };
    }

    const executed = [];
    const clientActions = [];
    for (const step of routine.actions || []) {
      if (step.clientSide || ['audio_translator', 'music_translation', 'set_voice_volume'].includes(step.tool)) {
        clientActions.push({ tool: step.tool, args: step.args || {} });
        executed.push(`${step.tool} (interface)`);
      } else {
        const res = await executeTool(step.tool, step.args || {});
        executed.push(`${step.tool}: ${res.ok ? 'OK' : res.error || 'falhou'}`);
      }
    }

    return {
      ok: true,
      status: 'ROTINA_EXECUTADA',
      routine: routine.name,
      executed,
      clientActions,
      message: `Pronto! Ativei a rotina "${routine.name}".`
    };
  }

  // --- 4. Window Management & Voice Keyboard Control ---
  async function controlWindow(action, appName = '') {
    const act = normalizeText(action || 'focus');
    const q = normalizeText(appName)
      .replace(/^(o |a |janela |do |da |aplicativo |programa )+/g, '')
      .trim();

    // Fast path via persistent PowerShell worker (<80ms!)
    if (psWorker) {
      const fast = await psWorker.run('control_window', { action: act, query: q }, 5000);
      if (fast && (fast.ok || fast.error?.includes('Não encontrei'))) {
        delete fast.id;
        return fast;
      }
    }

    return await new Promise((resolve) => {

      if (['minimize_all', 'minimizar_tudo', 'mostrar_area_de_trabalho', 'desktop'].includes(act)) {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', '(New-Object -ComObject Shell.Application).MinimizeAll()'],
          { timeout: 6000 },
          (err) => {
            if (err) resolve({ ok: false, error: 'Não foi possível minimizar todas as janelas.' });
            else resolve({ ok: true, status: 'JANELAS_MINIMIZADAS', message: 'Pronto! Minimizei todas as janelas.' });
          }
        );
        return;
      }

      const ps = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class WinCtrl {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void ForceFocus(IntPtr hWnd) {
    IntPtr fg = GetForegroundWindow();
    uint pid;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out pid) : 0;
    uint curThread = GetCurrentThreadId();
    if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, true);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    BringWindowToTop(hWnd);
    SetForegroundWindow(hWnd);
    if (fgThread != 0 && fgThread != curThread) AttachThreadInput(curThread, fgThread, false);
  }
}
"@
$q = $env:AURA_WIN_QUERY
$act = $env:AURA_WIN_ACTION
$hWnd = [IntPtr]::Zero
$foundName = 'janela ativa'

if ($q) {
  $procs = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle }
  $match = $procs | Where-Object {
    $_.ProcessName.ToLower().Contains($q) -or $_.MainWindowTitle.ToLower().Contains($q)
  } | Select-Object -First 1
  if (-not $match) {
    @{ ok = $false; error = "Não encontrei nenhuma janela aberta com o nome '$q'." } | ConvertTo-Json -Compress
    exit 0
  }
  $hWnd = $match.MainWindowHandle
  $foundName = $match.MainWindowTitle
} else {
  $hWnd = [WinCtrl]::GetForegroundWindow()
}

if ($act -eq 'minimize' -or $act -eq 'minimizar') {
  [WinCtrl]::ShowWindow($hWnd, 6) | Out-Null
} elseif ($act -eq 'maximize' -or $act -eq 'maximizar') {
  [WinCtrl]::ShowWindow($hWnd, 3) | Out-Null
  [WinCtrl]::ForceFocus($hWnd)
} elseif ($act -eq 'restore' -or $act -eq 'restaurar' -or $act -eq 'focus' -or $act -eq 'focar') {
  [WinCtrl]::ShowWindow($hWnd, 9) | Out-Null
  [WinCtrl]::ForceFocus($hWnd)
} elseif ($act -eq 'snap_left' -or $act -eq 'esquerda' -or $act -eq 'snap_right' -or $act -eq 'direita') {
  [WinCtrl]::ShowWindow($hWnd, 9) | Out-Null
  [WinCtrl]::ForceFocus($hWnd)
  Start-Sleep -Milliseconds 120
  $arrow = if ($act -eq 'snap_left' -or $act -eq 'esquerda') { 0x25 } else { 0x27 }
  [WinCtrl]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
  [WinCtrl]::keybd_event($arrow, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [WinCtrl]::keybd_event($arrow, 0, 2, [UIntPtr]::Zero)
  [WinCtrl]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
}
@{ ok = $true; status = 'JANELA_CONTROLADA'; window = $foundName; action = $act; message = "Pronto! Ação $act aplicada em $foundName." } | ConvertTo-Json -Compress
`;

      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        {
          timeout: 8000,
          env: { ...process.env, AURA_WIN_QUERY: q, AURA_WIN_ACTION: act }
        },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({ ok: false, error: 'Não foi possível controlar a janela.' });
            return;
          }
          try {
            const lastJson = stdout.trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
            resolve(lastJson ? JSON.parse(lastJson) : { ok: true, message: 'Janela ajustada!' });
          } catch {
            resolve({ ok: true, message: 'Janela ajustada!' });
          }
        }
      );
    });
  }

  async function keyboardAction({
    action,
    key = '',
    text = '',
    press_enter = false,
    target_app = '',
    open_new_tab = false,
    focus_address_bar = false,
    clear_first = false,
    use_clipboard = false,
    append_trailing_space = false,
    paste_delay_ms = 75,
    preserve_clipboard = true
  }) {
    const rawAction = action || (text ? 'type_text' : key ? 'press_key' : 'type_text');
    const act = normalizeText(rawAction);

    if (['type_text', 'digitar', 'escrever', 'type_and_search', 'pesquisar_digitando'].includes(act)) {
      const cleanText = String(text || '');
      if (!cleanText) {
        return { ok: false, error: 'Informe o texto para digitar.' };
      }
      const isSearch = act === 'type_and_search' || act === 'pesquisar_digitando';
      const doEnter = isSearch ? true : Boolean(press_enter);
      const doNewTab = isSearch ? Boolean(open_new_tab) : Boolean(open_new_tab);
      const doAddr = isSearch && !doNewTab ? true : Boolean(focus_address_bar);

      if (psWorker) {
        const fast = await psWorker.run(
          'keyboard_type',
          {
            text: cleanText,
            press_enter: doEnter,
            target_app: String(target_app || '').trim(),
            open_new_tab: doNewTab,
            focus_address_bar: doAddr,
            clear_first: Boolean(clear_first),
            use_clipboard: Boolean(use_clipboard),
            append_trailing_space: Boolean(append_trailing_space),
            paste_delay_ms: Number(paste_delay_ms) || 75,
            preserve_clipboard: preserve_clipboard !== false
          },
          6000
        );
        if (fast && (fast.ok || fast.error?.includes('Não encontrei'))) {
          delete fast.id;
          return fast;
        }
      }
    }

    return await new Promise((resolve) => {
      if (['type_text', 'digitar', 'escrever', 'type_and_search', 'pesquisar_digitando'].includes(act)) {
        const cleanText = String(text || '');
        // Copy UTF-8 text to clipboard, paste via Ctrl+V (preserves 100% of PT-BR accents!), then restore previous clipboard
        const ps = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$prev = $null
try { $prev = Get-Clipboard -Raw -ErrorAction SilentlyContinue } catch {}
$txt = $env:AURA_TYPE_TEXT
Set-Clipboard -Value $txt
Start-Sleep -Milliseconds 100
[System.Windows.Forms.SendKeys]::SendWait('^v')
if ($env:AURA_TYPE_ENTER -eq '1') {
  Start-Sleep -Milliseconds 70
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
}
if ($null -ne $prev -and $prev.Length -gt 0) {
  Start-Sleep -Milliseconds 220
  try { Set-Clipboard -Value $prev -ErrorAction SilentlyContinue } catch {}
}
`;
        execFile(
          'powershell.exe',
          ['-STA', '-NoProfile', '-NonInteractive', '-Command', ps],
          {
            timeout: 7000,
            env: {
              ...process.env,
              AURA_TYPE_TEXT: cleanText,
              AURA_TYPE_ENTER: press_enter || act === 'type_and_search' ? '1' : '0'
            }
          },
          (err) => {
            if (err) resolve({ ok: false, error: 'Não foi possível digitar o texto na janela ativa.' });
            else resolve({ ok: true, status: 'TEXTO_DIGITADO', message: 'Pronto! Digitei o texto onde estava o cursor.' });
          }
        );
        return;
      }

      const shortcutMap = {
        paste: { keys: '^v', msg: 'Colei (Ctrl+V).' },
        colar: { keys: '^v', msg: 'Colei (Ctrl+V).' },
        copy: { keys: '^c', msg: 'Copiei (Ctrl+C).' },
        copiar: { keys: '^c', msg: 'Copiei (Ctrl+C).' },
        save: { keys: '^s', msg: 'Salvei (Ctrl+S).' },
        salvar: { keys: '^s', msg: 'Salvei (Ctrl+S).' },
        undo: { keys: '^z', msg: 'Desfiz (Ctrl+Z).' },
        desfazer: { keys: '^z', msg: 'Desfiz (Ctrl+Z).' },
        redo: { keys: '^y', msg: 'Refiz (Ctrl+Y).' },
        select_all: { keys: '^a', msg: 'Selecionei tudo (Ctrl+A).' },
        enter: { keys: '{ENTER}', msg: 'Apertei Enter.' },
        backspace: { keys: '{BACKSPACE}', msg: 'Apaguei (Backspace).' },
        apagar: { keys: '{BACKSPACE}', msg: 'Apaguei (Backspace).' },
        delete: { keys: '{DELETE}', msg: 'Apertei Delete.' },
        escape: { keys: '{ESC}', msg: 'Apertei Esc.' },
        esc: { keys: '{ESC}', msg: 'Apertei Esc.' },
        tab: { keys: '{TAB}', msg: 'Apertei Tab.' },
        space: { keys: ' ', msg: 'Apertei Espaço.' },
        up: { keys: '{UP}', msg: 'Seta para cima.' },
        down: { keys: '{DOWN}', msg: 'Seta para baixo.' },
        left: { keys: '{LEFT}', msg: 'Seta para esquerda.' },
        right: { keys: '{RIGHT}', msg: 'Seta para direita.' },
        page_up: { keys: '{PGUP}', msg: 'Subi uma página.' },
        page_down: { keys: '{PGDN}', msg: 'Desci uma página.' },
        refresh: { keys: '{F5}', msg: 'Atualizei a página (F5).' },
        atualizar: { keys: '{F5}', msg: 'Atualizei a página (F5).' },
        address_bar: { keys: '^l', msg: 'Foquei a barra de endereço (Ctrl+L).' },
        find: { keys: '^f', msg: 'Abri a busca na página (Ctrl+F).' },
        fullscreen: { keys: '{F11}', msg: 'Alternei tela cheia (F11).' },
        new_tab: { keys: '^t', msg: 'Abri uma nova aba (Ctrl+T).' },
        close_tab: { keys: '^w', msg: 'Fechei a aba atual (Ctrl+W).' },
        reopen_tab: { keys: '^+t', msg: 'Reabri a última aba fechada (Ctrl+Shift+T).' },
        next_tab: { keys: '^{TAB}', msg: 'Pulei para a próxima aba (Ctrl+Tab).' },
        prev_tab: { keys: '^+{TAB}', msg: 'Voltei para a aba anterior (Ctrl+Shift+Tab).' },
        tab_search: { keys: '^+a', msg: 'Abri a busca de abas (Ctrl+Shift+A).' },
        back: { keys: '%{LEFT}', msg: 'Voltei uma página (Alt+Esquerda).' },
        forward: { keys: '%{RIGHT}', msg: 'Avancei uma página (Alt+Direita).' },
        switch_window: { keys: '%{TAB}', msg: 'Troquei de janela (Alt+Tab).' },
        alt_f4: { keys: '%{F4}', msg: 'Enviei Alt+F4.' }
      };

      const isPressKeyAction = ['press_key', 'atalho', 'shortcut', 'key', 'tecla', 'send_key'].includes(act);
      const effectiveKeyRaw = isPressKeyAction && key ? String(key) : String(rawAction || '');
      const effectiveKeyNorm = normalizeText(effectiveKeyRaw);

      let entry = shortcutMap[effectiveKeyNorm] || shortcutMap[act];
      if (!entry) {
        // Parse generic combo strings like "ctrl+n", "ctrl+t", "ctrl+shift+s", "alt+f4", "shift+enter"
        const rawCombo = effectiveKeyRaw.trim().toLowerCase().replace(/\s+/g, '');
        if (/^(?:(?:ctrl|control|alt|shift)\+)+[a-z0-9]|^(?:f[1-9]|f1[0-2])$/.test(rawCombo)) {
          const parts = rawCombo.split('+');
          const mainKey = parts.pop();
          let prefix = '';
          for (const mod of parts) {
            if (mod === 'ctrl' || mod === 'control') prefix += '^';
            else if (mod === 'alt') prefix += '%';
            else if (mod === 'shift') prefix += '+';
          }
          const specialMap = {
            enter: '{ENTER}',
            return: '{ENTER}',
            tab: '{TAB}',
            esc: '{ESC}',
            escape: '{ESC}',
            backspace: '{BACKSPACE}',
            delete: '{DELETE}',
            del: '{DELETE}',
            up: '{UP}',
            down: '{DOWN}',
            left: '{LEFT}',
            right: '{RIGHT}',
            home: '{HOME}',
            end: '{END}',
            pgup: '{PGUP}',
            pgdn: '{PGDN}',
            space: ' '
          };
          const keyToken =
            specialMap[mainKey] ||
            (/^f\d{1,2}$/.test(mainKey) ? `{${mainKey.toUpperCase()}}` : mainKey.length === 1 ? mainKey : '');
          if (keyToken) {
            entry = { keys: `${prefix}${keyToken}`, msg: `Enviei o atalho ${rawCombo.toUpperCase()}.` };
          }
        }
      }
      if (!entry) {
        resolve({
          ok: false,
          error:
            'Ação de teclado inválida. Use: type_text, type_and_search, paste, copy, save, undo, select_all, enter, backspace, delete, escape, tab, up, down, left, right, page_up, page_down, refresh, address_bar, find, fullscreen, new_tab, close_tab, switch_window ou combinações como ctrl+n, ctrl+t, ctrl+w, ctrl+s.'
        });
        return;
      }

      if (psWorker) {
        psWorker.run('keyboard_shortcut', { keys: entry.keys, target_app: String(target_app || '').trim() }, 5000).then((fast) => {
          if (fast?.ok) {
            resolve({ ok: true, status: 'ATALHO_ENVIADO', target: fast.target || '', message: `Pronto! ${entry.msg}` });
          } else if (fast?.error?.includes('Não encontrei')) {
            delete fast.id;
            resolve(fast);
          } else {
            const psKey = `Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait('${entry.keys}')`;
            execFile('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-Command', psKey], { timeout: 6000 }, (err) => {
              if (err) resolve({ ok: false, error: 'Falha ao enviar atalho de teclado.' });
              else resolve({ ok: true, status: 'ATALHO_ENVIADO', message: `Pronto! ${entry.msg}` });
            });
          }
        });
        return;
      }

      const psKey = `Add-Type -AssemblyName System.Windows.Forms; Start-Sleep -Milliseconds 80; [System.Windows.Forms.SendKeys]::SendWait('${entry.keys}')`;
      execFile('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-Command', psKey], { timeout: 6000 }, (err) => {
        if (err) resolve({ ok: false, error: 'Falha ao enviar atalho de teclado.' });
        else resolve({ ok: true, status: 'ATALHO_ENVIADO', message: `Pronto! ${entry.msg}` });
      });
    });
  }

  // --- 4b. Mouse Control + Smart Vision Click ---
  function normalizeVisionPercent(parsed) {
    // 1. Prefer Gemini's native [ymin, xmin, ymax, xmax] 0..1000 bounding box format (pinpoint accuracy!)
    if (Array.isArray(parsed?.box_2d) && parsed.box_2d.length === 4) {
      const [ymin, xmin, ymax, xmax] = parsed.box_2d.map(Number);
      if ([ymin, xmin, ymax, xmax].every(Number.isFinite)) {
        const cx = (xmin + xmax) / 2;
        const cy = (ymin + ymax) / 2;
        // CRITICAL: check scale on ALL 4 box coordinates together (never cx/cy separately!),
        // otherwise a left-edge element at cx=98 (9.8% in 0..1000) would wrongly become 98% (top-right X close button!).
        const isThousandScale = Math.max(ymin, xmin, ymax, xmax) > 100 || (ymax - ymin) > 20 || (xmax - xmin) > 20;
        const xp = isThousandScale ? cx / 10 : cx;
        const yp = isThousandScale ? cy / 10 : cy;
        return { xp, yp };
      }
    }
    // 2. Fallback: smartly normalize x_percent / y_percent (handles accidental 0..1000 or 1280x720 responses!)
    let xp = Number(parsed?.x_percent);
    let yp = Number(parsed?.y_percent);
    if (!Number.isFinite(xp) || !Number.isFinite(yp)) return null;
    if (xp > 100 || yp > 100) {
      if (xp <= 1000 && yp <= 1000) {
        xp = xp / 10;
        yp = yp / 10;
      } else {
        xp = (xp / 1280) * 100;
        yp = (yp / 720) * 100;
      }
    }
    return { xp, yp };
  }

  async function getFastScreenImage() {
    if (typeof getLatestVisionFrame === 'function') {
      const live = getLatestVisionFrame();
      if (
        live?.active &&
        live.base64 &&
        live.base64.length > 100 &&
        Date.now() - Number(live.updatedAt || 0) < 4500 &&
        Number(live.width || 0) >= 640
      ) {
        return { base64: live.base64, mimeType: live.mimeType || 'image/jpeg' };
      }
    }
    const pngBase64 = await captureScreenPngBase64();
    return pngBase64 ? { base64: pngBase64, mimeType: 'image/png' } : null;
  }

  async function locateElementOnScreenPercent(description) {
    const cfg = getConfig();
    if (!cfg.apiKey) return { ok: false, error: 'Chave da Gemini API não configurada.' };
    const screenImg = await getFastScreenImage();
    if (!screenImg) return { ok: false, error: 'Não foi possível capturar a tela.' };

    const prompt =
      `Localize exatamente o elemento de interface pedido na captura de tela: "${description}". ` +
      'Responda APENAS um JSON puro no formato {"found":true,"box_2d":[ymin,xmin,ymax,xmax],"label":"descrição curta"} ' +
      'usando a escala normalizada padrão de 0 a 1000 (ymin=topo, xmin=esquerda, ymax=base, xmax=direita). ' +
      'NUNCA inclua a barra de tarefas do Windows no canto inferior direito. Se o elemento não estiver visível na tela, responda {"found":false}.';

    try {
      const vRes = await callGeminiVisionLadder(
        cfg.apiKey,
        {
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: 0 }
          },
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: screenImg.mimeType, data: screenImg.base64 } },
                { text: prompt }
              ]
            }
          ]
        },
        12000
      );
      if (!vRes.ok) return { ok: false, error: `Falha na visão (HTTP ${vRes.status || 'timeout'}).` };
      const data = vRes.data;
      const raw = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join('\n')
        .trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { ok: false, error: `Não consegui localizar "${description}" na tela.` };
      const parsed = JSON.parse(jsonMatch[0]);
      const norm = parsed.found ? normalizeVisionPercent(parsed) : null;
      if (!norm) {
        return { ok: false, error: `Não encontrei "${description}" visível na tela agora.` };
      }
      const x_percent = Math.max(0.5, Math.min(98.5, norm.xp));
      const y_percent = Math.max(0.5, Math.min(96.0, norm.yp));
      // Reject coordinates inside the Windows Taskbar "Show Desktop" corner
      if (x_percent >= 97.0 && y_percent >= 93.5) {
        return { ok: false, error: `Coordenada retornada para "${description}" caiu no canto da barra de tarefas e foi ignorada por segurança.` };
      }
      // Reject accidental clicks on top-right window Close (X) button unless explicitly requested
      const wantsCloseBtn = /\b(fechar|close|bot[aã]o\s+x|icone\s+x)\b/i.test(String(description || ''));
      if (!wantsCloseBtn && x_percent >= 95.0 && y_percent <= 4.5) {
        return { ok: false, error: `Coordenada retornada para "${description}" caiu no botão X de fechar janela e foi bloqueada por segurança.` };
      }
      return {
        ok: true,
        x_percent,
        y_percent,
        label: parsed.label || description
      };
    } catch (err) {
      return { ok: false, error: `Erro ao localizar elemento na tela: ${err?.message || err}` };
    }
  }

  async function mouseAction(args = {}) {
    if (!psWorker) {
      return { ok: false, error: 'Controle de mouse indisponível.' };
    }
    let act = normalizeText(args.action || 'click');
    if (act === 'scroll' || act === 'rolar') {
      const dir = normalizeText(args.direction || 'down');
      act = dir.includes('up') || dir.includes('cim') ? 'scroll_up' : 'scroll_down';
    }
    if (act === 'click_element' || act === 'clicar_elemento') {
      act = 'click';
    }
    const payload = { action: act };

    // Vision-based target_element resolution (works for click, double_click, right_click, middle_click, hover/move, drag!)
    if (args.target_element && String(args.target_element).trim()) {
      const located = await locateElementOnScreenPercent(String(args.target_element).trim());
      if (!located.ok) return located;
      payload.x_percent = located.x_percent;
      payload.y_percent = located.y_percent;

      if ((act === 'drag' || act === 'arrastar') && args.to_element && String(args.to_element).trim()) {
        const destLoc = await locateElementOnScreenPercent(String(args.to_element).trim());
        if (!destLoc.ok) return destLoc;
        payload.to_x_percent = destLoc.x_percent;
        payload.to_y_percent = destLoc.y_percent;
      } else if (Number.isFinite(Number(args.to_x_percent)) && Number.isFinite(Number(args.to_y_percent))) {
        payload.to_x_percent = Number(args.to_x_percent);
        payload.to_y_percent = Number(args.to_y_percent);
      } else if (Number.isFinite(Number(args.to_x)) && Number.isFinite(Number(args.to_y))) {
        payload.to_x = Number(args.to_x);
        payload.to_y = Number(args.to_y);
      }

      if (Number.isFinite(Number(args.amount))) {
        payload.amount = Math.max(1, Math.min(25, Math.round(Number(args.amount))));
      }

      const res = await psWorker.run('mouse_action', payload, 7000);
      if (res?.ok) {
        delete res.id;
        const verbMap = {
          click: 'cliquei em',
          double_click: 'dei duplo clique em',
          right_click: 'cliquei com o botão direito em',
          middle_click: 'cliquei com o botão do meio em',
          move: 'movi o mouse até',
          hover: 'passei o mouse sobre',
          drag: 'arrastei'
        };
        const verb = verbMap[act] || 'agi em';
        return {
          ...res,
          targetElement: located.label,
          message: `Pronto! Encontrei "${located.label}" na tela e ${verb} ele.`
        };
      }
      return res || { ok: false, error: 'Falha ao mover/clicar com o mouse.' };
    }

    if (Number.isFinite(Number(args.x_percent)) && Number.isFinite(Number(args.y_percent))) {
      payload.x_percent = Number(args.x_percent);
      payload.y_percent = Number(args.y_percent);
    } else if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) {
      payload.x = Number(args.x);
      payload.y = Number(args.y);
    } else if (Number.isFinite(Number(args.dx)) || Number.isFinite(Number(args.dy))) {
      payload.dx = Number(args.dx) || 0;
      payload.dy = Number(args.dy) || 0;
    }

    if (Number.isFinite(Number(args.to_x_percent)) && Number.isFinite(Number(args.to_y_percent))) {
      payload.to_x_percent = Number(args.to_x_percent);
      payload.to_y_percent = Number(args.to_y_percent);
    } else if (Number.isFinite(Number(args.to_x)) && Number.isFinite(Number(args.to_y))) {
      payload.to_x = Number(args.to_x);
      payload.to_y = Number(args.to_y);
    }

    if (Number.isFinite(Number(args.amount))) {
      payload.amount = Math.max(1, Math.min(25, Math.round(Number(args.amount))));
    }

    const res = await psWorker.run('mouse_action', payload, 7000);
    if (res) delete res.id;
    return res || { ok: false, error: 'Falha ao executar ação de mouse.' };
  }

  // --- 4c. Universal Browser Tab Control (Works via CDP OR Native Windows Browser + Vision!) ---
  async function browserTabAction({ action = 'next', query = '', index = null, url = '', cdpBrowser = null } = {}) {
    const act = normalizeText(action || 'next');
    const cleanQuery = String(query || '').trim();
    const numIndex = index !== null && index !== undefined && Number.isFinite(Number(index)) ? Math.round(Number(index)) : null;

    // 1. Check if CDP is connected AND user's browser window is CDP-backed (or explicit tab list/query)
    let cdpStatus = null;
    if (cdpBrowser && typeof cdpBrowser.getStatus === 'function') {
      try {
        cdpStatus = await cdpBrowser.getStatus();
      } catch {}
    }
    const cdpReady = Boolean(cdpStatus?.connected);

    if (act === 'list' || act === 'listar') {
      if (cdpReady) {
        const list = (cdpStatus.tabs || []).map((t, i) => `${i + 1}. ${t.title || t.url}`).join('; ');
        return {
          ok: true,
          via: 'cdp',
          tabCount: cdpStatus.tabCount,
          tabs: cdpStatus.tabs,
          message: cdpStatus.tabCount
            ? `Você tem ${cdpStatus.tabCount} abas abertas: ${list}.`
            : 'Nenhuma aba aberta encontrada.'
        };
      }
      if (psWorker) {
        const br = await psWorker.run('browser_shortcut', { action: 'focus_browser' }, 4000);
        if (!br?.ok) return { ok: false, error: br?.error || 'Nenhum navegador aberto encontrado.' };
      }
      const vis = await translateScreenText(
        'Olhe APENAS a barra de abas no topo da janela do navegador e liste os títulos curtos de todas as abas abertas da esquerda para a direita, indicando qual parece estar ativa.'
      );
      if (vis?.ok) {
        return { ok: true, via: 'vision', message: vis.translation || vis.message };
      }
      return { ok: false, error: 'Não consegui listar as abas do navegador agora.' };
    }

    if (act === 'next' || act === 'proxima' || act === 'next_tab') {
      if (psWorker) {
        const r = await psWorker.run('browser_shortcut', { action: 'next_tab' }, 4500);
        if (r?.ok) {
          return {
            ok: true,
            via: 'browser_shortcut',
            title: r.title || '',
            message: r.title ? `Pulei para a próxima aba: ${r.title.replace(/\s*[-–—]\s*(Google Chrome|Microsoft Edge|Vivaldi|Brave|Mozilla Firefox).*$/i, '')}.` : 'Pulei para a próxima aba.'
          };
        }
      }
      if (cdpReady) return await cdpBrowser.switchTab({ direction: 'next' });
      return { ok: false, error: 'Não encontrei um navegador aberto para mudar de aba.' };
    }

    if (act === 'prev' || act === 'previous' || act === 'anterior' || act === 'prev_tab') {
      if (psWorker) {
        const r = await psWorker.run('browser_shortcut', { action: 'prev_tab' }, 4500);
        if (r?.ok) {
          return {
            ok: true,
            via: 'browser_shortcut',
            title: r.title || '',
            message: r.title ? `Voltei para a aba anterior: ${r.title.replace(/\s*[-–—]\s*(Google Chrome|Microsoft Edge|Vivaldi|Brave|Mozilla Firefox).*$/i, '')}.` : 'Voltei para a aba anterior.'
          };
        }
      }
      if (cdpReady) return await cdpBrowser.switchTab({ direction: 'prev' });
      return { ok: false, error: 'Não encontrei um navegador aberto para voltar a aba.' };
    }

    if (act === 'switch' || act === 'ir' || act === 'pular' || act === 'focar' || act === 'switch_tab') {
      // Try CDP first if query matches an open CDP tab
      if (cdpReady && (cleanQuery || numIndex)) {
        const cdpRes = await cdpBrowser.switchTab({ query: cleanQuery, index: numIndex });
        if (cdpRes?.ok) {
          if (psWorker) await psWorker.run('browser_shortcut', { action: 'focus_browser' }, 3000).catch(() => {});
          return cdpRes;
        }
      }
      if (!psWorker) return { ok: false, error: 'Controle de navegador indisponível.' };

      if (numIndex && numIndex >= 1 && numIndex <= 9) {
        const r = await psWorker.run('browser_shortcut', { action: 'tab_index', index: numIndex }, 4500);
        if (r?.ok) {
          return {
            ok: true,
            via: 'browser_shortcut',
            title: r.title || '',
            message: r.title ? `Pulei para a aba ${numIndex}: ${r.title.replace(/\s*[-–—]\s*(Google Chrome|Microsoft Edge|Vivaldi|Brave|Mozilla Firefox).*$/i, '')}.` : `Pulei para a aba ${numIndex}.`
          };
        }
      }

      if (cleanQuery) {
        const br = await psWorker.run('browser_shortcut', { action: 'focus_browser' }, 4000);
        if (!br?.ok) return { ok: false, error: br?.error || 'Nenhum navegador aberto encontrado.' };

        // Step A: Vision pinpoint click directly on the tab bar (top 11% of screen)
        const tabLoc = await locateElementOnScreenPercent(
          `aba do navegador na barra de abas no topo da tela correspondente a "${cleanQuery}" (clique no título da aba, NÃO no botão X de fechar)`
        );
        if (tabLoc?.ok && tabLoc.y_percent <= 11.5) {
          const clickRes = await psWorker.run('mouse_action', {
            action: 'click',
            x_percent: tabLoc.x_percent,
            y_percent: tabLoc.y_percent
          }, 5000);
          if (clickRes?.ok) {
            return {
              ok: true,
              via: 'vision_click',
              label: tabLoc.label,
              message: `Pulei para a aba "${cleanQuery}" clicando nela no navegador.`
            };
          }
        }

        // Step B: Native Chrome/Edge Search Tabs (Ctrl+Shift+A + type query + Enter) — works even with 40 tabs!
        const searchRes = await psWorker.run('browser_shortcut', { action: 'tab_search', query: cleanQuery }, 6000);
        if (searchRes?.ok) {
          return {
            ok: true,
            via: 'tab_search',
            title: searchRes.title || '',
            message: searchRes.title
              ? `Pulei para a aba "${searchRes.title.replace(/\s*[-–—]\s*(Google Chrome|Microsoft Edge|Vivaldi|Brave|Mozilla Firefox).*$/i, '')}".`
              : `Procurei e pulei para a aba "${cleanQuery}".`
          };
        }
      }

      return await browserTabAction({ action: 'next', cdpBrowser });
    }

    if (act === 'close' || act === 'fechar' || act === 'close_tab') {
      // If query specified, try CDP direct close first
      if (cdpReady && (cleanQuery || numIndex)) {
        const cdpRes = await cdpBrowser.closeTab({ query: cleanQuery, index: numIndex });
        if (cdpRes?.ok) return cdpRes;
      }
      if (!psWorker) return { ok: false, error: 'Controle de navegador indisponível.' };

      // Close specific tab by name WITHOUT losing current tab (middle-click on tab via Vision!) or via tab_search + Ctrl+W
      if (cleanQuery) {
        const br = await psWorker.run('browser_shortcut', { action: 'focus_browser' }, 4000);
        if (!br?.ok) return { ok: false, error: br?.error || 'Nenhum navegador aberto encontrado.' };

        const tabLoc = await locateElementOnScreenPercent(
          `aba do navegador na barra de abas no topo da tela correspondente a "${cleanQuery}"`
        );
        if (tabLoc?.ok && tabLoc.y_percent <= 11.5) {
          const midRes = await psWorker.run('mouse_action', {
            action: 'middle_click',
            x_percent: tabLoc.x_percent,
            y_percent: tabLoc.y_percent
          }, 5000);
          if (midRes?.ok) {
            return {
              ok: true,
              via: 'vision_middle_click',
              message: `Pronto! Fechei a aba "${cleanQuery}" direto na barra do navegador.`
            };
          }
        }

        // Fallback: jump to tab via Ctrl+Shift+A then Ctrl+W
        const jumped = await psWorker.run('browser_shortcut', { action: 'tab_search', query: cleanQuery }, 6000);
        if (jumped?.ok) {
          await new Promise((r) => setTimeout(r, 180));
          const closed = await psWorker.run('browser_shortcut', { action: 'close_tab' }, 4500);
          if (closed?.ok) {
            return { ok: true, via: 'tab_search_close', message: `Pronto! Encontrei e fechei a aba "${cleanQuery}".` };
          }
        }
        return { ok: false, error: `Não consegui localizar a aba "${cleanQuery}" para fechar.` };
      }

      // Close tab by index (1..9)
      if (numIndex && numIndex >= 1 && numIndex <= 9) {
        const jumped = await psWorker.run('browser_shortcut', { action: 'tab_index', index: numIndex }, 4500);
        if (jumped?.ok) {
          await new Promise((r) => setTimeout(r, 150));
          const closed = await psWorker.run('browser_shortcut', { action: 'close_tab' }, 4500);
          if (closed?.ok) {
            return { ok: true, via: 'browser_shortcut', message: `Pronto! Fechei a aba ${numIndex}.` };
          }
        }
      }

      // Close current active tab (focus browser + Ctrl+W)
      const r = await psWorker.run('browser_shortcut', { action: 'close_tab' }, 4500);
      if (r?.ok) {
        return {
          ok: true,
          via: 'browser_shortcut',
          title: r.title || '',
          message: 'Pronto! Fechei a aba atual do navegador.'
        };
      }
      if (cdpReady) return await cdpBrowser.closeTab({});
      return { ok: false, error: r?.error || 'Não encontrei um navegador aberto para fechar a aba.' };
    }

    if (act === 'new' || act === 'nova' || act === 'new_tab') {
      if (cdpReady && url) {
        const cdpRes = await cdpBrowser.newTab(url);
        if (cdpRes?.ok) {
          if (psWorker) await psWorker.run('browser_shortcut', { action: 'focus_browser' }, 3000).catch(() => {});
          return cdpRes;
        }
      }
      if (psWorker) {
        const r = await psWorker.run('browser_shortcut', { action: 'new_tab' }, 4500);
        if (r?.ok) {
          if (url) {
            const cleanUrl = /^https?:\/\//i.test(url) ? url : `https://${url}`;
            await keyboardAction({ action: 'type_text', text: cleanUrl, press_enter: true });
            return { ok: true, via: 'browser_shortcut', message: `Abri uma nova aba com ${cleanUrl}.` };
          }
          return { ok: true, via: 'browser_shortcut', message: 'Abri uma nova aba no navegador.' };
        }
      }
      if (cdpReady) return await cdpBrowser.newTab(url);
      return { ok: false, error: 'Não encontrei um navegador aberto.' };
    }

    if (act === 'reopen' || act === 'reabrir' || act === 'reopen_tab') {
      if (psWorker) {
        const r = await psWorker.run('browser_shortcut', { action: 'reopen_tab' }, 4500);
        if (r?.ok) return { ok: true, via: 'browser_shortcut', message: 'Reabri a última aba fechada!' };
      }
      return { ok: false, error: 'Não consegui reabrir a aba.' };
    }

    if (['back', 'voltar', 'forward', 'avancar', 'refresh', 'recarregar', 'atualizar'].includes(act)) {
      const mapped = act === 'voltar' ? 'back' : act === 'avancar' ? 'forward' : act === 'recarregar' || act === 'atualizar' ? 'refresh' : act;
      if (psWorker) {
        const r = await psWorker.run('browser_shortcut', { action: mapped }, 4500);
        if (r?.ok) {
          const msg = mapped === 'back' ? 'Voltei para a página anterior.' : mapped === 'forward' ? 'Avancei a página.' : 'Recarreguei a página.';
          return { ok: true, via: 'browser_shortcut', message: msg };
        }
      }
      if (cdpReady) return await cdpBrowser.navigateTab({ action: mapped, query: cleanQuery });
      return { ok: false, error: 'Não encontrei um navegador aberto.' };
    }

    return { ok: false, error: `Ação de abas desconhecida: ${act}` };
  }

  // --- 5. Read & Translate Written Screen/Game Text for Pyetro (Vision OCR + Translation) ---
  async function captureScreenPngBase64() {
    if (psWorker) {
      const fast = await psWorker.run('capture_screen', { maxWidth: 1280 }, 6000);
      if (fast?.ok && fast.base64) return fast.base64;
    }
    return await new Promise((resolve) => {
      const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DpiCap { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[void][DpiCap]::SetProcessDPIAware()
$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$g.Dispose()

# Downscale to max 1280px wide for fast upload & crisp OCR
$maxW = 1280
if ($bmp.Width -gt $maxW) {
  $newH = [int]([math]::Round($bmp.Height * ($maxW / $bmp.Width)))
  $resized = New-Object System.Drawing.Bitmap($maxW, $newH)
  $g2 = [System.Drawing.Graphics]::FromImage($resized)
  $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g2.DrawImage($bmp, 0, 0, $maxW, $newH)
  $g2.Dispose()
  $bmp.Dispose()
  $bmp = $resized
}

$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
[Convert]::ToBase64String($ms.ToArray())
`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000, maxBuffer: 15 * 1024 * 1024 }, (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve(null);
          return;
        }
        resolve(stdout.trim());
      });
    });
  }

  async function translateScreenText(focusHint = '') {
    return await readScreenTextAloud({ focus: focusHint, translateToPtBr: true });
  }

  async function readScreenTextAloud({ focus = '', translateToPtBr = false } = {}) {
    const cfg = getConfig();

    // Always prefer a fresh high-res desktop capture so we read the exact text on screen right now
    let screenImg = null;
    if (!process.env.TATTOO_DATA_DIR) {
      const freshPng = await captureScreenPngBase64().catch(() => '');
      if (freshPng && freshPng.length > 200) {
        screenImg = { base64: freshPng, mimeType: 'image/png' };
      }
    }
    if (!screenImg) {
      screenImg = await getFastScreenImage();
    }
    if (!screenImg) return { ok: false, error: 'Não foi possível capturar a tela agora.' };

    let fgNote = '';
    if (!process.env.TATTOO_DATA_DIR) {
      const fg = await getForegroundWindowInfo().catch(() => null);
      if (fg?.title || fg?.processName) {
        fgNote = `Janela ativa no Windows: "${String(fg.title || '').slice(0, 90)}" (${fg.processName || 'app'}). `;
      }
    }

    const prompt = translateToPtBr
      ? `Você é o leitor e tradutor por voz do Tattoo. ${fgNote}` +
        (focus ? `Foco pedido pelo usuário: ${focus}. ` : '') +
        'Leia TODOS os textos, legendas, diálogos de vídeo/jogo, mensagens ou parágrafos visíveis em destaque na tela em outro idioma (inglês, espanhol, japonês, etc.) e traduza fielmente para português do Brasil natural, fluido e pronto para ser lido em voz alta. ' +
        'Se o texto principal já estiver em português, leia-o diretamente de forma limpa. ' +
        'Ignore menus laterais, barras de endereço, botões de janela e símbolos de markdown; devolva APENAS o texto limpo para narração em voz alta.'
      : `Você é o leitor de tela em voz alta do Tattoo (Modo Leitura). ${fgNote}` +
        (focus ? `Foco pedido pelo usuário: ${focus}. ` : '') +
        'Leia fielmente o conteúdo textual principal visível na tela (parágrafos, matéria, resposta visível do Antigravity, e-mail, nota ou documento em destaque). ' +
        'NÃO faça um resumo vago de uma linha — leia o texto real de forma clara e natural para ser ouvido em voz alta, ignorando apenas menus, barra de tarefas, ícones, código bruto sem pedido e marcações markdown. ' +
        'Se o texto estiver em outro idioma, traduza naturalmente para português do Brasil ao ler.';

    if (cfg.apiKey) {
      try {
        const vRes = await callGeminiVisionLadder(
          cfg.apiKey,
          {
            generationConfig: {
              temperature: 0.15,
              maxOutputTokens: 1200,
              thinkingConfig: { thinkingBudget: 0 }
            },
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: screenImg.mimeType, data: screenImg.base64 } },
                  { text: prompt }
                ]
              }
            ]
          },
          7000
        );

        if (vRes.ok) {
          const data = vRes.data;
          const text = (data?.candidates?.[0]?.content?.parts || [])
            .filter((p) => p && typeof p.text === 'string' && !p.thought)
            .map((p) => p.text)
            .join('\n')
            .replace(/[*_`#]/g, '')
            .replace(/\s+\n/g, '\n')
            .trim();

          if (text) {
            return {
              ok: true,
              status: translateToPtBr ? 'TELA_TRADUZIDA' : 'TELA_LIDA',
              readAloud: true,
              source: 'screen_vision',
              text,
              translation: text,
              message: text
            };
          }
        }
      } catch {}
    }

    // Zero-quota offline fallback via local Indra OCR (+ free Google Translate when translating!)
    if (localOcr?.isInstalled?.()) {
      try {
        const ext = screenImg.mimeType === 'image/jpeg' ? '.jpg' : '.png';
        const ocrRes = await localOcr.ocrImageBase64(screenImg.base64, ext);
        if (ocrRes?.ok && ocrRes.text) {
          const cleaned = cleanOcrForSpeech(ocrRes.text);
          if (cleaned) {
            const finalTxt = translateToPtBr ? await translateFreePtBr(cleaned) : cleaned;
            return {
              ok: true,
              status: translateToPtBr ? 'TELA_TRADUZIDA_OFFLINE' : 'TELA_LIDA_OFFLINE',
              engine: 'indra-ocr',
              readAloud: true,
              source: 'indra_ocr',
              text: finalTxt,
              translation: finalTxt,
              message: finalTxt
            };
          }
        }
      } catch {}
    }

    return { ok: false, error: 'Não consegui ler o texto da tela agora (cota temporária da visão atingida e OCR offline indisponível).' };
  }

  async function readScreenSubtitleTick({ recentLines = [], focus = '' } = {}) {
    const cfg = getConfig();
    if (!cfg.apiKey) return { ok: false, silent: true, error: 'Chave da Gemini API não configurada.' };

    const screenImg = await getFastScreenImage();
    if (!screenImg) return { ok: true, silent: true, text: '' };

    const recentCtx = Array.isArray(recentLines) && recentLines.length
      ? `\nFrases/legendas JÁ lidas recentemente (NÃO repita se o texto na tela for igual ou quase igual):\n- ${recentLines.slice(-4).join('\n- ')}`
      : '';

    const prompt =
      'Você é um tradutor simultâneo visual de legendas e textos em outros idiomas na tela do PC.\n' +
      (focus ? `Foco: ${focus}.\n` : '') +
      'Procure por legendas de vídeo/filme/YouTube, balões de diálogo de jogo ou frases curtas em destaque em OUTRO IDIOMA (inglês, espanhol, japonês, francês, etc.).\n' +
      'Se houver uma legenda ou fala NOVA em outro idioma que ainda NÃO foi lida, responda APENAS com a tradução natural, curta e limpa em português do Brasil (pronta para falar em voz alta, sem aspas, sem prefixo, sem markdown).\n' +
      'Se NÃO houver legenda/texto novo em outro idioma, ou se for igual ao que já foi lido, responda EXATAMENTE: [SILENCIO]' +
      recentCtx;

    try {
      const vRes = await callGeminiVisionLadder(
        cfg.apiKey,
        {
          generationConfig: {
            temperature: 0.15,
            maxOutputTokens: 220,
            thinkingConfig: { thinkingBudget: 0 }
          },
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: screenImg.mimeType, data: screenImg.base64 } },
                { text: prompt }
              ]
            }
          ]
        },
        12000
      );
      if (!vRes.ok) {
        return { ok: false, silent: true, error: `Visão HTTP ${vRes.status || 'timeout'}` };
      }
      const raw = (vRes.data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join(' ')
        .replace(/[*_`#"]/g, '')
        .trim();

      if (!raw || /\[?\s*SIL[EÊ]NCIO\s*\]?/i.test(raw)) {
        return { ok: true, silent: true, text: '', model: vRes.model };
      }
      return { ok: true, silent: false, text: raw, model: vRes.model };
    } catch (err) {
      return { ok: false, silent: true, error: err?.message || String(err) };
    }
  }

  async function extractCodeFromScreen(hint = '') {
    const cfg = getConfig();
    const pngBase64 = await captureScreenPngBase64();
    if (!pngBase64) return { ok: false, error: 'Não foi possível capturar a tela agora.' };

    // 1. Offline Indra OCR FIRST: instant exact extraction of Brazilian boletos (47/48 digits) & Pix Copia e Cola!
    if (localOcr?.isInstalled?.()) {
      try {
        const ocrRes = await localOcr.ocrImageBase64(pngBase64, '.png');
        const primary = ocrRes?.ok ? ocrRes?.entities?.primaryCode : null;
        if (primary) {
          await executeTool('copy_to_clipboard', { text: primary });
          const kind = ocrRes.entities.primaryType || 'codigo';
          const valInfo = ocrRes.entities.values?.[0] ? ` (${ocrRes.entities.values[0]})` : '';
          const dueInfo = ocrRes.entities.dates?.[0] ? ` · vencimento ${ocrRes.entities.dates[0]}` : '';
          return {
            ok: true,
            engine: 'indra-ocr',
            kind,
            value: primary,
            latencyMs: ocrRes.latencyMs,
            entities: ocrRes.entities,
            message: `Li offline com o Indra OCR (${ocrRes.latencyMs}ms) e já copiei o ${kind === 'boleto' ? 'código do boleto' : 'Pix Copia e Cola'}${valInfo}${dueInfo} na área de transferência! É só dar Ctrl+V.`
          };
        }
      } catch {}
    }

    if (!cfg.apiKey) return { ok: false, error: 'Nenhum boleto/Pix detectado offline pelo Indra OCR e chave da Gemini API não configurada.' };

    const prompt =
      'Você está analisando uma captura de tela para extrair um código exato para copiar na área de transferência. ' +
      (hint ? `Pedido específico do usuário: ${hint}. ` : '') +
      'Procure por linha digitável de boleto, código Pix copia-e-cola, chave Pix, código de verificação 2FA, código de rastreio, número de pedido, link ou serial em destaque. ' +
      'Responda APENAS JSON válido no formato {"found":true,"kind":"boleto|pix|2fa|link|codigo","value":"CODIGO_EXATO_SEM_ESPACOS_EXTRAS","summary":"descrição curta em português"}. Se não encontrar nenhum código copiável, responda {"found":false}.';

    try {
      const vRes = await callGeminiVisionLadder(
        cfg.apiKey,
        {
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: 0 }
          },
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType: 'image/png', data: pngBase64 } },
                { text: prompt }
              ]
            }
          ]
        },
        15000
      );
      if (!vRes.ok) return { ok: false, error: `Falha ao analisar código na tela (HTTP ${vRes.status || 'timeout'}).` };
      const data = vRes.data;
      const raw = (data?.candidates?.[0]?.content?.parts || [])
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join('\n')
        .trim();
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { ok: false, error: 'Não consegui extrair nenhum código visível na tela.' };
      const parsed = JSON.parse(jsonMatch[0]);
      if (!parsed.found || !parsed.value) {
        return { ok: false, error: 'Não encontrei nenhum boleto, chave Pix ou código copiável visível na tela agora.' };
      }
      const value = String(parsed.value).trim();
      let copied = false;
      if (psWorker) {
        const wr = await psWorker.run('write_clipboard', { text: value }, 4000);
        copied = Boolean(wr?.ok);
      }
      return {
        ok: true,
        status: 'CODIGO_EXTRAIDO',
        kind: parsed.kind || 'codigo',
        value,
        copied,
        message: copied
          ? `Pronto! Extraí o ${parsed.kind || 'código'} (${parsed.summary || value.slice(0, 28)}) e já copiei para a sua área de transferência.`
          : `Encontrei o ${parsed.kind || 'código'}: ${value}.`
      };
    } catch (err) {
      return { ok: false, error: `Erro ao extrair código da tela: ${err?.message || err}` };
    }
  }

  // --- 6. PC Health Monitor & Recycle Bin Cleanup ---
  async function getSystemStatus() {
    const totalMemGB = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
    const freeMemGB = Math.round((os.freemem() / (1024 ** 3)) * 10) / 10;
    const usedMemGB = Math.round((totalMemGB - freeMemGB) * 10) / 10;
    const ramFallbackPct = totalMemGB > 0 ? Math.round((usedMemGB / totalMemGB) * 100) : 0;
    const uptimeHours = Math.round((os.uptime() / 3600) * 10) / 10;
    let diskFreeFallback = 0;
    let diskTotalFallback = 0;
    try {
      const st = fs.statfsSync('C:\\');
      diskFreeFallback = Math.round(((st.bavail * st.bsize) / (1024 ** 3)) * 10) / 10;
      diskTotalFallback = Math.round(((st.blocks * st.bsize) / (1024 ** 3)) * 10) / 10;
    } catch {}

    if (psWorker) {
      const fast = await psWorker.run('system_status', {}, 6000);
      if (fast?.ok) {
        delete fast.id;
        if (!fast.ramTotalGB || fast.ramTotalGB <= 0) {
          fast.ramTotalGB = totalMemGB;
          fast.ramUsedGB = usedMemGB;
          fast.ramPercent = ramFallbackPct;
        }
        if (!fast.diskCTotalGB || fast.diskCTotalGB <= 0) {
          fast.diskCFreeGB = diskFreeFallback;
          fast.diskCTotalGB = diskTotalFallback;
        }
        fast.uptimeHours = uptimeHours;
        return fast;
      }
    }

    return await new Promise((resolve) => {
      const ps = `
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$ramTotalGB = if ($os) { [math]::Round($os.TotalVisibleMemorySize / 1MB, 1) } else { 0 }
$ramFreeGB = if ($os) { [math]::Round($os.FreePhysicalMemory / 1MB, 1) } else { 0 }
$ramUsedGB = [math]::Round($ramTotalGB - $ramFreeGB, 1)
$ramPct = if ($ramTotalGB -gt 0) { [math]::Round(($ramUsedGB / $ramTotalGB) * 100) } else { 0 }

$cpu = (Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average).Average
if ($null -eq $cpu) { $cpu = 0 }

$drive = Get-PSDrive -Name C -ErrorAction SilentlyContinue
$diskFreeGB = if ($drive) { [math]::Round($drive.Free / 1GB, 1) } else { 0 }
$diskUsedGB = if ($drive) { [math]::Round($drive.Used / 1GB, 1) } else { 0 }
$diskTotalGB = [math]::Round($diskFreeGB + $diskUsedGB, 1)

$top = Get-Process -ErrorAction SilentlyContinue | Sort-Object WorkingSet64 -Descending | Select-Object -First 5 | ForEach-Object {
  @{ name = $_.ProcessName; ramMB = [math]::Round($_.WorkingSet64 / 1MB) }
}

$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$batteryPct = if ($bat) { $bat.EstimatedChargeRemaining } else { $null }

@{
  ok = $true
  cpuPercent = [math]::Round($cpu)
  ramUsedGB = $ramUsedGB
  ramTotalGB = $ramTotalGB
  ramPercent = $ramPct
  diskCFreeGB = $diskFreeGB
  diskCTotalGB = $diskTotalGB
  batteryPercent = $batteryPct
  topMemoryApps = @($top)
} | ConvertTo-Json -Compress
`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000 }, (err, stdout) => {
        const totalMemGB = Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10;
        const freeMemGB = Math.round((os.freemem() / (1024 ** 3)) * 10) / 10;
        const usedMemGB = Math.round((totalMemGB - freeMemGB) * 10) / 10;
        const ramFallbackPct = totalMemGB > 0 ? Math.round((usedMemGB / totalMemGB) * 100) : 0;
        const uptimeHours = Math.round((os.uptime() / 3600) * 10) / 10;
        let diskFreeFallback = 0;
        let diskTotalFallback = 0;
        try {
          const st = fs.statfsSync('C:\\');
          diskFreeFallback = Math.round(((st.bavail * st.bsize) / (1024 ** 3)) * 10) / 10;
          diskTotalFallback = Math.round(((st.blocks * st.bsize) / (1024 ** 3)) * 10) / 10;
        } catch {}

        if (err || !stdout) {
          resolve({
            ok: true,
            cpuPercent: null,
            ramUsedGB: usedMemGB,
            ramTotalGB: totalMemGB,
            ramPercent: ramFallbackPct,
            diskCFreeGB: diskFreeFallback,
            diskCTotalGB: diskTotalFallback,
            uptimeHours,
            topMemoryApps: []
          });
          return;
        }
        try {
          const lastJson = stdout.trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
          const parsed = lastJson ? JSON.parse(lastJson) : null;
          if (!parsed) {
            resolve({
              ok: true,
              cpuPercent: null,
              ramUsedGB: usedMemGB,
              ramTotalGB: totalMemGB,
              ramPercent: ramFallbackPct,
              diskCFreeGB: diskFreeFallback,
              diskCTotalGB: diskTotalFallback,
              uptimeHours,
              topMemoryApps: []
            });
            return;
          }
          if (!parsed.ramTotalGB || parsed.ramTotalGB <= 0) {
            parsed.ramTotalGB = totalMemGB;
            parsed.ramUsedGB = usedMemGB;
            parsed.ramPercent = ramFallbackPct;
          }
          if (!parsed.diskCTotalGB || parsed.diskCTotalGB <= 0) {
            parsed.diskCFreeGB = diskFreeFallback;
            parsed.diskCTotalGB = diskTotalFallback;
          }
          parsed.uptimeHours = uptimeHours;
          resolve(parsed);
        } catch {
          resolve({ ok: false, error: 'Erro ao interpretar dados do PC.' });
        }
      });
    });
  }

  function emptyRecycleBin(confirmed = false) {
    return new Promise((resolve) => {
      if (!confirmed) {
        resolve({
          ok: false,
          needsConfirmation: true,
          message: 'Confirme rapidamente com o usuário se ele realmente quer esvaziar a Lixeira permanentemente, e então chame empty_recycle_bin com confirmed=true.'
        });
        return;
      }
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue'],
        { timeout: 10000 },
        (err) => {
          if (err) resolve({ ok: false, error: 'Não foi possível esvaziar a Lixeira.' });
          else resolve({ ok: true, status: 'LIXEIRA_ESVAZIADA', message: 'Pronto! Esvaziei a Lixeira do Windows.' });
        }
      );
    });
  }

  // --- 7. Persistent Conversation History ---
  function loadHistory() {
    try {
      if (!fs.existsSync(HISTORY_PATH)) return [];
      const parsed = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveHistory(items) {
    try {
      fs.writeFileSync(HISTORY_PATH, JSON.stringify(items.slice(-300), null, 2), 'utf8');
    } catch {}
  }

  function formatLocalDateKey(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function appendHistory(role, text) {
    const clean = String(text || '').trim();
    if (!clean || clean.length < 2) return { ok: false };
    const r = ['user', 'assistant', 'tool'].includes(role) ? role : 'user';
    const items = loadHistory();
    const now = new Date();
    const last = items[items.length - 1];
    if (last && last.role === r && last.text === clean && Date.now() - new Date(last.ts).getTime() < 5000) {
      return { ok: true, deduped: true };
    }
    const entry = {
      id: crypto.randomUUID().slice(0, 8),
      role: r,
      text: clean.slice(0, 1200),
      ts: now.toISOString(),
      dateKey: formatLocalDateKey(now),
      time: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    };
    items.push(entry);
    saveHistory(items);
    return { ok: true, entry };
  }

  function getRecentHistory(limit = 30) {
    const items = loadHistory();
    return { ok: true, count: items.length, items: items.slice(-Math.max(1, Math.min(100, Number(limit) || 30))) };
  }

  function searchHistory(query = '', dateHint = '') {
    const items = loadHistory().filter((i) => i.role !== 'tool');
    const q = normalizeText(query);
    const dh = normalizeText(dateHint);
    const now = new Date();

    let targetDateKey = '';
    if (dh.includes('hoje') || q === 'hoje') {
      targetDateKey = formatLocalDateKey(now);
    } else if (dh.includes('ontem') || q === 'ontem') {
      const y = new Date(now);
      y.setDate(y.getDate() - 1);
      targetDateKey = formatLocalDateKey(y);
    } else if (dh.includes('anteontem') || q === 'anteontem') {
      const y = new Date(now);
      y.setDate(y.getDate() - 2);
      targetDateKey = formatLocalDateKey(y);
    }

    let filtered = items;
    if (targetDateKey) {
      filtered = filtered.filter((i) => i.dateKey === targetDateKey);
    }
    if (q && !['hoje', 'ontem', 'anteontem', 'tudo', 'recentes'].includes(q)) {
      const words = q.split(/\s+/).filter((w) => w.length >= 2);
      filtered = filtered.filter((i) => {
        const nt = normalizeText(i.text);
        return words.some((w) => nt.includes(w));
      });
    }

    const slice = filtered.slice(-18).map((i) => ({
      quem: i.role === 'user' ? 'Usuário' : 'Tattoo',
      data: i.dateKey,
      hora: i.time,
      texto: i.text
    }));

    return {
      ok: true,
      totalFound: filtered.length,
      dateFilter: targetDateKey || null,
      matches: slice,
      message:
        slice.length > 0
          ? `Encontrei ${filtered.length} trechos de conversa salvos.`
          : 'Não encontrei registros de conversa para esse filtro ainda.'
    };
  }

  function clearHistory() {
    saveHistory([]);
    return { ok: true };
  }

  let fgWinCache = { ts: 0, value: null };
  function runPsOneShot(script, timeout = 7000) {
    return new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          resolve({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim() });
        }
      );
    });
  }

  async function getForegroundWindowInfo({ bypassCache = false } = {}) {
    const now = Date.now();
    if (!bypassCache && fgWinCache.value && now - fgWinCache.ts < 1500) {
      return fgWinCache.value;
    }
    const ps = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; using System.Text; public class FGWin { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid); }' -ErrorAction SilentlyContinue; $h = [FGWin]::GetForegroundWindow(); $sb = New-Object System.Text.StringBuilder 512; [void][FGWin]::GetWindowText($h, $sb, 512); $p = [uint32]0; [void][FGWin]::GetWindowThreadProcessId($h, [ref]$p); $proc = Get-Process -Id $p -ErrorAction SilentlyContinue; @{ title = $sb.ToString(); processName = if ($proc) { $proc.ProcessName } else { '' }; pid = [int]$p } | ConvertTo-Json -Compress`;
    const r = await runPsOneShot(ps, 4000);
    if (!r.ok || !r.stdout) return null;
    try {
      const parsed = JSON.parse(r.stdout);
      fgWinCache = { ts: Date.now(), value: parsed };
      return parsed;
    } catch {
      return null;
    }
  }

  function snoozeReminder({ query = '', minutes = 15 } = {}) {
    const mins = Math.max(1, Math.min(1440, Number(minutes) || 15));
    const store = loadStore();
    const q = normalizeText(query);
    // Find matching active or most recently fired reminder
    const sorted = [...store.reminders].sort((a, b) => new Date(b.triggerAt) - new Date(a.triggerAt));
    const hit = q
      ? sorted.find((r) => normalizeText(r.message).includes(q))
      : sorted.find((r) => r.fired) || sorted[0];
    if (!hit) return { ok: false, error: 'Não encontrei nenhum lembrete recente para adiar.' };
    const nextDate = new Date(Date.now() + mins * 60 * 1000);
    hit.triggerAt = nextDate.toISOString();
    hit.fired = false;
    saveStore(store);
    const timeStr = nextDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return {
      ok: true,
      reminder: hit,
      message: `Beleza! Adiei o lembrete "${hit.message}" em ${mins} minutos (novo horário: ${timeStr}).`
    };
  }

  async function getTopProcesses(limit = 8) {
    const topN = Math.max(3, Math.min(20, Number(limit) || 8));
    const ps = `$os = Get-CimInstance Win32_OperatingSystem; $totMB = [math]::Round($os.TotalVisibleMemorySize/1024,0); $freeMB = [math]::Round($os.FreePhysicalMemory/1024,0); $usedPct = [math]::Round((($totMB-$freeMB)/[math]::Max(1,$totMB))*100,1); $procs = Get-Process | Group-Object ProcessName | ForEach-Object { @{ name = $_.Name; count = $_.Count; ramMB = [math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 1) } } | Sort-Object ramMB -Descending | Select-Object -First ${topN}; @{ totalRamMB = $totMB; freeRamMB = $freeMB; ramUsedPercent = $usedPct; topProcesses = @($procs) } | ConvertTo-Json -Depth 4 -Compress`;
    const r = await runPsOneShot(ps, 8000);
    if (!r.ok || !r.stdout) return { ok: false, error: 'Não consegui consultar os processos do Windows.' };
    try {
      const data = JSON.parse(r.stdout);
      const top3 = (data.topProcesses || []).slice(0, 3).map((p) => `${p.name} (${p.ramMB} MB)`).join(', ');
      return {
        ok: true,
        ...data,
        message: `RAM em ${data.ramUsedPercent}% (${data.freeRamMB} MB livres). Quem mais consome agora: ${top3}.`
      };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  async function killProcessSafe(target = '') {
    const clean = String(target || '').replace(/\.exe$/i, '').trim();
    if (!clean) return { ok: false, error: 'Informe o nome do processo para encerrar.' };
    const protectedProcs = new Set(['explorer', 'dwm', 'csrss', 'lsass', 'svchost', 'wininit', 'winlogon', 'smss', 'services', 'system', 'electron', 'audiodg']);
    if (protectedProcs.has(clean.toLowerCase())) {
      return { ok: false, blocked: true, error: `Por segurança, não encerro o processo crítico do sistema "${clean}".` };
    }
    const safeName = clean.replace(/[^a-zA-Z0-9._ -]/g, '');
    const r = await runPsOneShot(`$p = Get-Process -Name '${safeName}' -ErrorAction SilentlyContinue; if (-not $p) { Write-Output 'NOT_FOUND' } else { $c = @($p).Count; $p | Stop-Process -Force -ErrorAction SilentlyContinue; Write-Output "KILLED:$c" }`, 6000);
    if (r.stdout.startsWith('KILLED:')) {
      return { ok: true, process: safeName, message: `Pronto! Encerrei o processo ${safeName}.` };
    }
    return { ok: false, error: `Nenhum processo ativo chamado "${safeName}" foi encontrado.` };
  }

  async function setMonitorBrightness(percent) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(percent))));
    if (!Number.isFinite(pct)) return { ok: false, error: 'Informe uma porcentagem de brilho entre 0 e 100.' };
    const r = await runPsOneShot(`$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue; if ($m) { $m | Invoke-CimMethod -MethodName WmiSetBrightness -Arguments @{ Timeout = 1; Brightness = ${pct} } | Out-Null; Write-Output 'OK' } else { Write-Output 'UNSUPPORTED' }`, 6000);
    if (r.stdout === 'OK') {
      return { ok: true, brightness: pct, message: `Brilho da tela ajustado para ${pct}%.` };
    }
    return { ok: false, unsupported: true, error: 'Seu monitor desktop não expõe controle de brilho via WMI (ajuste pelo botão físico do monitor ou painel AMD Adrenalin).' };
  }

  function getContextSummary() {
    const store = loadStore();
    return {
      memories: store.memories,
      memoryPrompt: formatMemoryForPrompt(),
      lastSession: Array.isArray(store.longTermMemory?.sessions) && store.longTermMemory.sessions.length > 0
        ? store.longTermMemory.sessions[store.longTermMemory.sessions.length - 1]
        : null,
      activeReminders: store.reminders
        .filter((r) => !r.fired)
        .sort((a, b) => new Date(a.triggerAt) - new Date(b.triggerAt)),
      routines: store.routines.map((r) => ({ id: r.id, name: r.name, description: r.description }))
    };
  }

  return {
    rememberFact,
    saveStructuredMemory,
    formatMemoryForPrompt,
    searchStructuredMemory,
    saveSessionSummary,
    popLastSession,
    forgetFact,
    listMemories,
    recallMemories,
    autoLearnFromMessage,
    setReminder,
    listReminders,
    cancelReminder,
    snoozeReminder,
    popDueReminders,
    listRoutines,
    saveRoutine,
    deleteRoutine,
    runRoutine,
    controlWindow,
    keyboardAction,
    mouseAction,
    browserTabAction,
    locateElementOnScreenPercent,
    captureScreenPngBase64,
    getFastScreenImage,
    translateScreenText,
    readScreenTextAloud,
    readScreenSubtitleTick,
    extractCodeFromScreen,
    getSystemStatus,
    getForegroundWindowInfo,
    getTopProcesses,
    killProcessSafe,
    setMonitorBrightness,
    emptyRecycleBin,
    appendHistory,
    getRecentHistory,
    searchHistory,
    clearHistory,
    getContextSummary
  };
}

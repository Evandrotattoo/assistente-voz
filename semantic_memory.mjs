/**
 * Mem0-Style Semantic Memory Engine (100% Offline, <2ms) for Tattoo v3.
 *
 * Enhances Tattoo's long-term memory with:
 * - PT-BR domain synonym expansion + character trigram + token cosine similarity
 * - Smart consolidation: detects updated/contradicting facts on the same topic and
 *   updates the existing memory instead of piling up duplicates
 * - Contextual top-K recall: surfaces the most relevant memories for any prompt!
 */

const PT_STOP_WORDS = new Set([
  'o', 'a', 'os', 'as', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no',
  'para', 'pra', 'por', 'com', 'que', 'e', 'ou', 'se', 'eu', 'voce', 'vc', 'ele', 'ela',
  'meu', 'minha', 'seu', 'sua', 'eh', 'foi', 'esta', 'estou', 'sao', 'ter', 'tem', 'muito'
]);

const SYNONYM_GROUPS = [
  ['navegador', 'browser', 'chrome', 'vivaldi', 'edge', 'firefox'],
  ['filho', 'pyetro', 'crianca', 'menino', 'garoto'],
  ['trabalho', 'servico', 'escritorio', 'trampo', 'profissional', 'cliente'],
  ['jogo', 'game', 'jogar', 'gamer', 'steam', 'roblox', 'minecraft', 'valorant'],
  ['musica', 'som', 'spotify', 'youtube', 'playlist', 'audio'],
  ['whatsapp', 'zap', 'mensagem', 'contato', 'conversa'],
  ['horario', 'hora', 'rotina', 'agenda', 'compromisso', 'reuniao'],
  ['pasta', 'diretorio', 'arquivo', 'documento', 'pdf', 'downloads'],
  ['prefiro', 'gosto', 'favorito', 'preferido', 'sempre', 'costumo']
];

const SYNONYM_MAP = new Map();
for (let i = 0; i < SYNONYM_GROUPS.length; i++) {
  const tag = `_syn_${i}`;
  for (const w of SYNONYM_GROUPS[i]) {
    SYNONYM_MAP.set(w, tag);
  }
}

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFeatures(text) {
  const norm = normalize(text);
  const words = norm.split(' ').filter((w) => w.length >= 2 && !PT_STOP_WORDS.has(w));
  const vec = new Map();

  const add = (key, weight) => vec.set(key, (vec.get(key) || 0) + weight);

  for (const w of words) {
    add(`w:${w}`, 2.0);
    // Stem prefix (helps PT-BR verb/plural variations: trabalhar/trabalho, jogos/jogo)
    if (w.length >= 5) add(`s:${w.slice(0, 5)}`, 1.0);
    const syn = SYNONYM_MAP.get(w);
    if (syn) add(`c:${syn}`, 2.2);
  }

  // Bigrams capture topic phrases ("navegador preferido", "horario trabalho")
  for (let i = 0; i < words.length - 1; i++) {
    add(`b:${words[i]}_${words[i + 1]}`, 2.4);
  }

  // Character trigrams for typo/accent robustness
  if (norm.length >= 4) {
    const compact = norm.replace(/\s+/g, '_').slice(0, 140);
    for (let i = 0; i <= compact.length - 3; i++) {
      add(`t:${compact.slice(i, i + 3)}`, 0.35);
    }
  }
  return vec;
}

export function semanticSimilarity(textA, textB) {
  const vA = extractFeatures(textA);
  const vB = extractFeatures(textB);
  if (vA.size === 0 || vB.size === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, val] of vA.entries()) {
    normA += val * val;
    const bVal = vB.get(k);
    if (bVal !== undefined) dot += val * bVal;
  }
  for (const val of vB.values()) normB += val * val;
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 1e-8 ? dot / denom : 0;
}

/**
 * Find the top-K most relevant memories for a given user query.
 */
export function recallRelevantMemories(query, memories = [], { topK = 6, minScore = 0.1 } = {}) {
  if (!Array.isArray(memories) || memories.length === 0) return [];
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) return memories.slice(0, topK);

  const scored = memories.map((m, idx) => {
    const sim = semanticSimilarity(cleanQuery, `${m.category || ''} ${m.fact || ''}`);
    // Slight recency boost for newer memories
    const recencyBoost = Math.max(0, 0.04 - idx * 0.001);
    return { memory: m, score: Number((sim + recencyBoost).toFixed(4)), rawSim: sim };
  });

  return scored
    .filter((x) => x.rawSim >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((x) => ({ ...x.memory, relevance: x.score }));
}

/**
 * Find an existing memory that talks about the same subject so it can be
 * updated/consolidated in place instead of creating contradictory duplicates.
 */
export function findConsolidationTarget(newFact, memories = [], threshold = 0.56) {
  if (!Array.isArray(memories) || memories.length === 0) return null;
  let best = null;
  let bestSim = 0;
  for (const m of memories) {
    const sim = semanticSimilarity(newFact, m.fact || '');
    if (sim > bestSim) {
      bestSim = sim;
      best = m;
    }
  }
  if (best && bestSim >= threshold) {
    return { target: best, similarity: Number(bestSim.toFixed(3)) };
  }
  return null;
}

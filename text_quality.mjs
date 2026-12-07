/**
 * PT-BR Hearing & Spelling Quality Module (inspired by Handy's custom_words & post-processing).
 * - Phonetic + Levenshtein custom_words correction (threshold 0.18) for misheard names/terms
 * - Instant local cleanup for spoken fillers and punctuation
 * - Fast optional AI spelling/grammar proofreading (gemini-3.1-flash-lite) before sending
 *   WhatsApp messages, typing into Notepad/apps, or saving text files — preserving the user's
 *   natural tone without turning casual speech into robotic prose.
 */

export const DEFAULT_CUSTOM_WORDS = [
  'Evandro',
  'Pyetro',
  'Tattoo',
  'Vivaldi',
  'Obsidian',
  'Antigravity',
  'WhatsApp',
  'Mark-LVII',
  'Parakeet',
  'Handy',
  'fineline',
  'blackwork',
  'stencil'
];

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normKey(str) {
  return stripAccents(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

// PT-BR phonetic fingerprint (handles t/tt, u/oo, s/ss/c/ç, y/i, w/v, silent h)
function ptSoundKey(word) {
  let s = stripAccents(word).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!s) return '';
  s = s
    .replace(/^h/, '')
    .replace(/ph/g, 'f')
    .replace(/oo/g, 'u')
    .replace(/tt/g, 't')
    .replace(/ss/g, 's')
    .replace(/cc/g, 's')
    .replace(/qu/g, 'k')
    .replace(/c([ei])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/y/g, 'i')
    .replace(/w/g, 'v')
    .replace(/z$/g, 's')
    .replace(/(.)\1+/g, '$1');
  return s;
}

/**
 * Handy-style fuzzy + phonetic custom words replacement (default threshold 0.18).
 * Fixes misheard proper nouns (e.g. "tatu" -> "Tattoo", "pietro" -> "Pyetro", "evando" -> "Evandro").
 */
export function applyCustomWords(text, customWords = DEFAULT_CUSTOM_WORDS, threshold = 0.18) {
  const raw = String(text || '');
  if (!raw || !Array.isArray(customWords) || customWords.length === 0) return raw;

  const dict = customWords
    .map((w) => String(w || '').trim())
    .filter(Boolean)
    .map((word) => ({
      word,
      norm: normKey(word),
      phon: ptSoundKey(word)
    }));

  const parts = raw.split(/(\s+)/);
  return parts
    .map((token) => {
      if (!token || /^\s+$/.test(token)) return token;
      // Never mutate URLs, emails, paths or flags
      if (/^(?:https?:\/\/|www\.|[a-z]:\\|--)/i.test(token) || token.includes('@') || token.includes('/')) {
        return token;
      }
      const m = token.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}-]+)([^\p{L}\p{N}]*)$/u);
      if (!m) return token;
      const [, lead, core, trail] = m;
      const coreNorm = normKey(core);
      if (coreNorm.length < 3) return token;
      const corePhon = ptSoundKey(core);

      let best = null;
      let bestScore = Infinity;

      for (const entry of dict) {
        if (entry.norm.includes(' ')) continue;
        if (Math.abs(coreNorm.length - entry.norm.length) > 3) continue;

        if (coreNorm === entry.norm) {
          best = entry.word;
          bestScore = 0;
          break;
        }
        if (corePhon && corePhon === entry.phon && entry.norm.length >= 4) {
          best = entry.word;
          bestScore = 0.05;
          break;
        }
        const dist = levenshtein(coreNorm, entry.norm);
        const maxLen = Math.max(coreNorm.length, entry.norm.length);
        const ratio = maxLen > 0 ? dist / maxLen : 1;
        const phonDist = corePhon && entry.phon ? levenshtein(corePhon, entry.phon) : 99;
        const effective = phonDist <= 1 && maxLen >= 5 ? Math.min(ratio, threshold) : ratio;
        if (effective <= threshold && effective < bestScore) {
          bestScore = effective;
          best = entry.word;
        }
      }

      if (!best) return token;
      return `${lead}${best}${trail}`;
    })
    .join('');
}

/**
 * Instant (0ms) local cleanup for spoken transcripts and notes:
 * removes isolated ASR hesitation fillers, fixes punctuation spacing, and applies custom_words.
 */
export function cleanSpokenTranscript(text, { customWords = DEFAULT_CUSTOM_WORDS, threshold = 0.18, removeFillers = true } = {}) {
  let out = String(text || '');
  if (!out.trim()) return out;

  // Preserve intentional line breaks while cleaning each line cleanly
  const lines = out.split(/\r?\n/).map((line) => {
    let s = line.trim();
    if (!s) return '';
    if (removeFillers) {
      s = s
        .replace(/(?:^|\s)(?:hã+|hmm+|uhm+|ééé+|aaa+h?)(?=\s|[,.!?]|$)/gi, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();
    }
    s = s
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/([,.;:!?])([^\s\d.,;:!?"')\]])/g, '$1 $2')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return applyCustomWords(s, customWords, threshold);
  });

  return lines.join('\n').trim();
}

/**
 * Guard that avoids running grammar proofreading on URLs, file paths, code snippets, or single tokens.
 */
export function shouldAutoProofread(text) {
  const s = String(text || '').trim();
  if (s.length < 6 || s.length > 2500) return false;
  if (!/\s/.test(s)) return false; // single word / URL / identifier
  if (/^(?:https?:\/\/|www\.|[a-z]:\\|\\\\|\/)/i.test(s)) return false;
  if (/^(?:git |npm |node |python |pip |cd |dir |ls |curl |docker |powershell )/i.test(s)) return false;
  if (/(?:=>|===|!==|\bfunction\s+\w+\s*\(|\bconst\s+\w+\s*=|\bimport\s+.*\bfrom\b|<\w+[^>]*>)/i.test(s)) return false;
  return true;
}

/**
 * Automatic PT-BR spelling & grammar proofreader for WhatsApp messages, Notepad typing, and text files.
 * - Stage 1 (0ms): local phonetic custom_words + filler/punctuation cleanup.
 * - Stage 2 (fast AI pass, max 2.5s): corrects spelling, accents, agreement, and punctuation
 *   while strictly keeping the user's natural tone (casual stays casual!) and original meaning.
 */
export async function proofreadPortuguese(
  text,
  {
    llmProviders = null,
    apiKey = '',
    customWords = DEFAULT_CUSTOM_WORDS,
    threshold = 0.18,
    context = 'message',
    enableAi = true
  } = {}
) {
  const original = String(text || '');
  if (!original.trim()) return { text: original, changed: false, method: 'noop' };

  const localCleaned = cleanSpokenTranscript(original, { customWords, threshold });
  if (!enableAi || !apiKey || !llmProviders?.generateText || !shouldAutoProofread(localCleaned)) {
    return {
      text: localCleaned,
      changed: localCleaned !== original,
      method: localCleaned !== original ? 'local' : 'noop'
    };
  }

  const ctxLabel =
    context === 'whatsapp'
      ? 'mensagem de WhatsApp para um contato'
      : context === 'document'
        ? 'anotação ou documento de texto'
        : 'texto digitado pelo usuário';

  try {
    const promptStr =
      `Revise APENAS ortografia, acentuação, concordância e pontuação deste texto em Português do Brasil (${ctxLabel}).\n` +
      `REGRAS ESTRITAS:\n` +
      `1. Mantenha EXATAMENTE o mesmo sentido, a ordem das ideias e o nível de formalidade/tom (se for informal como "tô", "pra", "mano", "blz", mantenha natural e informal!).\n` +
      `2. Corrija erros de português e erros de transcrição de voz (ex: "nao" -> "não", "voce" -> "você", "vou pode" -> "vou poder", "agente vai" -> "a gente vai", "ta tudo serto" -> "tá tudo certo").\n` +
      `3. Preserve nomes próprios (${customWords.slice(0, 12).join(', ')}) e quebras de linha existentes.\n` +
      `4. NÃO adicione saudações, NÃO resuma, NÃO reescreva com palavras difíceis e NÃO coloque aspas em volta.\n` +
      `Retorne SOMENTE o texto final corrigido.\n\n` +
      `Texto:\n${localCleaned}`;

    const aiPromise = llmProviders.generateText(promptStr, {
      maxTokens: Math.min(1024, Math.max(128, Math.ceil(localCleaned.length * 1.4))),
      temperature: 0.0,
      timeoutMs: 4000
    });

    const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 4200));
    const res = await Promise.race([aiPromise, timeoutPromise]);
    const candidate = String(res?.text || '')
      .trim()
      .replace(/^["“”'`]+|["“”'`]+$/g, '')
      .trim();

    if (
      candidate &&
      candidate.length >= Math.max(2, Math.floor(localCleaned.length * 0.55)) &&
      candidate.length <= Math.ceil(localCleaned.length * 1.45) + 12
    ) {
      const finalOut = applyCustomWords(candidate, customWords, threshold);
      return {
        text: finalOut,
        changed: finalOut !== original,
        method: 'ai_proofread'
      };
    }
  } catch {}

  return {
    text: localCleaned,
    changed: localCleaned !== original,
    method: localCleaned !== original ? 'local' : 'noop'
  };
}

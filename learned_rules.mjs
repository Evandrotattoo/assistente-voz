/**
 * Tattoo Learned Rules + Living Obsidian Rules (REGRAS.md) + Teachable Skills (SKILL.md)
 * Inspired by Brahma-Echo (core/learned_rules.py) and Jarvis (secondbrain.mjs + skills.mjs).
 * 0 MB idle overhead — reads files on demand with mtime caching.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_VAULT = path.join(os.homedir(), 'Documents', 'SegundoCerebro');

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function parseSkillMarkdown(raw, fallbackName = '') {
  const text = String(raw || '').replace(/^\uFEFF/, '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const meta = {};
  if (m) {
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([a-z_-]+):\s*(.*)$/i.exec(line.trim());
      if (!kv) continue;
      let v = kv[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      meta[kv[1].toLowerCase()] = v;
    }
  }
  return {
    name: String(meta.name || fallbackName || 'skill').trim().slice(0, 64),
    description: String(meta.description || '').trim().slice(0, 220),
    steps: String(m ? m[2] : text).trim().slice(0, 6000)
  };
}

export function createLearnedRulesAndSkills({ dataDir, vaultDir = DEFAULT_VAULT } = {}) {
  const rulesFile = path.join(dataDir, 'learned_rules.json');
  const localSkillsDir = path.join(dataDir, 'skills');
  const vaultSkillsDir = path.join(vaultDir, '06-Skills');
  let vaultRulesCache = { key: '', text: '' };

  function loadRules() {
    try {
      if (!fs.existsSync(rulesFile)) return [];
      const parsed = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveRules(list) {
    fs.mkdirSync(path.dirname(rulesFile), { recursive: true });
    fs.writeFileSync(rulesFile, JSON.stringify(list, null, 2), 'utf8');
  }

  function addRule(ruleText, { category = 'geral', origin = 'voice' } = {}) {
    const clean = String(ruleText || '').trim().slice(0, 320);
    if (!clean) return { ok: false, error: 'Informe o texto da regra a aprender.' };
    const rules = loadRules();
    const existing = rules.find((r) => String(r.rule || '').toLowerCase() === clean.toLowerCase());
    if (existing) {
      existing.active = true;
      existing.updatedAt = new Date().toISOString();
      saveRules(rules);
      return { ok: true, rule: existing, alreadyExisted: true, message: `Regra já cadastrada e ativa: "${clean}"` };
    }
    const item = {
      id: crypto.randomBytes(4).toString('hex'),
      rule: clean,
      category: String(category || 'geral').slice(0, 32),
      origin: String(origin || 'voice').slice(0, 32),
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    rules.push(item);
    if (rules.length > 60) rules.splice(0, rules.length - 60);
    saveRules(rules);
    return { ok: true, rule: item, message: `Regra aprendida e salva para sempre: "${clean}"` };
  }

  function listRules(activeOnly = false) {
    const rules = loadRules();
    return activeOnly ? rules.filter((r) => r.active !== false) : rules;
  }

  function toggleRule(id) {
    const rules = loadRules();
    const hit = rules.find((r) => r.id === String(id || '').trim());
    if (!hit) return { ok: false, error: `Regra "${id}" não encontrada.` };
    hit.active = hit.active === false;
    hit.updatedAt = new Date().toISOString();
    saveRules(rules);
    return { ok: true, rule: hit, message: `Regra ${hit.active ? 'ativada' : 'desativada'}: "${hit.rule}"` };
  }

  function deleteRule(idOrQuery) {
    const q = String(idOrQuery || '').trim().toLowerCase();
    if (!q) return { ok: false, error: 'Informe o ID ou trecho da regra para apagar.' };
    const rules = loadRules();
    const idx = rules.findIndex((r) => r.id.toLowerCase() === q || String(r.rule || '').toLowerCase().includes(q));
    if (idx < 0) return { ok: false, error: `Regra "${idOrQuery}" não encontrada.` };
    const [removed] = rules.splice(idx, 1);
    saveRules(rules);
    return { ok: true, removed, message: `Regra removida: "${removed.rule}"` };
  }

  function readObsidianLivingRules() {
    if (!vaultDir || !fs.existsSync(vaultDir)) return '';
    const candidates = ['REGRAS.md', 'AGENTS.md', 'CLAUDE.md'];
    for (const fileName of candidates) {
      const full = path.join(vaultDir, fileName);
      try {
        if (!fs.existsSync(full)) continue;
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        const key = `${full}:${st.mtimeMs}:${st.size}`;
        if (vaultRulesCache.key === key) return vaultRulesCache.text;
        const raw = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '').trim().slice(0, 3500);
        vaultRulesCache = { key, text: raw };
        return raw;
      } catch {}
    }
    return '';
  }

  function scanSkillsDir(dir, sourceLabel, seenSlugs) {
    const out = [];
    if (!dir || !fs.existsSync(dir)) return out;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      let skillFile = '';
      let slug = '';
      if (ent.isDirectory()) {
        const cand = path.join(dir, ent.name, 'SKILL.md');
        if (fs.existsSync(cand)) {
          skillFile = cand;
          slug = slugify(ent.name);
        }
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        skillFile = path.join(dir, ent.name);
        slug = slugify(ent.name.replace(/\.md$/i, ''));
      }
      if (!skillFile || !slug || seenSlugs.has(slug)) continue;
      try {
        const parsed = parseSkillMarkdown(fs.readFileSync(skillFile, 'utf8'), slug);
        seenSlugs.add(slug);
        out.push({
          slug,
          name: parsed.name,
          description: parsed.description || `Procedimento salvo (${parsed.name})`,
          path: skillFile,
          source: sourceLabel
        });
      } catch {}
    }
    return out;
  }

  function listSkills() {
    const seen = new Set();
    const local = scanSkillsDir(localSkillsDir, 'tattoo', seen);
    const vault = scanSkillsDir(vaultSkillsDir, 'obsidian', seen);
    return [...local, ...vault].slice(0, 50);
  }

  function readSkill(nameOrSlug) {
    const q = slugify(nameOrSlug);
    const rawLow = String(nameOrSlug || '').toLowerCase().trim();
    const all = listSkills();
    const hit =
      all.find((s) => s.slug === q) ||
      all.find((s) => s.name.toLowerCase() === rawLow) ||
      all.find((s) => s.slug.includes(q) || s.name.toLowerCase().includes(rawLow));
    if (!hit) return { ok: false, error: `Skill "${nameOrSlug}" não encontrada.` };
    try {
      const parsed = parseSkillMarkdown(fs.readFileSync(hit.path, 'utf8'), hit.name);
      return { ok: true, slug: hit.slug, source: hit.source, path: hit.path, ...parsed };
    } catch (err) {
      return { ok: false, error: `Erro ao ler skill "${hit.slug}": ${err?.message || err}` };
    }
  }

  function saveSkill({ name, description, steps, saveToObsidian = true } = {}) {
    const slug = slugify(name);
    if (!slug) return { ok: false, error: 'Informe um nome curto para a skill (ex: "orcamento-tatuagem").' };
    const cleanSteps = String(steps || '').trim().slice(0, 6000);
    if (!cleanSteps) return { ok: false, error: 'Informe o passo-a-passo da skill.' };
    const cleanDesc = String(description || `Receita personalizada: ${name}`).trim().slice(0, 220);
    const content = `---\nname: "${String(name).trim().slice(0, 64)}"\ndescription: "${cleanDesc.replace(/"/g, "'")}"\n---\n\n${cleanSteps}\n`;

    const useObsidian = Boolean(saveToObsidian && vaultDir && fs.existsSync(vaultDir));
    const targetDir = useObsidian ? path.join(vaultSkillsDir, slug) : path.join(localSkillsDir, slug);
    fs.mkdirSync(targetDir, { recursive: true });
    const filePath = path.join(targetDir, 'SKILL.md');
    fs.writeFileSync(filePath, content, 'utf8');
    return {
      ok: true,
      slug,
      path: filePath,
      source: useObsidian ? 'obsidian' : 'tattoo',
      message: `Skill "${name}" salva em ${useObsidian ? 'SegundoCerebro/06-Skills' : 'Tattoo'}! Sempre que você pedir, eu sigo esses passos.`
    };
  }

  function deleteSkill(nameOrSlug) {
    const found = readSkill(nameOrSlug);
    if (!found.ok) return found;
    try {
      const parent = path.dirname(found.path);
      if (path.basename(found.path).toUpperCase() === 'SKILL.MD') {
        fs.rmSync(parent, { recursive: true, force: true });
      } else {
        fs.unlinkSync(found.path);
      }
      return { ok: true, slug: found.slug, message: `Skill "${found.name}" removida.` };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function getPromptBlock() {
    const blocks = [];
    const activeRules = listRules(true);
    if (activeRules.length > 0) {
      blocks.push(
        'REGRAS APRENDIDAS DO EVANDRO (SIGA RIGOROSAMENTE):\n' +
          activeRules.map((r, i) => `${i + 1}. ${r.rule}`).join('\n')
      );
    }
    const vaultRules = readObsidianLivingRules();
    if (vaultRules) {
      blocks.push(`REGRAS VIVAS DO SEGUNDO CÉREBRO (Obsidian):\n${vaultRules.slice(0, 1800)}`);
    }
    const skills = listSkills();
    if (skills.length > 0) {
      blocks.push(
        'SKILLS ENSINÁVEIS DISPONÍVEIS (chame `skills_and_rules(action="read_skill", name="slug")` quando alguma encaixar):\n' +
          skills.slice(0, 20).map((s) => `- ${s.slug}: ${s.description}`).join('\n')
      );
    }
    return blocks.length > 0 ? '\n\n' + blocks.join('\n\n') : '';
  }

  return {
    addRule,
    listRules,
    toggleRule,
    deleteRule,
    readObsidianLivingRules,
    listSkills,
    readSkill,
    saveSkill,
    deleteSkill,
    getPromptBlock
  };
}

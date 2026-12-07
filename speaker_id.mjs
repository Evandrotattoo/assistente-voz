import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_MODEL_FILE = path.join(__dirname, 'models', 'wespeaker_en_voxceleb_resnet34.onnx');
const WORKER_SCRIPT = path.join(__dirname, 'speaker_id_worker.py');
const MCP_VENV_PYTHON = path.join(__dirname, '.venv-mcp', 'Scripts', 'python.exe');
const ALT_VENV_PYTHON = path.join(__dirname, '.venv', 'Scripts', 'python.exe');

const VALID_ROLES = new Set(['owner', 'child', 'family', 'guest']);

const DEFAULT_STORE = {
  enabled: true,
  threshold: 0.54,
  rejectUnknown: false,
  profiles: []
};

function normalizeName(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function l2Normalize(vec) {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm < 1e-8) return vec.slice();
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return Math.max(-1, Math.min(1, dot));
}

function computeCentroid(embeddings) {
  if (!Array.isArray(embeddings) || embeddings.length === 0) return [];
  const dim = embeddings[0].length;
  const sum = new Array(dim).fill(0);
  for (const emb of embeddings) {
    if (!Array.isArray(emb) || emb.length !== dim) continue;
    for (let i = 0; i < dim; i++) sum[i] += emb[i];
  }
  return l2Normalize(sum);
}

/**
 * Local Offline Neural Speaker Identification Manager (sherpa-onnx + WeSpeaker ResNet34).
 * Separates Evandro (owner), Pyetro (child), family members, and unknown visitors in ~30-50ms.
 */
export function createSpeakerIdManager({ baseDir, onLog = null } = {}) {
  const storePath = path.join(baseDir || __dirname, 'voice_profiles.json');
  let store = loadStore();
  let proc = null;
  let ready = false;
  let startPromise = null;
  let nextId = 1;
  let stdoutBuf = '';
  let stderrTail = '';
  let lastError = '';
  let modelDim = 0;
  let lastIdentified = null;
  const pending = new Map();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('voice_id', event, detail);
      } catch {}
    }
  }

  function loadStore() {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        return {
          enabled: parsed.enabled !== false,
          threshold: Number.isFinite(Number(parsed.threshold))
            ? Math.max(0.3, Math.min(0.85, Number(parsed.threshold)))
            : DEFAULT_STORE.threshold,
          rejectUnknown: Boolean(parsed.rejectUnknown),
          profiles: Array.isArray(parsed.profiles) ? parsed.profiles : []
        };
      }
    } catch {}
    return { ...DEFAULT_STORE, profiles: [] };
  }

  function saveStore() {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify(store, null, 2), 'utf8');
    } catch {}
  }

  function resolvePython() {
    if (fs.existsSync(MCP_VENV_PYTHON)) return MCP_VENV_PYTHON;
    if (fs.existsSync(ALT_VENV_PYTHON)) return ALT_VENV_PYTHON;
    return null;
  }

  function isInstalled() {
    return Boolean(resolvePython() && fs.existsSync(DEFAULT_MODEL_FILE) && fs.existsSync(WORKER_SCRIPT));
  }

  function rejectAllPending(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  }

  function handleLine(line) {
    if (!line || !line.startsWith('{')) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.ready) {
      ready = true;
      modelDim = Number(msg.dim || 0);
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    }
  }

  async function ensureStarted() {
    if (ready && proc && !proc.killed) return { ok: true, dim: modelDim };
    if (startPromise) return startPromise;

    startPromise = new Promise((resolve) => {
      const py = resolvePython();
      if (!py) {
        lastError = 'Python do ambiente .venv-mcp não encontrado.';
        resolve({ ok: false, error: lastError });
        return;
      }
      if (!fs.existsSync(DEFAULT_MODEL_FILE)) {
        lastError = 'Modelo neural wespeaker_en_voxceleb_resnet34.onnx não encontrado.';
        resolve({ ok: false, error: lastError });
        return;
      }

      const cleanEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      delete cleanEnv.ELECTRON_NO_ATTACH_CONSOLE;

      stdoutBuf = '';
      stderrTail = '';
      lastError = '';
      let settled = false;

      const bootTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          lastError = `Timeout ao carregar modelo de biometria vocal.${stderrTail ? ` ${stderrTail.slice(-180)}` : ''}`;
          shutdown();
          resolve({ ok: false, error: lastError });
        }
      }, 25000);

      proc = spawn(py, [WORKER_SCRIPT, DEFAULT_MODEL_FILE], {
        cwd: __dirname,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env: cleanEnv
      });

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        stdoutBuf += chunk;
        while (true) {
          const nl = stdoutBuf.indexOf('\n');
          if (nl === -1) break;
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (line.startsWith('{')) {
            try {
              const parsed = JSON.parse(line);
              if (parsed.ready && !settled) {
                settled = true;
                clearTimeout(bootTimer);
                ready = true;
                modelDim = Number(parsed.dim || 0);
                log('worker_ready', { dim: modelDim, loadMs: parsed.loadMs });
                resolve({ ok: true, dim: modelDim, loadMs: parsed.loadMs });
                continue;
              }
              if (parsed.ok === false && parsed.id === undefined && !settled) {
                settled = true;
                clearTimeout(bootTimer);
                lastError = parsed.error || 'Erro ao inicializar biometria vocal.';
                resolve({ ok: false, error: lastError });
                continue;
              }
            } catch {}
          }
          handleLine(line);
        }
      });

      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk).slice(-1200);
      });

      proc.on('error', (err) => {
        lastError = err?.message || String(err);
        ready = false;
        rejectAllPending(lastError);
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          resolve({ ok: false, error: lastError });
        }
      });

      proc.on('exit', (code) => {
        ready = false;
        proc = null;
        rejectAllPending(`Worker de voz encerrou (code=${code}).`);
        if (!settled) {
          settled = true;
          clearTimeout(bootTimer);
          lastError = `Worker encerrou (code=${code}). ${stderrTail.slice(-180)}`.trim();
          resolve({ ok: false, error: lastError });
        }
      });
    });

    try {
      return await startPromise;
    } finally {
      startPromise = null;
    }
  }

  async function runOp(payload, timeoutMs = 10000) {
    const boot = await ensureStarted();
    if (!boot.ok) return { ok: false, error: boot.error };
    return new Promise((resolve) => {
      if (!proc || !proc.stdin || proc.stdin.destroyed) {
        resolve({ ok: false, error: 'Worker de biometria vocal parado.' });
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: 'Timeout ao processar assinatura vocal.' });
      }, timeoutMs);
      pending.set(id, {
        resolve: (res) => resolve(res),
        reject: (err) => resolve({ ok: false, error: err?.message || String(err) }),
        timer
      });
      try {
        proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n', 'utf8');
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ ok: false, error: err?.message || String(err) });
      }
    });
  }

  async function enroll({ name = '', role = 'family', pcm_b64 = '', sampleRate = 16000 } = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return { ok: false, error: 'Informe o nome da pessoa (ex: Evandro ou Pyetro).' };
    const cleanRole = VALID_ROLES.has(String(role || '').toLowerCase()) ? String(role).toLowerCase() : 'family';

    const ext = await runOp({ op: 'extract', pcm_b64, sample_rate: sampleRate }, 12000);
    if (!ext?.ok || !Array.isArray(ext.embedding)) {
      return { ok: false, error: ext?.error || 'Não consegui extrair a assinatura vocal.' };
    }

    const normTarget = normalizeName(cleanName);
    let profile = store.profiles.find((p) => normalizeName(p.name) === normTarget);
    const nowIso = new Date().toISOString();

    if (profile) {
      profile.role = cleanRole;
      profile.embeddings = Array.isArray(profile.embeddings) ? profile.embeddings : [];
      profile.embeddings.push(ext.embedding);
      // Keep up to 6 diverse voice samples per speaker
      if (profile.embeddings.length > 6) {
        profile.embeddings = profile.embeddings.slice(-6);
      }
      profile.centroid = computeCentroid(profile.embeddings);
      profile.samplesCount = profile.embeddings.length;
      profile.updatedAt = nowIso;
    } else {
      profile = {
        id: `spk_${crypto.randomUUID().slice(0, 8)}`,
        name: cleanName,
        role: cleanRole,
        samplesCount: 1,
        embeddings: [ext.embedding],
        centroid: l2Normalize(ext.embedding),
        createdAt: nowIso,
        updatedAt: nowIso
      };
      store.profiles.push(profile);
    }

    saveStore();
    log('enrolled', { name: profile.name, role: profile.role, samples: profile.samplesCount, activeSeconds: ext.activeSeconds });
    return {
      ok: true,
      profile: {
        id: profile.id,
        name: profile.name,
        role: profile.role,
        samplesCount: profile.samplesCount,
        updatedAt: profile.updatedAt
      },
      activeSeconds: ext.activeSeconds,
      latencyMs: ext.latencyMs,
      message: `Voz de ${profile.name} cadastrada (${profile.samplesCount} amostra${profile.samplesCount > 1 ? 's' : ''})!`
    };
  }

  async function identify({ pcm_b64 = '', sampleRate = 16000 } = {}) {
    if (!store.enabled || store.profiles.length === 0) {
      return {
        ok: true,
        skipped: true,
        identified: false,
        speaker: null,
        role: 'owner',
        confidence: 0,
        scores: [],
        reason: store.profiles.length === 0 ? 'Nenhum perfil de voz cadastrado ainda.' : 'Reconhecimento de locutor desativado.'
      };
    }

    const ext = await runOp({ op: 'extract', pcm_b64, sample_rate: sampleRate }, 8000);
    if (!ext?.ok || !Array.isArray(ext.embedding)) {
      return {
        ok: false,
        tooQuiet: Boolean(ext?.tooQuiet),
        error: ext?.error || 'Falha ao identificar voz.'
      };
    }

    const emb = ext.embedding;
    const scored = store.profiles.map((p) => {
      const centroidScore = cosineSim(emb, p.centroid || []);
      let topSampleScore = centroidScore;
      if (Array.isArray(p.embeddings) && p.embeddings.length > 0) {
        const sims = p.embeddings.map((e) => cosineSim(emb, e)).sort((a, b) => b - a);
        topSampleScore = sims.length >= 2 ? (sims[0] + sims[1]) / 2 : sims[0];
      }
      const combined = 0.55 * topSampleScore + 0.45 * centroidScore;
      return {
        id: p.id,
        name: p.name,
        role: p.role,
        score: Number(combined.toFixed(4)),
        percent: Math.max(0, Math.min(100, Math.round(combined * 100)))
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];
    const second = scored[1] || null;
    const margin = second ? best.score - second.score : 1;

    // Require score >= threshold AND clear separation margin when 2+ profiles exist
    const threshold = store.threshold;
    const isMatch = Boolean(best && best.score >= threshold && (margin >= 0.04 || best.score >= threshold + 0.1));

    const result = {
      ok: true,
      identified: isMatch,
      speaker: isMatch ? best.name : 'Desconhecido',
      role: isMatch ? best.role : 'guest',
      profileId: isMatch ? best.id : null,
      confidence: best ? best.score : 0,
      percent: best ? best.percent : 0,
      threshold,
      activeSeconds: ext.activeSeconds,
      latencyMs: ext.latencyMs,
      scores: scored
    };

    lastIdentified = { ...result, ts: new Date().toISOString() };
    log('identified', {
      speaker: result.speaker,
      role: result.role,
      percent: result.percent,
      latencyMs: result.latencyMs
    });
    return result;
  }

  function deleteProfile(idOrName) {
    const key = normalizeName(idOrName);
    const idx = store.profiles.findIndex((p) => p.id === idOrName || normalizeName(p.name) === key);
    if (idx === -1) return { ok: false, error: 'Perfil de voz não encontrado.' };
    const [removed] = store.profiles.splice(idx, 1);
    saveStore();
    return { ok: true, removed: { id: removed.id, name: removed.name }, message: `Perfil de voz de ${removed.name} removido.` };
  }

  function updateSettings({ enabled, threshold, rejectUnknown } = {}) {
    if (typeof enabled === 'boolean') store.enabled = enabled;
    if (typeof rejectUnknown === 'boolean') store.rejectUnknown = rejectUnknown;
    if (threshold !== undefined && Number.isFinite(Number(threshold))) {
      store.threshold = Math.max(0.3, Math.min(0.85, Number(threshold)));
    }
    saveStore();
    return getState();
  }

  function getState() {
    return {
      ok: true,
      installed: isInstalled(),
      engineReady: Boolean(ready && proc && !proc.killed),
      modelFile: path.basename(DEFAULT_MODEL_FILE),
      modelDim,
      enabled: store.enabled,
      threshold: store.threshold,
      rejectUnknown: store.rejectUnknown,
      lastError: lastError || null,
      lastIdentified,
      profiles: store.profiles.map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        samplesCount: p.samplesCount || (p.embeddings ? p.embeddings.length : 0),
        createdAt: p.createdAt,
        updatedAt: p.updatedAt
      }))
    };
  }

  function shutdown() {
    ready = false;
    rejectAllPending('Worker de biometria vocal encerrado.');
    if (proc) {
      try {
        proc.kill();
      } catch {}
      proc = null;
    }
  }

  return {
    isInstalled,
    ensureStarted,
    enroll,
    identify,
    deleteProfile,
    updateSettings,
    getState,
    getLastIdentified: () => lastIdentified,
    shutdown
  };
}

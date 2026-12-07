import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Real Reversible Undo Manager for Tattoo Ultimate.
 * Tracks filesystem mutations (move, rename, create_folder, create_file, organize)
 * so the user can say "Tattoo, desfaz o que você fez" and actually revert disk changes.
 */
export function createUndoManager({ baseDir, maxEntries = 50, onLog = null } = {}) {
  const storePath = path.join(baseDir || process.cwd(), 'undo_history.json');
  let entries = load();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('undo', event, detail);
      } catch {}
    }
  }

  function load() {
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        if (Array.isArray(parsed)) return parsed.slice(-maxEntries);
      }
    } catch {}
    return [];
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify(entries.slice(-maxEntries), null, 2), 'utf8');
    } catch {}
  }

  function record({ type, summary, ops = [] } = {}) {
    if (!type || !Array.isArray(ops) || ops.length === 0) return null;
    const entry = {
      id: `undo_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 4)}`,
      ts: new Date().toISOString(),
      type,
      summary: String(summary || type),
      ops,
      undone: false
    };
    entries.push(entry);
    if (entries.length > maxEntries) entries = entries.slice(-maxEntries);
    save();
    log('recorded', { id: entry.id, type, opsCount: ops.length });
    return entry;
  }

  function revertSingleOp(op) {
    if (!op || !op.kind) return { ok: false, error: 'Operação de desfazer inválida.' };
    try {
      if (op.kind === 'move' || op.kind === 'rename') {
        // Original action moved/renamed op.from -> op.to; revert moves op.to -> op.from
        if (!op.to || !op.from) return { ok: false, error: 'Caminhos ausentes para reverter.' };
        if (!fs.existsSync(op.to)) {
          return { ok: false, error: `Destino não existe mais: ${path.basename(op.to)}` };
        }
        if (fs.existsSync(op.from)) {
          return { ok: false, error: `Já existe um item no local original: ${path.basename(op.from)}` };
        }
        fs.mkdirSync(path.dirname(op.from), { recursive: true });
        fs.renameSync(op.to, op.from);
        return { ok: true, reverted: `${path.basename(op.to)} -> ${op.from}` };
      }

      if (op.kind === 'create_dir') {
        if (!op.path || !fs.existsSync(op.path)) return { ok: true, skipped: true };
        const items = fs.readdirSync(op.path);
        if (items.length > 0) {
          return { ok: false, error: `Pasta ${path.basename(op.path)} não está vazia — mantida por segurança.` };
        }
        fs.rmdirSync(op.path);
        return { ok: true, reverted: `Pasta removida: ${path.basename(op.path)}` };
      }

      if (op.kind === 'create_file') {
        if (!op.path || !fs.existsSync(op.path)) return { ok: true, skipped: true };
        fs.unlinkSync(op.path);
        return { ok: true, reverted: `Arquivo removido: ${path.basename(op.path)}` };
      }

      return { ok: false, error: `Tipo de reversão desconhecido: ${op.kind}` };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  function undoEntry(entry) {
    if (!entry) return { ok: false, error: 'Nenhuma ação recente disponível para desfazer.' };
    if (entry.undone) return { ok: false, error: 'Esta ação já foi desfeita anteriormente.' };

    const reversedOps = [...entry.ops].reverse();
    const reverted = [];
    const failures = [];
    for (const op of reversedOps) {
      const r = revertSingleOp(op);
      if (r.ok) {
        if (r.reverted) reverted.push(r.reverted);
      } else {
        failures.push(r.error);
      }
    }

    if (reverted.length === 0 && failures.length > 0) {
      return {
        ok: false,
        id: entry.id,
        error: `Não consegui desfazer "${entry.summary}": ${failures[0]}`,
        failures
      };
    }

    entry.undone = true;
    entry.undoneAt = new Date().toISOString();
    save();
    log('reverted', { id: entry.id, revertedCount: reverted.length, failuresCount: failures.length });

    return {
      ok: true,
      id: entry.id,
      summary: entry.summary,
      revertedCount: reverted.length,
      failures,
      message:
        failures.length === 0
          ? `Pronto! Desfiz "${entry.summary}" (${reverted.length} item${reverted.length > 1 ? 's' : ''} restaurado${reverted.length > 1 ? 's' : ''}).`
          : `Desfiz parcialmente "${entry.summary}" (${reverted.length} restaurado(s), ${failures.length} aviso(s): ${failures[0]}).`
    };
  }

  function undoLast() {
    const candidate = [...entries].reverse().find((e) => !e.undone);
    return undoEntry(candidate);
  }

  function undoById(id) {
    const candidate = entries.find((e) => e.id === id);
    if (!candidate) return { ok: false, error: 'Registro de ação não encontrado.' };
    return undoEntry(candidate);
  }

  function list(limit = 15) {
    const items = entries
      .slice(-limit)
      .reverse()
      .map((e) => ({
        id: e.id,
        ts: e.ts,
        type: e.type,
        summary: e.summary,
        opsCount: e.ops.length,
        undone: Boolean(e.undone),
        undoneAt: e.undoneAt || null
      }));
    const active = items.filter((e) => !e.undone);
    return {
      ok: true,
      count: active.length,
      total: items.length,
      entries: active,
      allEntries: items
    };
  }

  return {
    record,
    undoLast,
    undoById,
    list
  };
}

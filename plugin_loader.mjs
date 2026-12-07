import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 1-File Auto-Discovery Plugin Loader for Tattoo Ultimate.
 * Drop any `<name>.mjs` file inside `plugins/` (files starting with `_` are skipped)
 * exporting:
 *   export const PLUGIN = { name, description, parameters: { type: 'OBJECT', properties: {...} } };
 *   export async function run(args, ctx) { return { ok: true, message: '...' }; }
 */
export function createPluginLoader({ pluginsDir, onLog = null } = {}) {
  const dir = pluginsDir || path.join(process.cwd(), 'plugins');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {}

  let plugins = new Map();
  let loadErrors = [];

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('plugins', event, detail);
      } catch {}
    }
  }

  async function reload() {
    const next = new Map();
    const errors = [];
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && !f.startsWith('_'));
    } catch {
      files = [];
    }

    for (const file of files) {
      const fullPath = path.join(dir, file);
      try {
        const modUrl = `${pathToFileURL(fullPath).href}?t=${Date.now()}`;
        const mod = await import(modUrl);
        const meta = mod.PLUGIN;
        const handler = mod.run;
        if (!meta?.name || typeof handler !== 'function') {
          errors.push({ file, error: 'Plugin precisa exportar PLUGIN.name e função run(args, ctx).' });
          continue;
        }
        const safeName = `plugin_${String(meta.name).replace(/^plugin_/, '').replace(/[^a-zA-Z0-9_]/g, '_')}`;
        next.set(safeName, {
          toolName: safeName,
          rawName: meta.name,
          file,
          declaration: {
            name: safeName,
            description: String(meta.description || `Plugin personalizado ${meta.name}`),
            parameters: meta.parameters || { type: 'OBJECT', properties: {} }
          },
          run: handler
        });
      } catch (err) {
        errors.push({ file, error: err?.message || String(err) });
      }
    }

    plugins = next;
    loadErrors = errors;
    log('reloaded', { count: plugins.size, names: [...plugins.keys()], errors: errors.length });
    return getState();
  }

  function getToolDeclarations() {
    return [...plugins.values()].map((p) => p.declaration);
  }

  function hasPlugin(toolName) {
    return plugins.has(toolName);
  }

  async function runPlugin(toolName, args = {}, ctx = {}) {
    const entry = plugins.get(toolName);
    if (!entry) return { ok: false, error: `Plugin "${toolName}" não encontrado.` };
    try {
      const out = await Promise.race([
        Promise.resolve(entry.run(args || {}, ctx)),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout no plugin (15s).')), 15000))
      ]);
      if (typeof out === 'string') {
        return { ok: true, plugin: entry.rawName, message: out };
      }
      if (out && typeof out === 'object') {
        return { ok: out.ok !== false, plugin: entry.rawName, ...out };
      }
      return { ok: true, plugin: entry.rawName, message: 'Plugin executado.' };
    } catch (err) {
      return { ok: false, plugin: entry.rawName, error: err?.message || String(err) };
    }
  }

  function getState() {
    return {
      ok: true,
      pluginsDir: dir,
      count: plugins.size,
      plugins: [...plugins.values()].map((p) => ({
        toolName: p.toolName,
        name: p.rawName,
        file: p.file,
        description: p.declaration.description
      })),
      errors: loadErrors
    };
  }

  return {
    reload,
    getToolDeclarations,
    hasPlugin,
    runPlugin,
    getState
  };
}

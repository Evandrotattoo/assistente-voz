import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * OpenClaw-Style Remote PC Control via WhatsApp for Tattoo v3.
 *
 * Allows the PC owner to send commands from outside home by messaging their own
 * authorized WhatsApp chat (e.g., self-chat "Você" / "Evandro") using a strict
 * command prefix (`/tattoo <comando>`) + optional PIN protection.
 *
 * Security invariants:
 * - OFF by default until explicitly enabled by the owner.
 * - Strict sender allowlist (ignores everyone except authorized self/owner chat).
 * - Requires explicit command prefix (`/tattoo` or `!tattoo`) + optional PIN.
 * - Blocks destructive power/recycle actions from remote chat.
 * - Deduplicates messages so a command never executes twice.
 */

const DESTRUCTIVE_REMOTE_RE = /\b(desligar\s+(?:o\s+)?pc|reiniciar\s+(?:o\s+)?pc|esvaziar\s+(?:a\s+)?lixeira|apagar\s+tudo|formatar|shutdown|restart)\b/i;

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function createWhatsAppRemote({
  baseDir,
  getBrainOrchestrator,
  sendWhatsAppReply = null,
  onLog = null
} = {}) {
  const storePath = path.join(baseDir || process.cwd(), 'whatsapp_remote.json');
  const processedIds = new Set();
  let state = load();

  function log(event, detail = {}) {
    if (typeof onLog === 'function') {
      try {
        onLog('wa_remote', event, detail);
      } catch {}
    }
  }

  function load() {
    const def = {
      enabled: false,
      authorizedContacts: ['Você', 'Evandro'],
      prefix: '/tattoo',
      pin: '',
      recentLog: []
    };
    try {
      if (fs.existsSync(storePath)) {
        const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
        return {
          enabled: Boolean(parsed.enabled),
          authorizedContacts: Array.isArray(parsed.authorizedContacts) && parsed.authorizedContacts.length
            ? parsed.authorizedContacts
            : def.authorizedContacts,
          prefix: String(parsed.prefix || '/tattoo').trim() || '/tattoo',
          pin: String(parsed.pin || '').trim(),
          recentLog: Array.isArray(parsed.recentLog) ? parsed.recentLog.slice(-20) : []
        };
      }
    } catch {}
    return def;
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify({ ...state, recentLog: state.recentLog.slice(-20) }, null, 2), 'utf8');
    } catch {}
  }

  function updateSettings({ enabled, authorizedContacts, prefix, pin } = {}) {
    if (typeof enabled === 'boolean') state.enabled = enabled;
    if (Array.isArray(authorizedContacts)) {
      state.authorizedContacts = authorizedContacts.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 6);
    } else if (typeof authorizedContacts === 'string') {
      state.authorizedContacts = authorizedContacts.split(',').map((c) => c.trim()).filter(Boolean).slice(0, 6);
    }
    if (typeof prefix === 'string' && prefix.trim()) {
      state.prefix = prefix.trim().slice(0, 20);
    }
    if (typeof pin === 'string') {
      state.pin = pin.trim().slice(0, 12);
    }
    save();
    log('settings_updated', { enabled: state.enabled, prefix: state.prefix, hasPin: Boolean(state.pin) });
    return getState();
  }

  function isAuthorizedSender(contact) {
    const normContact = normalizeText(contact);
    if (!normContact) return false;
    return (state.authorizedContacts || []).some((allowed) => {
      const n = normalizeText(allowed);
      return n && (normContact === n || normContact.includes(n) || n.includes(normContact));
    });
  }

  function parseRemoteCommand(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;
    const pref = String(state.prefix || '/tattoo').trim();
    const lowText = text.toLowerCase();
    const lowPref = pref.toLowerCase();
    const altPref = lowPref.startsWith('/') ? '!' + lowPref.slice(1) : '/' + lowPref;

    let body = '';
    if (lowText.startsWith(lowPref + ' ')) body = text.slice(pref.length).trim();
    else if (lowText.startsWith(altPref + ' ')) body = text.slice(altPref.length).trim();
    else return null;

    if (state.pin) {
      const pinPrefix = `${state.pin} `;
      if (!body.startsWith(pinPrefix)) {
        return { pinInvalid: true };
      }
      body = body.slice(pinPrefix.length).trim();
    }

    if (!body) return null;
    return { command: body };
  }

  async function processIncomingMessage({ id = '', contact = '', text = '', dryRun = false } = {}) {
    if (!state.enabled) {
      return { handled: false, reason: 'disabled' };
    }
    if (!isAuthorizedSender(contact)) {
      return { handled: false, reason: 'unauthorized_sender' };
    }
    const parsed = parseRemoteCommand(text);
    if (!parsed) {
      return { handled: false, reason: 'not_a_command' };
    }
    if (parsed.pinInvalid) {
      log('pin_rejected', { contact });
      return { handled: true, ok: false, blocked: 'invalid_pin', message: 'PIN incorreto para comando remoto via WhatsApp.' };
    }

    const dedupKey = id || `${normalizeText(contact)}:${normalizeText(text).slice(0, 80)}`;
    if (processedIds.has(dedupKey)) {
      return { handled: false, reason: 'duplicate' };
    }
    processedIds.add(dedupKey);
    if (processedIds.size > 200) {
      const first = processedIds.values().next().value;
      processedIds.delete(first);
    }

    if (DESTRUCTIVE_REMOTE_RE.test(parsed.command)) {
      return {
        handled: true,
        ok: false,
        blocked: 'destructive_remote',
        message: 'Ações críticas de energia ou lixeira são bloqueadas pelo WhatsApp remoto por segurança.'
      };
    }

    const brain = typeof getBrainOrchestrator === 'function' ? getBrainOrchestrator() : null;
    if (!brain) {
      return { handled: true, ok: false, error: 'Cérebro indisponível.' };
    }

    log('executing', { contact, command: parsed.command.slice(0, 120) });
    const out = await brain.execute({
      pedido: parsed.command,
      speaker: { identified: true, name: 'Evandro (WhatsApp Remoto)', role: 'owner', percent: 100 }
    });
    const replyText = `🤖 Tattoo: ${out.spokenSummary || out.message || 'Comando concluído.'}`;

    if (!dryRun && typeof sendWhatsAppReply === 'function') {
      await sendWhatsAppReply(contact, replyText).catch(() => {});
    }

    state.recentLog.push({
      id: crypto.randomUUID().slice(0, 8),
      ts: new Date().toISOString(),
      contact,
      command: parsed.command.slice(0, 120),
      reply: replyText.slice(0, 220),
      ok: out.ok !== false
    });
    save();

    return {
      handled: true,
      ok: out.ok !== false,
      command: parsed.command,
      reply: replyText
    };
  }

  function getState() {
    return {
      ok: true,
      enabled: state.enabled,
      authorizedContacts: state.authorizedContacts,
      prefix: state.prefix,
      hasPin: Boolean(state.pin),
      recentLog: [...state.recentLog].reverse().slice(0, 10)
    };
  }

  return {
    updateSettings,
    processIncomingMessage,
    getState
  };
}

/**
 * safety_guard.mjs — Unified security, secret-path protection, prompt-injection
 * boundary, log redaction, and human-friendly PT-BR error classifier for Tattoo.
 *
 * Synthesized from REA analysis of:
 * - jarvis-main/showcase/tauri/sidecar/safety.mjs & errors.mjs
 * - Mark-LVII/core/outcome.py
 */

import fs from 'node:fs';
import path from 'node:path';

const toSlash = (p) => String(p ?? '').replace(/\\/g, '/');

// Secret files & directories that tool calls must NEVER read or expose
const SECRET_PATTERNS = [
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.gnupg(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.azure(\/|$)/i,
  /(^|\/)\.kube\/config$/i,
  /(^|\/)\.docker\/config\.json$/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)\.git-credentials$/i,
  /(^|\/)\.config\/(gh|gcloud)(\/|$)/i,
  /(^|\/)\.env(\.[\w-]+)?$/i,
  /\.(pem|p12|pfx|key|keystore|jks)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /(^|\/)AppData\/(Roaming\/Microsoft\/(Credentials|Protect|Crypto)|Local\/Microsoft\/Credentials)(\/|$)/i,
  /\/(User Data|Profiles)\/.*\/(Cookies|Login Data|Web Data|logins\.json|key4\.db|cert9\.db)(-journal)?$/i,
  /(^|\/)(api_keys|secrets|credentials)\.json$/i,
  /(^|\/)assistente-voz\/(config|remote_bots)\.json$/i
];

// System, startup, and persistence targets that tool calls must NEVER write/rename/move
const NO_WRITE_PATTERNS = [
  /^[a-z]:\/(Windows|Program Files( \(x86\))?|ProgramData|System Volume Information|\$Recycle\.Bin)(\/|$)/i,
  /\/Start Menu\/Programs\/Startup(\/|$)/i,
  /(^|\/)Documents\/(Windows)?PowerShell\/.*profile\.ps1$/i,
  /(^|\/)\.gitconfig$/i,
  /(^|\/)\.(bashrc|bash_profile|zshrc|zprofile|profile)$/i
];

// Multilingual risky/irreversible UI click or action detector (PT-BR + EN)
export const RISKY_ACTION_RE =
  /(?:^|[^\p{L}])(pagar|comprar|finalizar compra|confirmar pedido|transferir|enviar pix|fazer pix|excluir conta|apagar tudo|deletar tudo|formatar|desligar|desinstalar|cancelar assinatura|esvaziar lixeira|encerrar conta|delete|erase|destroy|wipe|deactivate|close (?:my |your )?account|cancel (?:my |your |the )?(?:subscription|plan|membership|account|order)|unsubscribe|pay|purchase|buy|checkout|check out|confirm (?:payment|order|purchase|transfer)|transfer|withdraw|uninstall|empty trash|sign out|log out|logout|format|revoke|publish)(?![\p{L}])/iu;

function resolveWithSymlinks(rawPath) {
  const abs = path.resolve(String(rawPath || ''));
  const normAbs = toSlash(abs);
  try {
    const real = toSlash(fs.realpathSync.native(abs));
    return real.toLowerCase() === normAbs.toLowerCase() ? [normAbs] : [normAbs, real];
  } catch {
    // Walk up until an existing parent is found to catch symlinks pointing to protected targets
    const parts = [];
    let cur = abs;
    for (let i = 0; i < 32; i++) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      parts.unshift(path.basename(cur));
      cur = parent;
      try {
        const realParent = toSlash(fs.realpathSync.native(cur));
        const joined = toSlash(path.posix.join(realParent, ...parts));
        return joined.toLowerCase() === normAbs.toLowerCase() ? [normAbs] : [normAbs, joined];
      } catch {}
    }
    return [normAbs];
  }
}

export function checkSafeReadPath(targetPath) {
  if (!targetPath) return { safe: true };
  const candidates = resolveWithSymlinks(targetPath);
  for (const cand of candidates) {
    if (SECRET_PATTERNS.some((re) => re.test(cand))) {
      return {
        safe: false,
        reason: 'Acesso bloqueado por segurança: este arquivo contém credenciais, chaves privadas ou cookies do navegador.'
      };
    }
  }
  return { safe: true };
}

export function checkSafeWritePath(targetPath) {
  if (!targetPath) return { safe: true };
  const readCheck = checkSafeReadPath(targetPath);
  if (!readCheck.safe) {
    return {
      safe: false,
      reason: 'Alteração bloqueada por segurança: não é permitido modificar arquivos de credenciais ou chaves.'
    };
  }
  const candidates = resolveWithSymlinks(targetPath);
  for (const cand of candidates) {
    if (NO_WRITE_PATTERNS.some((re) => re.test(cand))) {
      return {
        safe: false,
        reason: 'Alteração bloqueada por segurança: pasta crítica do Windows, inicialização automática ou perfil protegido.'
      };
    }
  }
  return { safe: true };
}

export function isRiskyAction(text) {
  return RISKY_ACTION_RE.test(String(text || ''));
}

// Prompt-injection boundary (ported from Mark-LVII core/outcome.py)
const UNTRUSTED_OPEN = '<<<UNTRUSTED source=';
const UNTRUSTED_CLOSE = '<<<END UNTRUSTED>>>';

export function wrapUntrusted(source, content) {
  const raw = String(content ?? '');
  if (!raw.trim()) return raw;
  const label = String(source || 'external')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 24) || 'external';
  const safeBody = raw
    .replaceAll(UNTRUSTED_CLOSE, '<<<END-UNTRUSTED-ESCAPED>>>')
    .replaceAll('<<<UNTRUSTED', '<<<UNTRUSTED-ESCAPED');
  return `${UNTRUSTED_OPEN}${label}>>>\n${safeBody}\n${UNTRUSTED_CLOSE}`;
}

export function unwrapUntrusted(text) {
  const raw = String(text ?? '');
  if (!raw.includes(UNTRUSTED_OPEN)) return raw;
  const matches = [...raw.matchAll(/<<<UNTRUSTED source=[^>]*>>>\n?([\s\S]*?)\n?<<<END UNTRUSTED>>>/g)];
  if (!matches.length) return raw;
  return matches
    .map((m) => m[1])
    .join('\n\n')
    .replaceAll('<<<END-UNTRUSTED-ESCAPED>>>', UNTRUSTED_CLOSE)
    .replaceAll('<<<UNTRUSTED-ESCAPED', '<<<UNTRUSTED');
}

// Secret scrubbing for debug logs & error strings
const SECRET_STRING_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /\bsk-[0-9A-Za-z_-]{16,}\b/g,
  /(Bearer\s+)[0-9A-Za-z._-]{16,}/gi,
  /([?&]key=)[^&\s"']+/gi,
  /\b[MNO][A-Za-z\d_-]{23,34}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/g
];

export function redactSensitiveText(text) {
  let out = String(text ?? '');
  out = out.replace(SECRET_STRING_PATTERNS[0], '[REDACTED_GEMINI_KEY]');
  out = out.replace(SECRET_STRING_PATTERNS[1], '[REDACTED_API_KEY]');
  out = out.replace(SECRET_STRING_PATTERNS[2], '$1[REDACTED_TOKEN]');
  out = out.replace(SECRET_STRING_PATTERNS[3], '$1[REDACTED]');
  out = out.replace(SECRET_STRING_PATTERNS[4], '[REDACTED_DISCORD_TOKEN]');
  return out;
}

const SENSITIVE_KEY_RE = /^(api_?key|token|secret|password|passwd|authorization|cookie|mobile_?token)$/i;

export function redactSensitiveValue(value, depth = 0) {
  if (depth > 5 || value == null) return value;
  if (typeof value === 'string') return redactSensitiveText(value);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 40).map((v) => redactSensitiveValue(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = typeof v === 'string' && v.length ? `[REDACTED:${v.length}]` : '[REDACTED]';
    } else {
      out[k] = redactSensitiveValue(v, depth + 1);
    }
  }
  return out;
}

// Human-friendly PT-BR error classifier (ported from jarvis-main errors.mjs)
export function explainErrorPtBr(err, area = 'cérebro') {
  const raw = redactSensitiveText(err?.message || String(err || ''));
  if (!raw) return `Tive um problema inesperado no ${area}. Pode tentar de novo?`;
  if (/\b401\b|\b403\b|API_KEY_INVALID|invalid.{0,12}api.?key|unauthori[sz]ed/i.test(raw)) {
    return 'A chave da API foi recusada. Confere a chave nas Configurações do Tattoo.';
  }
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit|too many requests/i.test(raw)) {
    return 'A cota da API atingiu o limite momentâneo. Aguarda uns segundinhos ou troca o modelo nas Configurações.';
  }
  if (/\b404\b|not found|no longer available|not supported/i.test(raw)) {
    return 'Esse modelo de IA não está disponível agora. Troca o modelo nas Configurações do Tattoo.';
  }
  if (/AbortError|timed? ?out|ETIMEDOUT|Tempo esgotado/i.test(raw)) {
    return 'A operação demorou demais e excedeu o tempo limite. Tenta novamente.';
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|network|offline|socket hang up/i.test(raw)) {
    return 'Não consegui alcançar o servidor de IA agora. Verifica a conexão com a internet.';
  }
  if (/\b50[0234]\b|overloaded|service unavailable|internal server error/i.test(raw)) {
    return 'O servidor da IA está instável nesse momento. Tenta de novo em alguns segundos.';
  }
  if (/content.?filter|SAFETY|blocked by/i.test(raw)) {
    return 'O filtro de segurança da IA bloqueou essa resposta. Tenta reformular o pedido.';
  }
  return `Tive um erro temporário no ${area}. Tenta de novo em um instante.`;
}

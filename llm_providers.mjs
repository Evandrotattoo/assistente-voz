import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';

/**
 * Multi-LLM Provider Adapter for Tattoo Ultimate.
 *
 * Supports:
 * - Google Gemini REST (default model ladder: 3.5-flash-lite -> 3.5-flash -> 3.6-flash -> 3.8-flash)
 * - Any OpenAI-compatible API: Ollama (local offline), LM Studio, llama.cpp, vLLM,
 *   OpenAI, Groq, DeepSeek, OpenRouter, Mistral, xAI.
 *
 * Automatically strips <think>...</think> blocks from reasoning models (DeepSeek-R1, Qwen3)
 * and translates tool declarations & tool calls cleanly between Gemini and OpenAI formats.
 */

export const PROVIDER_PRESETS = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (Padrão)',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.5-flash-lite',
    requiresKey: true
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Local Offline)',
    protocol: 'openai_compat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false
  },
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (Local Offline)',
    protocol: 'openai_compat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false
  },
  openai: {
    id: 'openai',
    label: 'OpenAI (GPT)',
    protocol: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true
  },
  groq: {
    id: 'groq',
    label: 'Groq (Ultra-rápido)',
    protocol: 'openai_compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-3-flash-preview',
    requiresKey: true
  }
};

export function stripThinkingBlocks(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim();
}

function normalizeSchemaType(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const out = {};
  if (schema.type) out.type = String(schema.type).toLowerCase();
  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  if (schema.properties && typeof schema.properties === 'object') {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = normalizeSchemaType(v);
    }
  }
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.items) out.items = normalizeSchemaType(schema.items);
  return out;
}

function geminiToolsToOpenAi(toolDeclarations = []) {
  return toolDeclarations.map((decl) => ({
    type: 'function',
    function: {
      name: decl.name,
      description: decl.description || '',
      parameters: normalizeSchemaType(decl.parameters || { type: 'OBJECT', properties: {} })
    }
  }));
}

function geminiContentsToOpenAiMessages(systemText, contents = []) {
  const messages = [];
  if (systemText) {
    messages.push({ role: 'system', content: systemText });
  }
  let tcSeq = 1;
  const lastCallIdsByName = new Map();

  for (const turn of contents) {
    const parts = Array.isArray(turn.parts) ? turn.parts : [];
    const textParts = parts.filter((p) => typeof p?.text === 'string' && !p.thought).map((p) => p.text);
    const fnCalls = parts.filter((p) => p?.functionCall).map((p) => p.functionCall);
    const fnResps = parts.filter((p) => p?.functionResponse).map((p) => p.functionResponse);

    if (turn.role === 'model' && fnCalls.length > 0) {
      const tool_calls = fnCalls.map((fc) => {
        const id = `call_${tcSeq++}`;
        const queue = lastCallIdsByName.get(fc.name) || [];
        queue.push(id);
        lastCallIdsByName.set(fc.name, queue);
        return {
          id,
          type: 'function',
          function: {
            name: fc.name,
            arguments: JSON.stringify(fc.args || {})
          }
        };
      });
      messages.push({
        role: 'assistant',
        content: textParts.join('\n') || null,
        tool_calls
      });
      continue;
    }

    if (fnResps.length > 0) {
      for (const fr of fnResps) {
        const queue = lastCallIdsByName.get(fr.name) || [];
        const callId = queue.shift() || `call_${tcSeq++}`;
        messages.push({
          role: 'tool',
          tool_call_id: callId,
          name: fr.name,
          content: JSON.stringify(fr.response?.result ?? fr.response ?? {})
        });
      }
      continue;
    }

    const joined = textParts.join('\n').trim();
    if (joined) {
      messages.push({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: joined
      });
    }
  }
  return messages;
}

export function createLlmProviderManager({ getConfig }) {
  const GEMINI_LADDER = [
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-3.1-flash-lite-preview',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-flash-latest',
    'gemma-4-26b-a4b-it'
  ];
  const geminiDeadModels = new Map(); // model -> expiresAt (skip 404 for 60m, 429 for 5m, 503/timeout for 2-3m)
  let lastWorkingGeminiModel = { model: '', ts: 0 };

  function resolveLmsCli() {
    const cands = [
      path.join(os.homedir(), '.lmstudio', 'bin', 'lms.exe'),
      path.join(os.homedir(), '.cache', 'lm-studio', 'bin', 'lms.exe')
    ];
    for (const c of cands) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  async function listLocalModels(baseUrl = 'http://127.0.0.1:1234/v1') {
    const cleanBase = String(baseUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '');
    try {
      const res = await fetch(`${cleanBase}/models`, { signal: AbortSignal.timeout(3500) });
      if (!res.ok) return { ok: false, online: false, models: [], llmModels: [] };
      const json = await res.json();
      const all = Array.isArray(json?.data) ? json.data.map((m) => m.id).filter(Boolean) : [];
      const llmModels = all.filter((id) => !/embed/i.test(id));
      return { ok: true, online: true, baseUrl: cleanBase, models: all, llmModels, activeModel: llmModels[0] || all[0] || '' };
    } catch (err) {
      return { ok: false, online: false, baseUrl: cleanBase, models: [], llmModels: [], error: err?.message || String(err) };
    }
  }

  function resolveOllamaCli() {
    const cands = [
      path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama', 'ollama.exe'),
      'C:\\Program Files\\Ollama\\ollama.exe'
    ];
    for (const c of cands) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  let ollamaIdleTimer = null;
  let ollamaOwnedByTattoo = false;
  const OLLAMA_IDLE_SHUTDOWN_MS = 3 * 60 * 1000;

  function scheduleOllamaIdleShutdown() {
    if (ollamaIdleTimer) clearTimeout(ollamaIdleTimer);
    ollamaIdleTimer = setTimeout(() => {
      ollamaIdleTimer = null;
      const cfg = getConfig ? getConfig() : {};
      // Auto-shut down Ollama process after 3m idle whenever online/Gemini is primary so RAM/VRAM stays 0 MB!
      if (ollamaOwnedByTattoo || String(cfg.brainProvider || 'gemini').toLowerCase() !== 'ollama') {
        stopOllamaServer().catch(() => {});
      }
    }, OLLAMA_IDLE_SHUTDOWN_MS);
    if (ollamaIdleTimer.unref) ollamaIdleTimer.unref();
  }

  async function stopOllamaServer() {
    if (ollamaIdleTimer) {
      clearTimeout(ollamaIdleTimer);
      ollamaIdleTimer = null;
    }
    ollamaOwnedByTattoo = false;
    return await new Promise((resolve) => {
      execFile('taskkill', ['/IM', 'ollama.exe', '/F'], { timeout: 6000, windowsHide: true }, () => {
        execFile('taskkill', ['/IM', 'ollama app.exe', '/F'], { timeout: 4000, windowsHide: true }, () => {
          resolve({ ok: true, stopped: true });
        });
      });
    });
  }

  async function ensureOllamaServer() {
    const st = await listLocalModels('http://127.0.0.1:11434/v1');
    if (st.online) {
      scheduleOllamaIdleShutdown();
      return { ok: true, alreadyRunning: true, ...st };
    }
    const bin = resolveOllamaCli();
    if (!bin) return { ok: false, error: 'Ollama não encontrado instalado.' };
    try {
      const child = spawn(bin, ['serve'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, OLLAMA_KEEP_ALIVE: '2m' }
      });
      child.unref();
      ollamaOwnedByTattoo = true;
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 450));
      const check = await listLocalModels('http://127.0.0.1:11434/v1');
      if (check.online) {
        scheduleOllamaIdleShutdown();
        return { ok: true, launched: true, ...check };
      }
    }
    return { ok: false, error: 'Ollama iniciou mas ainda não respondeu na porta 11434.' };
  }

  async function ensureLmStudioServer(port = 1234) {
    const st = await listLocalModels(`http://127.0.0.1:${port}/v1`);
    if (st.online) return { ok: true, alreadyRunning: true, ...st };
    const lms = resolveLmsCli();
    if (!lms) return { ok: false, error: 'CLI lms.exe do LM Studio não encontrado.' };
    await new Promise((resolve) => {
      execFile(lms, ['server', 'start', '--port', String(port)], { timeout: 15000, windowsHide: true }, () => resolve());
    });
    await new Promise((r) => setTimeout(r, 1400));
    return await listLocalModels(`http://127.0.0.1:${port}/v1`);
  }

  async function callOpenAiCompat({ baseUrl, apiKey, model, systemText, contents, toolDeclarations = [], temperature = 0.2, maxTokens = 800, timeoutMs = 26000 }) {
    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(cleanBase);
    const effectiveTimeout = isLocal ? Math.max(timeoutMs, 38000) : timeoutMs;
    const effectiveMaxTokens = isLocal ? Math.max(maxTokens, 1400) : maxTokens;

    let resolvedModel = String(model || '').trim();
    if (isLocal && (!resolvedModel || resolvedModel === 'local-model')) {
      const listed = await listLocalModels(cleanBase);
      if (listed.activeModel) resolvedModel = listed.activeModel;
    }

    const endpoint = `${cleanBase}/chat/completions`;
    const messages = geminiContentsToOpenAiMessages(systemText, contents);
    const buildBody = (includeTools) => {
      const b = {
        model: resolvedModel || 'ling-3.0-tiny',
        messages,
        temperature,
        max_tokens: effectiveMaxTokens
      };
      if (includeTools && Array.isArray(toolDeclarations) && toolDeclarations.length > 0) {
        b.tools = geminiToolsToOpenAi(toolDeclarations);
        b.tool_choice = 'auto';
      }
      return b;
    };

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const doFetch = async (includeTools) => {
      return await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(includeTools)),
        signal: AbortSignal.timeout(effectiveTimeout)
      });
    };

    let res;
    try {
      res = await doFetch(true);
      if (isLocal && cleanBase.includes(':11434')) scheduleOllamaIdleShutdown();
    } catch (err) {
      if (isLocal && cleanBase.includes(':11434')) {
        const booted = await ensureOllamaServer();
        if (booted.online) {
          if (!resolvedModel || resolvedModel === 'local-model') resolvedModel = booted.activeModel || resolvedModel;
          res = await doFetch(true);
        } else {
          return { ok: false, error: `Ollama offline (${err?.message || err})` };
        }
      } else if (isLocal && cleanBase.includes(':1234')) {
        const booted = await ensureLmStudioServer(1234);
        if (booted.online) {
          if (!resolvedModel || resolvedModel === 'local-model') resolvedModel = booted.activeModel || resolvedModel;
          res = await doFetch(true);
        } else {
          return { ok: false, error: `LM Studio offline (${err?.message || err})` };
        }
      } else {
        return { ok: false, error: err?.message || String(err) };
      }
    }

    if (res.status === 400 && Array.isArray(toolDeclarations) && toolDeclarations.length > 0) {
      res = await doFetch(false);
    }

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: `${resolvedModel || model} HTTP ${res.status}: ${errTxt.slice(0, 180)}` };
    }
    const json = await res.json();
    const msg = json?.choices?.[0]?.message || {};
    const parts = [];
    const cleanText = stripThinkingBlocks(msg.content || '');
    if (cleanText) parts.push({ text: cleanText });
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
      for (const tc of msg.tool_calls) {
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {}
        parts.push({
          functionCall: {
            name: tc.function?.name || '',
            args: parsedArgs
          }
        });
      }
    }
    return {
      ok: true,
      provider: cleanBase,
      model: json?.model || resolvedModel || model,
      json: {
        candidates: [{ content: { role: 'model', parts } }]
      }
    };
  }

  async function callGemini({ apiKey, preferredModel, systemText, contents, toolDeclarations = [], temperature = 0.2, maxTokens = 900, timeoutMs = 15000, disableThinking = true }) {
    if (!apiKey) return { ok: false, error: 'Chave da Gemini API não configurada.' };
    const now = Date.now();
    const prefDead = (geminiDeadModels.get(preferredModel) || 0) > now;
    const warmModel =
      lastWorkingGeminiModel.model && now - lastWorkingGeminiModel.ts < 5 * 60 * 1000
        ? lastWorkingGeminiModel.model
        : '';
    const models = Array.from(
      new Set([prefDead && warmModel ? warmModel : preferredModel, warmModel, ...GEMINI_LADDER].filter(Boolean))
    );
    const baseGenConfig = {
      temperature,
      maxOutputTokens: maxTokens,
      ...(disableThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
    };
    const payload = {
      ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
      contents,
      ...(Array.isArray(toolDeclarations) && toolDeclarations.length > 0
        ? { tools: [{ functionDeclarations: toolDeclarations }] }
        : {}),
      generationConfig: baseGenConfig
    };

    let lastErr = 'Falha ao consultar Gemini.';
    const totalDeadline = now + Math.max(timeoutMs + 4000, 18000);
    for (const model of models) {
      const checkNow = Date.now();
      if (checkNow >= totalDeadline) break;
      const deadUntil = geminiDeadModels.get(model) || 0;
      if (deadUntil && checkNow < deadUntil) continue;
      const attemptTimeout = Math.min(timeoutMs, Math.max(4000, totalDeadline - checkNow));
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        let reqBody = payload;
        let res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
          signal: AbortSignal.timeout(attemptTimeout)
        });
        // If a model rejects thinkingConfig with HTTP 400, retry once without thinkingConfig
        if (res.status === 400 && reqBody?.generationConfig?.thinkingConfig) {
          const { thinkingConfig: _removed, ...restGen } = reqBody.generationConfig;
          reqBody = { ...reqBody, generationConfig: restGen };
          res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(reqBody),
            signal: AbortSignal.timeout(attemptTimeout)
          });
        }
        if (!res.ok) {
          const errTxt = await res.text().catch(() => '');
          lastErr = `${model} HTTP ${res.status}: ${errTxt.slice(0, 180)}`;
          if (res.status === 404) {
            geminiDeadModels.set(model, Date.now() + 60 * 60 * 1000);
          } else if (res.status === 429) {
            geminiDeadModels.set(model, Date.now() + 5 * 60 * 1000);
          } else if (res.status === 503 || res.status === 500) {
            geminiDeadModels.set(model, Date.now() + 3 * 60 * 1000);
          }
          if ([400, 404, 429, 500, 503].includes(res.status)) continue;
          break;
        }
        const json = await res.json();
        lastWorkingGeminiModel = { model, ts: Date.now() };
        return { ok: true, provider: 'gemini', model, json };
      } catch (err) {
        lastErr = `${model}: ${err?.message || err}`;
        geminiDeadModels.set(model, Date.now() + 2 * 60 * 1000);
      }
    }
    return { ok: false, error: lastErr };
  }

  /**
   * Calls the configured primary Brain LLM provider, automatically failing over
   * to the fallback provider (e.g., local Ollama / LM Studio / Groq / Gemini) if configured!
   */
  async function generate({ systemText = '', contents = [], toolDeclarations = [], temperature = 0.2, maxTokens = 900, timeoutMs = 15000, disableThinking = true, forceProvider = '' } = {}) {
    const cfg = getConfig ? getConfig() : {};
    const primaryId = String(forceProvider || cfg.brainProvider || 'gemini').toLowerCase();
    const preset = PROVIDER_PRESETS[primaryId] || PROVIDER_PRESETS.gemini;

    const tryProvider = async (provId, customBaseUrl, customKey, customModel) => {
      const p = PROVIDER_PRESETS[provId] || PROVIDER_PRESETS.gemini;
      if (p.protocol === 'gemini') {
        return await callGemini({
          apiKey: customKey || cfg.apiKey || '',
          preferredModel: customModel || cfg.brainModel || 'gemini-3.5-flash-lite',
          systemText,
          contents,
          toolDeclarations,
          temperature,
          maxTokens,
          timeoutMs,
          disableThinking
        });
      }
      return await callOpenAiCompat({
        baseUrl: customBaseUrl || p.baseUrl,
        apiKey: customKey || '',
        model: customModel || p.defaultModel,
        systemText,
        contents,
        toolDeclarations,
        temperature,
        maxTokens,
        timeoutMs
      });
    };

    const primaryRes = await tryProvider(
      primaryId,
      cfg.customLlmBaseUrl || preset.baseUrl,
      primaryId === 'gemini' ? cfg.apiKey : cfg.customLlmApiKey || '',
      primaryId === 'gemini' ? cfg.brainModel : cfg.customLlmModel || preset.defaultModel
    );
    if (primaryRes.ok) return primaryRes;

    // Automatic failover:
    // 1) If primary was a custom/local provider and Gemini key exists -> fail over to Gemini
    if (primaryId !== 'gemini' && cfg.apiKey) {
      const fbGemini = await tryProvider('gemini', '', cfg.apiKey, cfg.brainModel || 'gemini-3.5-flash-lite');
      if (fbGemini.ok) return { ...fbGemini, usedFallback: true };
    }
    // 2) If primary was Gemini and a custom/local fallback (like Ollama) is configured -> fail over ONLY on real offline/outage/quota!
    if (primaryId === 'gemini' && cfg.fallbackLlmEnabled && (cfg.customLlmBaseUrl || cfg.fallbackLlmProvider)) {
      const fbId = String(cfg.fallbackLlmProvider || 'ollama').toLowerCase();
      const errTxt = String(primaryRes.error || '');
      const shouldFailoverToLocal =
        fbId !== 'ollama' ||
        /fetch failed|enotfound|econnrefused|etimedout|eai_again|network|abort|timeout|socket|http 429|http 500|http 503|não configurada/i.test(errTxt);
      if (shouldFailoverToLocal) {
        const fbPreset = PROVIDER_PRESETS[fbId] || PROVIDER_PRESETS.ollama;
        const fbRes = await tryProvider(
          fbId,
          cfg.customLlmBaseUrl || fbPreset.baseUrl,
          cfg.customLlmApiKey || '',
          cfg.customLlmModel || fbPreset.defaultModel
        );
        if (fbRes.ok) return { ...fbRes, usedFallback: true };
      }
    }

    return primaryRes;
  }

  async function generateText(prompt, { systemText = '', temperature = 0.25, maxTokens = 1200, timeoutMs = 24000 } = {}) {
    const res = await generate({
      systemText,
      contents: [{ role: 'user', parts: [{ text: String(prompt || '') }] }],
      toolDeclarations: [],
      temperature,
      maxTokens,
      timeoutMs
    });
    if (!res.ok) return { ok: false, error: res.error };
    const parts = res.json?.candidates?.[0]?.content?.parts || [];
    const text = stripThinkingBlocks(
      parts
        .filter((p) => p && typeof p.text === 'string' && !p.thought)
        .map((p) => p.text)
        .join('\n')
    );
    return { ok: Boolean(text), text, model: res.model, provider: res.provider };
  }

  async function testConnection({ provider = 'gemini', baseUrl = '', apiKey = '', model = '' } = {}) {
    const p = PROVIDER_PRESETS[provider] || PROVIDER_PRESETS.gemini;
    const t0 = Date.now();
    const res =
      p.protocol === 'gemini'
        ? await callGemini({
            apiKey: apiKey || (getConfig?.()?.apiKey || ''),
            preferredModel: model || p.defaultModel,
            contents: [{ role: 'user', parts: [{ text: 'Responda apenas: OK' }] }],
            maxTokens: 20,
            timeoutMs: 10000
          })
        : await callOpenAiCompat({
            baseUrl: baseUrl || p.baseUrl,
            apiKey,
            model: model || p.defaultModel,
            contents: [{ role: 'user', parts: [{ text: 'Responda apenas: OK' }] }],
            maxTokens: 20,
            timeoutMs: 10000
          });
    return {
      ok: res.ok,
      provider: p.id,
      model: res.model || model || p.defaultModel,
      latencyMs: Date.now() - t0,
      error: res.ok ? null : res.error
    };
  }

  return {
    presets: PROVIDER_PRESETS,
    generate,
    generateText,
    testConnection,
    listLocalModels,
    ensureLmStudioServer,
    ensureOllamaServer,
    stopOllamaServer
  };
}

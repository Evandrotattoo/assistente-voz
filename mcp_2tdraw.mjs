#!/usr/bin/env node
/**
 * 2T Draw — Standard MCP Server (JSON-RPC 2.0 over stdio)
 * Connects Tattoo Assistant, Antigravity, Claude Desktop, or any MCP client
 * to the native HTTP/MCP control bridge inside 2T Draw (127.0.0.1:4721).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFile, spawn } from 'node:child_process';

const PORT = Number(process.env.TWOTDRAW_MCP_PORT || 4721);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const APP_DIR = process.env.TWOTDRAW_DIR || 'E:\\projetos_e_apps\\apps-pro\\2TDraw';
const APP_SCRIPT = path.join(APP_DIR, 'desktop_draw.py');
const PYTHONW_CANDIDATES = [
  process.env.TWOTDRAW_PYTHONW,
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Python\\Python311\\pythonw.exe',
  'C:\\Users\\Tattoo\\AppData\\Local\\Programs\\Python\\Python311\\python.exe',
  'pythonw',
  'python',
].filter(Boolean);

function resolvePythonBin() {
  for (const cand of PYTHONW_CANDIDATES) {
    if (!cand.includes('\\') && !cand.includes('/')) return cand;
    if (fs.existsSync(cand)) return cand;
  }
  return 'pythonw';
}

async function httpJson(endpoint, { method = 'GET', body = null, timeoutMs = 12000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      method,
      headers: body !== null ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json = {};
    try { json = JSON.parse(text); } catch { json = { ok: res.ok, raw: text }; }
    return { ok: res.ok && json.ok !== false, status: res.status, data: json };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function checkHealth() {
  const r = await httpJson('/api/mcp/health', { timeoutMs: 1800 });
  return r.ok ? r.data : null;
}

async function ensureRunning({ waitMs = 12000 } = {}) {
  let health = await checkHealth();
  if (health && health.windowReady) return { ok: true, launched: false, health };

  if (!health) {
    if (!fs.existsSync(APP_SCRIPT)) {
      return { ok: false, error: `Script do 2T Draw não encontrado em ${APP_SCRIPT}` };
    }
    const py = resolvePythonBin();
    try {
      const child = spawn(py, [APP_SCRIPT], {
        cwd: APP_DIR,
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
    } catch (err) {
      return { ok: false, error: `Falha ao abrir 2T Draw: ${err?.message || err}` };
    }
  }

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 450));
    health = await checkHealth();
    if (health && health.windowReady) {
      // Wait briefly for window.mcpDraw to mount inside WebView
      const probe = await evalJs('Boolean(window.mcpDraw && window.app && window.app.canvas)');
      if (probe.ok && probe.result === true) {
        return { ok: true, launched: true, health };
      }
    }
  }
  return { ok: false, error: '2T Draw iniciou, mas a janela/ponte MCP ainda não respondeu a tempo.' };
}

async function evalJs(code) {
  const r = await httpJson('/api/mcp/eval', { method: 'POST', body: { code }, timeoutMs: 15000 });
  if (!r.ok) return { ok: false, error: r.data?.error || r.error || 'Falha ao avaliar JS no 2T Draw.' };
  return { ok: true, result: r.data?.result };
}

const PT_TO_EN_ART = {
  leao: 'lion', caveira: 'skull', cranio: 'skull', dragao: 'dragon', lobo: 'wolf',
  rosa: 'rose', flor: 'flower', coroa: 'crown', espada: 'sword', adaga: 'dagger',
  borboleta: 'butterfly', fenix: 'phoenix', cobra: 'snake', serpente: 'snake',
  ancora: 'anchor', asa: 'wings', asas: 'wings', aguia: 'eagle', coruja: 'owl',
  tigre: 'tiger', pantera: 'panther', bussola: 'compass', ampulheta: 'hourglass',
  relogio: 'clock', lua: 'moon', sol: 'sun', fogo: 'flame', chama: 'flame',
  anjo: 'angel', demonio: 'demon', diabo: 'devil', samurai: 'samurai',
  mandala: 'mandala', lotus: 'lotus', coracao: 'heart', cruz: 'cross',
  olho: 'eye', mao: 'hand', estrela: 'star', pentagrama: 'pentagram',
  escudo: 'shield', cavalo: 'horse', gato: 'cat', cachorro: 'dog', arvore: 'tree',
  montanha: 'mountain', onda: 'wave', raio: 'lightning', guitarra: 'guitar',
  violao: 'guitar', microfone: 'microphone', corvo: 'raven', urso: 'bear',
  tubarao: 'shark', baleia: 'whale', polvo: 'octopus', escorpiao: 'scorpion',
  aranha: 'spider', teia: 'web', pena: 'feather', flecha: 'arrow', chave: 'key',
  diamante: 'diamond', infinito: 'infinity', caveirinha: 'skull', tatuagem: 'tattoo',
  maquina: 'machine', moto: 'motorcycle', carro: 'car', foguete: 'rocket',
  planeta: 'planet', universo: 'galaxy', espada_cruzada: 'crossed-swords',
};

function translateArtQuery(raw) {
  const norm = String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim();
  if (!norm) return 'star';
  const words = norm.split(/\s+/).filter((w) => w.length > 1 && !['de', 'do', 'da', 'dos', 'das', 'um', 'uma', 'com', 'para', 'desenho', 'desenhar', 'imagem', 'vetor', 'estilo', 'tatuagem'].includes(w));
  const mapped = words.map((w) => PT_TO_EN_ART[w] || w);
  return mapped.join(' ') || norm;
}

async function searchAndInsertReferenceSvg(args = {}) {
  const rawQuery = String(args.query || '').trim();
  if (!rawQuery) return { ok: false, error: 'Informe query (o que buscar para desenhar).' };

  // Check if user asked for inverted pentagram directly -> use exact mathematical generator!
  const normRaw = rawQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (normRaw.includes('pentagrama') && (normRaw.includes('invert') || normRaw.includes('cabeca para baixo') || normRaw.includes('baixo'))) {
    return callBridge('addShape', {
      shape: 'inverted_pentagram',
      width: Number(args.targetSize || 340),
      height: Number(args.targetSize || 340),
      x: args.x ?? null,
      y: args.y ?? null,
      stroke: args.color || '#d4af37',
      strokeWidth: 6,
    });
  }
  if (normRaw === 'pentagrama' || normRaw === 'pentagram') {
    return callBridge('addShape', {
      shape: 'pentagram',
      width: Number(args.targetSize || 340),
      height: Number(args.targetSize || 340),
      x: args.x ?? null,
      y: args.y ?? null,
      stroke: args.color || '#d4af37',
      strokeWidth: 6,
    });
  }

  const enQuery = translateArtQuery(rawQuery);
  const preferredPrefixes = ['game-icons', 'mdi', 'fa6-solid', 'ph', 'lucide', 'tabler', 'noto'];

  try {
    const searchUrl = `https://api.iconify.design/search?query=${encodeURIComponent(enQuery)}&limit=20`;
    const sr = await fetch(searchUrl, { signal: AbortSignal.timeout(8000) });
    if (!sr.ok) return { ok: false, error: `Busca de referência SVG retornou HTTP ${sr.status}` };
    const data = await sr.json();
    const icons = Array.isArray(data?.icons) ? data.icons : [];
    if (icons.length === 0) {
      return { ok: false, error: `Nenhuma referência vetorial encontrada na rede para "${rawQuery}" (${enQuery}).` };
    }

    // Prefer detailed artistic collections (game-icons 512x512 first!)
    let chosen = icons[0];
    for (const pref of preferredPrefixes) {
      const hit = icons.find((ic) => ic.startsWith(`${pref}:`));
      if (hit) { chosen = hit; break; }
    }

    const [prefix, iconName] = chosen.split(':');
    const svgUrl = `https://api.iconify.design/${encodeURIComponent(prefix)}/${encodeURIComponent(iconName)}.svg`;
    const vr = await fetch(svgUrl, { signal: AbortSignal.timeout(8000) });
    if (!vr.ok) return { ok: false, error: `Erro ao baixar SVG de referência (${chosen}): HTTP ${vr.status}` };
    const svgText = await vr.text();

    const placed = await callBridge('addSvg', {
      svg: svgText,
      x: args.x ?? null,
      y: args.y ?? null,
      targetSize: Number(args.targetSize || 360),
      color: args.color || '#d4af37',
    });
    return {
      ...placed,
      referenceIcon: chosen,
      searchedQuery: enQuery,
      alternatives: icons.slice(0, 5),
      message: placed.ok
        ? `Referência vetorial real "${chosen}" buscada na rede e inserida no 2T Draw!`
        : placed.error,
    };
  } catch (err) {
    return { ok: false, error: `Falha na busca de referência SVG na rede: ${err?.message || err}` };
  }
}

async function callBridge(methodName, args = {}) {
  const ready = await ensureRunning();
  if (!ready.ok) return ready;
  const payload = JSON.stringify(args || {});
  const code = `(function(){ try { if(!window.mcpDraw || typeof window.mcpDraw.${methodName} !== 'function'){ return {ok:false, error:'mcpDraw.${methodName} indisponível.'}; } return window.mcpDraw.${methodName}(${payload}); } catch(e){ return {ok:false, error: String(e && e.message || e)}; } })()`;
  const ev = await evalJs(code);
  if (!ev.ok) return ev;
  return ev.result && typeof ev.result === 'object' ? ev.result : { ok: true, result: ev.result };
}

const TOOLS = [
  {
    name: 'draw_launch',
    description: 'Abre o aplicativo 2T Draw (editor vetorial estilo CorelDraw) com a ponte MCP ativa ou verifica se já está aberto.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'draw_status',
    description: 'Retorna o estado atual da página e dos objetos vetoriais no canvas do 2T Draw (dimensões em mm/px, zoom, lista de formas e textos).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'draw_new_document',
    description: 'Cria um novo documento limpo no 2T Draw com preset (a4, a3, a5, letter, story, post, thumbnail) ou medidas em mm e cor de fundo opcional.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', description: 'Preset de página: a4, a3, a5, letter, post, story, thumbnail' },
        widthMM: { type: 'number', description: 'Largura personalizada em milímetros (se não usar preset)' },
        heightMM: { type: 'number', description: 'Altura personalizada em milímetros (se não usar preset)' },
        orientation: { type: 'string', description: 'portrait ou landscape' },
        bgColor: { type: 'string', description: 'Cor de fundo opcional em hex (ex: #111111 ou #ffffff)' },
      },
    },
  },
  {
    name: 'draw_add_shape',
    description: 'Adiciona uma forma vetorial geométrica exata ao canvas do 2T Draw: rect, circle, ring (moldura circular), ellipse, star, pentagram, inverted_pentagram (pentagrama invertido perfeito com círculo), triangle, diamond, hexagon, heart, line.',
    inputSchema: {
      type: 'object',
      properties: {
        shape: { type: 'string', description: 'rect, circle, ring, ellipse, star, pentagram, inverted_pentagram, triangle, diamond, hexagon, heart, line' },
        x: { type: 'number', description: 'Posição X em px (opcional; centraliza se omitido)' },
        y: { type: 'number', description: 'Posição Y em px (opcional; centraliza se omitido)' },
        width: { type: 'number', description: 'Largura em px (padrão 260)' },
        height: { type: 'number', description: 'Altura em px (padrão 260)' },
        fill: { type: 'string', description: 'Cor de preenchimento hex (ex: #d4af37 ou none)' },
        stroke: { type: 'string', description: 'Cor do contorno hex (ex: #111111 ou #d4af37)' },
        strokeWidth: { type: 'number', description: 'Espessura do contorno em px' },
        rx: { type: 'number', description: 'Raio de arredondamento para rect' },
        points: { type: 'number', description: 'Número de pontas para star (padrão 5)' },
      },
      required: ['shape'],
    },
  },
  {
    name: 'draw_add_text',
    description: 'Adiciona texto artístico ao 2T Draw (títulos, logos, artes de tatuagem, flyers).',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Texto a inserir no desenho' },
        x: { type: 'number', description: 'Posição X em px (centraliza se omitido)' },
        y: { type: 'number', description: 'Posição Y em px (centraliza se omitido)' },
        fontFamily: { type: 'string', description: 'Fonte (ex: Cinzel, Montserrat, Bebas Neue, Playfair Display)' },
        fontSize: { type: 'number', description: 'Tamanho da fonte em px (padrão 56)' },
        fill: { type: 'string', description: 'Cor do texto hex (ex: #111111 ou #ffffff)' },
        stroke: { type: 'string', description: 'Cor de contorno opcional' },
        fontWeight: { type: 'string', description: 'normal ou bold' },
        align: { type: 'string', description: 'start, middle ou end' },
      },
      required: ['text'],
    },
  },
  {
    name: 'draw_search_reference_svg',
    description: 'BUSCA EM REDE um desenho vetorial SVG real de referência (Iconify / Game-Icons 512x512 — caveira, leão, dragão, lobo, rosa, coroa, espada, borboleta, fênix, cobra, âncora, tribal, asas, símbolos, etc.) e JÁ INSERE automaticamente centralizado, redimensionado e colorido no 2T Draw! USE SEMPRE ESTA FERRAMENTA antes de tentar desenhar figuras complexas à mão!',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'O que desenhar (em português ou inglês, ex: "leão", "caveira", "dragão", "rosa", "lobo", "coroa", "espada", "fênix", "pentagrama")' },
        color: { type: 'string', description: 'Cor do vetor em hex (ex: #d4af37 dourado, #ffffff branco, #111111 preto)' },
        targetSize: { type: 'number', description: 'Tamanho alvo em px na página (padrão 360)' },
        x: { type: 'number', description: 'Posição X opcional em px (centraliza se omitido)' },
        y: { type: 'number', description: 'Posição Y opcional em px (centraliza se omitido)' },
      },
      required: ['query'],
    },
  },
  {
    name: 'draw_add_svg',
    description: 'Insere markup SVG customizado diretamente no canvas do 2T Draw (auto-centraliza e escala pelo viewBox).',
    inputSchema: {
      type: 'object',
      properties: {
        svg: { type: 'string', description: 'Markup SVG válido (<svg viewBox="...">...</svg>)' },
        x: { type: 'number', description: 'Posição X opcional em px (centraliza se omitido)' },
        y: { type: 'number', description: 'Posição Y opcional em px (centraliza se omitido)' },
        targetSize: { type: 'number', description: 'Tamanho alvo em px (padrão 360)' },
        color: { type: 'string', description: 'Cor opcional hex' },
        scale: { type: 'number', description: 'Fator de escala manual opcional' },
      },
      required: ['svg'],
    },
  },
  {
    name: 'draw_import_image',
    description: 'Importa uma imagem local (PNG, JPG, WebP) do computador para o canvas do 2T Draw.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Caminho absoluto da imagem no Windows' },
        x: { type: 'number', description: 'Posição X em px (padrão 40)' },
        y: { type: 'number', description: 'Posição Y em px (padrão 40)' },
        width: { type: 'number', description: 'Largura em px (padrão 360)' },
        height: { type: 'number', description: 'Altura em px (padrão 360)' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'draw_update_element',
    description: 'Edita um elemento já existente no 2T Draw (aumentar/diminuir texto ou forma, mudar cor, fonte, posição ou texto). SEMPRE use esta ferramenta para redimensionar ou alterar algo no 2T Draw — NUNCA use cliques ou atalhos do Windows-MCP na janela do 2T Draw!',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID do elemento retornado por draw_status (opcional se usar matchText ou tag)' },
        matchText: { type: 'string', description: 'Trecho do texto existente a alterar (ex: "Estúdio Tattoo")' },
        tag: { type: 'string', description: 'Tipo do elemento caso não informe id/matchText: text, circle, rect, ellipse, image' },
        text: { type: 'string', description: 'Novo texto (opcional)' },
        fontSize: { type: 'number', description: 'Novo tamanho exato da fonte em px (ex: 90)' },
        scale: { type: 'number', description: 'Fator multiplicador de tamanho (ex: 1.4 para aumentar 40%, 0.7 para diminuir 30%)' },
        fontFamily: { type: 'string', description: 'Nova fonte (opcional)' },
        fill: { type: 'string', description: 'Nova cor de preenchimento hex (opcional)' },
        stroke: { type: 'string', description: 'Nova cor de contorno hex (opcional)' },
        strokeWidth: { type: 'number', description: 'Nova espessura de contorno' },
        x: { type: 'number', description: 'Nova posição X em px' },
        y: { type: 'number', description: 'Nova posição Y em px' },
        dx: { type: 'number', description: 'Deslocamento relativo horizontal em px (ex: -20 ou +30)' },
        dy: { type: 'number', description: 'Deslocamento relativo vertical em px (ex: -20 sobe, +20 desce)' },
        width: { type: 'number', description: 'Nova largura em px (para rect/image/circle)' },
        height: { type: 'number', description: 'Nova altura em px (para rect/image)' },
        r: { type: 'number', description: 'Novo raio em px (para circle)' },
        opacity: { type: 'number', description: 'Opacidade 0.0 a 1.0' },
      },
    },
  },
  {
    name: 'draw_delete_element',
    description: 'Remove um elemento específico do canvas do 2T Draw pelo id, matchText (trecho do texto) ou tag (text, circle, rect).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID do elemento' },
        matchText: { type: 'string', description: 'Trecho do texto a remover' },
        tag: { type: 'string', description: 'Tipo do elemento (text, circle, rect, image)' },
      },
    },
  },
  {
    name: 'draw_action',
    description: 'Executa uma ação de controle no 2T Draw: undo, redo, zoom_in, zoom_out, zoom_fit, clear, delete_selected.',
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', description: 'Operação: undo, redo, zoom_in, zoom_out, zoom_fit, clear, delete_selected' },
      },
      required: ['op'],
    },
  },
  {
    name: 'draw_export',
    description: 'Exporta o desenho atual do 2T Draw diretamente para arquivo SVG (ou projeto .2tdraw) no disco.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Caminho absoluto de saída (opcional; salva na Área de Trabalho se omitido)' },
      },
    },
  },
  {
    name: 'draw_print',
    description: 'Imprime diretamente na impressora do Windows o desenho atual do 2T Draw (exportando para PNG em alta nitidez automaticamente) ou um arquivo de imagem/arte já salvo (ex: coelho_para_imprimir.png na Área de Trabalho). Use SEMPRE esta ferramenta quando o usuário pedir para imprimir uma arte do 2T Draw!',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Opcional: caminho absoluto ou nome do arquivo já exportado (ex: coelho_para_imprimir.png). Se omitido, exporta e imprime o canvas atual do 2T Draw.' },
        printerName: { type: 'string', description: 'Opcional: nome da impressora (ex: HP Ink Tank). Se omitido, usa a impressora padrão física do Windows.' },
        copies: { type: 'number', description: 'Número de cópias (padrão 1).' },
        dryRun: { type: 'boolean', description: 'Se true, apenas valida arquivo e impressora sem gastar papel.' },
      },
    },
  },
];

async function executeTool(name, args = {}) {
  switch (name) {
    case 'draw_launch': {
      const r = await ensureRunning({ waitMs: 14000 });
      if (!r.ok) return r;
      const st = await callBridge('getStatus', {});
      return { ok: true, launched: r.launched, message: r.launched ? '2T Draw aberto e conectado via MCP.' : '2T Draw já estava aberto e conectado via MCP.', status: st };
    }
    case 'draw_status':
      return callBridge('getStatus', {});
    case 'draw_new_document':
      return callBridge('newDocument', args);
    case 'draw_add_shape':
      return callBridge('addShape', args);
    case 'draw_add_text':
      return callBridge('addText', args);
    case 'draw_search_reference_svg':
      return searchAndInsertReferenceSvg(args);
    case 'draw_add_svg':
      return callBridge('addSvg', args);
    case 'draw_import_image': {
      const ready = await ensureRunning();
      if (!ready.ok) return ready;
      const fp = String(args.filePath || '').trim();
      if (!fp) return { ok: false, error: 'filePath é obrigatório.' };
      const readRes = await httpJson('/api/mcp/read-file', { method: 'POST', body: { path: fp } });
      if (!readRes.ok || !readRes.data?.dataUrl) {
        return { ok: false, error: readRes.data?.error || readRes.error || 'Falha ao ler imagem local.' };
      }
      return callBridge('importImageDataUrl', {
        dataUrl: readRes.data.dataUrl,
        x: args.x ?? 40,
        y: args.y ?? 40,
        width: args.width ?? 360,
        height: args.height ?? 360,
      });
    }
    case 'draw_update_element':
      return callBridge('updateElement', args);
    case 'draw_delete_element':
      return callBridge('deleteElement', args);
    case 'draw_action':
      return callBridge('action', { op: args.op || 'zoom_fit' });
    case 'draw_export': {
      const svgRes = await callBridge('getSvgExport', {});
      if (!svgRes.ok || !svgRes.svg) return svgRes;
      let outPath = String(args.filePath || '').trim();
      if (!outPath) {
        outPath = path.join(os.homedir(), 'Desktop', `2TDraw_Arte_${Date.now()}.svg`);
      }
      const saveRes = await httpJson('/api/mcp/save-direct', {
        method: 'POST',
        body: { path: outPath, content: svgRes.svg, isBase64: false },
      });
      if (!saveRes.ok) return { ok: false, error: saveRes.data?.error || saveRes.error || 'Erro ao salvar SVG.' };
      return { ok: true, path: saveRes.data.path, widthPx: svgRes.widthPx, heightPx: svgRes.heightPx, message: `Arte exportada com sucesso para ${saveRes.data.path}` };
    }
    case 'draw_print': {
      let targetPng = String(args.filePath || '').trim();
      if (targetPng && !fs.existsSync(targetPng)) {
        const desktopCand = path.join(os.homedir(), 'Desktop', targetPng);
        if (fs.existsSync(desktopCand)) targetPng = desktopCand;
      }

      if (!targetPng) {
        // Export current 2T Draw canvas directly to crisp PNG via WebView SVG->Canvas (preserving exact fonts/styles!)
        const svgRes = await callBridge('getSvgExport', {});
        if (!svgRes.ok || !svgRes.svg) {
          return { ok: false, error: svgRes.error || 'Não consegui exportar o desenho atual do 2T Draw para impressão.' };
        }
        const renderJs = `(() => new Promise((resolve) => {
          try {
            const svgStr = ${JSON.stringify(svgRes.svg)};
            const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const img = new Image();
            img.onload = () => {
              const w = Math.max(800, Math.min(2400, img.naturalWidth || 1200));
              const h = Math.max(800, Math.min(2400, img.naturalHeight || 1200));
              const c = document.createElement('canvas');
              c.width = w; c.height = h;
              const ctx = c.getContext('2d');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              URL.revokeObjectURL(url);
              resolve({ ok: true, dataUrl: c.toDataURL('image/png') });
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve({ ok: false, error: 'Erro ao renderizar SVG em PNG.' }); };
            img.src = url;
          } catch (e) { resolve({ ok: false, error: String(e) }); }
        }))()`;
        const pngEval = await evalJs(renderJs);
        const dataUrl = pngEval?.result?.dataUrl || '';
        const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
        if (!b64) {
          return { ok: false, error: 'Falha ao rasterizar o desenho do 2T Draw para PNG antes de imprimir.' };
        }
        targetPng = path.join(os.homedir(), 'Desktop', `2TDraw_Impressao_${Date.now()}.png`);
        fs.writeFileSync(targetPng, Buffer.from(b64, 'base64'));
      }

      if (!fs.existsSync(targetPng)) {
        return { ok: false, error: `Arquivo não encontrado para impressão: ${targetPng}` };
      }

      const copies = Math.max(1, Math.min(20, Math.round(Number(args.copies) || 1)));
      const printerName = String(args.printerName || '').trim();
      const dryRun = Boolean(args.dryRun);

      const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$filePath = $env:TWOTDRAW_PRINT_FILE
$reqPrinter = $env:TWOTDRAW_PRINT_PRINTER
$copies = [int]$env:TWOTDRAW_PRINT_COPIES
$dryRun = $env:TWOTDRAW_PRINT_DRYRUN -eq '1'
$ps = New-Object System.Drawing.Printing.PrinterSettings
$printers = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters)
if ($printers.Count -eq 0) { throw "Nenhuma impressora instalada no Windows." }
$chosen = ''
if ($reqPrinter) {
  $chosen = ($printers | Where-Object { $_ -like "*$reqPrinter*" } | Select-Object -First 1)
  if (-not $chosen) { throw "Impressora nao encontrada: $reqPrinter" }
} else {
  if ($ps.PrinterName -and $ps.PrinterName -notmatch 'Microsoft Print to PDF|OneNote|XPS|Fax') {
    $chosen = $ps.PrinterName
  } else {
    $chosen = ($printers | Where-Object { $_ -notmatch 'Microsoft Print to PDF|OneNote|XPS|Fax' } | Select-Object -First 1)
    if (-not $chosen) { $chosen = $ps.PrinterName }
  }
}
if ($dryRun) {
  @{ ok = $true; dryRun = $true; file = $filePath; printer = $chosen; copies = $copies; printers = $printers } | ConvertTo-Json -Depth 3 -Compress
  exit 0
}
$img = [System.Drawing.Image]::FromFile($filePath)
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.DocumentName = [System.IO.Path]::GetFileName($filePath)
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.PrinterSettings.PrinterName = $chosen
  if (-not $doc.PrinterSettings.IsValid) { throw "Impressora invalida ou offline: $chosen" }
  $doc.PrinterSettings.Copies = [int16]$copies
  if ($img.Width -gt $img.Height) { $doc.DefaultPageSettings.Landscape = $true }
  $doc.add_PrintPage({
    param($sender, $e)
    $b = $e.MarginBounds
    $r = [math]::Min($b.Width / [double]$img.Width, $b.Height / [double]$img.Height)
    $w = [int]([math]::Round($img.Width * $r))
    $h = [int]([math]::Round($img.Height * $r))
    $x = $b.Left + [int](($b.Width - $w) / 2)
    $y = $b.Top + [int](($b.Height - $h) / 2)
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.DrawImage($img, $x, $y, $w, $h)
    $e.HasMorePages = $false
  })
  $doc.Print()
  $doc.Dispose()
  @{ ok = $true; file = $filePath; printer = $chosen; copies = $copies } | ConvertTo-Json -Compress
} finally {
  $img.Dispose()
}
`;
      return await new Promise((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          {
            timeout: 25000,
            windowsHide: true,
            encoding: 'utf8',
            env: {
              ...process.env,
              TWOTDRAW_PRINT_FILE: targetPng,
              TWOTDRAW_PRINT_PRINTER: printerName,
              TWOTDRAW_PRINT_COPIES: String(copies),
              TWOTDRAW_PRINT_DRYRUN: dryRun ? '1' : '0'
            }
          },
          (err, stdout, stderr) => {
            if (err) {
              resolve({ ok: false, error: `Falha ao imprimir no Windows: ${(stderr || err?.message || '').trim().slice(0, 180)}` });
              return;
            }
            const line = String(stdout || '').trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
            try {
              const parsed = line ? JSON.parse(line) : { ok: true, file: targetPng, printer: printerName || 'padrão', copies };
              resolve({
                ...parsed,
                message: dryRun
                  ? `Simulação de impressão pronta para "${path.basename(targetPng)}" na impressora ${parsed.printer}.`
                  : `Pronto! Enviei o desenho "${path.basename(targetPng)}" direto para a impressora ${parsed.printer} (${copies} cópia${copies > 1 ? 's' : ''}).`
              });
            } catch {
              resolve({ ok: true, file: targetPng, message: `Enviei "${path.basename(targetPng)}" para a impressora do Windows.` });
            }
          }
        );
      });
    }
    default:
      return { ok: false, error: `Ferramenta desconhecida: ${name}` };
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }

  const { id, method, params } = req;
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: '2tdraw-mcp', version: '1.0.0' },
      },
    });
  }

  if (method === 'ping') {
    return send({ jsonrpc: '2.0', id, result: {} });
  }

  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const out = await executeTool(toolName, toolArgs);
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError: out?.ok === false,
        },
      });
    } catch (err) {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err?.message || String(err) }) }],
          isError: true,
        },
      });
    }
  }

  if (id !== undefined) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Método não suportado: ${method}` },
    });
  }
});

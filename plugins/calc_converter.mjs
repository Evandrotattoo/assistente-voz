/**
 * Plugin embutido: Calculadora precisa & Conversor de Unidades (km/mi, kg/lb, C/F, cm/pol, GB/MB, %).
 */

export const PLUGIN = {
  name: 'calculadora_conversor',
  description:
    'Faz cálculos matemáticos exatos (expressões numéricas, porcentagens, descontos, parcelas) e conversões de unidades (km/mi, m/ft, cm/in, kg/lb, c/f, gb/mb/tb, l/ml).',
  parameters: {
    type: 'OBJECT',
    properties: {
      expression: {
        type: 'STRING',
        description: 'Expressão matemática (ex: "1250 * 0.85", "3500 / 12", "(45 + 18) * 3").'
      },
      value: { type: 'NUMBER', description: 'Valor numérico para converter unidade.' },
      from_unit: { type: 'STRING', description: 'Unidade de origem (ex: km, mi, kg, lb, c, f, cm, in, gb, mb).' },
      to_unit: { type: 'STRING', description: 'Unidade de destino.' }
    }
  }
};

function safeMathEval(expr) {
  const clean = String(expr || '')
    .replace(/,/g, '.')
    .replace(/[x×]/gi, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');
  if (!clean || !/^[0-9+\-*/().%]+$/.test(clean)) {
    return null;
  }
  const normalized = clean.replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');
  try {
    const fn = new Function(`"use strict"; return (${normalized});`);
    const val = fn();
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

const LINEAR_FACTORS = {
  // Length (meters)
  mm: { g: 'len', k: 0.001 }, cm: { g: 'len', k: 0.01 }, m: { g: 'len', k: 1 }, km: { g: 'len', k: 1000 },
  in: { g: 'len', k: 0.0254 }, pol: { g: 'len', k: 0.0254 }, ft: { g: 'len', k: 0.3048 }, mi: { g: 'len', k: 1609.344 },
  // Mass (grams)
  mg: { g: 'mass', k: 0.001 }, g: { g: 'mass', k: 1 }, kg: { g: 'mass', k: 1000 }, lb: { g: 'mass', k: 453.59237 }, oz: { g: 'mass', k: 28.34952 },
  // Data (MB)
  kb: { g: 'data', k: 1 / 1024 }, mb: { g: 'data', k: 1 }, gb: { g: 'data', k: 1024 }, tb: { g: 'data', k: 1024 * 1024 },
  // Volume (ml)
  ml: { g: 'vol', k: 1 }, l: { g: 'vol', k: 1000 }, gal: { g: 'vol', k: 3785.41 }
};

export async function run(args = {}) {
  if (args.expression) {
    const val = safeMathEval(args.expression);
    if (val === null) {
      return { ok: false, error: `Expressão matemática inválida: "${args.expression}"` };
    }
    const formatted = Number.isInteger(val) ? String(val) : val.toFixed(4).replace(/\.?0+$/, '').replace('.', ',');
    return {
      ok: true,
      result: val,
      formatted,
      message: `O resultado de ${args.expression} é ${formatted}.`
    };
  }

  const v = Number(args.value);
  const from = String(args.from_unit || '').toLowerCase().trim();
  const to = String(args.to_unit || '').toLowerCase().trim();
  if (!Number.isFinite(v) || !from || !to) {
    return { ok: false, error: 'Informe expression ou value + from_unit + to_unit.' };
  }

  // Temperature
  if ((from === 'c' || from === 'celsius') && (to === 'f' || to === 'fahrenheit')) {
    const r = (v * 9) / 5 + 32;
    return { ok: true, result: r, message: `${v}°C equivalem a ${r.toFixed(1).replace('.', ',')}°F.` };
  }
  if ((from === 'f' || from === 'fahrenheit') && (to === 'c' || to === 'celsius')) {
    const r = ((v - 32) * 5) / 9;
    return { ok: true, result: r, message: `${v}°F equivalem a ${r.toFixed(1).replace('.', ',')}°C.` };
  }

  const f = LINEAR_FACTORS[from];
  const t = LINEAR_FACTORS[to];
  if (!f || !t || f.g !== t.g) {
    return { ok: false, error: `Conversão não suportada entre "${from}" e "${to}".` };
  }
  const res = (v * f.k) / t.k;
  const formatted = res.toFixed(3).replace(/\.?0+$/, '').replace('.', ',');
  return {
    ok: true,
    result: res,
    formatted,
    message: `${v} ${from} equivalem a ${formatted} ${to}.`
  };
}

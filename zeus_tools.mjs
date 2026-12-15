import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runCmd(bin, args = [], timeoutMs = 20000) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    return { ok: true, code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') };
  } catch (err) {
    return {
      ok: false,
      code: typeof err?.code === 'number' ? err.code : 1,
      stdout: String(err?.stdout || ''),
      stderr: String(err?.stderr || err?.message || '')
    };
  }
}

async function runPs(script, timeoutMs = 25000) {
  const encoded = Buffer.from(String(script || ''), 'utf16le').toString('base64');
  return await runCmd(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    timeoutMs
  );
}

/**
 * 1. Native Windows 10/11 OCR via WinRT Windows.Media.Ocr (zero Python, works in portable .exe)
 */
export async function windowsNativeOcrFromBase64(base64Png) {
  const raw = String(base64Png || '').replace(/^data:image\/\w+;base64,/, '').trim();
  if (!raw) return { ok: false, error: 'Imagem vazia para OCR nativo.' };
  const tmpFile = path.join(os.tmpdir(), `tattoo_ocr_${crypto.randomUUID().slice(0, 8)}.png`);
  try {
    fs.writeFileSync(tmpFile, Buffer.from(raw, 'base64'));
    const safePath = tmpFile.replace(/'/g, "''");
    const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await-WinRT($op, [Type]$t) {
  $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}
$engine = $null
try {
  $lang = New-Object Windows.Globalization.Language 'pt-BR'
  if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
  }
} catch {}
if (-not $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { Write-Output '__NO_OCR__'; exit 0 }
$sf = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync('${safePath}')) ([Windows.Storage.StorageFile])
$stream = Await-WinRT ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$ocrRes = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = @($ocrRes.Lines | ForEach-Object { $_.Text })
Write-Output ($lines -join [Environment]::NewLine)
`;
    const r = await runPs(ps, 25000);
    const txt = r.stdout.replace(/\r/g, '').trim();
    if (txt === '__NO_OCR__') {
      return { ok: false, error: 'OCR nativo do Windows não possui pacote de idioma instalado.' };
    }
    if (!r.ok && !txt) {
      return { ok: false, error: r.stderr || 'Falha ao executar OCR nativo do Windows.' };
    }
    return { ok: true, engine: 'windows-native-ocr', text: txt };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
  }
}

/**
 * 2. Scam / Phishing Detector ("É golpe?") — local heuristic engine
 */
const SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rb.gy',
  'ow.ly', 'shorturl.at', 'tiny.cc', 'encurtador.com.br', 's.id', 'v.gd'
]);

const OFFICIAL_BRAND_DOMAINS = [
  'itau.com.br', 'bradesco.com.br', 'santander.com.br', 'caixa.gov.br',
  'nubank.com.br', 'bancointer.com.br', 'bb.com.br', 'mercadolivre.com.br',
  'mercadopago.com.br', 'magazineluiza.com.br', 'shopee.com.br', 'amazon.com.br',
  'netflix.com', 'correios.com.br', 'gov.br', 'serasa.com.br', 'paypal.com',
  'whatsapp.com', 'instagram.com', 'google.com', 'apple.com', 'microsoft.com',
  'picpay.com', 'sicredi.com.br', 'c6bank.com.br', 'btgpactual.com'
];

const BRAND_KEYWORDS = [
  'itau', 'bradesco', 'santander', 'caixa', 'nubank', 'inter', 'mercadolivre',
  'mercadopago', 'shopee', 'amazon', 'netflix', 'correios', 'receita', 'gov',
  'detran', 'serasa', 'whatsapp', 'picpay', 'sicredi', 'c6bank'
];

const SCAM_RULES = [
  {
    rx: /\b(urgente|[uú]ltim[ao]s?\s+(horas?|aviso|dia|chance)|imediatamente|expira\s+hoje|prazo\s+final)\b/i,
    weight: 2,
    reason: 'Cria senso de urgência artificial para fazer você agir sem conferir.'
  },
  {
    rx: /\b(conta\s+(ser[aá]\s+)?(bloqueada|suspensa|cancelada|encerrada)|cart[aã]o\s+(bloqueado|cancelado)|acesso\s+bloqueado)\b/i,
    weight: 2,
    reason: 'Ameaça bloqueio de conta ou cartão — bancos reais não resolvem isso por link em mensagem.'
  },
  {
    rx: /\b(senha|c[oó]digo\s+(de\s+)?(verifica[cç][aã]o|seguran[cç]a|sms|confirma[cç][aã]o)|cvv|token|atualiz(e|ar)\s+seus\s+dados|recadastr)\b/i,
    weight: 3,
    reason: 'Solicita senha, código SMS, CVV ou atualização cadastral — nunca informe isso.'
  },
  {
    rx: /\b(oi\s+(m[aã]e|pai)|meu\s+n[uú]mero\s+novo|mudei\s+de\s+n[uú]mero|troquei\s+de\s+(chip|celular)|quebrou\s+meu\s+celular)\b/i,
    weight: 3,
    reason: 'Padrão clássico do golpe do "número novo" de familiar. Ligue para o número antigo antes de fazer Pix.'
  },
  {
    rx: /\b(\bpix\b|fa[cç]a\s+um\s+pix|transfer[eê]ncia|boleto|empresta.{0,15}(dinheiro|pix)|pagar\s+uma\s+conta\s+pra\s+mim)\b/i,
    weight: 2,
    reason: 'Envolve pedido de Pix, transferência ou pagamento — confirme por chamada de voz/vídeo.'
  },
  {
    rx: /\b(anydesk|teamviewer|acesso\s+remoto|instale\s+o\s+(app|apk)|baixe\s+o\s+aplicativo)\b/i,
    weight: 3,
    reason: 'Pede acesso remoto ou instalação de aplicativo desconhecido (muito usado em golpes bancários).'
  },
  {
    rx: /\b(encomenda\s+(retida|taxada|parada)|taxa\s+de\s+(libera[cç][aã]o|desembara[cç]o)|valores\s+a\s+receber|dinheiro\s+esquecido|sorteio|pr[eê]mio\s+gr[aá]tis)\b/i,
    weight: 2,
    reason: 'Promessa de prêmio/dinheiro fácil ou cobrança falsa de taxa de encomenda.'
  },
  {
    rx: /\b(lucro\s+garantido|renda\s+extra\s+f[aá]cil|dobre\s+seu\s+dinheiro|ganhe\s+r\$\s*\d+\s+por\s+dia)\b/i,
    weight: 2,
    reason: 'Promessa de lucro garantido ou ganho rápido irreais.'
  }
];

function extractUrls(text) {
  const matches = String(text || '').match(
    /(?:https?:\/\/|www\.)[^\s<>"')]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\.(?:com|net|org|br|xyz|top|click|site|online|shop|vip|app|ly|gl|me|cc)(?:\/[^\s<>"')]*)?/gi
  ) || [];
  return [...new Set(matches.map((u) => u.replace(/[.,;:!?]+$/, '')))].slice(0, 10);
}

export function checkScamMessage(inputText) {
  const text = String(inputText || '').trim();
  if (!text) return { ok: false, error: 'Informe uma mensagem ou link para analisar.' };

  let score = 0;
  const reasons = [];

  for (const rule of SCAM_RULES) {
    if (rule.rx.test(text)) {
      score += rule.weight;
      reasons.push(rule.reason);
    }
  }

  const urls = extractUrls(text);
  const suspiciousLinks = [];

  for (const rawUrl of urls) {
    let host = '';
    try {
      host = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `http://${rawUrl}`).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      continue;
    }
    if (!host) continue;

    if (SHORTENER_HOSTS.has(host)) {
      score += 2;
      suspiciousLinks.push(host);
      reasons.push(`Usa link encurtado (${host}), escondendo o destino real.`);
      continue;
    }

    const isOfficial = OFFICIAL_BRAND_DOMAINS.some((dom) => host === dom || host.endsWith(`.${dom}`));
    const mentionsBrand = BRAND_KEYWORDS.find((b) => host.includes(b));
    if (mentionsBrand && !isOfficial) {
      score += 4;
      suspiciousLinks.push(host);
      reasons.push(`Domínio suspeito "${host}" imita a marca "${mentionsBrand}" mas não é oficial.`);
    }

    if (/\.(xyz|top|click|shop|vip|club|tk|ml|ga|cf)$/i.test(host)) {
      score += 2;
      suspiciousLinks.push(host);
      reasons.push(`Extensão de domínio frequentemente usada em sites falsos (${host}).`);
    }
  }

  let risk = 'baixo';
  let verdict = 'Nenhum sinal forte de golpe detectado. Ainda assim, só clique em links de remetentes confiáveis.';
  if (score >= 5) {
    risk = 'alto';
    verdict = 'ALTO RISCO DE GOLPE! Não clique em links, não informe códigos/senhas e não faça Pix.';
  } else if (score >= 2) {
    risk = 'medio';
    verdict = 'SUSPEITO — confira diretamente no site/app oficial ou ligue para a pessoa antes de agir.';
  }

  return {
    ok: true,
    risk,
    score,
    verdict,
    reasons: [...new Set(reasons)],
    linksFound: urls,
    suspiciousLinks: [...new Set(suspiciousLinks)]
  };
}

/**
 * 3. Deep PC Health (SSD/HDD health, temperature, wear, volumes, battery wear, uptime)
 */
export async function getDeepPcHealth() {
  const ps = `
$disks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
  [pscustomobject]@{
    name = $_.FriendlyName
    mediaType = [string]$_.MediaType
    health = [string]$_.HealthStatus
    sizeGB = [math]::Round($_.Size / 1GB, 1)
    tempC = if ($rel) { $rel.Temperature } else { $null }
    wearPct = if ($rel) { $rel.Wear } else { $null }
    readErrors = if ($rel) { $rel.ReadErrorsTotal } else { $null }
  }
})
$vols = @([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -eq 'Fixed' } | ForEach-Object {
  $sz = [double]$_.TotalSize
  $fr = [double]$_.AvailableFreeSpace
  [pscustomobject]@{
    drive = $_.Name.TrimEnd(':\\')
    sizeGB = [math]::Round($sz / 1GB, 1)
    freeGB = [math]::Round($fr / 1GB, 1)
    usedPct = if ($sz -gt 0) { [math]::Round((1 - ($fr / $sz)) * 100) } else { 0 }
  }
})
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$cpu = (Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1).Name
$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
$uptimeHours = if ($os) { [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1) } else { $null }
[pscustomobject]@{
  os = if ($os) { $os.Caption } else { $null }
  cpu = $cpu
  ramTotalGB = if ($os) { [math]::Round($os.TotalVisibleMemorySize / 1MB, 1) } else { $null }
  ramFreeGB = if ($os) { [math]::Round($os.FreePhysicalMemory / 1MB, 1) } else { $null }
  uptimeHours = $uptimeHours
  batteryPct = if ($bat) { $bat.EstimatedChargeRemaining } else { $null }
  disks = $disks
  volumes = $vols
} | ConvertTo-Json -Depth 4 -Compress
`;
  const r = await runPs(ps, 25000);
  let data = {};
  try {
    if (r.stdout.trim()) data = JSON.parse(r.stdout.trim());
  } catch {}

  const nodeRamTotal = Number((os.totalmem() / (1024 ** 3)).toFixed(1));
  const nodeRamFree = Number((os.freemem() / (1024 ** 3)).toFixed(1));
  const nodeCpu = os.cpus()?.[0]?.model || 'CPU';
  const nodeUptime = Number((os.uptime() / 3600).toFixed(1));

  data.os = data.os || `Windows (${os.release()})`;
  data.cpu = String(data.cpu || nodeCpu).trim();
  data.ramTotalGB = data.ramTotalGB || nodeRamTotal;
  data.ramFreeGB = data.ramFreeGB || nodeRamFree;
  data.uptimeHours = data.uptimeHours != null ? data.uptimeHours : nodeUptime;

  try {
    const disks = Array.isArray(data.disks) ? data.disks : data.disks ? [data.disks] : [];
    const volumes = Array.isArray(data.volumes) ? data.volumes : data.volumes ? [data.volumes] : [];
    const alerts = [];
    for (const d of disks) {
      if (d.health && !/^(healthy|0)$/i.test(String(d.health))) {
        alerts.push(`Disco ${d.name} com status "${d.health}" — faça backup!`);
      }
      if (d.tempC != null && d.tempC >= 58) alerts.push(`Disco ${d.name} quente (${d.tempC}°C).`);
      if (d.wearPct != null && d.wearPct >= 80) alerts.push(`SSD ${d.name} com ${d.wearPct}% de desgaste.`);
      if (d.readErrors != null && d.readErrors > 0) alerts.push(`Disco ${d.name} tem ${d.readErrors} erro(s) de leitura.`);
    }
    for (const v of volumes) {
      if (v.sizeGB >= 5 && (v.usedPct >= 90 || v.freeGB < 10)) {
        alerts.push(`Unidade ${v.drive}: quase cheia (${v.freeGB} GB livres / ${v.usedPct}% usado).`);
      }
    }
    if (data.uptimeHours > 168) {
      alerts.push(`PC ligado há ${Math.round(data.uptimeHours / 24)} dias sem reiniciar.`);
    }
    return {
      ok: true,
      ...data,
      disks,
      volumes,
      alerts,
      status: alerts.length === 0 ? 'otimo' : 'atencao'
    };
  } catch (err) {
    return { ok: false, error: `Erro ao interpretar saúde do PC: ${err?.message || err}` };
  }
}

/**
 * 4. Network & DNS Benchmark (ISP vs Cloudflare 1.1.1.1 vs Google 8.8.8.8)
 */
async function measureDns(name, serverIp) {
  const t0 = Date.now();
  try {
    if (serverIp) {
      const resolver = new dns.Resolver();
      resolver.setServers([serverIp]);
      await Promise.race([
        resolver.resolve4('www.google.com'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500))
      ]);
    } else {
      await Promise.race([
        dns.lookup('www.google.com'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3500))
      ]);
    }
    return { name, server: serverIp || 'provedor', ok: true, ms: Date.now() - t0 };
  } catch {
    return { name, server: serverIp || 'provedor', ok: false, ms: null };
  }
}

export async function runNetworkDnsDiag() {
  const dnsChecks = await Promise.all([
    measureDns('DNS Atual (Provedor)', null),
    measureDns('Cloudflare (1.1.1.1)', '1.1.1.1'),
    measureDns('Google (8.8.8.8)', '8.8.8.8')
  ]);
  const pingRes = await runCmd('ping', ['-n', '3', '-w', '1500', '1.1.1.1'], 10000);
  const times = [...pingRes.stdout.matchAll(/(?:tempo|time)[=<]\s*(\d+)\s*ms/gi)].map((m) => Number(m[1]));
  const avgPingMs = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
  const fastest = dnsChecks.filter((d) => d.ok).sort((a, b) => a.ms - b.ms)[0] || null;
  return {
    ok: true,
    avgPingMs,
    dns: dnsChecks,
    fastestDns: fastest,
    summary: `Ping médio: ${avgPingMs != null ? `${avgPingMs} ms` : 'indisponível'}. DNS mais rápido: ${fastest ? `${fastest.name} (${fastest.ms} ms)` : 'nenhum respondeu'}.`
  };
}

/**
 * 5. Power Plans (Economia / Equilibrado / Alto Desempenho)
 */
const POWER_PLAN_GUIDS = {
  equilibrado: '381b4222-f694-41f0-9685-ff5bb260df2e',
  desempenho: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  economia: 'a1841308-3541-4fab-bc81-f71556f20b4a'
};

export async function listPowerPlans() {
  const r = await runCmd('powercfg', ['/list'], 8000);
  const plans = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+\((.+?)\)\s*(\*)?/i.exec(line);
    if (m) plans.push({ guid: m[1].toLowerCase(), name: m[2].trim(), active: Boolean(m[3]) });
  }
  return { ok: true, plans };
}

export async function setPowerPlan(modeOrGuid) {
  const raw = String(modeOrGuid || '').trim().toLowerCase();
  const guid = POWER_PLAN_GUIDS[raw] || raw;
  if (!/^[0-9a-f-]{36}$/i.test(guid)) {
    return { ok: false, error: 'Plano de energia inválido. Use: economia, equilibrado ou desempenho.' };
  }
  const r = await runCmd('powercfg', ['/setactive', guid], 8000);
  return {
    ok: r.ok,
    guid,
    message: r.ok ? `Plano de energia alterado para ${raw}.` : 'Não foi possível ativar este plano de energia neste PC.'
  };
}

/**
 * 6. Safe Temporary Files Cleanup + Quick Non-Destructive Windows Repairs
 */
export function cleanTempSafe() {
  const dirs = [os.tmpdir(), process.env.TEMP, process.env.TMP].filter(Boolean);
  const uniqueDirs = [...new Set(dirs.map((d) => path.resolve(d)))];
  let removedFiles = 0;
  let freedBytes = 0;
  let skipped = 0;

  for (const dir of uniqueDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      try {
        const st = fs.statSync(full);
        // Only remove temp items older than 10 minutes so active apps are never disturbed
        if (Date.now() - st.mtimeMs < 10 * 60 * 1000) {
          skipped++;
          continue;
        }
        if (ent.isDirectory()) {
          fs.rmSync(full, { recursive: true, force: true });
          removedFiles++;
        } else {
          freedBytes += st.size;
          fs.unlinkSync(full);
          removedFiles++;
        }
      } catch {
        skipped++;
      }
    }
  }

  const freedMB = Number((freedBytes / (1024 * 1024)).toFixed(1));
  return {
    ok: true,
    removedFiles,
    freedMB,
    skipped,
    message: `Limpeza segura concluída: ${removedFiles} itens removidos (~${freedMB} MB liberados).`
  };
}

export async function quickWindowsRepair(action) {
  const act = String(action || '').trim().toLowerCase();
  if (act === 'flush_dns' || act === 'dns') {
    const r = await runCmd('ipconfig', ['/flushdns'], 10000);
    return { ok: r.ok, action: 'flush_dns', message: r.ok ? 'Cache de DNS limpo com sucesso!' : 'Falha ao limpar DNS.' };
  }
  if (act === 'icons' || act === 'icon_cache') {
    const r = await runCmd('ie4uinit.exe', ['-show'], 10000);
    return { ok: r.ok, action: 'icons', message: r.ok ? 'Cache de ícones atualizado!' : 'Falha ao atualizar ícones.' };
  }
  if (act === 'store' || act === 'wsreset') {
    const r = await runCmd('wsreset.exe', [], 25000);
    return { ok: r.ok, action: 'store', message: r.ok ? 'Cache da Microsoft Store reiniciado!' : 'Falha ao reiniciar Store.' };
  }
  return { ok: false, error: `Reparo rápido desconhecido: ${act}. Opções: flush_dns, icons, store.` };
}

/**
 * 7. Winget Updates & Safe Package Installer
 */
export async function wingetListUpgrades() {
  const r = await runCmd('winget', ['upgrade', '--accept-source-agreements'], 45000);
  if (!r.ok && !r.stdout) {
    return { ok: false, error: 'Winget não encontrado ou indisponível neste Windows.' };
  }
  const lines = r.stdout.replace(/\r/g, '').split('\n');
  const sepIdx = lines.findIndex((l) => /^-{5,}/.test(l.trim()));
  if (sepIdx < 1) return { ok: true, count: 0, updates: [], message: 'Todos os programas já estão atualizados!' };

  const updates = [];
  for (const line of lines.slice(sepIdx + 1)) {
    const clean = line.trim();
    if (!clean || /^\d+\s+(atualiza|upgrade)/i.test(clean) || /^(os seguintes|the following)/i.test(clean)) continue;
    const cols = clean.split(/\s{2,}/);
    if (cols.length >= 4) {
      updates.push({ name: cols[0], id: cols[1], version: cols[2], available: cols[3] });
    }
  }
  return {
    ok: true,
    count: updates.length,
    updates: updates.slice(0, 30),
    message: updates.length ? `${updates.length} atualização(ões) disponível(is) via winget.` : 'Tudo atualizado!'
  };
}

export async function wingetInstallOrUpgrade({ mode = 'install', query = '' } = {}) {
  const q = String(query || '').trim();
  if (mode === 'upgrade_all') {
    const r = await runCmd(
      'winget',
      ['upgrade', '--all', '--silent', '--accept-package-agreements', '--accept-source-agreements'],
      180000
    );
    return {
      ok: r.ok,
      message: r.ok ? 'Programas atualizados com sucesso via winget!' : 'Atualização concluída com avisos.'
    };
  }
  if (!q || !/^[\w.\-+\s]{2,64}$/.test(q)) {
    return { ok: false, error: 'Informe um nome ou ID de programa válido para o winget.' };
  }
  const args =
    mode === 'upgrade'
      ? ['upgrade', '--id', q, '--exact', '--silent', '--accept-package-agreements', '--accept-source-agreements']
      : ['install', q, '--silent', '--accept-package-agreements', '--accept-source-agreements'];
  const r = await runCmd('winget', args, 120000);
  return {
    ok: r.ok,
    query: q,
    message: r.ok ? `Operação winget (${mode}) concluída para "${q}".` : `Não foi possível concluir winget para "${q}".`
  };
}

/**
 * 8. Duplicate Files Finder (size pre-filter + SHA-256)
 */
export function findDuplicateFiles(targetFolder = 'downloads', maxFiles = 1200) {
  const home = os.homedir();
  const folderMap = {
    downloads: path.join(home, 'Downloads'),
    documentos: path.join(home, 'Documents'),
    documents: path.join(home, 'Documents'),
    imagens: path.join(home, 'Pictures'),
    pictures: path.join(home, 'Pictures'),
    desktop: path.join(home, 'Desktop')
  };
  const rootDir = folderMap[String(targetFolder || 'downloads').toLowerCase()] || path.resolve(String(targetFolder));
  if (!fs.existsSync(rootDir)) {
    return { ok: false, error: `Pasta não encontrada: ${rootDir}` };
  }

  const bySize = new Map();
  let scanned = 0;

  const walk = (dir, depth = 0) => {
    if (depth > 3 || scanned >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (scanned >= maxFiles) break;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!ent.name.startsWith('.') && ent.name !== 'node_modules') walk(full, depth + 1);
      } else {
        try {
          const st = fs.statSync(full);
          if (st.size < 4096 || st.size > 250 * 1024 * 1024) continue;
          scanned++;
          const arr = bySize.get(st.size) || [];
          arr.push({ path: full, name: ent.name, size: st.size });
          bySize.set(st.size, arr);
        } catch {}
      }
    }
  };

  walk(rootDir, 0);

  const groups = [];
  let reclaimableBytes = 0;

  for (const [, list] of bySize.entries()) {
    if (list.length < 2) continue;
    const byHash = new Map();
    for (const f of list) {
      try {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(f.path)).digest('hex');
        const g = byHash.get(hash) || [];
        g.push(f);
        byHash.set(hash, g);
      } catch {}
    }
    for (const [, dupes] of byHash.entries()) {
      if (dupes.length >= 2) {
        reclaimableBytes += dupes[0].size * (dupes.length - 1);
        groups.push({
          sizeMB: Number((dupes[0].size / (1024 * 1024)).toFixed(2)),
          files: dupes.map((d) => d.path)
        });
      }
    }
  }

  const reclaimableMB = Number((reclaimableBytes / (1024 * 1024)).toFixed(2));
  return {
    ok: true,
    folder: rootDir,
    scanned,
    duplicateGroups: groups.length,
    reclaimableMB,
    groups: groups.slice(0, 20),
    message: groups.length
      ? `Encontrei ${groups.length} grupo(s) de arquivos duplicados (~${reclaimableMB} MB recuperáveis).`
      : `Nenhum arquivo duplicado encontrado em ${path.basename(rootDir)} (${scanned} arquivos verificados).`
  };
}

/**
 * 9. Startup Programs Viewer (Registry Run keys + Startup folder)
 */
export async function listStartupPrograms() {
  const ps = `
$items = @()
foreach ($rk in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run')) {
  if (Test-Path $rk) {
    $props = (Get-ItemProperty $rk).PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' }
    foreach ($p in $props) {
      $items += [pscustomobject]@{ name = $p.Name; command = [string]$p.Value; scope = if ($rk -like 'HKCU*') { 'Usuário' } else { 'Sistema' } }
    }
  }
}
$items | ConvertTo-Json -Depth 3 -Compress
`;
  const r = await runPs(ps, 12000);
  try {
    const raw = r.stdout.trim();
    const parsed = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return { ok: true, count: list.length, items: list };
  } catch {
    return { ok: true, count: 0, items: [] };
  }
}

/**
 * 10. Curated Winget Program Catalog (1-click clean install, zero ads)
 */
export const WINGET_CATALOG = [
  { id: 'VideoLAN.VLC', name: 'VLC Media Player', category: 'Mídia' },
  { id: '7zip.7zip', name: '7-Zip', category: 'Utilitários' },
  { id: 'OBSProject.OBSStudio', name: 'OBS Studio', category: 'Vídeo' },
  { id: 'Discord.Discord', name: 'Discord', category: 'Comunicação' },
  { id: 'Microsoft.VisualStudioCode', name: 'VS Code', category: 'Dev' },
  { id: 'Notepad++.Notepad++', name: 'Notepad++', category: 'Texto' },
  { id: 'voidtools.Everything', name: 'Everything (Busca Instantânea)', category: 'Utilitários' },
  { id: 'ShareX.ShareX', name: 'ShareX (Capturas/GIF)', category: 'Utilitários' },
  { id: 'Microsoft.PowerToys', name: 'Microsoft PowerToys', category: 'Produtividade' },
  { id: 'Brave.Brave', name: 'Brave Browser', category: 'Navegador' },
  { id: 'Spotify.Spotify', name: 'Spotify', category: 'Mídia' },
  { id: 'dotPDN.PaintDotNet', name: 'Paint.NET', category: 'Imagem' }
];

/**
 * 11. Strong Password Generator
 */
export function generateStrongPassword(length = 16) {
  const len = Math.max(10, Math.min(48, Number(length) || 16));
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
  return { ok: true, password: out, length: len };
}

/**
 * 12. Quick Folder Backup (copy user folder to removable drive or destination folder)
 */
export async function quickBackupFolder({ source = 'documentos', destination = '' } = {}) {
  const home = os.homedir();
  const srcMap = {
    downloads: path.join(home, 'Downloads'),
    documentos: path.join(home, 'Documents'),
    imagens: path.join(home, 'Pictures'),
    desktop: path.join(home, 'Desktop')
  };
  const srcDir = srcMap[String(source || 'documentos').toLowerCase()] || path.resolve(String(source));
  if (!fs.existsSync(srcDir)) return { ok: false, error: `Pasta de origem não encontrada: ${srcDir}` };

  const destBase = String(destination || '').trim() || path.join(home, 'Desktop', `Backup_Tattoo_${new Date().toISOString().slice(0, 10)}`);
  const destDir = path.join(destBase, path.basename(srcDir));
  fs.mkdirSync(destDir, { recursive: true });

  const r = await runCmd('robocopy', [srcDir, destDir, '/E', '/XO', '/R:1', '/W:1', '/NP', '/NFL', '/NDL'], 120000);
  // Robocopy exit codes 0..7 indicate success
  const ok = r.code <= 7;
  return {
    ok,
    source: srcDir,
    destination: destDir,
    message: ok ? `Backup concluído em: ${destDir}` : `Backup terminou com erro (código ${r.code}).`
  };
}

/**
 * 13. Environment Profiles (Modo Gravação, Modo Manutenção, Modo Jogo, Voltar ao Normal)
 */
export async function runEnvironmentProfile(profileId) {
  const id = String(profileId || '').trim().toLowerCase();
  const steps = [];

  if (id === 'gravacao' || id === 'recording') {
    const p = await setPowerPlan('desempenho');
    steps.push(p.ok ? 'Plano Alto Desempenho ativado' : 'Plano de energia mantido');
    const c = cleanTempSafe();
    steps.push(`Temp limpo (${c.freedMB} MB)`);
    return { ok: true, profile: 'Modo Gravação', steps, focusMinutes: 60, message: `🎬 Modo Gravação ativado: ${steps.join(' · ')}.` };
  }

  if (id === 'manutencao' || id === 'maintenance') {
    const c = cleanTempSafe();
    steps.push(`Temp limpo (${c.freedMB} MB)`);
    const d = await quickWindowsRepair('flush_dns');
    steps.push(d.ok ? 'Cache DNS limpo' : 'DNS ignorado');
    const h = await getDeepPcHealth();
    steps.push(h.ok ? `Saúde: ${h.status} (${h.alerts.length} alertas)` : 'Saúde indisponível');
    return { ok: true, profile: 'Modo Manutenção', steps, message: `🛠️ Modo Manutenção concluído: ${steps.join(' · ')}.` };
  }

  if (id === 'jogo' || id === 'game') {
    const p = await setPowerPlan('desempenho');
    steps.push(p.ok ? 'Plano Alto Desempenho ativado' : 'Plano de energia mantido');
    const c = cleanTempSafe();
    steps.push(`Temp limpo (${c.freedMB} MB)`);
    return { ok: true, profile: 'Modo Jogo', steps, focusMinutes: 90, message: `🎮 Modo Jogo ativado: ${steps.join(' · ')}.` };
  }

  if (id === 'normal' || id === 'default') {
    const p = await setPowerPlan('equilibrado');
    steps.push(p.ok ? 'Plano Equilibrado restaurado' : 'Plano mantido');
    return { ok: true, profile: 'Voltar ao Normal', steps, stopFocus: true, message: `🔄 PC voltou ao normal: ${steps.join(' · ')}.` };
  }

  return { ok: false, error: `Perfil desconhecido: ${id}. Use: gravacao, manutencao, jogo ou normal.` };
}

/**
 * 14. Family Medication Reminders (persisted in TATTOO_DATA_DIR/zeus_meds.json)
 */
export function manageMedications(dataDir, { action = 'list', name = '', time = '', note = '', id = '' } = {}) {
  const filePath = path.join(dataDir, 'zeus_meds.json');
  let list = [];
  try {
    if (fs.existsSync(filePath)) list = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }

  const save = () => fs.writeFileSync(filePath, JSON.stringify(list, null, 2), 'utf8');

  if (action === 'add') {
    const cleanName = String(name || '').trim();
    const cleanTime = String(time || '').trim();
    if (!cleanName || !/^\d{1,2}:\d{2}$/.test(cleanTime)) {
      return { ok: false, error: 'Informe o nome do remédio e horário no formato HH:MM (ex: 08:00).' };
    }
    const item = {
      id: crypto.randomUUID().slice(0, 8),
      name: cleanName,
      time: cleanTime.padStart(5, '0'),
      note: String(note || '').trim(),
      createdAt: new Date().toISOString()
    };
    list.push(item);
    save();
    return { ok: true, item, medications: list, message: `💊 Remédio "${item.name}" agendado para ${item.time}.` };
  }

  if (action === 'delete' || action === 'remove') {
    const before = list.length;
    list = list.filter((m) => m.id !== id && m.name.toLowerCase() !== String(name || '').toLowerCase());
    save();
    return { ok: list.length < before, medications: list, message: list.length < before ? 'Remédio removido.' : 'Remédio não encontrado.' };
  }

  return { ok: true, medications: list };
}


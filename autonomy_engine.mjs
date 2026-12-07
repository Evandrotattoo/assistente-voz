import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

const DAY_ALIASES = {
  dom: 0, domingo: 0, sun: 0,
  seg: 1, segunda: 1, mon: 1,
  ter: 2, terca: 2, tue: 2,
  qua: 3, quarta: 3, wed: 3,
  qui: 4, quinta: 4, thu: 4,
  sex: 5, sexta: 5, fri: 5,
  sab: 6, sabado: 6, sat: 6
};

const URGENCY_REGEX = /\b(urgente|socorro|emergencia|hospital|acidente|cheguei|estou aqui|abre o portao|portao|escola|pyetro|medico|remedio|pix|transferencia|entrega|chegou)\b/i;

const APPOINTMENT_REGEX =
  /\b(hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|dia\s+\d{1,2})\b[^.!?\n]{0,36}\b(as|às)\s+(\d{1,2})(?:[:h](\d{2}))?/i;

const DEFAULT_ENGINE_STATE = {
  schedules: [
    {
      id: 'sched-bom-dia',
      name: 'Briefing Matinal',
      timeHHMM: '08:30',
      days: 'weekdays',
      actionType: 'briefing',
      target: '',
      enabled: false,
      lastFiredDate: ''
    },
    {
      id: 'sched-limpeza-sexta',
      name: 'Organizar Downloads (Sexta)',
      timeHHMM: '18:00',
      days: [5],
      actionType: 'organize_downloads',
      target: 'downloads',
      enabled: false,
      lastFiredDate: ''
    }
  ],
  vipContacts: ['Mãe', 'Antônia'],
  quietHours: {
    enabled: false,
    start: '23:00',
    end: '07:00'
  },
  triggers: [
    {
      id: 'trig-auto-reuniao',
      name: 'Auto-Silêncio em Reunião / OBS',
      whenType: 'app_open',
      match: 'obs,zoom,teams,meet',
      actionType: 'quiet_notice',
      target: '',
      enabled: true,
      cooldownMinutes: 60,
      lastTriggeredAt: 0
    },
    {
      id: 'trig-auto-jogo',
      name: 'Auto-Modo Jogo (Pyetro)',
      whenType: 'app_open',
      match: 'roblox,minecraft,valorant,fortnite,cs2,gta5,rocketleague',
      actionType: 'speak',
      target: 'Vi que um jogo foi aberto! Modo Jogo pronto — se o Pyetro precisar traduzir a tela ou o áudio, é só apertar Alt+P ou chamar.',
      enabled: true,
      cooldownMinutes: 90,
      lastTriggeredAt: 0
    },
    {
      id: 'trig-downloads-faxina',
      name: 'Auto-Faxina de Downloads (>25 arquivos)',
      whenType: 'downloads_count',
      match: '25',
      actionType: 'organize_downloads',
      target: 'downloads',
      enabled: false,
      cooldownMinutes: 180,
      lastTriggeredAt: 0
    }
  ],
  focusMode: {
    active: false,
    startedAt: null,
    endsAt: null,
    durationMinutes: 0,
    label: 'Modo Foco',
    allowVipOnly: true,
    autoReplyMessage: '',
    heldMessages: []
  },
  habits: {
    contacts: {},
    apps: {},
    tools: {},
    folders: {}
  }
};

export function createAutonomyEngine({
  baseDir,
  getConfig,
  pushProactiveEvent,
  executeTool,
  getDailyBriefing,
  getSystemStatus,
  listOpenApps
}) {
  const statePath = path.join(baseDir, 'autonomy_engine_data.json');
  const downloadsDir = path.join(process.env.USERPROFILE || '', 'Downloads');

  let engineTimer = null;
  let downloadsTimer = null;
  let downloadsInitialized = false;
  const knownDownloads = new Set();
  const notifiedDownloads = new Set();
  let obsQuietActive = false;
  let lastHeavyAlertTs = 0;
  const activeMatchedApps = new Set();

  function loadState() {
    try {
      if (!fs.existsSync(statePath)) {
        const init = structuredClone(DEFAULT_ENGINE_STATE);
        saveState(init);
        return init;
      }
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return {
        schedules: Array.isArray(parsed.schedules) ? parsed.schedules : structuredClone(DEFAULT_ENGINE_STATE.schedules),
        vipContacts: Array.isArray(parsed.vipContacts) ? parsed.vipContacts : [...DEFAULT_ENGINE_STATE.vipContacts],
        quietHours: {
          ...DEFAULT_ENGINE_STATE.quietHours,
          ...(parsed.quietHours || {})
        },
        triggers: Array.isArray(parsed.triggers) ? parsed.triggers : structuredClone(DEFAULT_ENGINE_STATE.triggers),
        focusMode: {
          ...DEFAULT_ENGINE_STATE.focusMode,
          ...(parsed.focusMode || {}),
          heldMessages: Array.isArray(parsed.focusMode?.heldMessages) ? parsed.focusMode.heldMessages : []
        },
        habits: {
          contacts: parsed.habits?.contacts || {},
          apps: parsed.habits?.apps || {},
          tools: parsed.habits?.tools || {},
          folders: parsed.habits?.folders || {}
        }
      };
    } catch {
      return structuredClone(DEFAULT_ENGINE_STATE);
    }
  }

  function saveState(st) {
    try {
      fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
    } catch {
      // ignore write error
    }
  }

  // --- 1. Recurring Schedules (Cron) ---
  function parseDaysSpec(days) {
    if (!days) return 'daily';
    if (Array.isArray(days)) {
      const nums = days.map((d) => (typeof d === 'number' ? d : DAY_ALIASES[normalizeText(d)])).filter((n) => n >= 0 && n <= 6);
      return nums.length > 0 ? [...new Set(nums)] : 'daily';
    }
    const norm = normalizeText(days);
    if (['daily', 'todos', 'todo dia', 'todos os dias', 'diario'].includes(norm)) return 'daily';
    if (['weekdays', 'uteis', 'dias uteis', 'seg a sex'].includes(norm)) return 'weekdays';
    if (['weekends', 'fim de semana', 'finais de semana'].includes(norm)) return 'weekends';
    const parts = norm.split(/[,\s/]+/).map((p) => DAY_ALIASES[p]).filter((n) => n !== undefined);
    return parts.length > 0 ? [...new Set(parts)] : 'daily';
  }

  function matchesDayToday(daysSpec, dayNum) {
    if (daysSpec === 'daily') return true;
    if (daysSpec === 'weekdays') return dayNum >= 1 && dayNum <= 5;
    if (daysSpec === 'weekends') return dayNum === 0 || dayNum === 6;
    if (Array.isArray(daysSpec)) return daysSpec.includes(dayNum);
    return true;
  }

  function addSchedule({ name, time, time_hhmm, days = 'daily', action_type = 'briefing', target = '' } = {}) {
    const rawTime = String(time_hhmm || time || '').trim();
    const m = rawTime.match(/^(\d{1,2})[:h](\d{2})$/i);
    if (!m) {
      return { ok: false, error: 'Informe um horário válido no formato HH:MM (ex: 08:30 ou 18:00).' };
    }
    const hh = Math.max(0, Math.min(23, Number(m[1])));
    const mm = Math.max(0, Math.min(59, Number(m[2])));
    const timeHHMM = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    const cleanName = String(name || `Rotina das ${timeHHMM}`).trim().slice(0, 80);
    const actNorm = normalizeText(action_type || 'briefing');
    const actionType = ['briefing', 'bom_dia'].includes(actNorm)
      ? 'briefing'
      : ['organize_downloads', 'organizar_downloads'].includes(actNorm)
        ? 'organize_downloads'
        : ['speak', 'avisar', 'lembrar'].includes(actNorm)
          ? 'speak'
          : 'routine';

    const st = loadState();
    const sched = {
      id: `sched-${crypto.randomUUID().slice(0, 6)}`,
      name: cleanName,
      timeHHMM,
      days: parseDaysSpec(days),
      actionType,
      target: String(target || '').trim(),
      enabled: true,
      lastFiredDate: ''
    };
    st.schedules.push(sched);
    saveState(st);
    return {
      ok: true,
      schedule: sched,
      message: `Pronto! Criei o agendamento recorrente "${cleanName}" às ${timeHHMM}.`
    };
  }

  function listSchedules() {
    const st = loadState();
    return {
      ok: true,
      count: st.schedules.length,
      schedules: st.schedules,
      message:
        st.schedules.length > 0
          ? `Você tem ${st.schedules.length} agendamentos recorrentes: ${st.schedules.map((s) => `${s.name} (${s.timeHHMM}, ${s.enabled ? 'ativo' : 'desativado'})`).join('; ')}.`
          : 'Nenhum agendamento recorrente cadastrado.'
    };
  }

  function toggleSchedule({ id = '', name = '', enabled = undefined } = {}) {
    const st = loadState();
    const q = normalizeText(id || name);
    const sched = st.schedules.find((s) => normalizeText(s.id) === q || normalizeText(s.name).includes(q));
    if (!sched) return { ok: false, error: `Não encontrei o agendamento "${id || name}".` };
    sched.enabled = typeof enabled === 'boolean' ? enabled : !sched.enabled;
    saveState(st);
    return {
      ok: true,
      schedule: sched,
      message: `Agendamento "${sched.name}" (${sched.timeHHMM}) foi ${sched.enabled ? 'ativado' : 'desativado'}.`
    };
  }

  function deleteSchedule({ id = '', name = '' } = {}) {
    const st = loadState();
    const q = normalizeText(id || name);
    const idx = st.schedules.findIndex((s) => normalizeText(s.id) === q || normalizeText(s.name).includes(q));
    if (idx === -1) return { ok: false, error: `Não encontrei o agendamento "${id || name}".` };
    const [removed] = st.schedules.splice(idx, 1);
    saveState(st);
    return { ok: true, removed, message: `Removi o agendamento "${removed.name}".` };
  }

  async function runScheduleNow(sched) {
    if (sched.actionType === 'briefing' && getDailyBriefing) {
      const br = await getDailyBriefing();
      if (br?.ok && br.message) {
        pushProactiveEvent('scheduled_briefing', `Rotina agendada "${sched.name}": ${br.message}`);
      }
    } else if (sched.actionType === 'organize_downloads' && executeTool) {
      const res = await executeTool('files_and_folders', { action: 'organize', folder: sched.target || 'downloads' });
      pushProactiveEvent('scheduled_action', `Rotina agendada "${sched.name}" executada: ${res?.message || 'Downloads organizado!'}`);
    } else if (sched.actionType === 'routine' && sched.target && executeTool) {
      const res = await executeTool('routines', { action: 'run', name: sched.target });
      pushProactiveEvent('scheduled_action', `Ativei sua rotina agendada "${sched.target}": ${res?.message || 'pronto!'}`);
    } else if (sched.actionType === 'speak') {
      pushProactiveEvent('scheduled_reminder', sched.target || sched.name);
    }
  }

  // --- 2. Focus / Pomodoro Mode ---
  function startFocusMode({ minutes = 45, label = 'Modo Foco', auto_reply = '', allow_vip_only = true } = {}) {
    const dur = Math.max(5, Math.min(360, Math.round(Number(minutes) || 45)));
    const now = Date.now();
    const st = loadState();
    st.focusMode = {
      active: true,
      startedAt: new Date(now).toISOString(),
      endsAt: new Date(now + dur * 60 * 1000).toISOString(),
      durationMinutes: dur,
      label: String(label || 'Modo Foco').trim().slice(0, 60),
      allowVipOnly: allow_vip_only !== false,
      autoReplyMessage: String(auto_reply || '').trim().slice(0, 200),
      heldMessages: []
    };
    saveState(st);
    return {
      ok: true,
      focusMode: st.focusMode,
      message: `Modo Foco ativado por ${dur} minutos! Vou segurar avisos comuns do WhatsApp e só te chamar se for urgente ou de um contato VIP.`
    };
  }

  function stopFocusMode({ silent = false } = {}) {
    const st = loadState();
    const wasActive = Boolean(st.focusMode?.active);
    const held = Array.isArray(st.focusMode?.heldMessages) ? [...st.focusMode.heldMessages] : [];
    st.focusMode = {
      ...DEFAULT_ENGINE_STATE.focusMode,
      active: false,
      heldMessages: []
    };
    saveState(st);

    if (!wasActive) {
      return { ok: true, wasActive: false, heldCount: 0, message: 'O Modo Foco já estava desativado.' };
    }

    const summary =
      held.length > 0
        ? `Modo Foco encerrado! Enquanto você estava focado, segurei ${held.length} mensagem${held.length > 1 ? 's' : ''} no WhatsApp: ${held
            .slice(-5)
            .map((m) => `${m.contact} ("${m.preview || 'nova mensagem'}")`)
            .join('; ')}.`
        : 'Modo Foco encerrado! Nenhuma mensagem pendente acumulada durante a sessão.';

    if (!silent) {
      pushProactiveEvent('focus_ended', summary);
    }
    return { ok: true, wasActive: true, heldCount: held.length, heldMessages: held, message: summary };
  }

  function getFocusStatus() {
    const st = loadState();
    const fm = st.focusMode;
    if (!fm?.active) {
      return { ok: true, active: false, remainingMinutes: 0, heldCount: 0, message: 'Modo Foco desativado.' };
    }
    const remMs = Math.max(0, new Date(fm.endsAt).getTime() - Date.now());
    const remainingMinutes = Math.ceil(remMs / 60000);
    return {
      ok: true,
      active: true,
      label: fm.label,
      endsAt: fm.endsAt,
      remainingMinutes,
      allowVipOnly: fm.allowVipOnly,
      autoReplyMessage: fm.autoReplyMessage,
      heldCount: (fm.heldMessages || []).length,
      heldMessages: fm.heldMessages || [],
      message: `${fm.label} ativo: faltam ${remainingMinutes} minutos (${(fm.heldMessages || []).length} mensagens seguradas).`
    };
  }

  // --- 2b. Quiet Hours (Silêncio Programado) ---
  function parseHHMMToMinutes(hhmm) {
    const m = String(hhmm || '').match(/(\d{1,2})[:h](\d{2})/);
    if (!m) return null;
    const h = Math.max(0, Math.min(23, Number(m[1])));
    const min = Math.max(0, Math.min(59, Number(m[2])));
    return h * 60 + min;
  }

  function isQuietHoursNow(nowDate = new Date()) {
    const st = loadState();
    const qh = st.quietHours || DEFAULT_ENGINE_STATE.quietHours;
    if (!qh?.enabled) return false;
    const startM = parseHHMMToMinutes(qh.start || '23:00');
    const endM = parseHHMMToMinutes(qh.end || '07:00');
    if (startM === null || endM === null) return false;
    const curM = nowDate.getHours() * 60 + nowDate.getMinutes();
    if (startM === endM) return false;
    return startM > endM ? curM >= startM || curM < endM : curM >= startM && curM < endM;
  }

  function setQuietHours({ enabled, start, end } = {}) {
    const st = loadState();
    const prev = st.quietHours || { ...DEFAULT_ENGINE_STATE.quietHours };
    const next = {
      enabled: typeof enabled === 'boolean' ? enabled : Boolean(prev.enabled),
      start: start && parseHHMMToMinutes(start) !== null ? String(start).trim() : prev.start || '23:00',
      end: end && parseHHMMToMinutes(end) !== null ? String(end).trim() : prev.end || '07:00'
    };
    st.quietHours = next;
    saveState(st);
    return {
      ok: true,
      quietHours: next,
      activeNow: isQuietHoursNow(),
      message: next.enabled
        ? `Horário de Silêncio ativado das ${next.start} às ${next.end}. Nesse período não vou falar sem você chamar (exceto alarmes marcados).`
        : 'Horário de Silêncio desativado.'
    };
  }

  // --- 3. VIP Contacts & WhatsApp Triage ---
  function addVipContact(contact) {
    const clean = String(contact || '').trim();
    if (!clean) return { ok: false, error: 'Informe o nome do contato VIP.' };
    const st = loadState();
    const norm = normalizeText(clean);
    if (!st.vipContacts.some((v) => normalizeText(v) === norm)) {
      st.vipContacts.push(clean);
      saveState(st);
    }
    return { ok: true, vipContacts: st.vipContacts, message: `Pronto! Adicionei "${clean}" na sua lista de contatos VIP.` };
  }

  function removeVipContact(contact) {
    const clean = String(contact || '').trim();
    const st = loadState();
    const norm = normalizeText(clean);
    const before = st.vipContacts.length;
    st.vipContacts = st.vipContacts.filter((v) => normalizeText(v) !== norm && !normalizeText(v).includes(norm));
    saveState(st);
    return st.vipContacts.length < before
      ? { ok: true, vipContacts: st.vipContacts, message: `Removi "${clean}" da lista VIP.` }
      : { ok: false, error: `Contato "${clean}" não estava na lista VIP.` };
  }

  function listVipContacts() {
    const st = loadState();
    return {
      ok: true,
      vipContacts: st.vipContacts,
      message:
        st.vipContacts.length > 0
          ? `Seus contatos VIP são: ${st.vipContacts.join(', ')}.`
          : 'Nenhum contato VIP cadastrado ainda.'
    };
  }

  function triageWhatsAppIncoming(ev) {
    const st = loadState();
    const contactNorm = normalizeText(ev.contact || '');
    const previewNorm = normalizeText(ev.preview || '');

    const isVip = st.vipContacts.some((v) => {
      const vn = normalizeText(v);
      return vn && (contactNorm.includes(vn) || vn.includes(contactNorm));
    });
    const isUrgent = URGENCY_REGEX.test(previewNorm);
    const apptMatch = previewNorm.match(APPOINTMENT_REGEX);
    const detectedAppointment = apptMatch ? apptMatch[0].trim() : null;

    const focusActive = Boolean(st.focusMode?.active && st.focusMode.endsAt && Date.now() < new Date(st.focusMode.endsAt).getTime());
    const quietNow = isQuietHoursNow();
    const shouldHold =
      (focusActive && st.focusMode.allowVipOnly && !isVip && !isUrgent) ||
      (obsQuietActive && !isVip && !isUrgent) ||
      (quietNow && !isVip && !isUrgent);

    if (shouldHold && focusActive) {
      st.focusMode.heldMessages.push({
        contact: ev.contact,
        preview: ev.preview,
        ts: ev.ts || new Date().toISOString()
      });
      if (st.focusMode.heldMessages.length > 30) {
        st.focusMode.heldMessages.splice(0, st.focusMode.heldMessages.length - 30);
      }
      saveState(st);
    }

    return {
      isVip,
      isUrgent,
      detectedAppointment,
      focusActive,
      obsQuietActive,
      shouldSpeak: !shouldHold,
      autoReplyMessage: shouldHold && focusActive ? st.focusMode.autoReplyMessage || '' : ''
    };
  }

  // --- 4. Habit Learning ---
  function recordHabit(category, rawKey) {
    const key = String(rawKey || '').trim();
    if (!key || key.length > 60) return;
    if (!['contacts', 'apps', 'tools', 'folders'].includes(category)) return;
    try {
      const st = loadState();
      const bucket = st.habits[category] || {};
      bucket[key] = (bucket[key] || 0) + 1;
      // Keep top 20 entries per category
      const entries = Object.entries(bucket)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20);
      st.habits[category] = Object.fromEntries(entries);
      saveState(st);
    } catch {
      // ignore habit write errors
    }
  }

  function getHabitsSummary() {
    const st = loadState();
    const top = (obj, n = 4) =>
      Object.entries(obj || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, n)
        .map(([k, v]) => `${k} (${v}x)`);
    const summary = {
      contacts: top(st.habits.contacts, 5),
      apps: top(st.habits.apps, 5),
      folders: top(st.habits.folders, 4),
      tools: top(st.habits.tools, 5)
    };
    const lines = [];
    if (summary.contacts.length) lines.push(`Contatos frequentes: ${summary.contacts.join(', ')}`);
    if (summary.apps.length) lines.push(`Apps mais usados: ${summary.apps.join(', ')}`);
    if (summary.folders.length) lines.push(`Pastas frequentes: ${summary.folders.join(', ')}`);
    return {
      ok: true,
      habits: summary,
      lines,
      message: lines.length ? `Hábitos aprendidos: ${lines.join(' | ')}.` : 'Ainda estou aprendendo seus hábitos de uso.'
    };
  }

  // --- 5. PC Performance Guardian ---
  async function checkHeavyApps() {
    if (!getSystemStatus) return { ok: false, error: 'Monitor de sistema indisponível.' };
    const pc = await getSystemStatus();
    if (!pc?.ok) return pc || { ok: false, error: 'Não consegui ler a saúde do PC.' };
    const topApps = Array.isArray(pc.topMemoryApps) ? pc.topMemoryApps : [];
    const listText = topApps.slice(0, 5).map((a) => `${a.name} (${a.ramMB} MB)`).join(', ');
    return {
      ok: true,
      cpuPercent: pc.cpuPercent,
      ramPercent: pc.ramPercent,
      ramUsedGB: pc.ramUsedGB,
      ramTotalGB: pc.ramTotalGB,
      diskCFreeGB: pc.diskCFreeGB,
      topMemoryApps: topApps,
      message: `CPU em ${pc.cpuPercent}%, RAM em ${pc.ramPercent}% (${pc.ramUsedGB}/${pc.ramTotalGB} GB), disco C com ${pc.diskCFreeGB} GB livres. Maiores consumidores de RAM agora: ${listText || 'nenhum destaque'}.`
    };
  }

  // --- 6. Background Watchers (Schedules, Focus Expiry, Downloads, OBS Profile, PC Guardian) ---
  function tickDownloadsWatcher() {
    const cfg = getConfig ? getConfig() : {};
    if (cfg.proactiveMonitor === false) return;
    if (!downloadsDir || !fs.existsSync(downloadsDir)) return;

    let entries = [];
    try {
      entries = fs.readdirSync(downloadsDir, { withFileTypes: true });
    } catch {
      return;
    }

    const interestingExts = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.docx', '.xlsx', '.zip']);
    const now = Date.now();

    if (!downloadsInitialized) {
      downloadsInitialized = true;
      for (const e of entries) {
        if (e.isFile()) knownDownloads.add(e.name);
      }
      return;
    }

    for (const e of entries) {
      if (!e.isFile()) continue;
      if (knownDownloads.has(e.name)) continue;
      const lower = e.name.toLowerCase();
      if (lower.endsWith('.crdownload') || lower.endsWith('.tmp') || lower.endsWith('.part')) continue;

      const full = path.join(downloadsDir, e.name);
      try {
        const st = fs.statSync(full);
        if (st.size === 0 || now - st.mtimeMs < 2000) continue; // Wait until file finishes downloading
        knownDownloads.add(e.name);
        const ext = path.extname(lower);
        if (!interestingExts.has(ext) || notifiedDownloads.has(e.name)) continue;
        notifiedDownloads.add(e.name);

        if (ext === '.pdf') {
          pushProactiveEvent(
            'download_detected',
            `Vi que você acabou de baixar o PDF "${e.name}" em Downloads! Quer que eu faça um resumo ou procure algum boleto/código nele?`
          );
        } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
          pushProactiveEvent(
            'download_detected',
            `Vi que chegou a imagem "${e.name}" na sua pasta Downloads. Se quiser que eu leia ou resuma, é só falar!`
          );
        } else {
          pushProactiveEvent(
            'download_detected',
            `Baixou o arquivo "${e.name}" em Downloads. Quer que eu abra ou organize a pasta?`
          );
        }
      } catch {
        // ignore transient file lock
      }
    }
  }

  async function tickEngine() {
    try {
      const st = loadState();
      const now = new Date();
      const nowMs = now.getTime();

      // A. Focus Mode expiration check
      if (st.focusMode?.active && st.focusMode.endsAt && nowMs >= new Date(st.focusMode.endsAt).getTime()) {
        stopFocusMode({ silent: false });
      }

      // B. Recurring schedules (Cron)
      const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const dayNum = now.getDay();
      let dirty = false;
      const toFire = [];

      for (const s of st.schedules) {
        if (!s.enabled) continue;
        if (s.lastFiredDate === dateKey) continue;
        if (s.timeHHMM === hhmm && matchesDayToday(s.days, dayNum)) {
          s.lastFiredDate = dateKey;
          dirty = true;
          toFire.push({ ...s });
        }
      }
      if (dirty) saveState(st);
      for (const s of toFire) {
        await runScheduleNow(s).catch(() => {});
      }

      // C. Auto-profile & Reactive Triggers ("Se X -> Faça Y")
      if (listOpenApps) {
        const appsRes = await listOpenApps().catch(() => null);
        if (appsRes?.ok && Array.isArray(appsRes.apps)) {
          const openNames = appsRes.apps.map((a) => `${String(a.processName || '')} ${String(a.title || '')}`.toLowerCase());
          obsQuietActive = appsRes.apps.some((a) => /^(obs(64|32)?|zoom|ms-teams|teams)$/i.test(String(a.processName || '')));

          let trigDirty = false;
          for (const tr of st.triggers || []) {
            if (!tr.enabled) continue;
            const cooldownMs = Math.max(5, Number(tr.cooldownMinutes || 60)) * 60 * 1000;
            if (tr.whenType === 'app_open') {
              const patterns = String(tr.match || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
              const matchedNow = patterns.some((p) => openNames.some((n) => n.includes(p)));
              const wasActive = activeMatchedApps.has(tr.id);
              if (matchedNow && !wasActive) {
                activeMatchedApps.add(tr.id);
                if (nowMs - Number(tr.lastTriggeredAt || 0) >= cooldownMs) {
                  tr.lastTriggeredAt = nowMs;
                  trigDirty = true;
                  await executeTriggerAction(tr).catch(() => {});
                }
              } else if (!matchedNow && wasActive) {
                activeMatchedApps.delete(tr.id);
              }
            }
          }
          if (trigDirty) saveState(st);
        }
      }

      // C2. Downloads count watchdog trigger (with full Undo safety!)
      if (fs.existsSync(downloadsDir)) {
        const dlTrigs = (st.triggers || []).filter((t) => t.enabled && t.whenType === 'downloads_count');
        if (dlTrigs.length > 0) {
          let looseFiles = 0;
          try {
            looseFiles = fs.readdirSync(downloadsDir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).length;
          } catch {}
          let trigDirty = false;
          for (const tr of dlTrigs) {
            const limit = Math.max(10, Number(tr.match || 25));
            const cooldownMs = Math.max(30, Number(tr.cooldownMinutes || 180)) * 60 * 1000;
            if (looseFiles >= limit && nowMs - Number(tr.lastTriggeredAt || 0) >= cooldownMs) {
              tr.lastTriggeredAt = nowMs;
              trigDirty = true;
              await executeTriggerAction(tr, { looseFiles }).catch(() => {});
            }
          }
          if (trigDirty) saveState(st);
        }
      }

      // D. PC Guardian heavy culprit alert (every 30 min max, suppressed during Quiet Hours)
      const cfg = getConfig ? getConfig() : {};
      if (cfg.proactiveMonitor !== false && !isQuietHoursNow() && getSystemStatus && nowMs - lastHeavyAlertTs > 30 * 60 * 1000) {
        const pc = await getSystemStatus().catch(() => null);
        if (pc?.ok && pc.ramPercent >= 90 && Array.isArray(pc.topMemoryApps) && pc.topMemoryApps.length > 0) {
          lastHeavyAlertTs = nowMs;
          const top1 = pc.topMemoryApps[0];
          pushProactiveEvent(
            'pc_guardian',
            `Alerta de performance: a RAM chegou em ${pc.ramPercent}% e o maior consumidor é "${top1.name}" usando ${top1.ramMB} MB. Quer que eu feche ele?`
          );
        }
      }
    } catch {
      // keep background engine alive
    }
  }

  function start() {
    if (!engineTimer) {
      engineTimer = setInterval(tickEngine, 20000);
    }
    if (!downloadsTimer) {
      tickDownloadsWatcher(); // seed initial files immediately
      downloadsTimer = setInterval(tickDownloadsWatcher, 12000);
    }
  }

  function shutdown() {
    if (engineTimer) { clearInterval(engineTimer); engineTimer = null; }
    if (downloadsTimer) { clearInterval(downloadsTimer); downloadsTimer = null; }
  }

  // --- Reactive Triggers ("Se X -> Faça Y") ---
  async function executeTriggerAction(tr, meta = {}) {
    if (!tr || isQuietHoursNow()) return;
    if (tr.actionType === 'quiet_notice') {
      return; // silently enables obsQuietActive without interrupting recording/meeting
    }
    if (tr.actionType === 'organize_downloads') {
      const res = await executeTool('files_and_folders', { action: 'organize', folder_name: tr.target || 'downloads' });
      if (res?.ok && res.movedCount > 0) {
        pushProactiveEvent(
          'autonomous_trigger',
          `Auto-faxina: sua pasta Downloads passou de ${meta.looseFiles || tr.match} arquivos, então já organizei ${res.movedCount} arquivos por categoria! Se quiser voltar atrás, é só falar "Tattoo, desfaz".`
        );
      }
      return;
    }
    if (tr.actionType === 'routine' && tr.target) {
      await executeTool('routines', { action: 'run', name: tr.target });
      pushProactiveEvent('autonomous_trigger', `Regra autônoma "${tr.name}" ativou a rotina "${tr.target}".`);
      return;
    }
    if (tr.actionType === 'speak' && tr.target) {
      pushProactiveEvent('autonomous_trigger', tr.target);
    }
  }

  function listTriggers() {
    const st = loadState();
    return { ok: true, count: (st.triggers || []).length, triggers: st.triggers || [] };
  }

  function addTrigger({ name, whenType = 'app_open', match = '', actionType = 'speak', target = '', cooldownMinutes = 60 } = {}) {
    const cleanName = String(name || '').trim();
    const cleanMatch = String(match || '').trim();
    if (!cleanName || !cleanMatch) {
      return { ok: false, error: 'Informe nome da regra e condição (ex: nome do app ou limite de arquivos).' };
    }
    const st = loadState();
    const item = {
      id: `trig-${crypto.randomUUID().slice(0, 8)}`,
      name: cleanName.slice(0, 80),
      whenType: ['app_open', 'downloads_count'].includes(whenType) ? whenType : 'app_open',
      match: cleanMatch.slice(0, 140),
      actionType: ['speak', 'routine', 'organize_downloads', 'quiet_notice'].includes(actionType) ? actionType : 'speak',
      target: String(target || '').trim().slice(0, 220),
      enabled: true,
      cooldownMinutes: Math.max(5, Math.min(1440, Number(cooldownMinutes) || 60)),
      lastTriggeredAt: 0
    };
    st.triggers = Array.isArray(st.triggers) ? st.triggers : [];
    st.triggers.push(item);
    saveState(st);
    return { ok: true, trigger: item, message: `Regra autônoma "${item.name}" criada e ativada!` };
  }

  function toggleTrigger({ id, enabled } = {}) {
    const st = loadState();
    const tr = (st.triggers || []).find((t) => t.id === id);
    if (!tr) return { ok: false, error: 'Regra autônoma não encontrada.' };
    tr.enabled = typeof enabled === 'boolean' ? enabled : !tr.enabled;
    saveState(st);
    return { ok: true, trigger: tr, message: `Regra "${tr.name}" ${tr.enabled ? 'ativada' : 'desativada'}.` };
  }

  function deleteTrigger(id) {
    const st = loadState();
    const idx = (st.triggers || []).findIndex((t) => t.id === id);
    if (idx === -1) return { ok: false, error: 'Regra autônoma não encontrada.' };
    const [removed] = st.triggers.splice(idx, 1);
    saveState(st);
    return { ok: true, removed, message: `Regra "${removed.name}" removida.` };
  }

  function getDashboardState() {
    const st = loadState();
    return {
      ok: true,
      schedules: st.schedules,
      vipContacts: st.vipContacts,
      quietHours: {
        ...(st.quietHours || DEFAULT_ENGINE_STATE.quietHours),
        activeNow: isQuietHoursNow()
      },
      triggers: st.triggers || [],
      focusMode: getFocusStatus(),
      obsQuietActive,
      habits: getHabitsSummary().habits
    };
  }

  return {
    start,
    shutdown,
    addSchedule,
    listSchedules,
    toggleSchedule,
    deleteSchedule,
    setQuietHours,
    isQuietHoursNow,
    listTriggers,
    addTrigger,
    toggleTrigger,
    deleteTrigger,
    startFocusMode,
    stopFocusMode,
    getFocusStatus,
    addVipContact,
    removeVipContact,
    listVipContacts,
    triageWhatsAppIncoming,
    recordHabit,
    getHabitsSummary,
    checkHeavyApps,
    getDashboardState
  };
}

import { explainErrorPtBr, isRiskyAction } from './safety_guard.mjs';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const LOOP_LIMIT = 3;
const FAIL_LIMIT = 3;

function buildStepActionKey(step = {}) {
  const act = String(step.action || '').toLowerCase().trim();
  if (act === 'click_element') {
    const bx = Math.round(Number(step.x_percent || 0) / 2) * 2;
    const by = Math.round(Number(step.y_percent || 0) / 2) * 2;
    return `click:${bx}:${by}`;
  }
  if (act === 'scroll') {
    return `scroll:${String(step.direction || 'down').toLowerCase()}`;
  }
  return `${act}:${String(step.text || step.url || step.app_name || '').trim().toLowerCase().slice(0, 80)}`;
}

export function createComputerAgent({
  getConfig,
  psWorker,
  autonomy,
  cdpBrowser,
  executeTool,
  pushProactiveEvent
}) {
  let state = {
    running: false,
    cancelRequested: false,
    goal: '',
    currentStep: 0,
    maxSteps: 7,
    history: [],
    lastResult: null,
    startedAt: null
  };

  async function captureScreenImage() {
    if (autonomy && typeof autonomy.getFastScreenImage === 'function') {
      const fast = await autonomy.getFastScreenImage().catch(() => null);
      if (fast?.base64) return fast;
    }
    if (!psWorker) return null;
    const res = await psWorker.run('capture_screen', { maxWidth: 1280 }, 6000);
    return res?.ok && res.base64 ? { base64: res.base64, mimeType: 'image/png' } : null;
  }

  async function planNextStep({ goal, stepNum, maxSteps, history, screenImg, cdpTabs }) {
    const cfg = getConfig();
    if (!cfg.apiKey) {
      throw new Error('Chave da Gemini API não configurada.');
    }

    const histText =
      history.length > 0
        ? history.map((h, i) => `Passo ${i + 1}: ${h.action} (${h.detail}) -> ${h.outcome}`).join('\n')
        : 'Nenhum passo executado ainda.';

    const tabsText =
      Array.isArray(cdpTabs) && cdpTabs.length > 0
        ? `\nAbas abertas no navegador CDP:\n${cdpTabs.slice(0, 8).map((t) => `- ${t.title} (${t.url})`).join('\n')}`
        : '';

    const prompt =
      `Você é o agente autônomo multi-passo do Tattoo no Windows. Seu objetivo é concluir a tarefa do usuário passo a passo observando a tela atual.\n` +
      `OBJETIVO DO USUÁRIO: "${goal}"\n` +
      `Passo atual: ${stepNum} de ${maxSteps}.\n` +
      `Histórico já feito:\n${histText}${tabsText}\n\n` +
      'Escolha EXATAMENTE UMA próxima ação retornando APENAS JSON puro no formato:\n' +
      '{"action":"click_element|type_text|shortcut|open_url|open_app|focus_window|scroll|wait|save_note|add_task|read_cdp_tab|ask_confirmation|done","reason":"explicação curta em português","x_percent":50,"y_percent":50,"text":"","press_enter":false,"url":"","app_name":"","direction":"down","title":"","summary":""}\n\n' +
      'REGRAS DE SEGURANÇA E EFICIÊNCIA:\n' +
      '- Se o objetivo já estiver concluído na tela ou os dados já coletados, retorne action="done" com "summary" claro em português.\n' +
      '- Se a próxima ação for irreversível (pagar, comprar, enviar dinheiro/Pix, apagar arquivos importantes), retorne action="ask_confirmation" explicando no "reason" o que falta confirmar.\n' +
      '- Para click_element, informe x_percent (0..100) e y_percent (0..100) do centro exato do elemento visível na captura.\n' +
      '- Para type_text, informe "text" e "press_enter" (true/false).\n' +
      '- Para shortcut, informe "text" com um destes: enter, escape, tab, copy, paste, select_all, find, new_tab, close_tab, refresh, page_down, page_up.\n' +
      '- Para save_note, informe "title" e "text". Para add_task, informe "title".\n' +
      '- Para read_cdp_tab, informe "text" com parte do título/URL da aba CDP.';

    const parts = [];
    if (screenImg?.base64) {
      parts.push({ inlineData: { mimeType: screenImg.mimeType || 'image/png', data: screenImg.base64 } });
    }
    parts.push({ text: prompt });

    const visionModels = [
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-flash-latest'
    ];
    let data = null;
    let lastStatus = 0;
    for (const model of visionModels) {
      const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingBudget: 0 }
          },
          contents: [{ role: 'user', parts }]
        }),
        signal: AbortSignal.timeout(16000)
      });
      if (res.ok) {
        data = await res.json();
        break;
      }
      lastStatus = res.status;
      if (res.status !== 404 && res.status !== 429 && res.status !== 503) break;
    }

    if (!data) {
      throw new Error(`Falha no planejador visual (HTTP ${lastStatus || 'timeout'}).`);
    }
    const raw = (data?.candidates?.[0]?.content?.parts || [])
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('\n')
      .trim();
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Planejador não retornou ação JSON válida.');
    return JSON.parse(m[0]);
  }

  async function executeSingleStep(step) {
    const act = String(step.action || '').toLowerCase().trim();
    const reasonText = `${step.reason || ''} ${step.text || ''} ${step.url || ''}`;
    if (act !== 'done' && act !== 'ask_confirmation' && isRiskyAction(reasonText)) {
      return {
        pauseForConfirmation: true,
        outcome: `Ação sensível pausada para confirmação: ${step.reason || act}`
      };
    }

    if (act === 'click_element') {
      let xp = Number(step.x_percent);
      let yp = Number(step.y_percent);
      if (Array.isArray(step.box_2d) && step.box_2d.length === 4) {
        const [ymin, xmin, ymax, xmax] = step.box_2d.map(Number);
        if ([ymin, xmin, ymax, xmax].every(Number.isFinite)) {
          xp = ((xmin + xmax) / 2) / 10;
          yp = ((ymin + ymax) / 2) / 10;
        }
      } else if (Number.isFinite(xp) && Number.isFinite(yp) && (xp > 100 || yp > 100)) {
        xp = xp <= 1000 ? xp / 10 : (xp / 1280) * 100;
        yp = yp <= 1000 ? yp / 10 : (yp / 720) * 100;
      }
      if (!Number.isFinite(xp) || !Number.isFinite(yp)) {
        return { outcome: 'Coordenadas inválidas para clique.' };
      }
      const safeX = Math.max(0.5, Math.min(98.5, xp));
      const safeY = Math.max(0.5, Math.min(95.5, yp));
      const r = await autonomy.mouseAction({
        action: 'click',
        x_percent: safeX,
        y_percent: safeY
      });
      await sleep(750);
      return { outcome: r?.ok ? `Cliquei em (${safeX.toFixed(1)}%, ${safeY.toFixed(1)}%)` : r?.error || 'Falha no clique' };
    }

    if (act === 'type_text') {
      const r = await autonomy.keyboardAction({
        action: 'type_text',
        text: String(step.text || ''),
        press_enter: Boolean(step.press_enter),
        use_clipboard: true
      });
      await sleep(700);
      return { outcome: r?.ok ? `Digitei "${String(step.text || '').slice(0, 60)}"` : r?.error || 'Falha ao digitar' };
    }

    if (act === 'shortcut') {
      const r = await autonomy.keyboardAction({ action: String(step.text || 'enter') });
      await sleep(500);
      return { outcome: r?.ok ? `Atalho ${step.text} enviado` : r?.error || 'Falha no atalho' };
    }

    if (act === 'open_url') {
      const url = String(step.url || step.text || '').trim();
      const cdpRes = cdpBrowser ? await cdpBrowser.openUrlInTab(url) : null;
      if (cdpRes?.ok) {
        await sleep(1600);
        return { outcome: `Abri ${url} via CDP` };
      }
      const r = await executeTool('open_website', { url });
      await sleep(1900);
      return { outcome: r?.ok ? `Abri ${url} no navegador` : r?.error || 'Falha ao abrir URL' };
    }

    if (act === 'open_app') {
      const r = await executeTool('app_control', { action: 'open', app_name: step.app_name || step.text || '' });
      await sleep(1500);
      return { outcome: r?.ok ? `Abri ${step.app_name || step.text}` : r?.error || 'Falha ao abrir app' };
    }

    if (act === 'focus_window') {
      const r = await autonomy.controlWindow('focus', step.app_name || step.text || '');
      await sleep(500);
      return { outcome: r?.ok ? `Foquei ${r.window || step.app_name}` : r?.error || 'Falha ao focar janela' };
    }

    if (act === 'scroll') {
      const dir = String(step.direction || 'down').toLowerCase() === 'up' ? 'scroll_up' : 'scroll_down';
      const r = await autonomy.mouseAction({ action: dir, amount: 6 });
      await sleep(550);
      return { outcome: r?.ok ? `Rolei a tela (${dir})` : r?.error || 'Falha ao rolar' };
    }

    if (act === 'wait') {
      await sleep(1500);
      return { outcome: 'Aguardei carregamento da tela.' };
    }

    if (act === 'save_note') {
      const r = await executeTool('tasks_and_notes', {
        action: 'save_note',
        title: step.title || 'Nota Autônoma',
        content: step.text || step.summary || step.reason || ''
      });
      return { outcome: r?.ok ? `Salvei a nota "${step.title || 'Nota Autônoma'}"` : r?.error || 'Falha ao salvar nota' };
    }

    if (act === 'add_task') {
      const r = await executeTool('tasks_and_notes', {
        action: 'add_task',
        title: step.title || step.text || step.reason || ''
      });
      return { outcome: r?.ok ? `Adicionei a tarefa "${step.title || step.text}"` : r?.error || 'Falha ao criar tarefa' };
    }

    if (act === 'read_cdp_tab' && cdpBrowser) {
      const r = await cdpBrowser.readTabText(step.text || '', 2500);
      return { outcome: r?.ok ? `Conteúdo da aba "${r.title}": ${(r.text || '').slice(0, 700)}` : r?.error || 'CDP indisponível' };
    }

    return { outcome: `Ação não executada: ${act}` };
  }

  async function runGoal({ goal, max_steps = 7 } = {}) {
    const cleanGoal = String(goal || '').trim();
    if (!cleanGoal) {
      return { ok: false, error: 'Informe qual tarefa autônoma devo executar.' };
    }
    if (state.running) {
      return { ok: false, error: `Já estou executando a tarefa autônoma "${state.goal}" (passo ${state.currentStep}/${state.maxSteps}).` };
    }

    const maxSteps = Math.max(2, Math.min(10, Math.round(Number(max_steps) || 7)));
    state = {
      running: true,
      cancelRequested: false,
      goal: cleanGoal,
      currentStep: 0,
      maxSteps,
      history: [],
      lastResult: null,
      startedAt: new Date().toISOString()
    };

    const deadline = Date.now() + 90 * 1000;
    let lastActionKey = '';
    let sameActionStreak = 0;
    let failStreak = 0;
    try {
      for (let stepNum = 1; stepNum <= maxSteps; stepNum++) {
        if (state.cancelRequested) {
          const canceled = {
            ok: true,
            status: 'TAREFA_CANCELADA',
            stepsExecuted: state.history.length,
            history: state.history,
            message: `Tarefa autônoma "${cleanGoal}" cancelada a seu pedido após ${state.history.length} passo(s).`
          };
          state.lastResult = canceled;
          return canceled;
        }
        if (Date.now() > deadline) {
          const timeoutRes = {
            ok: false,
            status: 'TEMPO_ESGOTADO',
            stepsExecuted: state.history.length,
            history: state.history,
            error: `Tempo limite atingido durante "${cleanGoal}" após ${state.history.length} passos.`
          };
          state.lastResult = timeoutRes;
          return timeoutRes;
        }

        state.currentStep = stepNum;
        const [screenImg, cdpSt] = await Promise.all([
          captureScreenImage(),
          cdpBrowser ? cdpBrowser.getStatus().catch(() => null) : Promise.resolve(null)
        ]);

        const plan = await planNextStep({
          goal: cleanGoal,
          stepNum,
          maxSteps,
          history: state.history,
          screenImg,
          cdpTabs: cdpSt?.connected ? cdpSt.tabs : []
        });

        const act = String(plan.action || '').toLowerCase().trim();
        if (act === 'done') {
          const summary = plan.summary || plan.reason || `Concluí "${cleanGoal}" em ${stepNum - 1} passos.`;
          const doneRes = {
            ok: true,
            status: 'TAREFA_AUTONOMA_CONCLUIDA',
            stepsExecuted: state.history.length,
            history: state.history,
            message: summary
          };
          state.lastResult = doneRes;
          return doneRes;
        }

        if (act === 'ask_confirmation') {
          const confirmRes = {
            ok: true,
            needsConfirmation: true,
            status: 'AGUARDANDO_CONFIRMACAO',
            stepsExecuted: state.history.length,
            history: state.history,
            message: `Pausei por segurança antes de continuar: ${plan.reason || 'ação irreversível detectada'}. Me confirme se posso prosseguir!`
          };
          state.lastResult = confirmRes;
          return confirmRes;
        }

        const stepKey = buildStepActionKey(plan);
        if (stepKey === lastActionKey) {
          sameActionStreak += 1;
        } else {
          lastActionKey = stepKey;
          sameActionStreak = 1;
        }
        if (sameActionStreak >= LOOP_LIMIT) {
          const loopRes = {
            ok: false,
            status: 'LOOP_INTERROMPIDO',
            stepsExecuted: state.history.length,
            history: state.history,
            error: `Interrompi a tarefa "${cleanGoal}" porque o mesmo passo (${act}) repetiu ${LOOP_LIMIT} vezes sem mudar a tela.`
          };
          state.lastResult = loopRes;
          return loopRes;
        }

        const execRes = await executeSingleStep(plan);
        state.history.push({
          step: stepNum,
          action: act,
          detail: plan.reason || plan.text || plan.url || plan.app_name || '',
          outcome: execRes.outcome
        });

        const stepFailed = /falha|inválid|não consegui|erro|bloquead/i.test(String(execRes.outcome || ''));
        failStreak = stepFailed ? failStreak + 1 : 0;
        if (failStreak >= FAIL_LIMIT) {
          const stuckRes = {
            ok: false,
            status: 'AGENTE_TRAVADO',
            stepsExecuted: state.history.length,
            history: state.history,
            error: `Pausei "${cleanGoal}" após ${FAIL_LIMIT} passos seguidos sem sucesso. Último motivo: ${execRes.outcome}`
          };
          state.lastResult = stuckRes;
          return stuckRes;
        }

        if (execRes.pauseForConfirmation) {
          const confirmRes = {
            ok: true,
            needsConfirmation: true,
            status: 'AGUARDANDO_CONFIRMACAO',
            stepsExecuted: state.history.length,
            history: state.history,
            message: `Pausei por segurança: ${execRes.outcome}. Posso continuar?`
          };
          state.lastResult = confirmRes;
          return confirmRes;
        }
      }

      const maxRes = {
        ok: true,
        status: 'LIMITE_PASSOS',
        stepsExecuted: state.history.length,
        history: state.history,
        message: `Executei ${state.history.length} passos para "${cleanGoal}". Último passo: ${state.history[state.history.length - 1]?.outcome || 'concluído'}.`
      };
      state.lastResult = maxRes;
      if (pushProactiveEvent) {
        pushProactiveEvent('agent_done', maxRes.message);
      }
      return maxRes;
    } catch (err) {
      const errRes = {
        ok: false,
        stepsExecuted: state.history.length,
        history: state.history,
        error: explainErrorPtBr(err, 'agente autônomo')
      };
      state.lastResult = errRes;
      return errRes;
    } finally {
      state.running = false;
      state.cancelRequested = false;
    }
  }

  function cancel() {
    if (!state.running) {
      return { ok: true, running: false, message: 'Nenhuma tarefa autônoma em andamento agora.' };
    }
    state.cancelRequested = true;
    return { ok: true, canceling: true, message: `Cancelando a tarefa autônoma "${state.goal}"...` };
  }

  function getStatus() {
    return {
      ok: true,
      running: state.running,
      goal: state.goal,
      currentStep: state.currentStep,
      maxSteps: state.maxSteps,
      history: state.history.slice(-8),
      lastResult: state.lastResult,
      message: state.running
        ? `Executando "${state.goal}" (passo ${state.currentStep}/${state.maxSteps}).`
        : state.lastResult?.message || 'Agente multi-passo ocioso e pronto.'
    };
  }

  return {
    runGoal,
    cancel,
    getStatus
  };
}

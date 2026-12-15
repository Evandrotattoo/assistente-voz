import { AuraOrb3D } from '/orb3d.js?v=13';

const isDesktopOverlay = Boolean(window.auraDesktop?.isElectron) || new URLSearchParams(window.location.search).get('desktop') === '1';
if (isDesktopOverlay) {
  document.documentElement.classList.add('desktop-overlay');
  document.body.classList.add('desktop-overlay');
}

const WS_ENDPOINT_V1BETA =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const WS_ENDPOINT_V1ALPHA =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContent';

const PRIMARY_LIVE_MODEL = 'gemini-3.1-flash-live-preview';
const FALLBACK_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';
const LIVE_MODEL_LADDER = [PRIMARY_LIVE_MODEL, FALLBACK_MODEL];
const TURN_STALL_LIMIT_MS = 11000;

// Tattoo Hybrid Mode (Default): ultra-clean 3-tool voice surface.
// Gemini Live only hears, speaks naturally, and delegates real reasoning/actions
// to the Smart Brain (Gemini REST + Google Search + Windows-MCP + Chrome CDP).
const HYBRID_VOICE_TOOLS = [
  {
    name: 'executar_tarefa',
    description:
      'Envia qualquer pedido ao Cérebro Autônomo do Tattoo para executar no Windows 11: controlar abas do navegador (pular pra aba específica pelo nome/número, listar abas, fechar aba específica, abrir nova aba, reabrir aba fechada, voltar/avançar), controlar o MOUSE de verdade na tela (clicar em botões/links/vídeos/ícones que você está vendo, duplo clique, botão direito, arrastar e soltar, rolar páginas), digitar texto, pesquisar no Google em tempo real, abrir/gerenciar pastas e arquivos (Downloads, Documentos, Imagens, Desktop, PDFs), abrir/fechar apps, usar WhatsApp Web no Google Chrome, tocar YouTube, gerenciar tarefas/notas/lembretes/memória/rotinas/OBS/briefing diário ou ler/traduzir tela. Passe o pedido completo em português natural.',
    parameters: {
      type: 'OBJECT',
      properties: {
        pedido: {
          type: 'STRING',
          description: 'Pedido completo do usuário em português claro (ex: "pular para a aba do YouTube", "fechar a aba do Gmail", "clicar no botão Inscrever-se na tela", "abrir a pasta Downloads", "pesquisar cotação do dólar hoje").'
        },
        contexto_visual: {
          type: 'STRING',
          description: 'Opcional: breve detalhe do que você está vendo na tela se o compartilhamento de tela estiver ligado.'
        }
      },
      required: ['pedido']
    }
  },
  {
    name: 'controle_rapido',
    description:
      'Executa controles instantâneos sem esperar IA: abas e rolagem no navegador (next_tab, prev_tab, close_tab, new_tab, reopen_tab, browser_back, browser_forward, browser_refresh, scroll_down, scroll_up), mídia/volume/atalhos do PC (volume_up, volume_down, volume_set, mute, play_pause, next_track, prev_track, shortcut, get_time, who_is_speaking para saber exatamente quem está falando pela biometria vocal, lock_screen, cancel_task, undo_last para desfazer a última ação no disco, free_ram para liberar RAM descarregando motores locais ociosos, list_printers para listar impressoras), Modo Leitura por Voz (read_screen, read_tab, read_antigravity, read_clipboard, translate_screen) ou controles do próprio app Tattoo (ag_focus_on para ativar Modo Foco Antigravity, ag_focus_off para desativar Modo Foco Antigravity, start_vision para ligar os olhos/ver monitor em tempo real, stop_vision para fechar os olhos/parar de ver a tela, start_screen_translator para ler e traduzir legendas/textos em outros idiomas na tela continuamente por voz, stop_screen_translator para parar a tradução de legendas na tela, open_menu, open_chat, open_tasks, open_autonomy, open_settings, close_drawer, hide_orb, show_orb, voice_volume, mute_mic, unmute_mic, start_game_audio, stop_game_audio, start_music_lyrics, stop_music_lyrics, diagnose, restart_app, quit_app).',
    parameters: {
      type: 'OBJECT',
      properties: {
        acao: {
          type: 'STRING',
          description: 'Ação rápida exata (ex: read_screen, read_tab, read_antigravity, read_clipboard, translate_screen, shortcut, who_is_speaking, ag_focus_on, ag_focus_off, start_screen_translator, stop_screen_translator, undo_last, free_ram, list_printers, next_tab, prev_tab, close_tab, new_tab, reopen_tab, browser_back, browser_forward, browser_refresh, scroll_down, scroll_up, start_vision, stop_vision, volume_up, volume_down, volume_set, play_pause, next_track, get_time, cancel_task, open_menu, close_drawer, hide_orb, show_orb, voice_volume, start_game_audio, stop_game_audio, start_music_lyrics, stop_music_lyrics, diagnose, restart_app, quit_app).'
        },
        valor: {
          type: 'NUMBER',
          description: 'Valor numérico opcional (ex: porcentagem de volume 0-100, voice_volume 0-150 ou linhas de rolagem).'
        },
        key: {
          type: 'STRING',
          description: 'Opcional para acao="shortcut": tecla ou atalho (ex: ctrl+p, enter, esc).'
        },
        target_app: {
          type: 'STRING',
          description: 'Opcional para acao="shortcut": aplicativo alvo (ex: Bloco de Notas).'
        }
      },
      required: ['acao']
    }
  },
  {
    name: 'ask_antigravity',
    description:
      'Comunicação direta com o aplicativo Antigravity (programação/projetos): mode="app" (padrão) foca o Antigravity e envia a mensagem na conversa visível (use new_conversation=true se pedir nova conversa e refine=true para refinar o prompt tecnicamente); mode="approve" aprova/clica Allow/Proceed no Antigravity; mode="reject" recusa/cancela no Antigravity; mode="status" checa o que o Antigravity está fazendo; mode="background" roda em segundo plano.',
    parameters: {
      type: 'OBJECT',
      properties: {
        instruction: { type: 'STRING', description: 'Mensagem ou tarefa completa para enviar ao Antigravity.' },
        mode: { type: 'STRING', description: 'app (padrão), approve, reject, status ou background.' },
        new_conversation: { type: 'BOOLEAN', description: 'Se true, abre nova conversa no Antigravity.' },
        refine: { type: 'BOOLEAN', description: 'Se true, refina a fala em um prompt técnico estruturado antes de enviar ao Antigravity.' }
      }
    }
  },
  {
    name: 'save_memory',
    description:
      'Salva silenciosamente um fato duradouro sobre o usuário na memória de longo prazo (sem anunciar em voz alta). Categorias: identity, preferences, projects, relationships, wishes, notes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        category: {
          type: 'STRING',
          description: 'identity, preferences, projects, relationships, wishes ou notes'
        },
        key: {
          type: 'STRING',
          description: 'Chave curta em snake_case (ex: city, coffee, pyetro_game, current_project)'
        },
        value: {
          type: 'STRING',
          description: 'Valor conciso do fato lembrado.'
        }
      },
      required: ['category', 'key', 'value']
    }
  },
  {
    name: 'recall_memory',
    description:
      'Consulta a memória de longo prazo por palavra-chave (use sempre antes de dizer que não sabe algo listado em [ALSO REMEMBERED]).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Palavra-chave ou assunto a buscar na memória (vazio lista tudo).'
        }
      },
      required: ['query']
    }
  }
];

const TOOL_DECLARATIONS = [
  {
    name: 'app_control',
    description: 'Abre, fecha ou lista aplicativos do Windows (Bloco de Notas, Antigravity, Vivaldi, OBS, jogos, etc.).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'open, close, list_open ou list_installed' },
        app_name: { type: 'STRING', description: 'Nome do aplicativo (ex: Bloco de Notas, Antigravity, Vivaldi).' }
      },
      required: ['action']
    }
  },
  {
    name: 'window_control',
    description: 'Controla janelas abertas: minimize (minimiza UMA janela específica), maximize, focus, restore, snap_left, snap_right ou minimize_all (só quando pedido minimizar tudo).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'minimize, maximize, focus, restore, snap_left, snap_right ou minimize_all' },
        app_name: { type: 'STRING', description: 'Nome da janela/app (ex: Bloco de Notas, Vivaldi, Antigravity).' }
      },
      required: ['action']
    }
  },
  {
    name: 'keyboard_and_mouse',
    description: 'Digita texto com acentos no PC (type_text), pesquisa digitando no navegador (type_and_search), aperta teclas/atalhos (enter, paste, copy, save, undo, backspace, escape, refresh, new_tab, close_tab, switch_window) ou usa o mouse (click, double_click, right_click, click_element, scroll_down, scroll_up, move).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'Ação de teclado ou mouse.' },
        text: { type: 'STRING', description: 'Texto exato para digitar ou pesquisar.' },
        target_app: { type: 'STRING', description: 'App onde digitar (ex: Bloco de Notas, Vivaldi, WhatsApp).' },
        target_element: { type: 'STRING', description: 'Descrição de botão/campo na tela para clicar por visão.' },
        press_enter: { type: 'BOOLEAN' },
        open_new_tab: { type: 'BOOLEAN' },
        amount: { type: 'NUMBER' }
      },
      required: ['action']
    }
  },
  {
    name: 'files_and_folders',
    description: 'Cria e abre .txt no Bloco de Notas (create_text_file), lê .txt (read_text_file), lê e resume PDFs/documentos/imagens recentes em Downloads/Desktop/Documentos (read_document) e gerencia pastas do Windows (open, close, list, create_folder, move, organize, rename, search).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'create_text_file, read_text_file, read_document, open, close, list, create_folder, move, organize, rename ou search' },
        folder: { type: 'STRING' },
        filename: { type: 'STRING' },
        content: { type: 'STRING' },
        destination: { type: 'STRING' },
        new_name: { type: 'STRING' },
        query: { type: 'STRING' },
        focus: { type: 'STRING', description: 'Foco específico para resumir documento/PDF.' }
      },
      required: ['action']
    }
  },
  {
    name: 'web_and_media',
    description: 'Abre sites (open_url), toca YouTube (play_youtube), pesquisa na web (web_search, site_search), controla mídia/volume do PC (media) ou abre Google Agenda/Gmail/Drive/Docs (google_workspace). NÃO use para WhatsApp — use sempre a ferramenta whatsapp.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'open_url, play_youtube, web_search, site_search, media ou google_workspace' },
        query: { type: 'STRING' },
        url: { type: 'STRING' },
        site: { type: 'STRING' },
        media_action: { type: 'STRING', description: 'play_pause, next, previous, volume_up, volume_down, mute, seek_forward ou seek_backward' },
        service: { type: 'STRING', description: 'calendar, gmail, drive, docs, sheets ou meet' }
      },
      required: ['action']
    }
  },
  {
    name: 'tasks_and_notes',
    description: 'Gerencia tarefas e notas salvas do usuário (add_task, list_tasks, complete_task, delete_task, save_note, list_notes).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' },
        title: { type: 'STRING' },
        content: { type: 'STRING' },
        query: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'memory_and_history',
    description: 'Salva/esquece/lista memórias de longo prazo (remember, forget, list) ou busca conversas anteriores (search_history).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' },
        fact: { type: 'STRING' },
        query: { type: 'STRING' },
        date_hint: { type: 'STRING', description: 'hoje, ontem ou anteontem' }
      },
      required: ['action']
    }
  },
  {
    name: 'reminders',
    description: 'Cria, lista ou cancela alarmes, timers e lembretes falados (set, list, cancel).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' },
        message: { type: 'STRING' },
        minutes: { type: 'NUMBER' },
        seconds: { type: 'NUMBER' },
        at_time: { type: 'STRING', description: 'Horário HH:MM' },
        query: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'routines',
    description: 'Executa, lista, cria ou apaga rotinas/modos como Modo Trabalho, Modo Jogo pro Pyetro, Modo Boa Noite (run, list, save, delete) ou faz o briefing diário completo "Bom dia, Tattoo" (daily_briefing).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'run, list, save, delete ou daily_briefing' },
        name: { type: 'STRING' },
        description: { type: 'STRING' },
        actions_json: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'pc_system',
    description: 'Checa saúde CPU/RAM/disco (health), faz briefing diário com clima/tarefas/lembretes/WhatsApp/PC (daily_briefing), desliga/reinicia/suspende/bloqueia PC (shutdown, restart, sleep, lock, cancel_power — peça confirmação com confirmed=true para desligar/reiniciar/lixeira), esvazia lixeira (empty_recycle_bin), print da tela (screenshot), hora atual (datetime) ou clipboard (read_clipboard, copy_clipboard).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' },
        text: { type: 'STRING' },
        delay_seconds: { type: 'NUMBER' },
        confirmed: { type: 'BOOLEAN' }
      },
      required: ['action']
    }
  },
  {
    name: 'translate_and_vision',
    description: 'Lê e traduz texto escrito na tela de jogos pro Pyetro (translate_screen), extrai e copia boleto/chave Pix/código 2FA/link visível na tela (extract_code), liga/desliga tradutor simultâneo de áudio por voz (start_game_audio, stop_game_audio) ou legenda sincronizada de música (start_music_lyrics, stop_music_lyrics, now_playing).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'translate_screen, extract_code, start_game_audio, stop_game_audio, start_music_lyrics, stop_music_lyrics ou now_playing' },
        focus: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'obs_control',
    description: 'Controla gravação/streaming no OBS Studio (start_recording, stop_recording, toggle_recording, pause_recording, open_obs, status).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'ask_antigravity',
    description:
      'Comunicação direta com o aplicativo Antigravity: mode="app" (padrão) abre/foca a janela do Antigravity na tela e envia a tarefa direto na conversa visível (use new_conversation=true se pedir nova aba); mode="status" verifica em tempo real o que o Antigravity está fazendo agora; mode="background" roda em segundo plano sem abrir janela.',
    parameters: {
      type: 'OBJECT',
      properties: {
        instruction: { type: 'STRING', description: 'Tarefa ou mensagem completa para enviar ao Antigravity.' },
        mode: { type: 'STRING', description: 'app (padrão), status ou background.' },
        new_conversation: { type: 'BOOLEAN', description: 'Se true, abre uma nova conversa no Antigravity antes de enviar.' }
      }
    }
  },
  {
    name: 'whatsapp',
    description:
      'Assistente completo de WhatsApp (Vivaldi/Chrome ou integrado): open/open_browser (abre/foca WhatsApp Web), open_chat (abre conversa), send_text (envia texto), play_audio (toca áudio recebido), summarize_audio (escuta e resume áudio recebido), send_audio (grava o microfone do usuário após o bip-bip e envia nota de voz — NUNCA diga que não tem acesso ao microfone, apenas chame send_audio!), read_unread, read_chat, list_chats, open_qr ou status. NUNCA use web_search para abrir WhatsApp.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'open, open_browser, open_chat, send_text, play_audio, summarize_audio, send_audio, read_unread, read_chat, list_chats, open_qr ou status.'
        },
        contact: { type: 'STRING', description: 'Nome do contato no WhatsApp (ex: Mãe, João, Amor).' },
        phone: { type: 'STRING', description: 'Número de telefone opcional com DDD.' },
        message: { type: 'STRING', description: 'Texto exato da mensagem (para send_text).' },
        duration_seconds: { type: 'NUMBER', description: 'Segundos de gravação de voz para send_audio (padrão 7, máximo 35) ou captura máxima para summarize_audio (padrão 14).' },
        count: { type: 'NUMBER', description: 'Quantidade de mensagens recentes para ler em read_chat (padrão 6).' },
        browser: { type: 'BOOLEAN', description: 'Se true, força a ação no WhatsApp Web aberto no navegador (Vivaldi/Chrome).' },
        confirmed: { type: 'BOOLEAN', description: 'Se true, confirma envio quando o modo de confirmação antes de enviar estiver ativado.' }
      },
      required: ['action']
    }
  },
  {
    name: 'autonomy_rules',
    description:
      'Motor de Autonomia 3.0: gerencia agendamentos recorrentes por horário (add_schedule, list_schedules, toggle_schedule, delete_schedule), Modo Foco/Pomodoro (start_focus, stop_focus, focus_status), contatos VIP do WhatsApp (add_vip, remove_vip, list_vip), hábitos aprendidos (list_habits) e guardião de processos pesados do PC (check_heavy_apps).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'add_schedule, list_schedules, toggle_schedule, delete_schedule, start_focus, stop_focus, focus_status, add_vip, remove_vip, list_vip, list_habits ou check_heavy_apps.'
        },
        name: { type: 'STRING' },
        time: { type: 'STRING', description: 'Horário HH:MM para agendamento (ex: 08:30).' },
        days: { type: 'STRING', description: 'daily, weekdays, weekends ou dias da semana (ex: seg,qua,sex).' },
        action_type: { type: 'STRING', description: 'briefing, routine, organize_downloads ou speak.' },
        target: { type: 'STRING', description: 'Nome da rotina, pasta ou mensagem do aviso.' },
        minutes: { type: 'NUMBER', description: 'Duração em minutos do Modo Foco (padrão 45).' },
        auto_reply: { type: 'STRING', description: 'Resposta automática opcional do WhatsApp durante o Modo Foco.' },
        contact: { type: 'STRING', description: 'Nome do contato VIP.' },
        id: { type: 'STRING' },
        enabled: { type: 'BOOLEAN' }
      },
      required: ['action']
    }
  },
  {
    name: 'autonomous_task',
    description:
      'Agente Multi-Passo Autônomo na tela e controle direto de navegador via CDP (Vivaldi/Chrome): executa objetivos complexos em loop Planeja->Age->Verifica com trava de segurança (run_goal), cancela tarefa (cancel), consulta progresso (status), verifica/ativa modo CDP no navegador (browser_cdp_status, enable_vivaldi_cdp), lista abas (list_browser_tabs) ou lê o texto de uma aba direto pelo DOM (read_browser_tab).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          description: 'run_goal, cancel, status, browser_cdp_status, enable_vivaldi_cdp, list_browser_tabs ou read_browser_tab.'
        },
        goal: { type: 'STRING', description: 'Objetivo completo da tarefa multi-passo para executar na tela.' },
        max_steps: { type: 'NUMBER', description: 'Máximo de passos (padrão 7, máximo 10).' },
        query: { type: 'STRING', description: 'Trecho do título/URL da aba para read_browser_tab.' },
        restart: { type: 'BOOLEAN', description: 'Se true em enable_vivaldi_cdp, reinicia o navegador com a porta CDP 9222.' },
        url: { type: 'STRING' }
      },
      required: ['action']
    }
  },
  {
    name: 'tattoo_self',
    description: 'Auto-diagnóstico e autocontrole do próprio Tattoo: diagnose, open_menu, open_chat, open_tasks, open_autonomy, open_settings, close_drawer, hide_orb, show_orb, mute_mic, unmute_mic, set_volume, restart_app ou quit_app.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING' },
        percent: { type: 'NUMBER', description: 'Volume da voz (0 a 150) para set_volume.' }
      },
      required: ['action']
    }
  }
];

const TOOL_LABELS = {
  executar_tarefa: 'Cérebro Autônomo',
  controle_rapido: 'Controle Rápido',
  app_control: 'Aplicativo do Windows',
  window_control: 'Janela do Windows',
  keyboard_and_mouse: 'Teclado / Mouse',
  files_and_folders: 'Arquivos e Pastas',
  web_and_media: 'Web, Mídia & Comunicação',
  tasks_and_notes: 'Tarefas e Notas',
  memory_and_history: 'Memória e Histórico',
  reminders: 'Alarmes e Lembretes',
  routines: 'Rotinas e Modos',
  pc_system: 'Sistema do PC',
  translate_and_vision: 'Tradução e Visão',
  obs_control: 'OBS Studio',
  ask_antigravity: 'Antigravity respondeu',
  whatsapp: 'WhatsApp',
  autonomy_rules: 'Autonomia 3.0',
  autonomous_task: 'Agente Multi-Passo / CDP',
  tattoo_self: 'Autocontrole do Tattoo'
};

// DOM Elements
const assistantTitle = document.getElementById('assistantTitle');
const modelSubtitle = document.getElementById('modelSubtitle');
const brandDot = document.getElementById('brandDot');
const antigravityPill = document.getElementById('antigravityPill');
const statusPill = document.getElementById('statusPill');
const setupBanner = document.getElementById('setupBanner');
const bannerConfigBtn = document.getElementById('bannerConfigBtn');
const errorBanner = document.getElementById('errorBanner');
const errorBannerText = document.getElementById('errorBannerText');
const fallbackModelBtn = document.getElementById('fallbackModelBtn');
const dismissErrorBtn = document.getElementById('dismissErrorBtn');

const orbStage = document.getElementById('orbStage');
const orbWrapper = document.getElementById('orbWrapper');
const orbCanvas = document.getElementById('orbCanvas');
const orbHint = document.getElementById('orbHint');
const hintStatusText = document.getElementById('hintStatusText');
const interfaceDrawer = document.getElementById('interfaceDrawer');
const closeDrawerBtn = document.getElementById('closeDrawerBtn');
const quitAppBtn = document.getElementById('quitAppBtn');
const orb3d = new AuraOrb3D(orbCanvas);

if (window.auraDesktop?.isElectron && quitAppBtn) {
  quitAppBtn.classList.remove('hidden');
  quitAppBtn.addEventListener('click', () => window.auraDesktop.quit());
}

const toggleSessionBtn = document.getElementById('toggleSessionBtn');
const toggleSessionLabel = document.getElementById('toggleSessionLabel');
const reconnectVoiceBtn = document.getElementById('reconnectVoiceBtn');
const liveDiagStatus = document.getElementById('liveDiagStatus');
const liveDiagLog = document.getElementById('liveDiagLog');
const muteBtn = document.getElementById('muteBtn');
const muteBtnLabel = document.getElementById('muteBtnLabel');
const screenBtn = document.getElementById('screenBtn');
const screenBtnLabel = document.getElementById('screenBtnLabel');
const lyricsBtn = document.getElementById('lyricsBtn');
const audioTranslatorBtn = null;
const screenTranslatorBtn = document.getElementById('screenTranslatorBtn');
const readScreenBtn = document.getElementById('readScreenBtn');
const readAgBtn = document.getElementById('readAgBtn');
const agNarrateBtn = document.getElementById('agNarrateBtn');
const agFocusBtn = document.getElementById('agFocusBtn');
const orbAgFocusBadge = document.getElementById('orbAgFocusBadge');
const whatsappBtn = document.getElementById('whatsappBtn');
const waAutoReadBtn = document.getElementById('waAutoReadBtn');
const voiceVolumeSlider = document.getElementById('voiceVolumeSlider');
const voiceVolumeValue = document.getElementById('voiceVolumeValue');
const voiceMuteToggleBtn = document.getElementById('voiceMuteToggleBtn');
const listenModePills = document.getElementById('listenModePills');
const pttHoldBtn = document.getElementById('pttHoldBtn');
const noiseGateSlider = document.getElementById('noiseGateSlider');
const noiseGateValue = document.getElementById('noiseGateValue');
const workLinksBadge = document.getElementById('workLinksBadge');
const workLinksSummary = document.getElementById('workLinksSummary');
const workLivePill = document.getElementById('workLivePill');
const workLinksSvg = document.getElementById('workLinksSvg');
const workCoreOrb = document.getElementById('workCoreOrb');
const workOrbCanvas = document.getElementById('workOrbCanvas');
const workNodesLayer = document.getElementById('workNodesLayer');
const workCardTitle = document.getElementById('workCardTitle');
const workCardState = document.getElementById('workCardState');
const workCardProgressFill = document.getElementById('workCardProgressFill');
const workCardDetail = document.getElementById('workCardDetail');
const workExpandBtn = document.getElementById('workExpandBtn');
const workInputForm = document.getElementById('workInputForm');
const workTextInput = document.getElementById('workTextInput');
const workSendBtn = document.getElementById('workSendBtn');
const workMenuSwitches = document.getElementById('workMenuSwitches');
const workToolSwitches = document.getElementById('workToolSwitches');
const workDragHeader = document.getElementById('workDragHeader');
const micDeviceSelect = document.getElementById('micDeviceSelect');
const refreshMicsBtn = document.getElementById('refreshMicsBtn');
const micMeterFill = document.getElementById('micMeterFill');
const micMeterGate = document.getElementById('micMeterGate');
const micMeterStatus = document.getElementById('micMeterStatus');
const calibrateNoiseBtn = document.getElementById('calibrateNoiseBtn');
const activeSpeakerBadge = document.getElementById('activeSpeakerBadge');
const testVoiceIdBtn = document.getElementById('testVoiceIdBtn');
const enrollVoiceForm = document.getElementById('enrollVoiceForm');
const voiceProfileName = document.getElementById('voiceProfileName');
const voiceProfileRole = document.getElementById('voiceProfileRole');
const enrollVoiceBtn = document.getElementById('enrollVoiceBtn');
const voiceRejectUnknownToggle = document.getElementById('voiceRejectUnknownToggle');
const voiceIdStatusText = document.getElementById('voiceIdStatusText');
const voiceProfilesList = document.getElementById('voiceProfilesList');
const screenPreviewWrap = document.getElementById('screenPreviewWrap');
const screenVideo = document.getElementById('screenVideo');
const screenCanvas = document.getElementById('screenCanvas');
const visionDiffCanvas = document.getElementById('visionDiffCanvas');
const orbVisionBadge = document.getElementById('orbVisionBadge');
const visionStatusBadge = document.getElementById('visionStatusBadge');
const visionSnapBtn = document.getElementById('visionSnapBtn');
const screenBadgeText = document.getElementById('screenBadgeText');
const visionMonitorSelect = document.getElementById('visionMonitorSelect');
const refreshMonitorsBtn = document.getElementById('refreshMonitorsBtn');
const visionFpsSelect = document.getElementById('visionFpsSelect');
const autoLiveVisionToggle = document.getElementById('autoLiveVisionToggle');
const visionMetaStatus = document.getElementById('visionMetaStatus');

const textForm = document.getElementById('textForm');
const textInput = document.getElementById('textInput');
const transcriptEl = document.getElementById('transcript');
const resetAgBtn = document.getElementById('resetAgBtn');
const clearChatBtn = document.getElementById('clearChatBtn');

const taskCountBadge = document.getElementById('taskCountBadge');
const autonomyCountBadge = document.getElementById('autonomyCountBadge');
const addTaskForm = document.getElementById('addTaskForm');
const newTaskInput = document.getElementById('newTaskInput');
const taskListEl = document.getElementById('taskList');
const notesListEl = document.getElementById('notesList');
const routinesListEl = document.getElementById('routinesList');
const remindersListEl = document.getElementById('remindersList');
const memoriesListEl = document.getElementById('memoriesList');
const addReminderForm = document.getElementById('addReminderForm');
const newReminderText = document.getElementById('newReminderText');
const newReminderMins = document.getElementById('newReminderMins');
const addMemoryForm = document.getElementById('addMemoryForm');
const newMemoryInput = document.getElementById('newMemoryInput');
const focusMinutesInput = document.getElementById('focusMinutesInput');
const toggleFocusBtn = document.getElementById('toggleFocusBtn');
const focusStatusText = document.getElementById('focusStatusText');
const addVipForm = document.getElementById('addVipForm');
const newVipInput = document.getElementById('newVipInput');
const vipListEl = document.getElementById('vipList');
const addScheduleForm = document.getElementById('addScheduleForm');
const newSchedName = document.getElementById('newSchedName');
const newSchedTime = document.getElementById('newSchedTime');
const newSchedAction = document.getElementById('newSchedAction');
const schedulesListEl = document.getElementById('schedulesList');
const cdpStatusText = document.getElementById('cdpStatusText');
const enableCdpBtn = document.getElementById('enableCdpBtn');
const cancelAgentBtn = document.getElementById('cancelAgentBtn');

const openSettingsBtn = document.getElementById('openSettingsBtn');
const settingsModal = document.getElementById('settingsModal');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const cancelSettingsBtn = document.getElementById('cancelSettingsBtn');
const settingsForm = document.getElementById('settingsForm');
const apiKeyInput = document.getElementById('apiKeyInput');
const assistantNameInput = document.getElementById('assistantNameInput');
const voiceSelect = document.getElementById('voiceSelect');
const modelSelect = document.getElementById('modelSelect');
const agModelSelect = document.getElementById('agModelSelect');
const agWorkspaceInput = document.getElementById('agWorkspaceInput');
const startWithWindowsToggle = document.getElementById('startWithWindowsToggle');
const soundEffectsToggle = document.getElementById('soundEffectsToggle');
const agLiveNarrateToggle = document.getElementById('agLiveNarrateToggle');
const waConfirmBeforeSendToggle = document.getElementById('waConfirmBeforeSendToggle');
const proactiveMonitorToggle = document.getElementById('proactiveMonitorToggle');
const autoLiveVisionSettingsToggle = document.getElementById('autoLiveVisionSettingsToggle');
const googleSearchToggle = document.getElementById('googleSearchToggle');
const systemPromptInput = document.getElementById('systemPromptInput');

// App State
let config = null;
let autonomyContext = { memories: [], routines: [], activeReminders: [] };
let autonomyEngineState = { schedules: [], vipContacts: [], focusMode: { active: false }, habits: {}, cdp: { connected: false } };
let ws = null;
let sessionActive = false;
let sessionStarting = false;
let setupDone = false;
let isMuted = false;
let isHandlingToolCall = false;
let activeToolCalls = 0;
let disableProactivityFallback = false;
let disableCompressionFallback = false; // Enabled by default so Live Vision + Audio never bloat context; auto-disables on repeated 1011
let disableResumptionFallback = false; // Enabled on Gemini 3.1 Live (Mark-LVII engine); auto-disables on 2.5 or 1007/1011
let disableThinkingConfigFallback = false;
let disableMediaResFallback = false;
let activeLiveModel = '';
const liveModelCooldowns = new Map();
let recent1011Timestamps = [];
let sessionResumptionHandle = '';
let recentConversationTurns = [];
let liveDiagEntries = [];
let lastProactiveEventId = '';
let proactiveEventsInitialized = false;
let proactivePollInFlight = false;
let autoReconnectAttempts = 0;
let reconnectTimer = null;
let pendingGoAwayReconnect = false;
let goAwayForceTimer = null;
let toolResponseWatchdog = null;
let turnStallWatchdog = null;
let silentStallStreak = 0;
let lastWakeWordHeardTs = 0;
let echoTailUntil = 0;
let interruptedTurnDiscard = false;
let bargeInHits = 0;
let bargeInLastTs = 0;
let bargeInPreRoll = [];
let currentTurnAssistantChunks = [];
let lastAssistantLoggedText = '';
let agPollInFlight = false;
let waPollInFlight = false;
let waStatusInFlight = false;
let loadedSystemPrompt = '';

let micStream = null;
let micAudioCtx = null;
let micWorkletNode = null;

let playbackCtx = null;
let playbackAnalyser = null;
let playbackGain = null;
let playbackWorkletNode = null;
let playbackInitPromise = null;
let voiceVolume = 1.0;
let lastNonZeroVolume = 1.0;
let volumeSaveTimer = null;
let listenMode = 'wakeword'; // 'wakeword' | 'ptt' | 'always'
let noiseGate = 18; // 0..100
let nearFieldMic = false;
let systemAudioCancel = true;
let micSilentGain = null;
let lastRawMicRms = 0;
let selectedMicDeviceId = '';
let noiseGateSaveTimer = null;
let calibratingNoiseSamples = null;
let lastMeterPaintTs = 0;
let voiceIdState = { enabled: true, profiles: [], rejectUnknown: false, threshold: 0.54, installed: false };
let currentSpeaker = null;
let lastInjectedSpeakerKey = '';
let liveSpeakerPcmChunks = [];
let speakerIdInFlight = false;
let lastSpeakerIdTs = 0;

// Real-Time PC System Audio Loopback Monitor (Anti-YouTube / Speaker Bleed Cancellation)
let sysMonitorStream = null;
let sysMonitorCtx = null;
let sysMonitorAnalyser = null;
let sysMonitorGain = null;
let sysMonitorTimeBuf = null;
let sysAudioRmsNow = 0;
let sysRmsRing = [];
let micRmsRing = [];
let lastSysBleedLogTs = 0;

// Pre-Send Neural Biometric Gate (verifies speaker BEFORE sending audio to Gemini Live!)
let utteranceGateState = 'idle'; // 'idle' | 'verifying' | 'allowed' | 'blocked'
let utterancePendingFrames = []; // { pcm: Uint8Array, base64: string }
let utteranceVoiceFrames = 0; // Active voice frames only (excludes silent preRoll!)
let utteranceStartedAt = 0;
let lastSpeechChunkTs = 0;
let lastVerifiedOwnerTs = 0;
let lastSysPeakNow = 0;
let utteranceAudioSent = false;
let utteranceVerifySeq = 0;
// True 100% Offline Voice & Text Mode (faster-whisper STT + Ollama qwen2.5:7b + Pocket TTS)
let offlineVoiceMode = false;
let offlineManualPin = false;
let offlineBusy = false;
let offlineUtteranceChunks = [];
let offlineSpeechActive = false;
let offlineLastSpeechTs = 0;
let offlineOnlineProbeTimer = null;
let isRecordingVoiceSample = false;
let voiceSampleCaptureChunks = null;
let turnBlockedUnknownSpeaker = false;
let disableVadConfigFallback = false;
let disableNonBlockingFallback = false;
let silenceKeepAliveCounter = 0;
let currentTurnUserText = '';
let pttPressed = false;
let gateOpenUntil = 0;
let micPreRollChunks = [];
let silenceTailRemaining = 0;
// 40ms of silence at 16kHz Int16 (640 samples * 2 bytes = 1280 bytes)
const SILENCE_CHUNK_BASE64 = btoa(String.fromCharCode(...new Uint8Array(1280)));
let wakeAwakeUntil = 0;
let wakeSleepTimer = null;
let turnWakeDetected = false;
let allowDirectAssistantTurn = false;
let pendingWakeTranscript = '';
let pendingWakeAudioChunks = [];
let pendingWakeAssistantText = '';
let lastWakeInputTs = 0;
let isAssistantSpeaking = false;
let micLevel = 0;
let rafId = null;

let screenStream = null;
let screenInterval = null;
let autoLiveVision = false;
let visionIntervalMs = 3000;
let selectedVisionSourceId = '';
let visionSourceLabel = 'Monitor Principal';
let visionLastFrameB64 = '';
let visionLastFrameTs = 0;
let visionLastSendTs = 0;
let visionLastWsSendTs = 0;
let visionLastServerSyncTs = 0;
let visionFramesSent = 0;
let visionLiveFramesThisSession = 0;
let visionPrevLuma = null;
let visionSyncInFlight = false;
let lastOwnerIdentifiedTs = 0;
let consecutiveUnknownVoiceCount = 0;

// Dedicated Simultaneous PC Audio / Game Voice Translator (Stateless WAV Chunks -> Fast PT-BR Voice)
let translatorActive = false;
let translatorStream = null;
let translatorAudioCtx = null;
let translatorWorklet = null;
let translatorSilentGain = null;
let translatorKeepAliveAudio = null;
let translatorHoldUntil = 0;
let translatorPcmChunks = [];
let translatorHasVoiceInBuf = false;
let translatorQuietStreak = 0;
let translatorInFlight = false;
let translatorSpeakingTts = false;
let activeTranslatorUtterance = null;
let translatorTtsWatchdog = null;
let translatorErrorCount = 0;
let translatorRecentHistory = [];
let translatorDetectedAudio = false;
let screenTranslatorActive = false;
let screenTranslatorTimer = null;
let screenTranslatorInFlight = false;
let screenTranslatorHistory = [];
let readingAloudOneShot = false;

// Exclusive Active Tool Mode Coordinator ('idle' | 'screen_translator' | 'audio_translator')
let activeToolMode = 'idle';

let activeUserBubble = null;
let activeAssistantBubble = null;
let cancelledToolIds = new Set();
const inFlightToolAborts = new Map(); // callId -> { controller, isBrain }
let lastUiVersion = { css: 0, html: 0, js: 0 };
let agLiveNarrate = true;
let agFocusMode = false;
let waAutoRead = true;
let lastWaEventId = '';
let waEventsInitialized = false;
let lastAgEventId = '';
let agFeedInitialized = false;
let lastAgSpokenTs = 0;

async function syncUiVersion(applyChanges = false) {
  try {
    const res = await fetch('/api/ui-version');
    const ver = await res.json();
    if (!applyChanges) {
      lastUiVersion = ver;
      return;
    }

    if (ver.css && ver.css !== lastUiVersion.css) {
      const link = document.querySelector('link[rel="stylesheet"]');
      if (link) {
        link.href = `/styles.css?v=${ver.css}`;
      }
      appendTranscriptBubble('tool', `✦ Visual do ${config?.assistantName || 'Tattoo'} atualizado ao vivo!`);
    }

    if (
      (ver.html && ver.html !== lastUiVersion.html) ||
      (ver.js && ver.js !== lastUiVersion.js)
    ) {
      if (!isAssistantSpeaking && !isHandlingToolCall && !translatorActive) {
        appendTranscriptBubble('tool', '✦ Interface atualizada — recarregando...');
        setTimeout(() => window.location.reload(), 1200);
      }
    }

    lastUiVersion = ver;
  } catch {
    // ignore
  }
}

// Helpers
function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToInt16(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

async function setDrawerOpen(open) {
  const isOpen = Boolean(open);
  if (window.auraDesktop?.setExpanded) {
    await window.auraDesktop.setExpanded(isOpen);
  }
  document.body.classList.toggle('drawer-open', isOpen);
  interfaceDrawer.setAttribute('aria-hidden', String(!isOpen));
  setTimeout(() => orb3d.resize(), 120);
  setTimeout(() => orb3d.resize(), 360);
}

function toggleDrawer() {
  setDrawerOpen(!document.body.classList.contains('drawer-open'));
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// --- Modo Trabalho: Grafo Radial Extensível de Ferramentas (Estado Natural = Voz + Cérebro) ---
const WORK_MODE_TOOLS = [
  { id: 'voice', label: 'Voz / Audição', icon: '🎙️', natural: true, match: /voice|mic|audio|speech|who_is_speaking/i },
  { id: 'files', label: 'Arquivos & Notas', icon: '📁', match: /files_and_folders|create_text_file|read_text_file|bloco|notepad|pasta|arquivo|pdf|imprimir|print/i },
  { id: 'apps', label: 'Apps & Janelas', icon: '🪟', match: /app_control|window_control|open_windows_app|close_windows_app|list_open_apps/i },
  { id: 'keyboard', label: 'Teclado & Mouse', icon: '⌨️', match: /keyboard_and_mouse|windows_ui|shortcut|type_text|press_key|click|scroll/i },
  { id: 'web', label: 'Web & Abas', icon: '🌐', match: /google_search|browser_tabs|browser_cdp|web_and_media|youtube|pesquis|aba|navegador|site/i },
  { id: 'vision', label: 'Visão & Leitura', icon: '👁️', match: /look_at_screen|translate_and_vision|vision|read_screen|read_tab|leitura|traduz/i },
  { id: 'whatsapp', label: 'WhatsApp', icon: '💬', match: /whatsapp|zap/i },
  { id: 'memory', label: 'Memória & Tarefas', icon: '🧠', match: /memory_and_history|tasks_and_notes|reminders|lembrete|tarefa|memoria/i },
  { id: 'system', label: 'Sistema & PC', icon: '⚙️', match: /pc_system|autonomy_and_routines|autonomy_rules|free_ram|list_printers|health|ram|cpu/i },
  { id: 'antigravity', label: 'Antigravity', icon: '✦', match: /ask_antigravity|antigravity/i },
  { id: 'obsidian', label: 'Obsidian', icon: '📓', match: /mcp_obsidian|obsidian/i },
  { id: 'studio', label: '2T Draw / Studio', icon: '🎨', match: /mcp_2tdraw|mcp_2tstudio|mcp_media_pro|2tdraw|2tstudio|desenh/i }
];

let workResetTimer = null;
let workOrb3d = null;
const workDisabledTools = new Set(
  (() => {
    try {
      const raw = JSON.parse(localStorage.getItem('tattoo_work_disabled_tools') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  })()
);

function saveWorkDisabledTools() {
  try {
    localStorage.setItem('tattoo_work_disabled_tools', JSON.stringify(Array.from(workDisabledTools)));
  } catch {}
}

function renderWorkSidebarSwitches() {
  if (workMenuSwitches) {
    const menuModes = [
      { id: 'vision', label: 'Olhos em Tempo Real', icon: '👁️', active: Boolean(screenStream), onToggle: () => screenBtn?.click() },
      { id: 'screen_tr', label: 'Legendas Tela', icon: '🌐', active: Boolean(screenTranslatorActive), onToggle: () => screenTranslatorBtn?.click() },
      { id: 'ag_narr', label: 'Narrar Antigravity', icon: '📢', active: Boolean(agLiveNarrate), onToggle: () => agNarrateBtn?.click() },
      { id: 'ag_focus', label: 'Foco Antigravity', icon: '✦', active: Boolean(agFocusMode), onToggle: () => agFocusBtn?.click() },
      { id: 'wa_read', label: 'WhatsApp Auto-Ler', icon: '💬', active: Boolean(waAutoRead), onToggle: () => waAutoReadBtn?.click() },
      { id: 'lyrics', label: 'Letras de Música', icon: '🎵', active: Boolean(lyricsBtn?.classList.contains('active')), onToggle: () => lyricsBtn?.click() }
    ];
    workMenuSwitches.innerHTML = menuModes
      .map(
        (m) => `
      <div class="work-switch-row" data-work-menu="${m.id}" title="${escapeHtml(m.label)}">
        <div class="work-switch-meta"><span>${m.icon}</span><span>${escapeHtml(m.label)}</span></div>
        <span class="work-toggle-pill ${m.active ? 'on' : ''}"></span>
      </div>`
      )
      .join('');
    workMenuSwitches.querySelectorAll('[data-work-menu]').forEach((row) => {
      const id = row.getAttribute('data-work-menu');
      const item = menuModes.find((m) => m.id === id);
      if (item) {
        row.addEventListener('click', () => {
          item.onToggle();
          setTimeout(renderWorkSidebarSwitches, 180);
        });
      }
    });
  }

  if (workToolSwitches) {
    workToolSwitches.innerHTML = WORK_MODE_TOOLS.map((t) => {
      const isOn = t.natural || !workDisabledTools.has(t.id);
      return `
      <div class="work-switch-row" data-work-tool="${t.id}" title="${t.natural ? 'Estado natural sempre ativo' : `Ativar/desativar ${t.label}`}">
        <div class="work-switch-meta"><span>${t.icon}</span><span>${escapeHtml(t.label)}</span></div>
        <span class="work-toggle-pill ${isOn ? 'on' : ''}"></span>
      </div>`;
    }).join('');
    workToolSwitches.querySelectorAll('[data-work-tool]').forEach((row) => {
      const id = row.getAttribute('data-work-tool');
      if (id === 'voice') return;
      row.addEventListener('click', () => {
        if (workDisabledTools.has(id)) workDisabledTools.delete(id);
        else workDisabledTools.add(id);
        saveWorkDisabledTools();
        renderWorkSidebarSwitches();
        renderWorkModeGraph(['voice'], 'natural');
      });
    });
  }
}

function ensureWorkOrb3d() {
  if (!workOrb3d && workOrbCanvas) {
    workOrb3d = new AuraOrb3D(workOrbCanvas);
  }
  return workOrb3d;
}

function renderWorkModeGraph(activeIds = [], phase = 'natural') {
  if (!workNodesLayer || !workLinksSvg) return;
  const orb = ensureWorkOrb3d();
  if (orb) {
    orb.setState({
      mode: phase === 'active' ? 'thinking' : phase === 'returning' ? 'speaking' : 'idle',
      energy: phase === 'active' ? 0.65 : phase === 'returning' ? 0.5 : 0.12
    });
  }
  const total = WORK_MODE_TOOLS.length;
  const cx = 320;
  const cy = 190;
  const rx = 235;
  const ry = 142;
  const activeSet = new Set(activeIds);

  let svgHtml = '';
  let nodesHtml = '';
  let activeLinksCount = 0;

  WORK_MODE_TOOLS.forEach((tool, idx) => {
    const angle = -Math.PI / 2 + (idx / total) * Math.PI * 2;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    const pctX = ((x / 640) * 100).toFixed(2);
    const pctY = ((y / 380) * 100).toFixed(2);

    // Organic curved Bezier control point perpendicular to the radial line
    const midX = (cx + x) / 2;
    const midY = (cy + y) / 2;
    const curveSign = idx % 2 === 0 ? 1 : -1;
    const perpX = -(y - cy) * 0.16 * curveSign;
    const perpY = (x - cx) * 0.16 * curveSign;
    const qx = midX + perpX;
    const qy = midY + perpY;

    const isDisabled = !tool.natural && workDisabledTools.has(tool.id);
    const isHit = !isDisabled && activeSet.has(tool.id);
    const isNatural = Boolean(tool.natural) && phase === 'natural';
    const cls = isDisabled ? 'disabled' : isHit ? (phase === 'returning' ? 'returning' : 'active') : isNatural ? 'natural' : '';
    if (cls && cls !== 'disabled') activeLinksCount++;

    const pathId = `work-path-${tool.id}`;
    svgHtml += `<path id="${pathId}" d="M ${cx} ${cy} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}" class="work-link-line ${cls}" />`;

    if (cls === 'active' || cls === 'returning') {
      const dotColor = cls === 'returning' ? '#38bdf8' : '#34d399';
      const keyPts = cls === 'returning' ? '1;0' : '0;1';
      svgHtml += `<circle r="4.2" fill="${dotColor}" style="filter:drop-shadow(0 0 6px ${dotColor})"><animateMotion dur="0.9s" repeatCount="indefinite" keyPoints="${keyPts}" keyTimes="0;1" calcMode="linear"><mpath href="#${pathId}" /></animateMotion></circle>`;
    }

    nodesHtml += `
      <div class="work-node ${cls}" style="left:${pctX}%;top:${pctY}%" title="${escapeHtml(tool.label)}">
        <div class="work-node-circle">${tool.icon}</div>
        <span class="work-node-label">${escapeHtml(tool.label)}</span>
      </div>`;
  });

  workLinksSvg.innerHTML = svgHtml;
  workNodesLayer.innerHTML = nodesHtml;

  if (workLinksBadge) workLinksBadge.textContent = String(activeLinksCount);
  if (workLinksSummary) workLinksSummary.textContent = `${activeLinksCount} de ${total} links ativos`;
  if (workCoreOrb) workCoreOrb.classList.toggle('busy', phase === 'active' || phase === 'returning');
  if (workLivePill) {
    workLivePill.classList.toggle('busy', phase === 'active');
    workLivePill.textContent = phase === 'active' ? '● EXECUTANDO' : phase === 'returning' ? '● RETORNANDO' : '● NATURAL';
  }
}

function inferWorkNodesFromTool(toolName = '', args = {}, steps = []) {
  const haystack = [
    toolName,
    args?.acao || args?.action || '',
    args?.pedido || args?.instruction || args?.app_name || '',
    ...(Array.isArray(steps) ? steps.map((s) => `${s.tool || ''} ${s.action || ''}`) : [])
  ].join(' ');
  const matched = WORK_MODE_TOOLS.filter((t) => !t.natural && t.match.test(haystack)).map((t) => t.id);
  return matched.length > 0 ? matched : ['system'];
}

function workModeOnToolStart(toolName, args = {}) {
  if (workResetTimer) {
    clearTimeout(workResetTimer);
    workResetTimer = null;
  }
  const activeIds = inferWorkNodesFromTool(toolName, args, []);
  const label = String(args?.pedido || args?.instruction || args?.acao || args?.action || toolName).slice(0, 56);
  renderWorkModeGraph(activeIds, 'active');
  if (workCardTitle) workCardTitle.textContent = `Foco exclusivo: ${label}`;
  if (workCardState) {
    workCardState.textContent = 'EXECUTANDO';
    workCardState.classList.add('running');
  }
  if (workCardProgressFill) workCardProgressFill.style.width = '58%';
  if (workCardDetail) {
    const names = WORK_MODE_TOOLS.filter((t) => activeIds.includes(t.id)).map((t) => t.label).join(' + ');
    workCardDetail.textContent = `Comunicação direta com: ${names}. Demais ferramentas em repouso.`;
  }
}

function workModeOnToolEnd(toolName, result = {}) {
  const steps = Array.isArray(result?.steps) ? result.steps : [];
  const activeIds = inferWorkNodesFromTool(toolName, {}, steps);
  renderWorkModeGraph(activeIds, 'returning');
  if (workCardState) {
    workCardState.textContent = result?.ok === false ? 'FALHA' : 'CONCLUÍDO';
    workCardState.classList.remove('running');
  }
  if (workCardProgressFill) workCardProgressFill.style.width = '100%';
  if (workCardDetail) {
    workCardDetail.textContent = String(result?.spokenSummary || result?.message || result?.error || 'Resposta entregue. Voltando ao estado natural...').slice(0, 140);
  }
  if (workResetTimer) clearTimeout(workResetTimer);
  workResetTimer = setTimeout(() => {
    resetWorkModeNatural();
  }, 2200);
}

function resetWorkModeNatural() {
  if (workResetTimer) {
    clearTimeout(workResetTimer);
    workResetTimer = null;
  }
  renderWorkSidebarSwitches();
  renderWorkModeGraph(['voice'], 'natural');
  if (workCardTitle) workCardTitle.textContent = 'Estado natural — Audição e Cérebro';
  if (workCardState) {
    workCardState.textContent = 'AGUARDANDO';
    workCardState.classList.remove('running');
  }
  if (workCardProgressFill) workCardProgressFill.style.width = '0%';
  if (workCardDetail) {
    workCardDetail.textContent = 'Todas as ferramentas em repouso. Peça uma função para focar exclusivamente nela e retornar ao estado natural.';
  }
}

function setStatus(text, stateClass = '') {
  statusPill.textContent = text;
  statusPill.className = 'status-pill' + (stateClass ? ` ${stateClass}` : '');
  if (hintStatusText) {
    if (isDesktopOverlay) {
      hintStatusText.textContent = sessionActive
        ? `${text} · Botão direito: menu`
        : 'Clique: falar · Arraste: mover · Direito: menu';
    } else {
      hintStatusText.textContent = sessionActive
        ? `${text} · Clique direito para opções`
        : 'Clique esquerdo para falar · Clique direito para abrir opções';
    }
  }
}

function showError(message, showFallback = false) {
  errorBannerText.textContent = message;
  errorBanner.classList.remove('hidden');
  fallbackModelBtn.classList.toggle('hidden', !showFallback);
  setDrawerOpen(true);
}

function hideError() {
  errorBanner.classList.add('hidden');
}

// Config & State Loading
async function loadConfig() {
  const res = await fetch('/api/config');
  config = await res.json();
  applyConfigToUI();
}

async function loadAutonomyContext() {
  try {
    const res = await fetch('/api/autonomy/state');
    const data = await res.json();
    if (data.ok) {
      autonomyContext = data;
      renderAutonomyPanel();
    }
  } catch {}
}

let chimeAudioCtx = null;

function playUiChime(kind = 'action') {
  if (config && config.soundEffects === false) return;
  try {
    if (!chimeAudioCtx || chimeAudioCtx.state === 'closed') {
      chimeAudioCtx = new AudioContext();
    }
    if (chimeAudioCtx.state === 'suspended') {
      chimeAudioCtx.resume().catch(() => {});
    }
    const ctx = chimeAudioCtx;
    const patterns = {
      start: [440, 587.33],
      action: [659.25],
      mute: [392, 311.13],
      unmute: [392, 523.25],
      translator: [523.25, 659.25, 880]
    };
    const freqs = patterns[kind] || patterns.action;
    const vol = Math.min(0.14, Math.max(0.03, voiceVolume * 0.1));
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const t0 = ctx.currentTime + idx * 0.07;
      g.gain.setValueAtTime(0.0005, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.16);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.18);
    });
  } catch {}
}

function formatCountdown(iso) {
  const diffSec = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${String(mins % 60).padStart(2, '0')}m`;
}

async function triggerRoutineFromUi(name) {
  try {
    const res = await fetch('/api/autonomy/routine/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    const result = await res.json();
    if (result.ok) {
      playUiChime('action');
      appendTranscriptBubble('tool', `⚡ Rotina ativada: ${result.routine || name}`);
      if (Array.isArray(result.clientActions)) {
        for (const ca of result.clientActions) {
          if (ca.tool === 'audio_translator') {
            if (ca.args?.action === 'stop') stopAudioTranslator();
            else await startAudioTranslator();
          } else if (ca.tool === 'music_translation' && window.auraDesktop?.toggleLyrics) {
            await window.auraDesktop.toggleLyrics(ca.args?.action !== 'stop');
          } else if (ca.tool === 'set_voice_volume' && Number.isFinite(Number(ca.args?.percent))) {
            applyVoiceVolume(Number(ca.args.percent) / 100, true);
          }
        }
      }
      resetWorkModeNatural();
await loadTasksAndNotes();
    } else {
      appendTranscriptBubble('tool', `⚠ ${result.error || 'Falha ao rodar rotina.'}`);
    }
  } catch {}
}

function renderAutonomyPanel() {
  const routines = autonomyContext?.routines || [];
  const reminders = autonomyContext?.activeReminders || [];
  const memories = autonomyContext?.memories || [];

  if (autonomyCountBadge) {
    autonomyCountBadge.textContent = String(reminders.length + memories.length);
  }

  if (routinesListEl) {
    routinesListEl.innerHTML = '';
    if (routines.length === 0) {
      routinesListEl.innerHTML = '<div class="empty-state" style="padding:10px;">Nenhuma rotina salva ainda.</div>';
    } else {
      for (const rot of routines) {
        const card = document.createElement('div');
        card.className = 'autonomy-card';

        const info = document.createElement('div');
        info.className = 'autonomy-card-info';
        const title = document.createElement('div');
        title.className = 'autonomy-card-title';
        title.textContent = rot.name;
        const sub = document.createElement('div');
        sub.className = 'autonomy-card-sub';
        sub.textContent = rot.description || 'Rotina personalizada';
        info.append(title, sub);

        const acts = document.createElement('div');
        acts.className = 'autonomy-card-actions';
        const runBtn = document.createElement('button');
        runBtn.className = 'btn btn-primary btn-sm';
        runBtn.textContent = 'Ativar';
        runBtn.addEventListener('click', () => triggerRoutineFromUi(rot.name));

        const delBtn = document.createElement('button');
        delBtn.className = 'task-delete';
        delBtn.textContent = '✕';
        delBtn.title = 'Remover rotina';
        delBtn.addEventListener('click', async () => {
          await fetch(`/api/autonomy/routine/${encodeURIComponent(rot.id || rot.name)}`, { method: 'DELETE' });
          await loadAutonomyContext();
        });

        acts.append(runBtn, delBtn);
        card.append(info, acts);
        routinesListEl.appendChild(card);
      }
    }
  }

  if (remindersListEl) {
    remindersListEl.innerHTML = '';
    if (reminders.length === 0) {
      remindersListEl.innerHTML = '<div class="empty-state" style="padding:10px;">Nenhum alarme ativo. Peça por voz ou crie acima!</div>';
    } else {
      for (const rem of reminders) {
        const card = document.createElement('div');
        card.className = 'autonomy-card';

        const info = document.createElement('div');
        info.className = 'autonomy-card-info';
        const title = document.createElement('div');
        title.className = 'autonomy-card-title';
        const cd = document.createElement('span');
        cd.className = 'reminder-countdown';
        cd.dataset.triggerAt = rem.triggerAt;
        cd.textContent = formatCountdown(rem.triggerAt);
        title.append(cd, document.createTextNode(rem.message));
        const sub = document.createElement('div');
        sub.className = 'autonomy-card-sub';
        sub.textContent = `Toca às ${new Date(rem.triggerAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
        info.append(title, sub);

        const delBtn = document.createElement('button');
        delBtn.className = 'task-delete';
        delBtn.textContent = '✕';
        delBtn.title = 'Cancelar alarme';
        delBtn.addEventListener('click', async () => {
          await fetch(`/api/autonomy/reminder/${encodeURIComponent(rem.id)}`, { method: 'DELETE' });
          await loadAutonomyContext();
        });

        card.append(info, delBtn);
        remindersListEl.appendChild(card);
      }
    }
  }

  if (memoriesListEl) {
    memoriesListEl.innerHTML = '';
    if (memories.length === 0) {
      memoriesListEl.innerHTML = '<div class="empty-state" style="padding:10px;">Nenhuma memória salva ainda.</div>';
    } else {
      for (const mem of memories) {
        const card = document.createElement('div');
        card.className = 'autonomy-card';

        const info = document.createElement('div');
        info.className = 'autonomy-card-info';
        const title = document.createElement('div');
        title.className = 'autonomy-card-title';
        title.textContent = mem.fact;
        info.appendChild(title);

        const delBtn = document.createElement('button');
        delBtn.className = 'task-delete';
        delBtn.textContent = '✕';
        delBtn.title = 'Esquecer memória';
        delBtn.addEventListener('click', async () => {
          await fetch(`/api/autonomy/memory/${encodeURIComponent(mem.id)}`, { method: 'DELETE' });
          await loadAutonomyContext();
        });

        card.append(info, delBtn);
        memoriesListEl.appendChild(card);
      }
    }
  }
}

function tickReminderCountdowns() {
  if (!remindersListEl) return;
  remindersListEl.querySelectorAll('.reminder-countdown').forEach((el) => {
    if (el.dataset.triggerAt) {
      el.textContent = formatCountdown(el.dataset.triggerAt);
    }
  });
}

function persistHistoryMessage(role, text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length < 2) return;
  fetch('/api/history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, text: clean })
  }).catch(() => {});
}

async function loadConversationHistory() {
  try {
    const res = await fetch('/api/history?limit=24');
    const data = await res.json();
    if (!data.ok || !Array.isArray(data.items) || data.items.length === 0) return;
    for (const item of data.items) {
      if (item.role === 'user' || item.role === 'assistant') {
        appendTranscriptBubble(item.role, item.text);
      }
    }
  } catch {}
}

function playReminderChime() {
  try {
    const ctx = new AudioContext();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.13;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.min(0.35, voiceVolume * 0.25), t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1000);
  } catch {}
}

async function checkDueReminders() {
  try {
    const res = await fetch('/api/reminders/due');
    const data = await res.json();
    if (!data.ok || !Array.isArray(data.due) || data.due.length === 0) return;

    for (const r of data.due) {
      playReminderChime();
      appendTranscriptBubble('tool', `⏰ LEMBRETE: ${r.message}`);

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(`⏰ ${config?.assistantName || 'Tattoo'} — Lembrete`, { body: r.message });
        } catch {}
      }

      if (ws && ws.readyState === WebSocket.OPEN && setupDone) {
        grantDirectTurnPermission(0);
        ws.send(
          JSON.stringify({
            clientContent: {
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[ALARME DISPARADO AGORA] Avise imediatamente em voz alta ao usuário, num tom amigável e natural, que chegou a hora do lembrete: "${r.message}".`
                    }
                  ]
                }
              ],
              turnComplete: true
            }
          })
        );
      } else {
        speakTranslatedTextPtBr(`Opa, lembrete do Tattoo: ${r.message}`);
      }
    }
  } catch {
    // ignore transient poll error
  }
}

function applyConfigToUI() {
  const name = config.assistantName || 'Tattoo';
  assistantTitle.textContent = name;
  document.title = `${name} — Assistente de Voz IA`;
  modelSubtitle.textContent = `${config.model} · Voz ${config.voiceName}`;

  apiKeyInput.value = config.apiKey || '';
  assistantNameInput.value = name;
  voiceSelect.value = config.voiceName || 'Aoede';

  // Ensure current model exists in dropdown
  if (![...modelSelect.options].some((o) => o.value === config.model)) {
    const opt = document.createElement('option');
    opt.value = config.model;
    opt.textContent = config.model;
    modelSelect.appendChild(opt);
  }
  modelSelect.value = config.model;

  const agModel = config.antigravityModel || 'gemini-3.5-flash-lite';
  if (![...agModelSelect.options].some((o) => o.value === agModel)) {
    const opt = document.createElement('option');
    opt.value = agModel;
    opt.textContent = agModel;
    agModelSelect.appendChild(opt);
  }
  agModelSelect.value = agModel;
  agWorkspaceInput.value = config.antigravityWorkspace || '';

  const brainProvEl = document.getElementById('brainProviderSelect');
  const customModelEl = document.getElementById('customLlmModelInput');
  const customBaseEl = document.getElementById('customLlmBaseUrlInput');
  const customKeyEl = document.getElementById('customLlmApiKeyInput');
  const fbToggleEl = document.getElementById('fallbackLlmToggle');
  const fbProvEl = document.getElementById('fallbackLlmProviderSelect');
  if (brainProvEl) brainProvEl.value = config.brainProvider || 'gemini';
  if (customModelEl) customModelEl.value = config.customLlmModel || '';
  if (customBaseEl) customBaseEl.value = config.customLlmBaseUrl || '';
  if (customKeyEl) customKeyEl.value = config.customLlmApiKey || '';
  if (fbToggleEl) fbToggleEl.checked = Boolean(config.fallbackLlmEnabled);
  if (fbProvEl) fbProvEl.value = config.fallbackLlmProvider || 'ollama';

  if (startWithWindowsToggle) {
    startWithWindowsToggle.checked = config.startWithWindows !== false;
  }
  if (soundEffectsToggle) {
    soundEffectsToggle.checked = config.soundEffects !== false;
  }
  applyAgLiveNarrate(config.agLiveNarrate !== false, false);
  applyAgFocusMode(config.agFocusMode === true, false, false);
  applyWaAutoRead(config.waAutoRead !== false, false);
  if (waConfirmBeforeSendToggle) {
    waConfirmBeforeSendToggle.checked = config.waConfirmBeforeSend === true;
  }
  if (proactiveMonitorToggle) {
    proactiveMonitorToggle.checked = config.proactiveMonitor !== false;
  }
  autoLiveVision = config.autoLiveVision === true;
  visionIntervalMs = Math.max(800, Math.min(8000, Number(config.visionIntervalMs || 2000)));
  selectedVisionSourceId = typeof config.visionSourceId === 'string' ? config.visionSourceId : '';
  if (autoLiveVisionToggle) autoLiveVisionToggle.checked = autoLiveVision;
  if (autoLiveVisionSettingsToggle) autoLiveVisionSettingsToggle.checked = autoLiveVision;
  if (visionFpsSelect) {
    const valStr = String(visionIntervalMs);
    if ([...visionFpsSelect.options].some((o) => o.value === valStr)) {
      visionFpsSelect.value = valStr;
    }
  }
  if (window.auraDesktop?.setVisionSource && selectedVisionSourceId) {
    window.auraDesktop.setVisionSource(selectedVisionSourceId).catch(() => {});
  }
  populateMonitorSources().catch(() => {});
  if (typeof config.voiceVolume === 'number' && Number.isFinite(config.voiceVolume)) {
    applyVoiceVolume(config.voiceVolume, false);
  } else {
    applyVoiceVolume(1.0, false);
  }
  applyListenMode(config.listenMode || 'wakeword', false);
  applyNoiseGate(typeof config.noiseGate === 'number' ? config.noiseGate : 18, false);
  nearFieldMic = config.nearFieldMic === true;
  systemAudioCancel = config.systemAudioCancel !== false;
  const nfEl = document.getElementById('nearFieldMicToggle');
  const sacEl = document.getElementById('systemAudioCancelToggle');
  if (nfEl) nfEl.checked = nearFieldMic;
  if (sacEl) sacEl.checked = systemAudioCancel;
  const pttsVoice = document.getElementById('pocketTtsVoiceSelect');
  if (pttsVoice && config.pocketTtsVoice) pttsVoice.value = config.pocketTtsVoice;
  selectedMicDeviceId = typeof config.micDeviceId === 'string' ? config.micDeviceId : '';
  populateMicrophoneDevices().catch(() => {});
  googleSearchToggle.checked = config.enableGoogleSearch === true;
  loadedSystemPrompt = config.systemPrompt || '';
  systemPromptInput.value = loadedSystemPrompt;

  setupBanner.classList.toggle('hidden', Boolean(config.apiKey));
  if (!config.apiKey) {
    setDrawerOpen(true);
  }
}

function applyAgLiveNarrate(enabled, persist = false) {
  agLiveNarrate = Boolean(enabled);
  if (agNarrateBtn) {
    agNarrateBtn.classList.toggle('active', agLiveNarrate);
    agNarrateBtn.innerHTML = agLiveNarrate ? '<span>📢 Narrando Antigravity</span>' : '<span>🔇 Narrar Antigravity</span>';
  }
  if (agLiveNarrateToggle) {
    agLiveNarrateToggle.checked = agLiveNarrate;
  }
  if (persist) {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agLiveNarrate })
    }).catch(() => {});
  }
  if (agLiveNarrate) flushAntigravityNarrations();
}

function applyAgFocusMode(enabled, persist = false, reconnectIfLive = false, reconnectDelayMs = 0) {
  const nextVal = Boolean(enabled);
  const changed = nextVal !== agFocusMode;
  agFocusMode = nextVal;
  if (config) config.agFocusMode = agFocusMode;
  if (agFocusBtn) {
    agFocusBtn.classList.toggle('active', agFocusMode);
    agFocusBtn.innerHTML = agFocusMode ? '<span>✦ Foco Antigravity ON</span>' : '<span>✦ Foco Antigravity</span>';
  }
  if (orbAgFocusBadge) {
    orbAgFocusBadge.classList.toggle('hidden', !agFocusMode);
  }
  if (antigravityPill) {
    antigravityPill.classList.toggle('focus-mode', agFocusMode);
    if (agFocusMode && !antigravityPill.classList.contains('working')) {
      antigravityPill.textContent = '✦ Foco Antigravity';
    } else if (!agFocusMode && antigravityPill.textContent.includes('Foco Antigravity')) {
      antigravityPill.textContent = 'Antigravity conectado';
    }
  }
  if (persist) {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agFocusMode })
    }).catch(() => {});
  }
  if (changed && reconnectIfLive && sessionActive) {
    const doReconnect = () => {
      if (sessionActive) openLiveWebSocket();
    };
    if (reconnectDelayMs > 0) setTimeout(doReconnect, reconnectDelayMs);
    else doReconnect();
  }
}

function applyWaAutoRead(enabled, persist = false) {
  waAutoRead = Boolean(enabled);
  if (waAutoReadBtn) {
    waAutoReadBtn.classList.toggle('active', waAutoRead);
    waAutoReadBtn.innerHTML = waAutoRead ? '<span>🔔 Lendo WhatsApp</span>' : '<span>🔕 Ler WhatsApp</span>';
  }
  if (persist) {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ waAutoRead })
    }).catch(() => {});
  }
}

async function refreshWhatsAppStatus() {
  if (!whatsappBtn || waStatusInFlight) return;
  waStatusInFlight = true;
  try {
    const res = await fetch('/api/whatsapp/status');
    const st = await res.json();
    if (st.connected) {
      whatsappBtn.classList.add('active');
      whatsappBtn.innerHTML = '<span>💬 WhatsApp OK</span>';
    } else if (st.state === 'qr_required') {
      whatsappBtn.classList.remove('active');
      whatsappBtn.innerHTML = '<span>💬 Conectar QR</span>';
    } else {
      whatsappBtn.classList.remove('active');
      whatsappBtn.innerHTML = '<span>💬 WhatsApp</span>';
    }
  } catch {
    // ignore
  } finally {
    waStatusInFlight = false;
  }
}

function isUserMidUtterance() {
  return (
    performance.now() < gateOpenUntil + 1200 ||
    Date.now() - lastWakeInputTs < 2500 ||
    Boolean(activeUserBubble)
  );
}

function speakIncomingWhatsApp(ev) {
  if (!waAutoRead || !ev || translatorActive || isAssistantSpeaking || isHandlingToolCall || isUserMidUtterance()) return;
  if (!ws || ws.readyState !== WebSocket.OPEN || !setupDone) return;
  try {
    // Wake Tattoo for 22s so the user can immediately reply by voice ("Responde que já tô saindo")!
    grantDirectTurnPermission(22000);
    ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[NOVA MENSAGEM NO WHATSAPP] Leia imediatamente em voz alta de forma natural e curta quem mandou e o conteúdo, e pergunte se o usuário quer responder (não chame nenhuma ferramenta agora): Contato "${ev.contact}" (${ev.unreadCount} não lida${ev.unreadCount > 1 ? 's' : ''}) enviou: "${ev.preview || 'uma nova mensagem'}".`
                }
              ]
            }
          ],
          turnComplete: true
        }
      })
    );
  } catch {}
}

function emitDebug(event, detail = {}) {
  try {
    fetch('/api/debug/event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'client', event, detail }),
      keepalive: true
    }).catch(() => {});
  } catch {}
}

window.addEventListener('error', (e) => {
  emitDebug('client_error', { message: String(e?.message || 'error'), line: e?.lineno || 0 });
});
window.addEventListener('unhandledrejection', (e) => {
  emitDebug('client_unhandled_rejection', { message: String(e?.reason?.message || e?.reason || 'rejection').slice(0, 180) });
});

function logLiveDiagnostic(text) {
  const now = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  liveDiagEntries.unshift(`[${now}] ${text}`);
  if (liveDiagEntries.length > 10) liveDiagEntries.length = 10;
  if (liveDiagLog) {
    liveDiagLog.innerHTML = '';
    for (const item of liveDiagEntries) {
      const li = document.createElement('li');
      li.textContent = item;
      liveDiagLog.appendChild(li);
    }
  }
}

function updateLiveDiagStatus(label) {
  if (liveDiagStatus) {
    const resTag = sessionResumptionHandle ? ' · retomada ativa' : '';
    liveDiagStatus.textContent = `Sessão Live: ${label}${resTag}`;
  }
}

function rememberLiveTurn(role, text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  recentConversationTurns.push({ role, text: clean.slice(0, 220) });
  if (recentConversationTurns.length > 8) {
    recentConversationTurns.splice(0, recentConversationTurns.length - 8);
  }
}

function cycleListenModeShortcut() {
  const order = ['wakeword', 'ptt', 'always'];
  const labels = {
    wakeword: 'Chamar nome',
    ptt: 'Segurar p/ falar',
    always: 'Livre (sempre ouvindo)'
  };
  const next = order[(order.indexOf(listenMode) + 1) % order.length];
  applyListenMode(next, true);
  playUiChime('action');
  appendTranscriptBubble('tool', `🎙️ Modo de escuta alterado (Alt+M): ${labels[next]}`);
  logLiveDiagnostic(`Modo de escuta → ${labels[next]}`);
}

async function captureAndSummarizeWhatsAppAudio({ contact = '', phone = '', duration_seconds = 14 } = {}) {
  const maxSec = Math.max(5, Math.min(25, Math.round(Number(duration_seconds) || 14)));
  setStatus('🎧 Ouvindo áudio do WhatsApp...', 'connecting');
  appendTranscriptBubble('tool', `🎧 Tocando e capturando áudio do WhatsApp${contact ? ` (${contact})` : ''}...`);
  logLiveDiagnostic(`Resumindo áudio WhatsApp${contact ? ` (${contact})` : ''}`);

  let stream = null;
  let audioCtx = null;
  let worklet = null;
  let silentGain = null;
  try {
    // 1. Start PC loopback capture BEFORE clicking Play so we don't miss the first second!
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: 160, height: 90, frameRate: 1 },
      audio: true
    });
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      return { ok: false, error: 'Não foi possível capturar o áudio interno do PC para resumir o áudio do WhatsApp.' };
    }
    audioCtx = new AudioContext();
    await audioCtx.audioWorklet.addModule('/audio-processor.js');
    const source = audioCtx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
    worklet = new AudioWorkletNode(audioCtx, 'mic-pcm-processor');
    silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(worklet);
    worklet.connect(silentGain);
    silentGain.connect(audioCtx.destination);

    const chunks = [];
    let heardAudio = false;
    let quietAfterSpeech = 0;

    // 2. Click Play on the latest WhatsApp audio
    const playRes = await fetchJsonWithTimeout(
      '/api/tool',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'whatsapp', args: { action: 'play_audio', contact, phone } })
      },
      15000
    );
    if (!playRes?.ok) {
      return playRes || { ok: false, error: 'Não consegui clicar em Play no áudio do WhatsApp.' };
    }

    // 3. Record up to maxSec, stopping early after ~2.2s of silence once speech ended
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(maxTimer);
        resolve();
      };
      const maxTimer = setTimeout(finish, maxSec * 1000);
      worklet.port.onmessage = (ev) => {
        const { type, pcm, rms } = ev.data || {};
        if (type !== 'audio' || done) return;
        chunks.push(new Int16Array(pcm));
        if (rms >= 0.008) {
          heardAudio = true;
          quietAfterSpeech = 0;
        } else if (heardAudio) {
          quietAfterSpeech++;
          if (quietAfterSpeech >= 22) finish();
        }
      };
    });

    if (chunks.length === 0 || !heardAudio) {
      return { ok: false, error: 'Não detectei som do áudio do WhatsApp no PC (confira se o som do Windows não está mutado).' };
    }

    const wavB64 = encodeInt16ChunksToWavBase64(chunks, 16000);
    const sumRes = await fetchJsonWithTimeout(
      '/api/whatsapp/transcribe-audio',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: wavB64, contact })
      },
      22000
    );
    return sumRes;
  } catch (err) {
    return { ok: false, error: err?.message || 'Erro ao capturar e resumir o áudio do WhatsApp.' };
  } finally {
    if (worklet) { try { worklet.disconnect(); } catch {} }
    if (silentGain) { try { silentGain.disconnect(); } catch {} }
    if (audioCtx) { audioCtx.close().catch(() => {}); }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); }
  }
}

function showScreenHighlightRing({ xPercent = 50, yPercent = 50, label = 'Aqui!', durationMs = 4500 } = {}) {
  const host = document.createElement('div');
  host.style.cssText =
    `position:fixed;left:${xPercent}%;top:${yPercent}%;transform:translate(-50%,-50%);` +
    'z-index:2147483646;pointer-events:none;display:flex;flex-direction:column;align-items:center;gap:8px;';
  const ring = document.createElement('div');
  ring.style.cssText =
    'width:64px;height:64px;border-radius:50%;border:3px solid #38bdf8;' +
    'box-shadow:0 0 22px rgba(56,189,248,0.9), inset 0 0 14px rgba(168,85,247,0.7);' +
    'animation:pulse 0.9s ease-in-out infinite;';
  const badge = document.createElement('div');
  badge.textContent = `👆 ${label}`;
  badge.style.cssText =
    'background:rgba(15,23,42,0.92);color:#f8fafc;border:1px solid #38bdf8;' +
    'padding:5px 12px;border-radius:999px;font:600 13px/1.2 system-ui,sans-serif;' +
    'box-shadow:0 6px 20px rgba(0,0,0,0.45);white-space:nowrap;';
  host.appendChild(ring);
  host.appendChild(badge);
  document.body.appendChild(host);
  setTimeout(() => {
    host.style.transition = 'opacity 320ms ease';
    host.style.opacity = '0';
    setTimeout(() => host.remove(), 350);
  }, Math.max(1500, Math.min(12000, Number(durationMs) || 4500)));
}

async function pollProactiveEvents() {
  if (proactivePollInFlight || config?.proactiveMonitor === false) return;
  proactivePollInFlight = true;
  try {
    const url = lastProactiveEventId
      ? `/api/proactive/events?since=${encodeURIComponent(lastProactiveEventId)}`
      : '/api/proactive/events';
    const res = await fetch(url);
    const data = await res.json();
    if (!data.ok || !Array.isArray(data.events)) return;

    if (!proactiveEventsInitialized) {
      proactiveEventsInitialized = true;
      if (data.events.length > 0) {
        lastProactiveEventId = data.events[data.events.length - 1].id;
      }
      return;
    }
    if (data.events.length === 0) return;
    lastProactiveEventId = data.events[data.events.length - 1].id;

    const latest = data.events[data.events.length - 1];
    if (latest.kind === 'screen_highlight' && latest.payload) {
      showScreenHighlightRing(latest.payload);
      playUiChime('action');
      logLiveDiagnostic(`Apontador na tela: ${latest.payload.label || 'Aqui!'}`);
      return;
    }
    appendTranscriptBubble('tool', `✨ Proativo: ${latest.text}`);
    logLiveDiagnostic(`Proativo: ${latest.kind}`);
    if (!translatorActive && !isAssistantSpeaking && !isHandlingToolCall && !isUserMidUtterance()) {
      if (ws && ws.readyState === WebSocket.OPEN && setupDone) {
        playUiChime('action');
        grantDirectTurnPermission(20000);
        ws.send(
          JSON.stringify({
            clientContent: {
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[AVISO PROATIVO DO SISTEMA] Fale isso de forma natural e curta em português do Brasil (sem chamar ferramentas agora): ${latest.text}`
                    }
                  ]
                }
              ],
              turnComplete: true
            }
          })
        );
      }
    }
  } catch {
    // ignore transient poll errors
  } finally {
    proactivePollInFlight = false;
  }
}

async function pollWhatsAppEvents() {
  if (waPollInFlight) return;
  waPollInFlight = true;
  try {
    const url = lastWaEventId
      ? `/api/whatsapp/events?since=${encodeURIComponent(lastWaEventId)}`
      : '/api/whatsapp/events';
    const res = await fetch(url);
    const data = await res.json();
    if (!data.ok || !Array.isArray(data.events)) return;

    if (!waEventsInitialized) {
      waEventsInitialized = true;
      if (data.events.length > 0) {
        lastWaEventId = data.events[data.events.length - 1].id;
      }
      return;
    }

    if (data.events.length === 0) return;
    lastWaEventId = data.events[data.events.length - 1].id;

    let latest = null;
    for (const ev of data.events) {
      const heldTag = ev.triage && ev.triage.shouldSpeak === false ? ' (segurada pelo Modo Foco)' : '';
      const vipTag = ev.triage?.isVip ? ' ⭐VIP' : '';
      appendTranscriptBubble('tool', `💬 WhatsApp${vipTag} de ${ev.contact}: ${ev.preview || 'nova mensagem'}${heldTag}`);
      if (!ev.triage || ev.triage.shouldSpeak !== false) {
        latest = ev;
      }
    }
    if (latest) {
      playUiChime('action');
      speakIncomingWhatsApp(latest);
    }
  } catch {
    // ignore transient poll error
  } finally {
    waPollInFlight = false;
  }
}

// Fila de recados do Antigravity: em vez de descartar a narração quando o Tattoo
// está falando/ocupado num tool call, o recado espera a sessão Live ficar livre
// e é falado em ordem (com TTL para não anunciar coisa velha).
const AG_NARRATE_TTL_MS = 120000;
const AG_NARRATE_MAX_QUEUE = 6;
const agNarrateQueue = [];
let agNarrateFlushTimer = null;
let lastAgNarrateHoldLog = 0;

function agNarrateDebugState() {
  return {
    queue: agNarrateQueue.length,
    narrate: agLiveNarrate,
    translator: translatorActive,
    speaking: isAssistantSpeaking,
    tool: isHandlingToolCall,
    activeToolCalls,
    userBusy: agNarrateUserBusy(),
    userBubble: Boolean(activeUserBubble),
    ws: ws ? ws.readyState : -1,
    setupDone
  };
}

// Bloqueios "duros": falar agora quebraria a sessão (tool call, TTS tocando, etc).
// O usuário no meio de uma frase é um bloqueio "leve" e tem prazo máximo de espera.
function agNarrateHardBusy() {
  return (
    !agLiveNarrate ||
    translatorActive ||
    isAssistantSpeaking ||
    isHandlingToolCall ||
    !ws ||
    ws.readyState !== WebSocket.OPEN ||
    !setupDone
  );
}

function agNarrateUserBusy() {
  try {
    return isUserMidUtterance();
  } catch {
    return false;
  }
}

function agNarrateIsBusy() {
  return (
    !agLiveNarrate ||
    translatorActive ||
    isAssistantSpeaking ||
    isHandlingToolCall ||
    agNarrateUserBusy() ||
    !ws ||
    ws.readyState !== WebSocket.OPEN ||
    !setupDone
  );
}

function scheduleAgNarrateFlush(delayMs = 1200) {
  if (agNarrateFlushTimer || agNarrateQueue.length === 0) return;
  agNarrateFlushTimer = setTimeout(() => {
    agNarrateFlushTimer = null;
    flushAntigravityNarrations();
  }, delayMs);
}

function enqueueAntigravityNarration(text, eventType = 'update') {
  const clean = String(text || '').trim();
  if (!clean || !agLiveNarrate) return;
  // Evita duplicar o mesmo recado (o poller pode reenviar o mesmo evento).
  if (agNarrateQueue.some((item) => item.text === clean)) return;
  agNarrateQueue.push({ text: clean, type: eventType, enqueuedAt: Date.now() });
  while (agNarrateQueue.length > AG_NARRATE_MAX_QUEUE) agNarrateQueue.shift();
  logLiveDiagnostic(`📥 Recado do Antigravity na fila (${agNarrateQueue.length}): ${clean.slice(0, 80)}`);
  emitDebug('ag_narrate_enqueue', { type: eventType, text: clean.slice(0, 80), ...agNarrateDebugState() });
  scheduleAgNarrateFlush(800);
}

function sendAntigravityNarration(text, eventType = 'update') {
  // Nunca usar window.speechSynthesis aqui para não misturar uma segunda voz com a voz real do Tattoo.
  if (!ws || ws.readyState !== WebSocket.OPEN || !setupDone) return false;
  const label =
    eventType === 'permission'
      ? 'AUTORIZAÇÃO PENDENTE'
      : eventType === 'direct'
        ? 'RECADO DIRETO'
        : eventType === 'done'
          ? 'RESPOSTA NA TELA'
          : eventType === 'error'
            ? 'AVISO'
            : 'ATUALIZAÇÃO';
  const promptPrefix =
    eventType === 'permission'
      ? `[AUTORIZAÇÃO PENDENTE NO ANTIGRAVITY] Avise o usuário imediatamente de forma clara e natural que o Antigravity está aguardando autorização ou permissão dele na tela (e pergunte se ele quer aprovar, sem chamar ferramentas): `
      : eventType === 'direct'
        ? `[RECADO DIRETO DO ANTIGRAVITY] Fale isso diretamente para o usuário com a sua voz natural em português do Brasil (sem chamar ferramentas): `
        : eventType === 'done'
          ? `[RESPOSTA VISÍVEL DO ANTIGRAVITY] Leia de forma natural e direta para o usuário o que o Antigravity respondeu na tela (sem mencionar bastidores técnicos nem chamar ferramentas): `
          : `[AVISO ANTIGRAVITY - ${label}] Informe o usuário rapidamente em 1 frase curta e natural (não chame nenhuma ferramenta): `;
  try {
    grantDirectTurnPermission(0);
    ws.send(
      JSON.stringify({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `${promptPrefix}${text}`
                }
              ]
            }
          ],
          turnComplete: true
        }
      })
    );
    return true;
  } catch {
    return false;
  }
}

function flushAntigravityNarrations() {
  if (agNarrateQueue.length === 0) return;
  const now = Date.now();
  while (agNarrateQueue.length > 0 && now - agNarrateQueue[0].enqueuedAt > AG_NARRATE_TTL_MS) {
    logLiveDiagnostic(`🗑️ Recado do Antigravity expirado sem falar: ${agNarrateQueue[0].text.slice(0, 80)}`);
    emitDebug('ag_narrate_expired', { text: agNarrateQueue[0].text.slice(0, 80) });
    agNarrateQueue.shift();
  }
  if (agNarrateQueue.length === 0) return;
  const head = agNarrateQueue[0];
  const waitedMs = now - head.enqueuedAt;
  // Se o único impedimento é o usuário falando/ruído no mic, espera no máximo 8s
  // (não deixa um recado importante preso para sempre por causa de ruído ambiente).
  const softUserHold = agNarrateUserBusy() && waitedMs < 8000;
  if (agNarrateHardBusy() || softUserHold) {
    if (now - lastAgNarrateHoldLog > 15000) {
      lastAgNarrateHoldLog = now;
      emitDebug('ag_narrate_hold', { ...agNarrateDebugState(), waitedMs });
    }
    scheduleAgNarrateFlush(1200);
    return;
  }
  const next = agNarrateQueue.shift();
  const sent = sendAntigravityNarration(next.text, next.type);
  if (!sent) agNarrateQueue.unshift(next);
  else emitDebug('ag_narrate_sent', { type: next.type, text: next.text.slice(0, 80), queue: agNarrateQueue.length });
  scheduleAgNarrateFlush(sent ? 1600 : 1500);
}

function speakAntigravityUpdate(text, eventType = 'update') {
  if (!agLiveNarrate || !text) return;
  if (agNarrateIsBusy()) {
    // Não injeta clientContent no meio da fala/tool do Tattoo (quebraria o VAD do Gemini Live).
    enqueueAntigravityNarration(text, eventType);
    return;
  }
  if (!sendAntigravityNarration(text, eventType)) {
    enqueueAntigravityNarration(text, eventType);
  }
}

async function pollAntigravityLiveFeed() {
  if (agPollInFlight) return;
  agPollInFlight = true;
  try {
    const url = lastAgEventId
      ? `/api/antigravity/live-feed?since=${encodeURIComponent(lastAgEventId)}`
      : '/api/antigravity/live-feed';
    const res = await fetch(url);
    const feed = await res.json();
    if (!feed.ok) return;

    if (feed.running && feed.currentAction) {
      const shortAct = feed.currentAction.length > 34 ? feed.currentAction.slice(0, 34) + '…' : feed.currentAction;
      antigravityPill.textContent = `🤖 ${shortAct}`;
      antigravityPill.className = 'ag-pill working';
    } else if (antigravityPill.classList.contains('working')) {
      antigravityPill.textContent = 'Antigravity conectado';
      antigravityPill.className = 'ag-pill ready';
    }

    const events = Array.isArray(feed.events) ? feed.events : [];
    if (!agFeedInitialized) {
      agFeedInitialized = true;
      if (events.length > 0) {
        lastAgEventId = events[events.length - 1].id;
      }
      return;
    }

    if (events.length === 0) return;
    lastAgEventId = events[events.length - 1].id;

    let spokenCandidate = null;
    const directCandidates = [];
    let hasCompletedTask = false;
    const chatVisibleTypes = new Set(['permission', 'direct', 'done', 'error']);
    for (const ev of events) {
      if (ev.type === 'done' && ev.fullResponse) {
        appendAntigravityCard(ev.fullResponse, ev.toolsUsed || []);
      } else if (chatVisibleTypes.has(ev.type)) {
        const icon = ev.type === 'permission' ? '🔐' : ev.type === 'direct' ? '💬' : ev.type === 'done' ? '✅' : '⚠';
        appendTranscriptBubble('tool', `${icon} Antigravity: ${ev.text}`);
      } else {
        logLiveDiagnostic(`AG: ${ev.text}`);
      }
      if (ev.type === 'done') hasCompletedTask = true;
      if (ev.speak) {
        if (ev.type === 'direct' || ev.type === 'permission') directCandidates.push(ev);
        else spokenCandidate = ev;
      }
    }

    // Recados diretos e pedidos de autorização têm prioridade máxima.
    if (directCandidates.length > 1) {
      for (const ev of directCandidates) enqueueAntigravityNarration(ev.text, ev.type);
    } else if (directCandidates.length === 1) {
      spokenCandidate = directCandidates[0];
    }

    if (hasCompletedTask) {
      setStatus(sessionActive ? 'Conectado — ouvindo você' : 'Pronto', sessionActive ? 'connected' : 'ready');
      syncUiVersion(true);
    }

    if (spokenCandidate && agLiveNarrate) {
      const now = Date.now();
      const urgent =
        spokenCandidate.type === 'permission' ||
        spokenCandidate.type === 'direct' ||
        spokenCandidate.type === 'done' ||
        spokenCandidate.type === 'error';
      if (urgent || now - lastAgSpokenTs >= 22000) {
        lastAgSpokenTs = now;
        if (spokenCandidate.type === 'permission' || spokenCandidate.type === 'done' || spokenCandidate.type === 'direct') {
          playUiChime('action');
        }
        speakAntigravityUpdate(spokenCandidate.text, spokenCandidate.type);
      }
    }
  } catch {
    // ignore transient poll error
  } finally {
    agPollInFlight = false;
  }
}

async function checkAntigravityStatus() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.antigravityInstalled) {
      antigravityPill.textContent = 'Antigravity conectado';
      antigravityPill.className = 'ag-pill ready';
    } else {
      antigravityPill.textContent = 'Antigravity offline';
      antigravityPill.className = 'ag-pill';
    }
  } catch {
    antigravityPill.textContent = 'Antigravity offline';
    antigravityPill.className = 'ag-pill';
  }
}

function appendAntigravityCard(responseText, toolsUsed = []) {
  removeEmptyState();
  const card = document.createElement('div');
  card.className = 'msg ag-card';

  const head = document.createElement('div');
  head.className = 'ag-card-head';

  const title = document.createElement('span');
  title.className = 'ag-card-title';
  title.textContent = '✦ Resposta do Antigravity';

  const copyBtn = document.createElement('button');
  copyBtn.className = 'btn btn-ghost btn-sm';
  copyBtn.textContent = 'Copiar';
  copyBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(responseText);
    copyBtn.textContent = 'Copiado!';
    setTimeout(() => (copyBtn.textContent = 'Copiar'), 1400);
  });

  head.append(title, copyBtn);

  const body = document.createElement('div');
  body.className = 'msg-body';
  body.textContent = responseText;

  card.append(head, body);

  if (Array.isArray(toolsUsed) && toolsUsed.length > 0) {
    const toolsEl = document.createElement('div');
    toolsEl.className = 'ag-card-tools';
    toolsEl.textContent = `Ações executadas: ${toolsUsed.join(', ')}`;
    card.appendChild(toolsEl);
  }

  transcriptEl.appendChild(card);
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

async function loadTasksAndNotes() {
  const res = await fetch('/api/state');
  const data = await res.json();
  renderTasks(data.tasks || []);
  renderNotes(data.notes || []);
}

function renderTasks(tasks) {
  const pendingCount = tasks.filter((t) => !t.done).length;
  taskCountBadge.textContent = String(pendingCount);
  taskListEl.innerHTML = '';

  if (tasks.length === 0) {
    taskListEl.innerHTML = '<li class="empty-state" style="padding:12px;">Nenhuma tarefa ainda. Experimente pedir por voz!</li>';
    return;
  }

  for (const task of tasks) {
    const li = document.createElement('li');
    li.className = 'task-item' + (task.done ? ' done' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(task.done);
    cb.addEventListener('change', async () => {
      await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done: cb.checked })
      });
      resetWorkModeNatural();
await loadTasksAndNotes();
    });

    const span = document.createElement('span');
    span.className = 'task-title';
    span.textContent = task.title;

    const delBtn = document.createElement('button');
    delBtn.className = 'task-delete';
    delBtn.textContent = '✕';
    delBtn.title = 'Remover tarefa';
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' });
      resetWorkModeNatural();
await loadTasksAndNotes();
    });

    li.append(cb, span, delBtn);
    taskListEl.appendChild(li);
  }
}

function renderNotes(notes) {
  notesListEl.innerHTML = '';
  if (notes.length === 0) {
    notesListEl.innerHTML = '<div class="empty-state" style="padding:12px;">Nenhuma nota salva ainda.</div>';
    return;
  }

  for (const note of notes) {
    const card = document.createElement('div');
    card.className = 'note-card';

    const header = document.createElement('div');
    header.className = 'note-card-header';

    const title = document.createElement('div');
    title.className = 'note-card-title';
    title.textContent = note.title;

    const actions = document.createElement('div');
    actions.className = 'note-actions';

    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-ghost btn-sm';
    copyBtn.textContent = 'Copiar';
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(note.content);
      copyBtn.textContent = 'Copiado!';
      setTimeout(() => (copyBtn.textContent = 'Copiar'), 1400);
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'task-delete';
    delBtn.textContent = '✕';
    delBtn.title = 'Apagar nota';
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
      resetWorkModeNatural();
await loadTasksAndNotes();
    });

    actions.append(copyBtn, delBtn);
    header.append(title, actions);

    const content = document.createElement('div');
    content.className = 'note-card-content';
    content.textContent = note.content;

    card.append(header, content);
    notesListEl.appendChild(card);
  }
}

// Transcript helpers
function removeEmptyState() {
  const empty = transcriptEl.querySelector('.empty-state');
  if (empty) empty.remove();
}

function appendTranscriptBubble(role, text) {
  removeEmptyState();
  const div = document.createElement('div');
  div.className = `msg ${role}`;

  if (role === 'tool') {
    div.textContent = text;
  } else {
    const label = document.createElement('span');
    label.className = 'msg-role';
    label.textContent = role === 'user' ? 'Você' : config?.assistantName || 'Tattoo';
    const body = document.createElement('span');
    body.className = 'msg-body';
    body.textContent = text;
    div.append(label, body);
  }

  transcriptEl.appendChild(div);
  while (transcriptEl.children.length > 120) {
    transcriptEl.removeChild(transcriptEl.firstElementChild);
  }
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
  return div;
}

const REPEAT_CHUNK_MIN_LEN = 12;

function isRepeatTranscriptChunk(txt, buf) {
  const clean = String(txt || '').trim();
  if (!clean || clean.length < REPEAT_CHUNK_MIN_LEN) return false;
  const joined = buf.join('');
  return joined.includes(clean);
}

function appendToLiveBubble(role, deltaText) {
  if (!deltaText) return;
  if (role === 'user') {
    activeAssistantBubble = null;
    currentTurnUserText += deltaText;
    if (!activeUserBubble) {
      activeUserBubble = appendTranscriptBubble('user', deltaText);
    } else {
      activeUserBubble.querySelector('.msg-body').textContent += deltaText;
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    }
  } else {
    activeUserBubble = null;
    if (!activeAssistantBubble) {
      activeAssistantBubble = appendTranscriptBubble('assistant', deltaText);
    } else {
      activeAssistantBubble.querySelector('.msg-body').textContent += deltaText;
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    }
  }
}

function applyListenMode(mode, persist = false) {
  const valid = ['wakeword', 'ptt', 'always'].includes(mode) ? mode : 'wakeword';
  const changed = valid !== listenMode;
  listenMode = valid;
  pttPressed = false;

  if (listenModePills) {
    const name = config?.assistantName || 'Tattoo';
    listenModePills.querySelectorAll('.mode-pill').forEach((btn) => {
      const m = btn.getAttribute('data-mode');
      btn.classList.toggle('active', m === listenMode);
      if (m === 'wakeword') {
        btn.textContent = `Chamar "${name}"`;
      }
    });
  }

  if (pttHoldBtn) {
    pttHoldBtn.classList.toggle('hidden', listenMode !== 'ptt');
    pttHoldBtn.classList.remove('holding');
  }

  if (persist) {
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listenMode })
    }).catch(() => {});

    // Reconnect WebSocket seamlessly when toggling proactiveAudio / wakeword instructions (keeps mic open!)
    if (changed && sessionActive) {
      disableProactivityFallback = false;
      openLiveWebSocket();
      return;
    }
  }
  updateOrbState();
}

function rmsToMeterPercent(rms) {
  const val = Math.max(0, Number(rms) || 0);
  // Perceptual curve mapping RMS 0..0.12 -> 0..100% so quiet room floor & normal speech are easy to read
  return Math.max(0, Math.min(100, Math.round(Math.pow(val / 0.11, 0.58) * 100)));
}

function thresholdToNoiseGateSlider(targetRms) {
  if (targetRms <= 0.002) return 0;
  const ratio = Math.max(0, Math.min(1, (targetRms - 0.002) / 0.085));
  return Math.max(0, Math.min(90, Math.round((Math.pow(ratio, 1 / 1.8) * 100) / 5) * 5));
}

function updateMicGateIndicator() {
  if (!micMeterGate) return;
  const thr = getNoiseGateRmsThreshold();
  micMeterGate.style.left = `${rmsToMeterPercent(thr)}%`;
}

function updateLiveMicMeter(rms, gateOpen) {
  const now = performance.now();
  if (now - lastMeterPaintTs < 50) return;
  lastMeterPaintTs = now;
  const pct = rmsToMeterPercent(rms);
  if (micMeterFill) {
    micMeterFill.style.width = `${pct}%`;
    micMeterFill.classList.toggle('active', Boolean(gateOpen));
  }
  if (micMeterStatus && !calibratingNoiseSamples) {
    const thr = getNoiseGateRmsThreshold();
    const stateTxt = isMuted
      ? 'mutado'
      : gateOpen
        ? 'voz detectada (enviando)'
        : 'ruído filtrado';
    micMeterStatus.textContent = `Mic: ${(rms * 1000).toFixed(1)} | Filtro: ${(thr * 1000).toFixed(1)} — ${stateTxt}`;
  }
}

async function populateMicrophoneDevices() {
  if (!micDeviceSelect || !navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput');
    const prevVal = selectedMicDeviceId || '';
    micDeviceSelect.innerHTML = '<option value="">Padrão do Windows</option>';
    inputs.forEach((dev, idx) => {
      if (!dev.deviceId || dev.deviceId === 'default' || dev.deviceId === 'communications') return;
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = dev.label || `Microfone ${idx + 1}`;
      micDeviceSelect.appendChild(opt);
    });
    if (prevVal && Array.from(micDeviceSelect.options).some((o) => o.value === prevVal)) {
      micDeviceSelect.value = prevVal;
    } else {
      micDeviceSelect.value = '';
    }
  } catch {}
}

function applyNoiseGate(val, persist = false) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  noiseGate = clamped;
  if (noiseGateSlider) noiseGateSlider.value = String(clamped);
  if (noiseGateValue) noiseGateValue.textContent = `${clamped}%`;
  updateMicGateIndicator();

  if (persist) {
    if (noiseGateSaveTimer) clearTimeout(noiseGateSaveTimer);
    noiseGateSaveTimer = setTimeout(() => {
      fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ noiseGate })
      }).catch(() => {});
    }, 250);
  }
}

function getNoiseGateRmsThreshold() {
  if (noiseGate <= 0) return 0;
  return 0.002 + Math.pow(noiseGate / 100, 1.8) * 0.085;
}

function normalizeWakeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesWakeWord(text) {
  const norm = normalizeWakeText(text);
  if (!norm) return false;
  const rawName = normalizeWakeText(config?.assistantName || 'Tattoo');
  if (!rawName || rawName === 'tattoo' || rawName === 'tatu') {
    return /\b(tatt?oo|tatt?oos|tatu|tatuo|tatuu|tato|tatos|tatto|tattu|tatou|tatoo|tatuagem|tatuar|ta\s+tu|ta\s+too|ta\s+tudo|that\s+too|that\s+two|statue|te\s+tu|da\s+tu|pra\s+tu|catu|katu)\b/i.test(norm);
  }
  const escaped = rawName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(norm);
}

function isWakeAwake() {
  return Date.now() <= wakeAwakeUntil;
}

function isWakeTurnAllowed() {
  return listenMode !== 'wakeword' || isWakeAwake() || turnWakeDetected || allowDirectAssistantTurn;
}

function wakeUpAssistant(durationMs = 15000) {
  const target = Date.now() + durationMs;
  if (target > wakeAwakeUntil) wakeAwakeUntil = target;
  if (wakeSleepTimer) clearTimeout(wakeSleepTimer);
  wakeSleepTimer = setTimeout(() => {
    wakeSleepTimer = null;
    if (!isAssistantSpeaking && !isHandlingToolCall) {
      updateOrbState();
    }
  }, Math.max(200, wakeAwakeUntil - Date.now() + 80));
  updateOrbState();
}

function grantDirectTurnPermission(keepAwakeMs = 0) {
  allowDirectAssistantTurn = true;
  if (keepAwakeMs > 0) wakeUpAssistant(keepAwakeMs);
}

function resetWakeTurnState() {
  turnWakeDetected = false;
  allowDirectAssistantTurn = false;
  pendingWakeTranscript = '';
  pendingWakeAudioChunks = [];
  pendingWakeAssistantText = '';
}

function setPttActive(active) {
  if (listenMode !== 'ptt' || !sessionActive) return;
  const next = Boolean(active);
  if (next === pttPressed) return;
  pttPressed = next;
  if (!pttPressed) {
    // Send ~320ms of clean silence (8 x 40ms) then audioStreamEnd so Gemini VAD finishes immediately
    silenceTailRemaining = 8;
  }
  if (pttHoldBtn) {
    pttHoldBtn.classList.toggle('holding', pttPressed);
    pttHoldBtn.textContent = pttPressed
      ? '🟢 Falando... (solte para enviar)'
      : '🎙️ Segure aqui (ou Espaço) para falar';
  }
  updateOrbState();
}

function applyVoiceVolume(vol, persist = false) {
  const clamped = Math.max(0, Math.min(1.5, Number(vol)));
  voiceVolume = Number.isFinite(clamped) ? clamped : 1.0;
  if (voiceVolume > 0.02) {
    lastNonZeroVolume = voiceVolume;
  }

  const pct = Math.round(voiceVolume * 100);
  if (voiceVolumeSlider) voiceVolumeSlider.value = String(pct);
  if (voiceVolumeValue) voiceVolumeValue.textContent = `${pct}%`;
  if (voiceMuteToggleBtn) {
    voiceMuteToggleBtn.textContent = pct === 0 ? '🔇' : pct < 50 ? '🔉' : '🔊';
  }

  if (playbackGain && playbackCtx) {
    playbackGain.gain.setTargetAtTime(voiceVolume, playbackCtx.currentTime, 0.02);
  }

  if (persist) {
    if (volumeSaveTimer) clearTimeout(volumeSaveTimer);
    volumeSaveTimer = setTimeout(() => {
      fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceVolume })
      }).catch(() => {});
    }, 250);
  }
}

// Audio Playback Engine (Real-time Ring-Buffer AudioWorklet: 24kHz -> native Windows sampleRate)
async function ensurePlaybackContext() {
  if (!playbackCtx) {
    // Native hardware sample rate (typically 48kHz on Windows) avoids WASAPI chunk-boundary stutter
    playbackCtx = new AudioContext({ latencyHint: 'interactive' });
    playbackAnalyser = playbackCtx.createAnalyser();
    playbackAnalyser.fftSize = 256;
    playbackGain = playbackCtx.createGain();
    playbackGain.gain.value = voiceVolume;
    playbackAnalyser.connect(playbackGain);
    playbackGain.connect(playbackCtx.destination);
  }
  if (playbackCtx.state === 'suspended') {
    await playbackCtx.resume();
  }
  if (!playbackWorkletNode) {
    if (!playbackInitPromise) {
      playbackInitPromise = playbackCtx.audioWorklet
        .addModule('/playback-processor.js?v=20')
        .then(() => {
          playbackWorkletNode = new AudioWorkletNode(playbackCtx, 'pcm-playback-processor');
          playbackWorkletNode.port.onmessage = (ev) => {
            if (ev.data?.type === 'state') {
              const speaking = Boolean(ev.data.speaking);
              if (isAssistantSpeaking && !speaking) {
                const nowMs = performance.now();
                translatorHoldUntil = nowMs + 350;
                // Mark-LVII echo tail: protect 360ms after speaker stops so Tattoo never hears its own decay
                echoTailUntil = nowMs + 360;
              }
              const wasSpeaking = isAssistantSpeaking;
              isAssistantSpeaking = speaking;
              updateOrbState();
              if (wasSpeaking && !speaking) flushAntigravityNarrations();
            }
          };
          playbackWorkletNode.connect(playbackAnalyser);
        });
    }
    await playbackInitPromise;
  }
}

// Spectral EchoGuard (8-band formant energy subtraction, inspired by Brahma-Echo core/echo.py)
// Auto-calibrates to the room within 1s so user can interrupt mid-sentence without Tattoo ever hearing its own speaker echo.
const echoGuard = (() => {
  const FREQS = [300, 550, 900, 1400, 2150, 3200, 4500, 6100];
  const HISTORY_MS = 1500;
  let hist = [];
  let residuals = [];
  let head = 0.14;
  let floor = 0.10;
  let hits = 0;

  function computeBands(samples, sr, isInt16 = false) {
    const n = Math.min(samples.length, 640);
    const out = new Float32Array(FREQS.length);
    if (n < 64) return out;
    let mean = 0;
    const inv = isInt16 ? 1 / 32768 : 1;
    for (let i = 0; i < n; i++) mean += samples[i] * inv;
    mean /= n;
    for (let b = 0; b < FREQS.length; b++) {
      const w = (2 * Math.PI * FREQS[b]) / sr;
      const coeff = 2 * Math.cos(w);
      let s0 = 0, s1 = 0, s2 = 0;
      for (let i = 0; i < n; i++) {
        const x = samples[i] * inv - mean;
        s0 = x + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const pwr = s1 * s1 + s2 * s2 - coeff * s1 * s2;
      out[b] = pwr > 0 ? Math.sqrt(pwr) : 0;
    }
    return out;
  }

  function percentile(arr, p) {
    if (!arr.length) return 0.14;
    const s = arr.slice().sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.floor((p / 100) * s.length)));
    return s[idx];
  }

  return {
    noteOutput(float32Samples, sr = 24000) {
      if (!float32Samples || float32Samples.length < 64) return;
      let sumSq = 0;
      const n = Math.min(float32Samples.length, 640);
      for (let i = 0; i < n; i++) sumSq += float32Samples[i] * float32Samples[i];
      const rms = Math.sqrt(sumSq / n);
      if (rms < 0.008) return;
      const now = performance.now();
      hist.push({ t: now, bands: computeBands(float32Samples, sr, false), rms });
      const cutoff = now - HISTORY_MS;
      if (hist.length > 10) hist = hist.filter((h) => h.t >= cutoff);
    },
    isUserSpeech(pcmBytes, sr = 16000, rms = 0) {
      if (rms < 0.018) {
        if (hist.length > 0) {
          residuals.push(0);
          if (residuals.length > 60) residuals.shift();
          if (residuals.length >= 16) {
            floor = percentile(residuals, 35);
            head = percentile(residuals, 97);
          }
        }
        hits = 0;
        return false;
      }
      if (!hist.length) return true;
      const int16 = new Int16Array(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength >> 1);
      const bands = computeBands(int16, sr, true);
      let total = 0;
      for (let i = 0; i < bands.length; i++) total += bands[i];
      if (total <= 1e-6) return false;

      const now = performance.now();
      let bestRes = 1.0;
      let matchedAny = false;
      for (const h of hist) {
        if (now - h.t > HISTORY_MS) continue;
        matchedAny = true;
        let dotBR = 0, dotRR = 0;
        for (let i = 0; i < bands.length; i++) {
          dotBR += bands[i] * h.bands[i];
          dotRR += h.bands[i] * h.bands[i];
        }
        if (dotRR <= 1e-9) continue;
        const alpha = Math.max(0, dotBR / dotRR);
        let resSum = 0;
        for (let i = 0; i < bands.length; i++) {
          const d = bands[i] - alpha * h.bands[i];
          if (d > 0) resSum += d;
        }
        const ratio = resSum / total;
        if (ratio < bestRes) bestRes = ratio;
      }
      if (!matchedAny) return true;

      if (residuals.length < 16) {
        residuals.push(bestRes);
        if (residuals.length === 16) {
          floor = percentile(residuals, 35);
          head = percentile(residuals, 97);
        }
        return false;
      }

      const thr = Math.max(0.16, head * 1.16);
      if (bestRes >= thr) {
        hits++;
        const need = floor < 0.22 ? 3 : 6;
        if (hits >= 24) {
          // Room changed: re-learn floor
          residuals.push(bestRes);
          if (residuals.length > 60) residuals.shift();
          floor = percentile(residuals, 35);
          head = percentile(residuals, 97);
          hits = 0;
          return false;
        }
        return hits >= need;
      }
      residuals.push(bestRes);
      if (residuals.length > 60) residuals.shift();
      floor = percentile(residuals, 35);
      head = percentile(residuals, 97);
      hits = Math.max(0, hits - 1);
      return false;
    },
    reset() {
      hist = [];
      hits = 0;
    }
  };
})();

function playPcm24kChunk(base64Data) {
  if (!playbackWorkletNode) {
    ensurePlaybackContext()
      .then(() => playPcm24kChunk(base64Data))
      .catch(() => {});
    return;
  }
  if (playbackCtx && playbackCtx.state === 'suspended') {
    playbackCtx.resume().catch(() => {});
  }

  const int16 = base64ToInt16(base64Data);
  if (int16.length === 0) return;

  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  echoGuard.noteOutput(float32, 24000);

  playbackWorkletNode.port.postMessage(
    { type: 'push', samples: float32.buffer },
    [float32.buffer]
  );
}

function flushPlayback() {
  if (playbackWorkletNode) {
    playbackWorkletNode.port.postMessage({ type: 'flush' });
  }
}

function stopPlayback() {
  if (playbackWorkletNode) {
    playbackWorkletNode.port.postMessage({ type: 'clear' });
  }
  echoGuard.reset();
  isAssistantSpeaking = false;
  updateOrbState();
}

function interruptAssistantLocally() {
  interruptedTurnDiscard = true;
  echoTailUntil = 0;
  bargeInHits = 0;
  stopPlayback();
  activeAssistantBubble = null;
  currentTurnAssistantChunks = [];
  logLiveDiagnostic('✋ Interrompido — ouvindo você');
}

// Visualizer Loop (feeds real-time audio spectrum & mic RMS into 3D Wireframe Orb)
function startVisualizerLoop() {
  if (rafId) cancelAnimationFrame(rafId);
  const timeData = new Uint8Array(128);
  const freqData = new Uint8Array(128);
  const bands = new Float32Array(8);

  const tick = () => {
    let level = 0;
    let mode = 'idle';

    if (!sessionActive) {
      if (translatorActive) {
        orb3d.setState({ mode: 'translating', energy: translatorSpeakingTts ? 0.65 : 0.22, freqBands: null, visionActive: Boolean(screenStream) });
        rafId = requestAnimationFrame(tick);
        return;
      }
      orb3d.setState({ mode: 'idle', energy: 0, freqBands: null, visionActive: Boolean(screenStream) });
      rafId = null;
      return;
    }

    if (!setupDone) {
      mode = 'connecting';
      level = 0.25;
    } else if (isAssistantSpeaking && playbackAnalyser) {
      mode = 'speaking';
      playbackAnalyser.getByteTimeDomainData(timeData);
      playbackAnalyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 0; i < timeData.length; i++) {
        const v = (timeData[i] - 128) / 128;
        sum += v * v;
      }
      level = Math.min(1, Math.sqrt(sum / timeData.length) * 4.2);
      for (let b = 0; b < 8; b++) {
        let acc = 0;
        const start = b * 8;
        for (let k = 0; k < 8; k++) acc += freqData[start + k] || 0;
        bands[b] = Math.min(1, acc / (8 * 210));
      }
    } else if (translatorActive) {
      mode = 'translating';
      level = translatorSpeakingTts ? 0.6 : Math.max(0.18, Math.min(1, micLevel * 4.0));
      for (let b = 0; b < 8; b++) bands[b] = level * (0.55 + 0.45 * Math.sin(b * 0.9 + performance.now() * 0.007));
    } else if (isMuted) {
      mode = 'muted';
      level = 0;
    } else {
      mode = 'listening';
      level = Math.min(1, micLevel * 5.0);
      for (let b = 0; b < 8; b++) bands[b] = level * (0.6 + 0.4 * Math.sin(b + performance.now() * 0.008));
    }

    orb3d.setState({ mode, energy: level, freqBands: level > 0.01 ? bands : null, visionActive: Boolean(screenStream) });
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);
}

function updateOrbState() {
  const eyesOn = Boolean(screenStream);
  orbWrapper.classList.remove('listening', 'speaking', 'muted');
  document.body.classList.toggle('session-active', sessionActive);
  document.body.classList.toggle('vision-active', eyesOn);
  if (orbVisionBadge) {
    orbVisionBadge.classList.toggle('hidden', !eyesOn);
  }
  if (!sessionActive) {
    brandDot.classList.remove('live');
    if (translatorActive) {
      orb3d.setState({ mode: 'translating', energy: 0.22, visionActive: eyesOn });
      setStatus('🎮 Traduzindo áudio pro Pyetro...', 'listening');
    } else {
      orb3d.setState({ mode: 'idle', energy: 0, visionActive: eyesOn });
      setStatus(eyesOn ? '👁️ Olhos ativos · Clique para falar' : 'Pronto para conversar');
    }
    return;
  }

  brandDot.classList.add('live');
  if (!setupDone) {
    orb3d.setState({ mode: 'connecting', energy: 0.25, visionActive: eyesOn });
    setStatus('Conectando à Gemini Live...', 'connecting');
  } else if (isAssistantSpeaking) {
    orbWrapper.classList.add('speaking');
    orb3d.setState({ mode: 'speaking', visionActive: eyesOn });
    setStatus(`${config.assistantName || 'Tattoo'} falando...`, 'speaking');
  } else if (translatorActive) {
    orbWrapper.classList.add('listening');
    orb3d.setState({ mode: 'translating', energy: 0.25, visionActive: eyesOn });
    setStatus('🎮 Traduzindo áudio pro Pyetro...', 'listening');
  } else if (isMuted) {
    orbWrapper.classList.add('muted');
    orb3d.setState({ mode: 'muted', energy: 0, visionActive: eyesOn });
    setStatus('Microfone silenciado');
  } else if (listenMode === 'ptt' && !pttPressed) {
    orb3d.setState({ mode: 'idle', energy: 0, visionActive: eyesOn });
    setStatus('Segure Espaço para falar');
  } else if (listenMode === 'wakeword') {
    if (isWakeAwake()) {
      orbWrapper.classList.add('listening');
      orb3d.setState({ mode: 'listening', visionActive: eyesOn });
      setStatus(eyesOn ? '👁️ Ativo e vendo tela...' : 'Ativo — ouvindo você...', 'listening');
    } else {
      orb3d.setState({ mode: 'idle', energy: 0, visionActive: eyesOn });
      setStatus(`Dormindo — diga "${config?.assistantName || 'Tattoo'}"`, 'ready');
    }
  } else {
    orbWrapper.classList.add('listening');
    orb3d.setState({ mode: 'listening', visionActive: eyesOn });
    setStatus(eyesOn ? '👁️ Ouvindo e vendo tela...' : 'Ouvindo você...', 'listening');
  }
}

// Microphone Capture
function computePearsonCorr(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 6) return 0;
  let sumA = 0, sumB = 0;
  for (let i = 0; i < n; i++) { sumA += a[i]; sumB += b[i]; }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0, denA = 0, denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den > 1e-9 ? num / den : 0;
}

function readSystemAudioLoopbackRms() {
  if (!sysMonitorAnalyser || !sysMonitorTimeBuf) {
    sysAudioRmsNow = 0;
    return 0;
  }
  try {
    sysMonitorAnalyser.getFloatTimeDomainData(sysMonitorTimeBuf);
    let sumSq = 0;
    for (let i = 0; i < sysMonitorTimeBuf.length; i++) {
      const v = sysMonitorTimeBuf[i];
      sumSq += v * v;
    }
    sysAudioRmsNow = Math.sqrt(sumSq / sysMonitorTimeBuf.length);
    return sysAudioRmsNow;
  } catch {
    sysAudioRmsNow = 0;
    return 0;
  }
}

function detectSystemAudioBleed(micRms, baseThreshold, now) {
  const sysRms = readSystemAudioLoopbackRms();
  sysRmsRing.push({ ts: now, rms: sysRms });
  micRmsRing.push({ ts: now, rms: micRms });
  if (sysRmsRing.length > 22) sysRmsRing.shift();
  if (micRmsRing.length > 22) micRmsRing.shift();

  if (!systemAudioCancel || !sysMonitorAnalyser) {
    lastSysPeakNow = 0;
    return { isBleed: false, sysPeak: 0, corr: 0 };
  }

  // Peak system audio over the last 320ms (accounts for speaker -> air -> mic acoustic travel + room reverb)
  let sysPeak = 0;
  for (let i = sysRmsRing.length - 1; i >= 0; i--) {
    if (now - sysRmsRing[i].ts > 320) break;
    if (sysRmsRing[i].rms > sysPeak) sysPeak = sysRmsRing[i].rms;
  }
  lastSysPeakNow = sysPeak;

  if (sysPeak < 0.008) {
    return { isBleed: false, sysPeak, corr: 0 };
  }

  // Test envelope correlation with 1..3 frame delay (40ms..120ms speaker-to-mic lag)
  let maxCorr = 0;
  if (micRmsRing.length >= 10 && sysRmsRing.length >= 12) {
    const mVals = micRmsRing.slice(-10).map((x) => x.rms);
    for (const lag of [1, 2, 3]) {
      const sSlice = sysRmsRing.slice(-10 - lag, sysRmsRing.length - lag).map((x) => x.rms);
      if (sSlice.length === 10) {
        const c = computePearsonCorr(mVals, sSlice);
        if (c > maxCorr) maxCorr = c;
      }
    }
  }

  // Precision correlation-only acoustic bleed check:
  // NEVER build a high volume ceiling (e.g. sysPeak * 0.44) that blocks the user's own near-field voice!
  // Only drop quiet pure speaker echo that closely tracks PC audio envelope; louder bleed is rejected in 9ms by neural Speaker ID.
  const isBleed = sysPeak >= 0.016 && maxCorr >= 0.78 && micRms < 0.032;

  return { isBleed, sysPeak, corr: maxCorr };
}

async function startSystemAudioMonitor() {
  stopSystemAudioMonitor();
  const badge = document.getElementById('sysAudioStatusBadge');
  if (!systemAudioCancel) {
    if (badge) badge.textContent = '🔇 Filtro Anti-YouTube: desativado pelo usuário';
    return;
  }
  if (!window.auraDesktop) {
    if (badge) badge.textContent = '🔇 Filtro Anti-YouTube: modo navegador (use o app desktop para Loopback WASAPI)';
    return;
  }
  try {
    sysMonitorStream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: 160, height: 90, frameRate: 1 },
      audio: true
    });
    // Stop dummy video track immediately so zero GPU/video overhead
    sysMonitorStream.getVideoTracks().forEach((t) => t.stop());
    const audioTracks = sysMonitorStream.getAudioTracks();
    if (audioTracks.length === 0) {
      stopSystemAudioMonitor();
      if (badge) badge.textContent = '🔇 Filtro Anti-YouTube: loopback indisponível (usando filtro próximo + biometria)';
      return;
    }
    const audioOnly = new MediaStream(audioTracks);
    sysMonitorCtx = new AudioContext();
    if (sysMonitorCtx.state === 'suspended') await sysMonitorCtx.resume();
    const src = sysMonitorCtx.createMediaStreamSource(audioOnly);
    sysMonitorAnalyser = sysMonitorCtx.createAnalyser();
    sysMonitorAnalyser.fftSize = 512;
    sysMonitorTimeBuf = new Float32Array(sysMonitorAnalyser.fftSize);
    sysMonitorGain = sysMonitorCtx.createGain();
    sysMonitorGain.gain.value = 0;
    src.connect(sysMonitorAnalyser);
    sysMonitorAnalyser.connect(sysMonitorGain);
    sysMonitorGain.connect(sysMonitorCtx.destination);
    sysRmsRing = [];
    micRmsRing = [];
    if (badge) badge.textContent = '🔇 Filtro Anti-YouTube ATIVO (Loopback WASAPI + Foco Próximo)';
    emitDebug('sys_audio_cancel_started', { trackLabel: audioTracks[0]?.label || '' });
  } catch (err) {
    stopSystemAudioMonitor();
    if (badge) badge.textContent = '🔇 Filtro Anti-YouTube: usando foco próximo + biometria pré-envio';
  }
}

function stopSystemAudioMonitor() {
  sysAudioRmsNow = 0;
  sysRmsRing = [];
  micRmsRing = [];
  if (sysMonitorAnalyser) {
    try { sysMonitorAnalyser.disconnect(); } catch {}
    sysMonitorAnalyser = null;
  }
  if (sysMonitorGain) {
    try { sysMonitorGain.disconnect(); } catch {}
    sysMonitorGain = null;
  }
  sysMonitorTimeBuf = null;
  if (sysMonitorCtx) {
    sysMonitorCtx.close().catch(() => {});
    sysMonitorCtx = null;
  }
  if (sysMonitorStream) {
    sysMonitorStream.getTracks().forEach((t) => t.stop());
    sysMonitorStream = null;
  }
}

function resetUtteranceGate() {
  utteranceGateState = 'idle';
  utterancePendingFrames = [];
  utteranceVoiceFrames = 0;
  utteranceStartedAt = 0;
  utteranceAudioSent = false;
  utteranceVerifySeq++;
}

async function verifyUtteranceSpeakerGate(seq, framesSnapshot, sendSilenceTailAfter = false, activeVoiceCount = 0) {
  if (!framesSnapshot || framesSnapshot.length === 0) return;
  speakerIdInFlight = true;
  lastSpeakerIdTs = Date.now();
  try {
    const pcm_b64 = uint8ToBase64(concatUint8Arrays(framesSnapshot.map((f) => f.pcm)));
    const res = await fetch('/api/voice-id/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pcm_b64, sampleRate: 16000 })
    });
    const out = await res.json();
    // Stale check: utterance already ended or restarted
    if (seq !== utteranceVerifySeq) return;

    const pcAudioActive = lastSysPeakNow >= 0.014;

    if (!out?.ok || out.skipped) {
      if (voiceIdState.rejectUnknown && out?.tooQuiet) {
        // Still collecting real voice? Keep verifying instead of dropping!
        if (!sendSilenceTailAfter && activeVoiceCount < 16 && utterancePendingFrames.length < 34) {
          utteranceGateState = 'verifying';
          return;
        }
        // Short soft phrase ended with PC silent -> allow instead of ignoring the owner!
        if (sendSilenceTailAfter && !pcAudioActive) {
          utteranceGateState = 'allowed';
          flushPendingUtteranceFrames(true);
          return;
        }
        utteranceGateState = 'blocked';
        utterancePendingFrames = [];
        return;
      }
      utteranceGateState = 'allowed';
      flushPendingUtteranceFrames(sendSilenceTailAfter || performance.now() > gateOpenUntil);
      return;
    }

    currentSpeaker = out;
    updateActiveSpeakerBadge(out);

    if (out.identified) {
      consecutiveUnknownVoiceCount = 0;
      turnBlockedUnknownSpeaker = false;
      lastVerifiedOwnerTs = Date.now();
      utteranceGateState = 'allowed';
      const speakerKey = `${out.speaker}:${out.role}`;
      if (speakerKey !== lastInjectedSpeakerKey) {
        lastInjectedSpeakerKey = speakerKey;
        logLiveDiagnostic(`🎙️ Locutor verificado: ${out.speaker} (${out.percent}%, ${out.latencyMs}ms)`);
      }
      flushPendingUtteranceFrames(sendSilenceTailAfter || performance.now() > gateOpenUntil);
      return;
    }

    // NOT identified yet: if still only a tiny initial syllable (< 560ms active voice) and user is still talking,
    // wait for more speech before blocking so we NEVER drop the start of Evandro's sentence!
    if (voiceIdState.rejectUnknown && !sendSilenceTailAfter && activeVoiceCount < 14 && utterancePendingFrames.length < 32) {
      utteranceGateState = 'verifying';
      return;
    }

    // NOT identified (YouTube / TV / visitor)
    consecutiveUnknownVoiceCount++;
    if (voiceIdState.rejectUnknown) {
      utteranceGateState = 'blocked';
      turnBlockedUnknownSpeaker = true;
      utterancePendingFrames = [];
      logLiveDiagnostic(`🔒 Voz desconhecida/TV bloqueada pré-envio (${out.percent}%)`);
      return;
    }

    // rejectUnknown OFF: allow speech as guest (permissions still enforced in Brain!)
    turnBlockedUnknownSpeaker = false;
    utteranceGateState = 'allowed';
    const guestKey = `Desconhecido:guest`;
    if (guestKey !== lastInjectedSpeakerKey) {
      lastInjectedSpeakerKey = guestKey;
      logLiveDiagnostic(`👤 Visitante detectado (${out.percent}%)`);
    }
    flushPendingUtteranceFrames(sendSilenceTailAfter || performance.now() > gateOpenUntil);
  } catch {
    if (seq === utteranceVerifySeq && (!voiceIdState.rejectUnknown || lastSysPeakNow < 0.014)) {
      utteranceGateState = 'allowed';
      flushPendingUtteranceFrames(sendSilenceTailAfter || performance.now() > gateOpenUntil);
    } else if (seq === utteranceVerifySeq) {
      utteranceGateState = 'blocked';
      utterancePendingFrames = [];
    }
  } finally {
    speakerIdInFlight = false;
  }
}

function flushPendingUtteranceFrames(sendSilenceTailAfter = false) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !sessionActive || !setupDone) {
    utterancePendingFrames = [];
    return;
  }
  const frames = utterancePendingFrames;
  utterancePendingFrames = [];
  for (const f of frames) {
    ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: { mimeType: 'audio/pcm;rate=16000', data: f.base64 }
        }
      })
    );
    utteranceAudioSent = true;
  }
  // Always close with clean 480ms silence if user already stopped speaking while verification was in-flight!
  const needTail = Boolean(sendSilenceTailAfter || performance.now() > gateOpenUntil);
  if (needTail && utteranceAudioSent) {
    for (let i = 0; i < 12; i++) {
      ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 }
          }
        })
      );
    }
    silenceTailRemaining = 0;
    utteranceAudioSent = false;
    if (utteranceVoiceFrames >= 10) {
      armTurnStallWatchdog('short_phrase_end');
    }
  }
}

async function startMicrophone() {
  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: !nearFieldMic,
    channelCount: 1,
    ...(selectedMicDeviceId ? { deviceId: { ideal: selectedMicDeviceId } } : {})
  };
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
  } catch (err) {
    if (selectedMicDeviceId) {
      selectedMicDeviceId = '';
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: !nearFieldMic, channelCount: 1 }
      });
    } else {
      throw err;
    }
  }
  populateMicrophoneDevices().catch(() => {});
  startSystemAudioMonitor().catch(() => {});

  micAudioCtx = new AudioContext();
  if (micAudioCtx.state === 'suspended') {
    await micAudioCtx.resume().catch(() => {});
  }
  await micAudioCtx.audioWorklet.addModule('/audio-processor.js?v=53');
  const source = micAudioCtx.createMediaStreamSource(micStream);
  micWorkletNode = new AudioWorkletNode(micAudioCtx, 'mic-pcm-processor');
  micSilentGain = micAudioCtx.createGain();
  micSilentGain.gain.value = 0;
  resetUtteranceGate();

  micWorkletNode.port.onmessage = (event) => {
    const { type, pcm, rms, isVoiceLike } = event.data;
    if (type !== 'audio') return;
    lastRawMicRms = rms;

    if (Array.isArray(calibratingNoiseSamples)) {
      calibratingNoiseSamples.push(rms);
    }
    if (Array.isArray(voiceSampleCaptureChunks)) {
      voiceSampleCaptureChunks.push(new Uint8Array(pcm.slice(0)));
      updateLiveMicMeter(rms, true);
      return;
    }

    // Allow continuous voice conversation during NON_BLOCKING background tasks (Jarvis pattern)
    const blockMicForTool = isHandlingToolCall && disableNonBlockingFallback;
    if (isRecordingVoiceSample || !sessionActive || isMuted || blockMicForTool) {
      micLevel = 0;
      updateLiveMicMeter(rms, false);
      if (sessionActive && setupDone && ws && ws.readyState === WebSocket.OPEN && !offlineVoiceMode) {
        silenceKeepAliveCounter = (silenceKeepAliveCounter + 1) & 1;
        if (silenceKeepAliveCounter === 0) {
          ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 } } }));
        }
      }
      return;
    }

    // 100% Offline Voice Mode (faster-whisper + Ollama qwen2.5:7b + Pocket TTS) — ZERO internet needed!
    if (offlineVoiceMode) {
      if (isAssistantSpeaking || offlineBusy) {
        micLevel = 0;
        offlineSpeechActive = false;
        offlineUtteranceChunks = [];
        updateLiveMicMeter(rms, false);
        return;
      }
      const nowOff = performance.now();
      const thrOff = Math.max(0.005, getNoiseGateRmsThreshold());
      const pcmOff = new Uint8Array(pcm.slice(0));
      if (rms >= thrOff) {
        if (!offlineSpeechActive) {
          offlineSpeechActive = true;
          offlineUtteranceChunks = micPreRollChunks.map((p) => p.pcm);
          micPreRollChunks = [];
        }
        offlineLastSpeechTs = nowOff;
        offlineUtteranceChunks.push(pcmOff);
        if (offlineUtteranceChunks.length > 350) offlineUtteranceChunks.shift(); // max ~14s
        micLevel = rms;
        updateLiveMicMeter(rms, true);
      } else {
        if (offlineSpeechActive) {
          offlineUtteranceChunks.push(pcmOff);
          micLevel = rms;
          updateLiveMicMeter(rms, true);
          if (nowOff - offlineLastSpeechTs >= 920) {
            const chunks = offlineUtteranceChunks;
            offlineSpeechActive = false;
            offlineUtteranceChunks = [];
            micLevel = 0;
            updateLiveMicMeter(rms, false);
            if (chunks.length >= 9) {
              const pcmBase64 = uint8ToBase64(concatUint8Arrays(chunks));
              runOfflineTurn({ pcmBase64 });
            }
          }
        } else {
          micPreRollChunks.push({ pcm: pcmOff, base64: '' });
          if (micPreRollChunks.length > 5) micPreRollChunks.shift();
          micLevel = 0;
          updateLiveMicMeter(rms, false);
        }
      }
      return;
    }

    if (!setupDone || !ws || ws.readyState !== WebSocket.OPEN) {
      micLevel = 0;
      updateLiveMicMeter(rms, false);
      return;
    }

    const now = performance.now();

    // Push-to-Talk mode: send mic audio ONLY while Space or PTT button is held
    if (listenMode === 'ptt') {
      if (pttPressed) {
        micLevel = rms;
        updateLiveMicMeter(rms, true);
        const base64 = uint8ToBase64(new Uint8Array(pcm));
        ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: { mimeType: 'audio/pcm;rate=16000', data: base64 }
            }
          })
        );
      } else {
        micLevel = 0;
        updateLiveMicMeter(rms, false);
        if (silenceTailRemaining > 0) {
          silenceTailRemaining--;
          ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 }
              }
            })
          );
          if (silenceTailRemaining === 0) {
            ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
            armTurnStallWatchdog('ptt_end');
          }
        }
      }
      return;
    }

    const baseThreshold = getNoiseGateRmsThreshold();
    const pcmCopy = new Uint8Array(pcm.slice(0));
    const base64 = uint8ToBase64(pcmCopy);

    // 0. Real-Time PC System Audio Bleed Cancellation (Anti-YouTube / Anti-Game Speaker Pickup)
    const bleed = detectSystemAudioBleed(rms, baseThreshold, now);
    if (bleed.isBleed) {
      micLevel = 0;
      updateLiveMicMeter(rms, false);
      if (now - lastSysBleedLogTs > 2500) {
        lastSysBleedLogTs = now;
        const sysBadge = document.getElementById('sysAudioStatusBadge');
        if (sysBadge) {
          sysBadge.textContent = `🔇 Som do PC/YouTube bloqueado (PC ${Math.round(bleed.sysPeak * 100)}% · corr ${Math.round(bleed.corr * 100)}%)`;
        }
      }
      if (now - lastSpeechChunkTs > 950 && utteranceGateState !== 'idle') {
        if (utteranceAudioSent && silenceTailRemaining > 0) {
          silenceTailRemaining = 0;
        }
        resetUtteranceGate();
      }
      // Keep Gemini Live VAD clock alive with clean digital silence while PC audio bleeds
      ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 } } }));
      return;
    }

    // 1. Spectral EchoGuard Barge-in (Brahma-Echo + Mark-LVII): drops speaker echo, cuts playback cleanly on real user voice!
    if (isAssistantSpeaking) {
      const bargeThr = Math.max(0.028, baseThreshold * 2.0);
      const spectralVoice = rms >= bargeThr && isVoiceLike !== false && echoGuard.isUserSpeech(pcmCopy, 16000, rms);
      if (spectralVoice) {
        bargeInHits++;
        bargeInPreRoll.push({ pcm: pcmCopy, base64 });
        if (bargeInPreRoll.length > 6) bargeInPreRoll.shift();
        if (bargeInHits >= 2 && now - bargeInLastTs > 650) {
          bargeInLastTs = now;
          const preroll = bargeInPreRoll;
          bargeInPreRoll = [];
          interruptAssistantLocally();
          resetUtteranceGate();
          const hasProfiles = Boolean(voiceIdState?.enabled && voiceIdState?.profiles?.length > 0);
          if (hasProfiles && voiceIdState.rejectUnknown) {
            utteranceGateState = 'verifying';
            utteranceStartedAt = now;
            utterancePendingFrames.push(...preroll);
          } else {
            for (const blk of preroll) {
              ws.send(
                JSON.stringify({
                  realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: blk.base64 } }
                })
              );
              utteranceAudioSent = true;
            }
          }
        }
      } else {
        bargeInHits = Math.max(0, bargeInHits - 1);
        if (bargeInHits === 0) bargeInPreRoll = [];
        // Continuous zero-PCM clock while assistant speaks (Brahma-Echo smoothness!)
        ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 } } }));
      }
      micLevel = 0;
      updateLiveMicMeter(rms, false);
      return;
    }

    // 2. Echo Tail: drop lingering speaker decay via EchoGuard (real voice breaks early immediately!)
    if (now < echoTailUntil) {
      const tailThr = Math.max(0.022, baseThreshold * 1.5);
      if (rms < tailThr || isVoiceLike === false || !echoGuard.isUserSpeech(pcmCopy, 16000, rms)) {
        ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 } } }));
        micLevel = 0;
        updateLiveMicMeter(rms, false);
        return;
      }
      echoTailUntil = 0;
    }

    // 3. Adaptive Near-Field Speech Gate (smooth holdover, never drops soft PT-BR starts or short phrases!)
    const effectiveThreshold = Math.max(0.0045, baseThreshold);
    const wasClosed = now > gateOpenUntil;
    const opensGate = wasClosed ? rms >= effectiveThreshold : rms >= effectiveThreshold * 0.62;
    const hasProfiles = Boolean(voiceIdState?.enabled && voiceIdState?.profiles?.length > 0);
    const trustedRecentOwner =
      lastVerifiedOwnerTs > 0 && Date.now() - lastVerifiedOwnerTs < 40000 && consecutiveUnknownVoiceCount === 0;
    const pcAudioActive = lastSysPeakNow >= 0.014;
    // Zero-latency direct streaming during active quiet conversation with verified owner;
    // strict pre-send biometric hold activates automatically whenever PC/YouTube audio is playing or speaker is unverified!
    const holdPreSend = hasProfiles && voiceIdState.rejectUnknown && (pcAudioActive || !trustedRecentOwner);

    if (opensGate) {
      gateOpenUntil = now + 720;
      lastSpeechChunkTs = now;
      silenceTailRemaining = 12;
      if (wasClosed && micPreRollChunks.length > 0) {
        const preItems = micPreRollChunks;
        micPreRollChunks = [];
        if (holdPreSend) {
          if (utteranceGateState === 'idle') {
            utteranceGateState = 'verifying';
            utteranceStartedAt = now;
            utterancePendingFrames = [];
            utteranceVoiceFrames = 0;
          }
          if (utteranceGateState === 'verifying') {
            utterancePendingFrames.push(...preItems);
          } else if (utteranceGateState === 'allowed') {
            for (const pre of preItems) {
              ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: pre.base64 } } }));
              utteranceAudioSent = true;
            }
          }
        } else {
          for (const pre of preItems) {
            ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: pre.base64 } } }));
            utteranceAudioSent = true;
          }
        }
      }
    }

    if (now > gateOpenUntil) {
      micPreRollChunks.push({ pcm: pcmCopy, base64 });
      if (micPreRollChunks.length > 5) micPreRollChunks.shift();
      micLevel = 0;
      updateLiveMicMeter(rms, false);

      // CRITICAL: If user finished a short phrase (e.g. "Oi Tattoo", "Que horas são?") while still in 'verifying',
      // trigger speaker verification NOW instead of letting it expire silently!
      if (utteranceGateState === 'verifying' && !speakerIdInFlight && utterancePendingFrames.length >= 6) {
        const seq = ++utteranceVerifySeq;
        verifyUtteranceSpeakerGate(seq, utterancePendingFrames.slice(), true, utteranceVoiceFrames);
        return;
      }

      // Continuous zero-PCM clock (Brahma-Echo & Jarvis smoothness):
      // Full-rate silence right after speech so Gemini VAD closes turns crisply, then 80ms heartbeat silence while quiet so the Live VAD clock never stalls!
      if (utteranceAudioSent && silenceTailRemaining > 0) {
        silenceTailRemaining--;
        ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 }
            }
          })
        );
        if (silenceTailRemaining === 0) {
          if (utteranceVoiceFrames >= 10) {
            armTurnStallWatchdog('gate_end');
          }
          utteranceAudioSent = false;
        }
      } else {
        silenceKeepAliveCounter = (silenceKeepAliveCounter + 1) & 1;
        if (silenceKeepAliveCounter === 0) {
          ws.send(
            JSON.stringify({
              realtimeInput: {
                audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 }
              }
            })
          );
        }
      }

      // Fast recovery after blocked noise (850ms) and natural pause tolerance after verified speech (1.8s)
      const resetDelay = utteranceGateState === 'blocked' ? 850 : 1800;
      if (utteranceGateState !== 'idle' && !speakerIdInFlight && now - lastSpeechChunkTs > resetDelay) {
        resetUtteranceGate();
      }
      return;
    }

    // Active speech passed acoustic + anti-YouTube gates!
    micLevel = rms;
    updateLiveMicMeter(rms, true);

    if (holdPreSend) {
      if (utteranceGateState === 'idle') {
        utteranceGateState = 'verifying';
        utteranceStartedAt = now;
        utterancePendingFrames = [];
        utteranceVoiceFrames = 0;
      }

      if (utteranceGateState === 'blocked') {
        return;
      }

      if (utteranceGateState === 'verifying') {
        utterancePendingFrames.push({ pcm: pcmCopy, base64 });
        if (opensGate) utteranceVoiceFrames++;
        if (utterancePendingFrames.length > 44) utterancePendingFrames.shift();

        // Wait for REAL voice frames (not silent preRoll!) before running neural verification (~10-30ms CPU latency)
        const elapsed = now - utteranceStartedAt;
        if (!speakerIdInFlight && (utteranceVoiceFrames >= 9 || (elapsed >= 600 && utteranceVoiceFrames >= 6))) {
          const seq = ++utteranceVerifySeq;
          verifyUtteranceSpeakerGate(seq, utterancePendingFrames.slice(), false, utteranceVoiceFrames);
        }
        return;
      }
    }

    if (hasProfiles && rms >= 0.009) {
      liveSpeakerPcmChunks.push(pcmCopy);
      if (liveSpeakerPcmChunks.length > 36) liveSpeakerPcmChunks.shift();
      const nowMs = Date.now();
      if (liveSpeakerPcmChunks.length >= 20 && !speakerIdInFlight && nowMs - lastSpeakerIdTs >= 3200) {
        const batch = liveSpeakerPcmChunks.slice(-26);
        liveSpeakerPcmChunks = [];
        identifyLiveSpeakerBatch(batch);
      }
    }

    ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: 'audio/pcm;rate=16000',
            data: base64
          }
        }
      })
    );
    utteranceAudioSent = true;
  };

  source.connect(micWorkletNode);
  micWorkletNode.connect(micSilentGain);
  micSilentGain.connect(micAudioCtx.destination);
}

function stopMicrophone() {
  micLevel = 0;
  lastRawMicRms = 0;
  resetUtteranceGate();
  stopSystemAudioMonitor();
  if (micSilentGain) {
    try { micSilentGain.disconnect(); } catch {}
    micSilentGain = null;
  }
  if (micWorkletNode) {
    try {
      micWorkletNode.disconnect();
    } catch {}
    micWorkletNode = null;
  }
  if (micAudioCtx) {
    micAudioCtx.close().catch(() => {});
    micAudioCtx = null;
  }
  if (micStream) {
    micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }
}

// Real-Time Eyes ("Olhos em Tempo Real") — Smart Frame-Diff Live Monitor Vision
async function populateMonitorSources() {
  if (!visionMonitorSelect) return;
  try {
    if (!window.auraDesktop?.getScreenSources) {
      visionMonitorSelect.innerHTML = '<option value="">Monitor do navegador</option>';
      return;
    }
    const sources = await window.auraDesktop.getScreenSources();
    const current = selectedVisionSourceId || '';
    visionMonitorSelect.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = sources[0]?.label ? `Principal (${sources[0].label})` : 'Monitor Principal';
    visionMonitorSelect.appendChild(autoOpt);

    for (const s of sources) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.label || s.name;
      visionMonitorSelect.appendChild(opt);
    }

    if (current && sources.some((s) => s.id === current)) {
      visionMonitorSelect.value = current;
      const found = sources.find((s) => s.id === current);
      visionSourceLabel = found?.label || found?.name || 'Monitor';
    } else {
      visionMonitorSelect.value = '';
      visionSourceLabel = sources[0]?.label || sources[0]?.name || 'Monitor Principal';
    }
  } catch {
    // ignore
  }
}

function computeFrameDiffScore(videoEl) {
  if (!visionDiffCanvas || !videoEl?.videoWidth) return 99;
  const dw = 32;
  const dh = 18;
  if (visionDiffCanvas.width !== dw) visionDiffCanvas.width = dw;
  if (visionDiffCanvas.height !== dh) visionDiffCanvas.height = dh;
  const dctx = visionDiffCanvas.getContext('2d', { willReadFrequently: true });
  dctx.drawImage(videoEl, 0, 0, dw, dh);
  const data = dctx.getImageData(0, 0, dw, dh).data;
  const count = dw * dh;
  const cur = new Uint8Array(count);
  let sumDiff = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    const luma = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    cur[i] = luma;
    if (visionPrevLuma) {
      sumDiff += Math.abs(luma - visionPrevLuma[i]);
    }
  }
  const score = visionPrevLuma ? sumDiff / count : 100;
  visionPrevLuma = cur;
  return score;
}

function captureCurrentVisionFrameBase64(highRes = false) {
  if (!screenStream || !screenVideo?.videoWidth || !screenVideo?.videoHeight) return null;
  // Live WS stream uses ultra-light 480px (~10KB) so audio latency stays low; Brain tasks use crisp 1280px!
  const maxW = highRes ? 1280 : 480;
  const scale = Math.min(1, maxW / screenVideo.videoWidth);
  const w = Math.max(160, Math.round(screenVideo.videoWidth * scale));
  const h = Math.max(90, Math.round(screenVideo.videoHeight * scale));
  screenCanvas.width = w;
  screenCanvas.height = h;
  const ctx = screenCanvas.getContext('2d');
  ctx.drawImage(screenVideo, 0, 0, w, h);
  const quality = highRes ? 0.72 : 0.42;
  const dataUrl = screenCanvas.toDataURL('image/jpeg', quality);
  const base64 = dataUrl.split(',')[1] || '';
  return { base64, width: w, height: h };
}

function syncVisionFrameToServer({ base64, width, height, active = true }) {
  if (visionSyncInFlight && active) return;
  visionSyncInFlight = true;
  fetch('/api/vision/frame', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(
      active
        ? {
            active: true,
            base64,
            mimeType: 'image/jpeg',
            width,
            height,
            sourceName: visionSourceLabel
          }
        : { active: false }
    )
  })
    .catch(() => {})
    .finally(() => {
      visionSyncInFlight = false;
    });
}

function captureAndBroadcastVisionFrame({ force = false, highRes = false, reason = 'tick' } = {}) {
  if (!screenStream || !screenVideo?.videoWidth) return null;
  const now = Date.now();

  // Audio ALWAYS wins: skip periodic background video ticks while assistant is speaking or user is mid-sentence
  const isSpeakingNow = isAssistantSpeaking || now < gateOpenUntil;
  if (!force && (isSpeakingNow || isHandlingToolCall)) {
    return null;
  }

  const diffScore = computeFrameDiffScore(screenVideo);
  const heartbeatMs = Math.max(10000, visionIntervalMs * 3);
  const changed = diffScore >= 3.5;
  const heartbeatDue = now - visionLastSendTs >= heartbeatMs;

  if (!force && !changed && !heartbeatDue) {
    return null;
  }

  const wantHighRes = Boolean(highRes || reason === 'brain_task' || reason === 'snap' || reason === 'tool_done');
  const captured = captureCurrentVisionFrameBase64(wantHighRes);
  if (!captured || !captured.base64) return null;

  visionLastFrameB64 = captured.base64;
  visionLastFrameTs = now;
  visionLastSendTs = now;
  visionFramesSent += 1;

  const liveOpen = Boolean(ws && ws.readyState === WebSocket.OPEN && setupDone);
  const explicitWsPush =
    reason === 'snap' ||
    reason === 'start' ||
    reason === 'already_on' ||
    reason === 'text_turn' ||
    reason === 'speech_start' ||
    reason === 'tool_done';
  // Keep Live WS video fresh on real UI changes (4s throttle, 12s keep-fresh) while preserving sub-second voice latency
  const wsVideoDue = explicitWsPush || (now - visionLastWsSendTs >= 4000 && (changed || now - visionLastWsSendTs >= 12000));
  if (liveOpen && reason !== 'brain_task' && wsVideoDue && (ws.bufferedAmount || 0) < 48 * 1024) {
    try {
      ws.send(
        JSON.stringify({
          realtimeInput: {
            video: {
              mimeType: 'image/jpeg',
              data: captured.base64
            }
          }
        })
      );
      visionLastWsSendTs = now;
      visionLiveFramesThisSession += 1;
    } catch {}
  }

  // If context compression fell back to off, silently rotate Live session before video tokens bloat latency
  if (
    disableCompressionFallback &&
    visionLiveFramesThisSession >= 65 &&
    sessionActive &&
    !isAssistantSpeaking &&
    !isHandlingToolCall &&
    now > gateOpenUntil
  ) {
    visionLiveFramesThisSession = 0;
    scheduleSeamlessReconnect('Mantendo voz rápida...', 250);
  }

  orb3d.triggerVisionPulse();

  if (force || now - visionLastServerSyncTs >= 3500) {
    visionLastServerSyncTs = now;
    syncVisionFrameToServer({
      active: true,
      base64: captured.base64,
      width: captured.width,
      height: captured.height
    });
  }

  if (screenBadgeText) {
    screenBadgeText.textContent = liveOpen
      ? `👁️ AO VIVO · ${captured.width}x${captured.height}`
      : `👁️ Olhos prontos · ${captured.width}x${captured.height}`;
  }
  if (visionMetaStatus) {
    const tag = reason === 'speech_start' ? 'foco na fala' : reason === 'snap' ? 'captura manual' : changed ? 'tela atualizada' : 'monitorando';
    visionMetaStatus.textContent = `${visionSourceLabel} · ${captured.width}x${captured.height} · ${visionFramesSent} quadros (${tag})`;
  }
  return captured;
}

function restartVisionTimer() {
  if (screenInterval) {
    clearInterval(screenInterval);
    screenInterval = null;
  }
  if (!screenStream) return;
  screenInterval = setInterval(() => {
    captureAndBroadcastVisionFrame({ force: false, highRes: false, reason: 'tick' });
  }, visionIntervalMs);
}

async function startScreenShare({ silent = false } = {}) {
  if (screenStream) {
    await captureAndBroadcastVisionFrame({ force: true, highRes: true, reason: 'already_on' });
    return { ok: true, alreadyActive: true, message: 'Meus olhos já estão abertos vendo seu monitor com quadro atualizado!' };
  }

  try {
    if (window.auraDesktop?.setVisionSource) {
      await window.auraDesktop.setVisionSource(selectedVisionSourceId || '');
    }

    screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 3, max: 6 } },
      audio: false
    });
    screenVideo.srcObject = screenStream;
    try {
      await screenVideo.play();
    } catch {}

    visionPrevLuma = null;
    visionLastSendTs = 0;
    visionLastWsSendTs = 0;
    visionLastServerSyncTs = 0;

    screenPreviewWrap.classList.remove('hidden');
    screenBtn.classList.add('active');
    screenBtnLabel.textContent = '👁️ Olhos Ativos';
    if (visionStatusBadge) {
      visionStatusBadge.textContent = '👁️ Vendo monitor ao vivo';
      visionStatusBadge.classList.add('active');
    }
    if (visionSnapBtn) visionSnapBtn.disabled = false;

    const [videoTrack] = screenStream.getVideoTracks();
    const trackLabel = videoTrack?.label || '';
    if (trackLabel && !visionSourceLabel) visionSourceLabel = trackLabel;
    videoTrack.addEventListener('ended', () => stopScreenShare({ notifyServer: true }));

    // Wait briefly for video dimensions then send an immediate sharp frame
    const waitStart = Date.now();
    while ((!screenVideo.videoWidth || !screenVideo.videoHeight) && Date.now() - waitStart < 1500) {
      await new Promise((r) => setTimeout(r, 60));
    }
    captureAndBroadcastVisionFrame({ force: true, highRes: false, reason: 'start' });
    restartVisionTimer();
    updateOrbState();
    logLiveDiagnostic(`Olhos em tempo real ligados (${visionSourceLabel}, ${Math.round(visionIntervalMs / 1000)}s)`);
    emitDebug('vision_started', { source: visionSourceLabel, intervalMs: visionIntervalMs });
    if (!silent) playUiChime('unmute');
    return { ok: true, message: 'Olhos abertos! Agora estou vendo tudo no seu monitor em tempo real.' };
  } catch (err) {
    stopScreenShare({ notifyServer: true });
    return { ok: false, error: err?.message || 'Não foi possível capturar a tela do monitor.' };
  }
}

function stopScreenShare({ notifyServer = true } = {}) {
  const wasActive = Boolean(screenStream);
  if (screenInterval) {
    clearInterval(screenInterval);
    screenInterval = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach((t) => t.stop());
    screenStream = null;
  }
  visionPrevLuma = null;
  visionLastFrameB64 = '';
  visionLastFrameTs = 0;
  screenVideo.srcObject = null;
  screenPreviewWrap.classList.add('hidden');
  screenBtn.classList.remove('active');
  screenBtnLabel.textContent = '👁️ Ligar Olhos';
  if (visionStatusBadge) {
    visionStatusBadge.textContent = '👁️ Olhos desligados';
    visionStatusBadge.classList.remove('active');
  }
  if (visionSnapBtn) visionSnapBtn.disabled = true;
  if (visionMetaStatus) {
    visionMetaStatus.textContent = 'Atalho global: Alt+V · Diga "Tattoo, abre os olhos" ou "o que está na minha tela?"';
  }
  if (notifyServer && wasActive) {
    syncVisionFrameToServer({ active: false });
    logLiveDiagnostic('Olhos em tempo real desligados');
    emitDebug('vision_stopped', { framesSent: visionFramesSent });
  }
  updateOrbState();
}

async function toggleScreenShare() {
  if (screenStream) {
    stopScreenShare({ notifyServer: true });
    playUiChime('mute');
    return;
  }
  const res = await startScreenShare({ silent: false });
  if (!res.ok) {
    showError(res.error || 'Não foi possível ligar os olhos na tela.');
  }
}

function encodeInt16ChunksToWavBase64(chunks, sampleRate = 16000) {
  let totalBytes = 0;
  for (const c of chunks) totalBytes += c.byteLength;
  const buf = new ArrayBuffer(44 + totalBytes);
  const view = new DataView(buf);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalBytes, true);

  const out = new Uint8Array(buf, 44);
  let offset = 0;
  for (const c of chunks) {
    const bytes = c instanceof Uint8Array ? c : new Uint8Array(c.buffer, c.byteOffset, c.byteLength);
    out.set(bytes, offset);
    offset += bytes.byteLength;
  }
  return uint8ToBase64(new Uint8Array(buf));
}

function clearTranslatorTtsState(holdMs = 250) {
  if (translatorTtsWatchdog) {
    clearTimeout(translatorTtsWatchdog);
    translatorTtsWatchdog = null;
  }
  activeTranslatorUtterance = null;
  translatorSpeakingTts = false;
  if (holdMs > 0) {
    translatorHoldUntil = Math.max(translatorHoldUntil, performance.now() + holdMs);
  }
}

async function speakWithPocketTtsLocal(text) {
  if (isAssistantSpeaking && !offlineVoiceMode) return false;
  const res = await fetch('/api/local-tts/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      voice: config?.pocketTtsVoice || 'rafael',
      format: 'pcm24k'
    })
  });
  const data = await res.json();
  if (!data?.ok || !data.audioBase64) return false;
  await ensurePlaybackContext();
  playPcm24kChunk(data.audioBase64);
  return { ok: true, durationSec: Number(data.durationSec || 2), latencyMs: data.latencyMs || 0 };
}

function speakTranslatedTextPtBr(text) {
  if (!text) return;
  // Prefer local Kyutai Pocket TTS natural PT-BR neural voice when enabled!
  if (config?.usePocketTtsTranslator !== false) {
    translatorSpeakingTts = true;
    speakWithPocketTtsLocal(text)
      .then((res) => {
        if (res && res.ok) {
          const holdMs = Math.max(900, Math.round((res.durationSec || 2) * 1000) + 320);
          setTimeout(() => clearTranslatorTtsState(280), holdMs);
        } else {
          speakTranslatedTextFallbackSynth(text);
        }
      })
      .catch(() => speakTranslatedTextFallbackSynth(text));
    return;
  }
  speakTranslatedTextFallbackSynth(text);
}

function speakTranslatedTextFallbackSynth(text) {
  if (!text || !window.speechSynthesis) return;
  try {
    clearTranslatorTtsState(0);
    const wasSpeaking = window.speechSynthesis.speaking || window.speechSynthesis.pending;
    if (wasSpeaking) {
      window.speechSynthesis.cancel();
    }

    const doSpeak = () => {
      if (!translatorActive && !screenTranslatorActive && !readingAloudOneShot) {
        clearTranslatorTtsState(0);
        return;
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'pt-BR';
      utter.rate = 1.15;
      utter.volume = Math.max(0.15, Math.min(1.0, voiceVolume));
      const voices = window.speechSynthesis.getVoices();
      const ptVoice =
        voices.find((v) => v.lang && v.lang.toLowerCase() === 'pt-br' && /antonio|francisca|daniel|maria/i.test(v.name)) ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-br')) ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
      if (ptVoice) utter.voice = ptVoice;

      // Retain strong reference so Chromium GC never drops the utterance before onend fires!
      activeTranslatorUtterance = utter;
      translatorSpeakingTts = true;

      // Mandatory safety watchdog: if Electron/Chromium speechSynthesis never fires onend, never freeze the translator!
      const maxSpeechMs = Math.min(14000, Math.max(4000, text.length * 90 + 2500));
      translatorTtsWatchdog = setTimeout(() => {
        if (activeTranslatorUtterance === utter) {
          try {
            window.speechSynthesis.cancel();
          } catch {}
          clearTranslatorTtsState(200);
        }
      }, maxSpeechMs);

      utter.onstart = () => {
        translatorSpeakingTts = true;
        translatorPcmChunks = [];
        translatorHasVoiceInBuf = false;
      };
      utter.onend = () => {
        if (activeTranslatorUtterance === utter) {
          clearTranslatorTtsState(320);
        }
      };
      utter.onerror = () => {
        if (activeTranslatorUtterance === utter) {
          clearTranslatorTtsState(200);
        }
      };

      window.speechSynthesis.speak(utter);
    };

    if (wasSpeaking) {
      setTimeout(doSpeak, 40);
    } else {
      doSpeak();
    }
  } catch {
    clearTranslatorTtsState(0);
  }
}

// --- Exclusive Tool Mode Coordinator (prevents tools from fighting for CPU/audio!) ---
function stopExclusiveTools(exceptMode = '') {
  if (exceptMode !== 'screen_translator' && screenTranslatorActive) {
    stopScreenSubtitleTranslator();
  }
  if (exceptMode !== 'audio_translator' && translatorActive) {
    stopAudioTranslator();
  }
}

function speakReadingText(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  appendTranscriptBubble('assistant', `📖 ${clean}`);
  if (ws && ws.readyState === WebSocket.OPEN && setupDone && !offlineVoiceMode) {
    try {
      ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `[MODO_LEITURA_LITERAL] LEIA EM VOZ ALTA EXATAMENTE O TEXTO ABAIXO PARA O USUÁRIO, PALAVRA POR PALAVRA, SEM RESUMIR E SEM EXPLICAR:\n\n${clean.slice(0, 4500)}`
                  }
                ]
              }
            ],
            turnComplete: true
          }
        })
      );
      return;
    } catch {}
  }
  if (window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean.slice(0, 4500));
      utter.lang = 'pt-BR';
      utter.rate = 1.05;
      utter.volume = Math.max(0.2, Math.min(1.0, voiceVolume));
      const voices = window.speechSynthesis.getVoices() || [];
      const ptVoice =
        voices.find((v) => v.lang && v.lang.toLowerCase() === 'pt-br') ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
      if (ptVoice) utter.voice = ptVoice;
      window.speechSynthesis.speak(utter);
    } catch {}
  }
}

function startScreenSubtitleTranslator() {
  if (screenTranslatorActive) {
    return { ok: true, message: 'O tradutor visual de legendas na tela já está ligado!' };
  }
  stopExclusiveTools('screen_translator');
  activeToolMode = 'screen_translator';
  screenTranslatorActive = true;
  screenTranslatorInFlight = false;
  screenTranslatorHistory = [];
  if (screenTranslatorBtn) {
    screenTranslatorBtn.classList.add('active');
    screenTranslatorBtn.innerHTML = '<span>🌐 Traduzindo tela...</span>';
  }
  window.auraDesktop?.pushLiveSubtitle?.({
    mode: 'translator',
    title: '🌐 Tradutor Visual de Legendas (Ao Vivo)',
    text: '🌐 Tradutor visual de legendas ativo — observando a tela...'
  });
  if (window.auraDesktop?.toggleLyrics) {
    window.auraDesktop.toggleLyrics(true).catch(() => {});
  }
  playUiChime('unmute');

  const tick = async () => {
    if (!screenTranslatorActive || screenTranslatorInFlight || translatorSpeakingTts) return;
    screenTranslatorInFlight = true;
    try {
      const res = await fetch('/api/vision/read-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'subtitle_tick',
          recentLines: screenTranslatorHistory.slice(-4)
        })
      });
      const data = await res.json();
      if (!screenTranslatorActive) return;
      if (data?.ok && !data.silent && data.text) {
        const clean = String(data.text).trim();
        const norm = clean.toLowerCase().replace(/[^a-z0-9\u00C0-\u017F]+/g, ' ').trim();
        const alreadySpoken = screenTranslatorHistory.some((prev) => {
          const pn = prev.toLowerCase().replace(/[^a-z0-9\u00C0-\u017F]+/g, ' ').trim();
          return pn === norm || (norm.length > 14 && (pn.includes(norm) || norm.includes(pn)));
        });
        if (clean && !alreadySpoken) {
          screenTranslatorHistory.push(clean);
          if (screenTranslatorHistory.length > 6) screenTranslatorHistory.shift();
          appendTranscriptBubble('assistant', `🌐 ${clean}`);
          window.auraDesktop?.pushLiveSubtitle?.({ mode: 'translator', text: clean });
          speakTranslatedTextPtBr(clean);
        }
      }
    } catch {} finally {
      screenTranslatorInFlight = false;
    }
  };

  tick();
  screenTranslatorTimer = setInterval(tick, 2600);
  return { ok: true, message: 'Tradutor visual de legendas e textos na tela ligado! Vou ler em voz alta tudo que aparecer em outro idioma.' };
}

function stopScreenSubtitleTranslator() {
  if (screenTranslatorTimer) {
    clearInterval(screenTranslatorTimer);
    screenTranslatorTimer = null;
  }
  screenTranslatorActive = false;
  screenTranslatorInFlight = false;
  if (activeToolMode === 'screen_translator') activeToolMode = 'idle';
  if (screenTranslatorBtn) {
    screenTranslatorBtn.classList.remove('active');
    screenTranslatorBtn.innerHTML = '<span>🌐 Legendas Tela</span>';
  }
  if (!translatorActive && window.auraDesktop?.toggleLyrics) {
    window.auraDesktop.toggleLyrics(false).catch(() => {});
  }
  playUiChime('mute');
  return { ok: true, message: 'Tradutor visual de legendas na tela desligado.' };
}

async function readScreenOrTabNow({ mode = 'tab', translate = false } = {}) {
  if (readScreenBtn) readScreenBtn.disabled = true;
  if (readAgBtn) readAgBtn.disabled = true;
  try {
    if (mode === 'clipboard') {
      const res = await fetch('/api/tool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'pc_system', args: { action: 'read_clipboard' } })
      });
      const data = await res.json();
      const txt = String(data?.text || data?.message || '').trim();
      if (!data?.ok || !txt) {
        appendTranscriptBubble('tool', `⚠ Modo Leitura: ${data?.error || 'Área de transferência vazia.'}`);
        return { ok: false, error: data?.error || 'Área de transferência vazia.' };
      }
      speakReadingText(txt);
      return { ok: true, text: txt };
    }
    const apiMode =
      mode === 'tab' ? (translate ? 'translate_tab' : 'tab') : translate ? 'translate' : 'read';
    const focus =
      mode === 'antigravity'
        ? 'a última resposta ou mensagem visível na janela do Antigravity (ignore menus e bastidores)'
        : '';
    const res = await fetch('/api/vision/read-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: apiMode, focus, translate })
    });
    const data = await res.json();
    const txt = String(data?.text || data?.message || '').trim();
    if (!data?.ok || !txt) {
      appendTranscriptBubble('tool', `⚠ Modo Leitura: ${data?.error || 'Não encontrei texto legível.'}`);
      return { ok: false, error: data?.error || 'Não encontrei texto legível.' };
    }
    speakReadingText(txt);
    return { ok: true, text: txt };
  } catch (err) {
    appendTranscriptBubble('tool', `⚠ Erro no Modo Leitura: ${err?.message || err}`);
    return { ok: false, error: err?.message || String(err) };
  } finally {
    if (readScreenBtn) readScreenBtn.disabled = false;
    if (readAgBtn) readAgBtn.disabled = false;
  }
}

async function dispatchTranslatorSegment(chunks) {
  if (!translatorActive || chunks.length === 0) return;
  translatorInFlight = true;
  try {
    const wavB64 = encodeInt16ChunksToWavBase64(chunks, 16000);
    const recentContext = translatorRecentHistory.slice(-2).join(' | ');
    const res = await fetch('/api/translate-audio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64: wavB64, recentContext })
    });
    const data = await res.json();
    if (!translatorActive) return;

    if (!data.ok) {
      translatorErrorCount++;
      emitDebug('translator_error', { error: data.error || 'unknown', count: translatorErrorCount });
      if (translatorErrorCount === 1 || translatorErrorCount % 5 === 0) {
        appendTranscriptBubble('tool', `⚠ Tradutor: ${data.error || 'falha temporária na API'}`);
      }
      return;
    }

    translatorErrorCount = 0;
    if (!data.silent && data.text) {
      const clean = data.text.trim();
      if (clean) {
        translatorRecentHistory.push(clean);
        if (translatorRecentHistory.length > 6) translatorRecentHistory.shift();
        appendTranscriptBubble('assistant', `🎮 ${clean}`);
        window.auraDesktop?.pushLiveSubtitle?.({ mode: 'translator', text: clean });
        speakTranslatedTextPtBr(clean);
      }
    }
  } catch (err) {
    translatorErrorCount++;
    emitDebug('translator_exception', { error: String(err?.message || err) });
  } finally {
    translatorInFlight = false;
  }
}

// Simultaneous Real-Time PC Audio & Game Voice Translator (Stateless WAV Chunks — Never Freezes!)
async function startAudioTranslator() {
  if (translatorActive) return { ok: true, alreadyRunning: true };
  if (!config?.apiKey) {
    openSettings();
    return { ok: false, error: 'Chave da Gemini API não configurada.' };
  }
  stopExclusiveTools('audio_translator');
  activeToolMode = 'audio_translator';

  try {
    translatorStream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: 160, height: 90, frameRate: 1 },
      audio: true
    });

    const audioTracks = translatorStream.getAudioTracks();
    if (audioTracks.length === 0) {
      stopAudioTranslator();
      return { ok: false, error: 'Não foi possível capturar o áudio interno do PC.' };
    }
    audioTracks[0].addEventListener('ended', stopAudioTranslator);

    const audioOnlyStream = new MediaStream(audioTracks);
    translatorKeepAliveAudio = document.createElement('audio');
    translatorKeepAliveAudio.muted = true;
    translatorKeepAliveAudio.srcObject = audioOnlyStream;
    translatorKeepAliveAudio.play().catch(() => {});

    translatorAudioCtx = new AudioContext();
    if (translatorAudioCtx.state === 'suspended') {
      await translatorAudioCtx.resume();
    }
    await translatorAudioCtx.audioWorklet.addModule('/audio-processor.js?v=43');
    const src = translatorAudioCtx.createMediaStreamSource(audioOnlyStream);
    translatorWorklet = new AudioWorkletNode(translatorAudioCtx, 'mic-pcm-processor');
    translatorSilentGain = translatorAudioCtx.createGain();
    translatorSilentGain.gain.value = 0;

    src.connect(translatorWorklet);
    translatorWorklet.connect(translatorSilentGain);
    translatorSilentGain.connect(translatorAudioCtx.destination);

    translatorActive = true;
    translatorDetectedAudio = false;
    translatorPcmChunks = [];
    translatorHasVoiceInBuf = false;
    translatorQuietStreak = 0;
    translatorInFlight = false;
    translatorErrorCount = 0;
    clearTranslatorTtsState(0);
    translatorRecentHistory = [];
    translatorHoldUntil = performance.now() + 1200;
    // Warm up speechSynthesis voices list early on Windows/Electron
    try {
      window.speechSynthesis?.getVoices?.();
    } catch {}
    emitDebug('translator_started', {
      audioTracks: audioTracks.length,
      trackLabel: audioTracks[0]?.label || '',
      sampleRate: translatorAudioCtx.sampleRate
    });

    translatorWorklet.port.onmessage = (ev) => {
      const { type, pcm, rms } = ev.data;
      if (type !== 'audio' || !translatorActive) return;

      const now = performance.now();
      // Pause loopback capture while Tattoo or TTS is speaking to prevent echo loop
      if (isAssistantSpeaking || translatorSpeakingTts || now < translatorHoldUntil) {
        translatorPcmChunks = [];
        translatorHasVoiceInBuf = false;
        translatorQuietStreak = 0;
        return;
      }

      if (rms >= 0.0014) {
        if (!translatorDetectedAudio) {
          translatorDetectedAudio = true;
          emitDebug('translator_audio_detected', { rms: Math.round(rms * 10000) / 10000 });
          appendTranscriptBubble('tool', '🔊 Som do PC detectado — traduzindo falas continuamente em voz alta!');
        }
        translatorHasVoiceInBuf = true;
        translatorQuietStreak = 0;
        translatorPcmChunks.push(new Uint8Array(pcm));
      } else if (translatorHasVoiceInBuf) {
        translatorQuietStreak++;
        translatorPcmChunks.push(new Uint8Array(pcm));
      }

      // Send chunk when (40ms per chunk):
      // 1) Natural pause (400ms = 10 quiet chunks after >= 1.0s = 25 chunks of speech), OR
      // 2) Continuous speech reached 3.0s (75 chunks of 40ms)
      const naturalPause = translatorHasVoiceInBuf && translatorPcmChunks.length >= 25 && translatorQuietStreak >= 10;
      const maxWindow = translatorHasVoiceInBuf && translatorPcmChunks.length >= 75;

      if ((naturalPause || maxWindow) && !translatorInFlight) {
        const batch = translatorPcmChunks;
        translatorPcmChunks = [];
        translatorHasVoiceInBuf = false;
        translatorQuietStreak = 0;
        dispatchTranslatorSegment(batch);
      } else if (translatorPcmChunks.length > 100) {
        // Keep only the latest 3s if previous request is still finishing
        translatorPcmChunks = translatorPcmChunks.slice(-75);
      }
    };
  } catch (err) {
    stopAudioTranslator();
    return { ok: false, error: `Falha ao capturar som do sistema: ${err?.message || err}` };
  }

  if (audioTranslatorBtn) {
    audioTranslatorBtn.classList.add('active');
    audioTranslatorBtn.innerHTML = '<span>🔊 Traduzindo voz</span>';
  }
  playUiChime('translator');
  updateOrbState();
  startVisualizerLoop();

  appendTranscriptBubble('tool', '🎮 Tradutor contínuo por voz ligado (Modo Pyetro) — sem travar entre frases!');
  return { ok: true, status: 'TRADUTOR_VOZ_ATIVADO' };
}

function stopAudioTranslator() {
  const wasActive = translatorActive;
  translatorActive = false;
  translatorPcmChunks = [];
  translatorHasVoiceInBuf = false;
  translatorQuietStreak = 0;
  translatorInFlight = false;
  clearTranslatorTtsState(0);

  if (window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }

  if (translatorKeepAliveAudio) {
    try {
      translatorKeepAliveAudio.pause();
      translatorKeepAliveAudio.srcObject = null;
    } catch {}
    translatorKeepAliveAudio = null;
  }
  if (translatorSilentGain) {
    try {
      translatorSilentGain.disconnect();
    } catch {}
    translatorSilentGain = null;
  }
  if (translatorWorklet) {
    try {
      translatorWorklet.disconnect();
    } catch {}
    translatorWorklet = null;
  }
  if (translatorAudioCtx) {
    translatorAudioCtx.close().catch(() => {});
    translatorAudioCtx = null;
  }
  if (translatorStream) {
    translatorStream.getTracks().forEach((t) => t.stop());
    translatorStream = null;
  }

  if (audioTranslatorBtn) {
    audioTranslatorBtn.classList.remove('active');
    audioTranslatorBtn.innerHTML = '<span>🎮 Traduzir áudio</span>';
  }
  if (wasActive) {
    if (activeToolMode === 'audio_translator') activeToolMode = 'idle';
    if (!screenTranslatorActive && window.auraDesktop?.toggleLyrics) {
      window.auraDesktop.toggleLyrics(false).catch(() => {});
    }
    appendTranscriptBubble('tool', '🎮 Tradutor simultâneo por voz encerrado');
    updateOrbState();
  }
}

// Gemini Live Session Lifecycle
async function startSession() {
  if (sessionActive || sessionStarting) return;
  hideError();

  if (!config?.apiKey && !config?.fallbackLlmEnabled) {
    openSettings();
    showError('Cole sua chave da Gemini API nas configurações para começar.');
    return;
  }

  sessionStarting = true;
  try {
    await ensurePlaybackContext();
    await startMicrophone();
  } catch (err) {
    sessionStarting = false;
    showError(
      'Não foi possível acessar o microfone. Verifique a permissão do navegador/Windows e tente novamente.'
    );
    return;
  }
  sessionStarting = false;

  sessionActive = true;
  setupDone = false;
  isMuted = false;
  activeToolCalls = 0;
  isHandlingToolCall = false;
  disableProactivityFallback = false;
  disableCompressionFallback = false;
  disableThinkingConfigFallback = false;
  disableMediaResFallback = false;
  disableVadConfigFallback = false;
  disableNonBlockingFallback = false;
  const chosenInitial = pickActiveLiveModel();
  disableResumptionFallback = !/gemini-3|gemini-4/i.test(chosenInitial);
  visionLiveFramesThisSession = 0;
  pendingGoAwayReconnect = false;
  interruptedTurnDiscard = false;
  echoTailUntil = 0;
  bargeInHits = 0;
  bargeInPreRoll = [];
  currentTurnAssistantChunks = [];
  silentStallStreak = 0;
  autoReconnectAttempts = 0;
  toggleSessionBtn.classList.remove('btn-primary');
  toggleSessionBtn.classList.add('btn-danger');
  toggleSessionLabel.textContent = 'Encerrar voz';
  muteBtn.disabled = false;
  muteBtnLabel.textContent = 'Mutar';
  screenBtn.disabled = false;
  updateOrbState();
  startVisualizerLoop();

  const allowLocalOffline = Boolean(config?.fallbackLlmEnabled || config?.brainProvider === 'ollama');
  if (allowLocalOffline && (!navigator.onLine || !config?.apiKey || config?.brainProvider === 'ollama')) {
    enterOfflineVoiceMode(!navigator.onLine ? 'sem internet' : 'modo local selecionado', config?.brainProvider === 'ollama');
    return;
  }

  openLiveWebSocket();
}

function pickActiveLiveModel() {
  const now = Date.now();
  const candidates = Array.from(
    new Set([config?.model, ...LIVE_MODEL_LADDER].filter(Boolean))
  );
  for (const m of candidates) {
    const until = liveModelCooldowns.get(m) || 0;
    if (!until || now >= until) {
      liveModelCooldowns.delete(m);
      return m;
    }
  }
  return candidates[0] || PRIMARY_LIVE_MODEL;
}

function noteLiveModelFailure(model, code, reason = '') {
  const low = String(reason || '').toLowerCase();
  const isQuota = code === 1013 || /429|quota|resource_exhausted|rate.?limit/i.test(low);
  const isGone = /404|not.?found|not.?supported|permission|403/i.test(low);
  if (!isQuota && !isGone) return false;
  const coolMs = isGone ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000;
  liveModelCooldowns.set(model, Date.now() + coolMs);
  sessionResumptionHandle = '';
  const nextModel = pickActiveLiveModel();
  if (nextModel && nextModel !== model) {
    logLiveDiagnostic(`Alternando motor Live: ${model} → ${nextModel} (${isGone ? 'indisponível' : 'cota'})`);
    emitDebug('live_model_ladder_step', { from: model, to: nextModel, code, reason: String(reason || '').slice(0, 120) });
    return true;
  }
  return false;
}

function clearToolResponseWatchdog() {
  if (toolResponseWatchdog) {
    clearTimeout(toolResponseWatchdog);
    toolResponseWatchdog = null;
  }
}

function clearTurnStallWatchdog() {
  if (turnStallWatchdog) {
    clearTimeout(turnStallWatchdog);
    turnStallWatchdog = null;
  }
}

function armTurnStallWatchdog(reason = 'turn') {
  clearTurnStallWatchdog();
  if (!sessionActive || !setupDone) return;
  // Never disconnect/reconnect while sleeping in wakeword mode (silence is expected!)
  if (listenMode === 'wakeword' && !isWakeTurnAllowed() && reason !== 'text_turn') return;
  turnStallWatchdog = setTimeout(() => {
    turnStallWatchdog = null;
    if (listenMode === 'wakeword' && !isWakeTurnAllowed() && reason !== 'text_turn') return;
    if (sessionActive && setupDone && !isAssistantSpeaking && !isHandlingToolCall) {
      emitDebug('turn_stall_watchdog_fired', { reason, model: activeLiveModel });
      logLiveDiagnostic(`Sessão Live sem resposta por ${Math.round(TURN_STALL_LIMIT_MS / 1000)}s — reconectando...`);
      scheduleSeamlessReconnect('Destravando sessão de voz...', 250);
    }
  }, TURN_STALL_LIMIT_MS);
}

function clearGoAwayForceTimer() {
  if (goAwayForceTimer) {
    clearTimeout(goAwayForceTimer);
    goAwayForceTimer = null;
  }
}

function scheduleSeamlessReconnect(statusMsg = 'Renovando sessão de voz...', delayMs = 350) {
  if (!sessionActive) return;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  pendingGoAwayReconnect = false;
  clearGoAwayForceTimer();
  clearToolResponseWatchdog();
  clearTurnStallWatchdog();
  autoReconnectAttempts = Math.max(1, autoReconnectAttempts);
  setStatus(statusMsg, 'connecting');
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (sessionActive) openLiveWebSocket();
  }, delayMs);
}

function openLiveWebSocket() {
  if (!sessionActive) return;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  clearGoAwayForceTimer();
  clearToolResponseWatchdog();
  clearTurnStallWatchdog();
  pendingGoAwayReconnect = false;
  interruptedTurnDiscard = false;
  currentTurnAssistantChunks = [];
  silentStallStreak = 0;
  activeToolCalls = 0;
  isHandlingToolCall = false;
  if (ws) {
    try {
      ws.onclose = null;
      ws.onerror = null;
      ws.close(1000, 'Reconnecting');
    } catch {}
    ws = null;
  }

  setupDone = false;
  updateOrbState();

  activeLiveModel = pickActiveLiveModel();
  const isModernLive = /gemini-3|gemini-4/i.test(activeLiveModel);
  // Always use stable v1beta endpoint (v1alpha proactiveAudio drops inputTranscription and causes silent stalls on 2.5-flash-native-audio).
  // Client-side wakeword filtering handles sleep/wake cleanly and deterministically without breaking audio/tool calls!
  const useProactive = false;
  const useCompression = !disableCompressionFallback;
  const useResumption = !disableResumptionFallback && (isModernLive || Boolean(sessionResumptionHandle));
  const useThinkingZero = !isModernLive && !disableThinkingConfigFallback;
  const useMediaRes = isModernLive && !disableMediaResFallback;
  const endpoint = useProactive ? WS_ENDPOINT_V1ALPHA : WS_ENDPOINT_V1BETA;
  const url = `${endpoint}?key=${encodeURIComponent(config.apiKey)}`;
  if (modelSubtitle) {
    modelSubtitle.textContent = `${activeLiveModel} · Voz ${config.voiceName || 'Puck'}`;
  }
  updateLiveDiagStatus('conectando...');
  logLiveDiagnostic(`Abrindo WebSocket Live (${activeLiveModel} · ${useProactive ? 'v1alpha' : 'v1beta'})`);
  emitDebug('ws_open_start', {
    model: activeLiveModel,
    endpoint: useProactive ? 'v1alpha' : 'v1beta',
    listenMode,
    useCompression,
    useResumption,
    useMediaRes,
    hasHandle: Boolean(sessionResumptionHandle)
  });
  ws = new WebSocket(url);

  ws.onopen = () => {
    const hybridMode = config.hybridBrainMode !== false;
    const rawDeclarations = hybridMode ? HYBRID_VOICE_TOOLS : TOOL_DECLARATIONS;
    const nonBlockingTools = new Set(['executar_tarefa', 'ask_antigravity']);
    const activeDeclarations =
      hybridMode && !disableNonBlockingFallback
        ? rawDeclarations.map((d) => (nonBlockingTools.has(d.name) ? { ...d, behavior: 'NON_BLOCKING' } : d))
        : rawDeclarations;
    const tools = [{ functionDeclarations: activeDeclarations }];
    if (!hybridMode && config.enableGoogleSearch === true) {
      tools.push({ googleSearch: {} });
    }

    const name = config.assistantName || 'Tattoo';
    const structuredMem = String(autonomyContext?.memoryPrompt || '').trim();
    const fallbackMemLines = !structuredMem
      ? (autonomyContext?.memories || [])
          .slice(0, 25)
          .map((m) => `- ${m.fact}`)
          .join('\n')
      : '';
    const memBlock = structuredMem
      ? `\n\n${structuredMem}`
      : fallbackMemLines
        ? `\n\nMEMÓRIA DE LONGO PRAZO DO USUÁRIO (use naturalmente quando relevante):\n${fallbackMemLines}`
        : '';
    const lastSessionBlock = autonomyContext?.lastSession?.summary
      ? `\n\nRESUMO DA ÚLTIMA SESSÃO (${autonomyContext.lastSession.date || 'recente'}): ${autonomyContext.lastSession.summary}`
      : '';
    const routineLines = (autonomyContext?.routines || [])
      .map((r) => `- ${r.name}: ${r.description}`)
      .join('\n');
    const routineBlock = routineLines
      ? `\n\nROTINAS / MODOS DISPONÍVEIS:\n${routineLines}`
      : '';
    const habitParts = [];
    if (autonomyEngineState?.habits?.contacts?.length) {
      habitParts.push(`Contatos frequentes: ${autonomyEngineState.habits.contacts.join(', ')}`);
    }
    if (autonomyEngineState?.habits?.apps?.length) {
      habitParts.push(`Apps favoritos: ${autonomyEngineState.habits.apps.join(', ')}`);
    }
    const habitsBlock = habitParts.length
      ? `\n\nHÁBITOS APRENDIDOS DO USUÁRIO:\n${habitParts.map((l) => `- ${l}`).join('\n')}`
      : '';

    const wakeRule =
      listenMode === 'wakeword'
        ? `\n\nMODO CHAMAR POR NOME ATIVO: o usuário costuma chamar pelo seu nome "${name}" (que em português pode soar como "Tattoo", "Tatu", "Tatoo", "Tato", "Tá tudo"). ` +
          `Responda normalmente em português do Brasil quando o usuário falar com você ou chamar "${name}" (ou continuar a conversa). ` +
          `Só ignore ruído de TV, música ou conversas de fundo de outras pessoas.`
        : '';

    const recentContextBlock =
      !sessionResumptionHandle && recentConversationTurns.length > 0
        ? `\n\nCONTEXTO RECENTE DESTA CONVERSA (mantenha continuidade natural sem repetir o que já disse):\n${recentConversationTurns
            .slice(-6)
            .map((t) => `${t.role === 'user' ? 'Usuário' : name}: ${t.text}`)
            .join('\n')}`
        : '';

    const hybridVoicePrompt =
      `[IDENTIDADE E VOZ]\n` +
      `Você é o ${name}, assistente pessoal de voz nativo rodando no Windows 11 do Evandro.\n` +
      `Fale em Português do Brasil (pt-BR) genuinamente humano, fluido, próximo e direto — nunca robótico, nunca leia markdown, JSON ou caminhos de arquivo em voz alta, e nunca peça desculpas por ser uma IA.\n` +
      `A palavra "Tattoo" (ou "Tatu") é o SEU NOME — nunca interprete como outro idioma e nunca confunda "me escuta" com "abrir script".\n\n` +
      `[DIÁLOGO FLUIDO E EXECUÇÃO DIRETA]\n` +
      `- CONVERSA SIMPLES: para saudações, dúvidas rápidas ou confirmações ("Oi", "Tattoo, me escuta?", "Tudo bem?"), responda em 1 frase curta e natural sem chamar ferramentas.\n` +
      `- MEMÓRIA LONGO PRAZO DIRETA: salve preferências, fatos e contextos duradouros silenciosamente com \`save_memory\` sem anunciar. Se o usuário perguntar algo listado em \`[ALSO REMEMBERED]\` ou sobre o passado, consulte \`recall_memory\` antes de dizer que não sabe.\n` +
      `- SEM SILÊNCIOS LONGOS: antes de uma tarefa demorada (\`executar_tarefa\` ou \`ask_antigravity\`), diga UMA frase bem curta e natural ("Deixa comigo", "Um segundo") e chame a ferramenta no MESMO turno; continue conversando se o usuário falar e entregue o resultado direto quando voltar.\n` +
      `- AÇÕES INSTANTÂNEAS: para abas rápidas (next_tab, prev_tab, close_tab, new_tab, reopen_tab, browser_back, browser_forward, browser_refresh), rolagem (scroll_down, scroll_up), volume, play/pause, próxima música, horas, biometria (who_is_speaking), cancelar tarefa, visão (start_vision/stop_vision), tradutor ou controles do ${name}, use \`controle_rapido\`.\n` +
      `- TAREFAS COMPLEXAS NO PC: para clicar/arrastar com o mouse, digitar texto, abrir/gerenciar pastas e arquivos (Downloads, Documentos, Imagens, Desktop, PDFs), pesquisar no Google, abrir/fechar apps, WhatsApp Web no Google Chrome, YouTube, lembretes, tarefas, notas, rotinas, OBS ou checar processos reais, chame \`executar_tarefa(pedido)\` imediatamente.\n` +
      `- VISÃO EM TEMPO REAL: quando estiver recebendo quadros da tela, descreva apenas o que aparece na imagem atual; para pastas/arquivos no disco ou processos, sempre confirme via \`executar_tarefa\`.\n` +
      `- MODO LEITURA LITERAL: quando \`executar_tarefa\` retornar \`MODO_LEITURA_LITERAL: true\` com \`texto_para_ler\`, leia \`texto_para_ler\` na íntegra em voz fluida sem resumir.\n` +
      `- ANTIGRAVITY: use \`ask_antigravity\`.\n` +
      `- RUÍDO AMBIENTE: ignore em silêncio TV, vídeos ou conversas de fundo que não sejam com você.`;

    const legacyCapabilitiesGuide =
      '\n\nMAPA ATUAL DE FERRAMENTAS (SIGA SEMPRE):\n' +
      '- Navegador principal do usuário: Google Chrome (WhatsApp Web fica aberto no Google Chrome, NÃO no Vivaldi).\n' +
      '- WhatsApp: use SEMPRE a ferramenta `whatsapp`.\n' +
      '- Só crie lembretes ou execute ações quando o usuário realmente pedir.';

    const voiceProfilesHint =
      voiceIdState?.profiles?.length > 0
        ? `\n\nBIOMETRIA DE VOZ ATIVA (PESSOAS CADASTRADAS NA CASA):\n` +
          voiceIdState.profiles
            .map((p) => `- ${p.name} (${p.role === 'owner' ? 'Dono do PC' : p.role === 'child' ? 'Filho/Criança' : 'Familiar'})`)
            .join('\n')
        : '';

    const agFocusBlock = agFocusMode
      ? `\n\nMODO FOCO ANTIGRAVITY ATIVO (CO-PILOTO TÉCNICO DIRETO):\n` +
        `- Você está em modo técnico focado 100% em programação e controle do Antigravity com o Evandro: fale de forma enxuta, objetiva e sem enrolação.\n` +
        `- Qualquer pedido de código, correção de bug, análise de arquivo, refatoração ou instrução de projeto deve ser enviado direto via \`ask_antigravity(instruction=..., mode="app", refine=true)\`.\n` +
        `- Quando o usuário disser "aprova", "pode rodar", "allow", "proceed", "aceita" ou "continua", chame \`ask_antigravity(mode="approve")\` imediatamente.\n` +
        `- Quando disser "rejeita", "recusa", "cancela isso" ou "reject", chame \`ask_antigravity(mode="reject")\` imediatamente.\n` +
        `- Quando disser "sair do foco antigravity" ou "desativar foco antigravity", chame \`controle_rapido(acao="ag_focus_off")\`.`
      : `\n\nMODO FOCO ANTIGRAVITY: se o usuário disser "ativar modo foco antigravity" ou "entrar no foco antigravity", chame \`controle_rapido(acao="ag_focus_on")\`.`;

    const finalSystemText = hybridMode
      ? hybridVoicePrompt + agFocusBlock + voiceProfilesHint + memBlock + lastSessionBlock + routineBlock + habitsBlock + recentContextBlock + wakeRule
      : (config.systemPrompt || '') + `\nSeu nome é ${name}.` + legacyCapabilitiesGuide + agFocusBlock + voiceProfilesHint + memBlock + lastSessionBlock + routineBlock + habitsBlock + recentContextBlock + wakeRule;

    const setupPayload = {
      setup: {
        model: `models/${activeLiveModel || config.model}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          ...(useThinkingZero ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
          ...(useMediaRes ? { mediaResolution: 'MEDIA_RESOLUTION_MEDIUM' } : {}),
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: config.voiceName || 'Puck'
              }
            }
          }
        },
        ...(useProactive ? { proactivity: { proactiveAudio: true } } : {}),
        ...(!disableVadConfigFallback
          ? {
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false
                }
              }
            }
          : {}),
        ...(useCompression ? { contextWindowCompression: { slidingWindow: {} } } : {}),
        ...(useResumption ? { sessionResumption: sessionResumptionHandle ? { handle: sessionResumptionHandle } : {} } : {}),
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: {
          parts: [
            {
              text: finalSystemText
            }
          ]
        },
        tools
      }
    };

    ws.send(JSON.stringify(setupPayload));
  };

  let turnAudioChunks = 0;
  let ctrlLeakDetected = false;
  resetWakeTurnState();

  function flushPendingWakeTurn() {
    if (pendingWakeTranscript.trim() && !activeUserBubble) {
      appendToLiveBubble('user', pendingWakeTranscript.trim());
    }
    if (pendingWakeAssistantText) {
      appendToLiveBubble('assistant', pendingWakeAssistantText);
      pendingWakeAssistantText = '';
    }
    if (pendingWakeAudioChunks.length > 0) {
      const chunks = pendingWakeAudioChunks;
      pendingWakeAudioChunks = [];
      for (const b64 of chunks) {
        turnAudioChunks++;
        playPcm24kChunk(b64);
      }
    }
  }

  ws.onmessage = async (event) => {
    let rawText = '';
    if (typeof event.data === 'string') {
      rawText = event.data;
    } else if (event.data instanceof Blob) {
      rawText = await event.data.text();
    } else {
      return;
    }

    let msg;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }

    // Mark-LVII pattern: any server packet proves the return path is alive
    clearTurnStallWatchdog();

    if (msg.setupComplete) {
      const wasReconnect = autoReconnectAttempts > 0;
      setupDone = true;
      autoReconnectAttempts = 0;
      flushAntigravityNarrations();
      visionLiveFramesThisSession = 0;
      turnAudioChunks = 0;
      ctrlLeakDetected = false;
      resetWakeTurnState();
      updateLiveDiagStatus('conectada');
      logLiveDiagnostic(wasReconnect ? `Sessão de voz reconectada (${activeLiveModel})` : `Sessão de voz conectada (${activeLiveModel})`);
      emitDebug('ws_setup_complete', { model: activeLiveModel, wasReconnect, listenMode });
      if (!wasReconnect) playUiChime('start');
      updateOrbState();
      // Prime Gemini Live audio input stream immediately on boot (4 silent 40ms frames) so voice wakes up without needing a text message!
      try {
        for (let i = 0; i < 4; i++) {
          ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: SILENCE_CHUNK_BASE64 } } }));
        }
      } catch {}
      if (autoLiveVision && !screenStream) {
        setTimeout(() => {
          if (sessionActive && setupDone && autoLiveVision && !screenStream) {
            startScreenShare({ silent: true }).catch(() => {});
          }
        }, 1600);
      } else if (screenStream && !wasReconnect) {
        captureAndBroadcastVisionFrame({ force: true, highRes: false, reason: 'ws_ready' });
      }
      return;
    }

    if (msg.sessionResumptionUpdate) {
      if (msg.sessionResumptionUpdate.resumable && msg.sessionResumptionUpdate.newHandle) {
        sessionResumptionHandle = msg.sessionResumptionUpdate.newHandle;
        updateLiveDiagStatus('conectada');
      }
      return;
    }

    if (msg.goAway) {
      clearTurnStallWatchdog();
      pendingGoAwayReconnect = true;
      logLiveDiagnostic('Gemini enviou goAway — renovando sessão com retomada');
      emitDebug('ws_goaway', { timeLeft: msg.goAway?.timeLeft || null, hasHandle: Boolean(sessionResumptionHandle) });
      if (!isAssistantSpeaking && !isHandlingToolCall && sessionActive) {
        scheduleSeamlessReconnect('Renovando sessão de voz...', 250);
      } else {
        // Safety net (prevents Mark-LVII's 1008 GoAway policy violation if a turn runs long)
        clearGoAwayForceTimer();
        goAwayForceTimer = setTimeout(() => {
          goAwayForceTimer = null;
          if (pendingGoAwayReconnect && sessionActive) {
            scheduleSeamlessReconnect('Renovando sessão de voz...', 200);
          }
        }, 12000);
      }
      return;
    }

    if (msg.toolCallCancellation?.ids) {
      clearToolResponseWatchdog();
      let cancelBrain = false;
      for (const id of msg.toolCallCancellation.ids) {
        cancelledToolIds.add(id);
        const inflight = inFlightToolAborts.get(id);
        if (inflight) {
          if (inflight.isBrain) cancelBrain = true;
          try {
            inflight.controller.abort();
          } catch {}
          inFlightToolAborts.delete(id);
        }
      }
      if (cancelBrain) {
        fetch('/api/brain/cancel', { method: 'POST' }).catch(() => {});
      }
      return;
    }

    if (msg.toolCall?.functionCalls) {
      clearToolResponseWatchdog();
      silentStallStreak = 0;
      const calls = msg.toolCall.functionCalls;
      emitDebug('ws_tool_call', { calls: calls.map((c) => `${c.name}.${c.args?.action || ''}`), allowed: isWakeTurnAllowed(), listenMode });
      const recentlyWoken = Date.now() - lastWakeWordHeardTs < 25000;
      if (listenMode === 'wakeword' && !isWakeTurnAllowed() && !recentlyWoken) {
        // Brief wait in case inputTranscription with the wake word arrives right after toolCall
        for (let w = 0; w < 9; w++) {
          if (!turnWakeDetected && matchesWakeWord(pendingWakeTranscript)) {
            turnWakeDetected = true;
            lastWakeWordHeardTs = Date.now();
            wakeUpAssistant(22000);
            flushPendingWakeTurn();
            break;
          }
          if (isWakeTurnAllowed()) break;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      // If Google delayed/omitted inputTranscription before toolCall while verified owner spoke directly in a quiet room, allow it instead of dropping the user's real command!
      const ownerSpokeDirectlyWithoutTranscript =
        listenMode === 'wakeword' &&
        !isWakeTurnAllowed() &&
        !pendingWakeTranscript.trim() &&
        lastVerifiedOwnerTs > 0 &&
        Date.now() - lastVerifiedOwnerTs < 9000 &&
        consecutiveUnknownVoiceCount === 0 &&
        lastSysPeakNow < 0.014;
      if (ownerSpokeDirectlyWithoutTranscript) {
        turnWakeDetected = true;
        lastWakeWordHeardTs = Date.now();
        wakeUpAssistant(22000);
        flushPendingWakeTurn();
      }
      if (listenMode === 'wakeword' && !isWakeTurnAllowed() && Date.now() - lastWakeWordHeardTs >= 25000) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              toolResponse: {
                functionResponses: calls.map((c) => ({
                  id: c.id,
                  name: c.name,
                  response: {
                    ok: false,
                    ignored: true,
                    reason: 'Modo Chamar Tattoo ativo: áudio ambiente ignorado sem palavra de ativação.'
                  }
                }))
              }
            })
          );
        }
        return;
      }
      if (listenMode === 'wakeword') wakeUpAssistant(22000);
      handleToolCalls(calls);
      return;
    }

    const sc = msg.serverContent;
    if (!sc) return;

    clearTurnStallWatchdog();
    if (sc.modelTurn || sc.outputTranscription || sc.turnComplete) {
      clearToolResponseWatchdog();
    }

    if (sc.interrupted) {
      interruptedTurnDiscard = false;
      stopPlayback();
      activeAssistantBubble = null;
      currentTurnAssistantChunks = [];
      turnAudioChunks = 0;
      ctrlLeakDetected = false;
      pendingWakeAudioChunks = [];
      pendingWakeAssistantText = '';
    }

    if (sc.inputTranscription?.text) {
      interruptedTurnDiscard = false;
      const cleanIn = sc.inputTranscription.text.replace(/<ctrl\d+>|<noise>/gi, '');
      if (cleanIn) {
        const nowTs = Date.now();
        if (listenMode === 'wakeword' && !isWakeTurnAllowed() && nowTs - lastWakeInputTs > 4500) {
          pendingWakeTranscript = '';
          pendingWakeAudioChunks = [];
          pendingWakeAssistantText = '';
        }
        lastWakeInputTs = nowTs;
        // Preserve exact Gemini Live sub-word token boundaries (never inject extra spaces between "Ta" and "ttoo"!)
        pendingWakeTranscript = (pendingWakeTranscript + cleanIn).slice(-400);
        if (listenMode === 'wakeword' && !turnWakeDetected && matchesWakeWord(pendingWakeTranscript)) {
          turnWakeDetected = true;
          lastWakeWordHeardTs = Date.now();
          wakeUpAssistant(22000);
          playUiChime('start');
          flushPendingWakeTurn();
        } else if (isWakeTurnAllowed() && cleanIn.trim()) {
          appendToLiveBubble('user', cleanIn);
        }
      }
    }

    if (sc.outputTranscription?.text) {
      if (/<ctrl\d+>/i.test(sc.outputTranscription.text)) {
        ctrlLeakDetected = true;
      }
      const cleanOut = sc.outputTranscription.text
        .replace(/<ctrl\d+>/gi, '')
        .replace(/[^\n]*UserWarning:[^\n]*/gi, '')
        .replace(/warnings\.warn\([^)]*\)/gi, '')
        .replace(/response:[a-z0-9_]+\{[\s\S]*$/i, '');
      if (cleanOut && cleanOut.replace(/\s+/g, '') && !interruptedTurnDiscard && !isRepeatTranscriptChunk(cleanOut, currentTurnAssistantChunks)) {
        currentTurnAssistantChunks.push(cleanOut);
        if (isWakeTurnAllowed()) {
          appendToLiveBubble('assistant', cleanOut);
        } else {
          pendingWakeAssistantText += cleanOut;
        }
      }
    }

    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.thought) continue;
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith('audio/pcm')) {
          if (turnBlockedUnknownSpeaker || interruptedTurnDiscard) continue;
          if (isWakeTurnAllowed()) {
            turnAudioChunks++;
            playPcm24kChunk(part.inlineData.data);
          } else if (pendingWakeAudioChunks.length < 60) {
            // Buffer silently while sleeping; discarded at turnComplete if wake word never appeared
            pendingWakeAudioChunks.push(part.inlineData.data);
          }
        }
      }
    }

    if (sc.turnComplete) {
      if (interruptedTurnDiscard) {
        interruptedTurnDiscard = false;
        currentTurnAssistantChunks = [];
        activeAssistantBubble = null;
        turnAudioChunks = 0;
        ctrlLeakDetected = false;
        return;
      }
      const wasBlockedUnknown = turnBlockedUnknownSpeaker;
      turnBlockedUnknownSpeaker = false;
      // Final check in case split wake tokens ("Ta" + "ttoo") completed right before turnComplete
      if (listenMode === 'wakeword' && !wasBlockedUnknown && !turnWakeDetected && matchesWakeWord(pendingWakeTranscript)) {
        turnWakeDetected = true;
        lastWakeWordHeardTs = Date.now();
        wakeUpAssistant(22000);
        flushPendingWakeTurn();
      }
      const allowedTurn = !wasBlockedUnknown && isWakeTurnAllowed();
      const wasDirectOnly = allowDirectAssistantTurn && !turnWakeDetected && !isWakeAwake();

      if (!allowedTurn) {
        // Hard drop: ambient/system audio without wake word never plays, never renders, never saves!
        activeUserBubble?.remove();
        activeAssistantBubble?.remove();
        activeUserBubble = null;
        activeAssistantBubble = null;
        currentTurnUserText = '';
        currentTurnAssistantChunks = [];
        turnAudioChunks = 0;
        ctrlLeakDetected = false;
        resetWakeTurnState();
        updateOrbState();
        return;
      }

      flushPlayback();
      const userTxt = (currentTurnUserText || activeUserBubble?.querySelector('.msg-body')?.textContent || '').trim();
      let assistantTxt = activeAssistantBubble?.querySelector('.msg-body')?.textContent?.trim() || '';
      currentTurnUserText = '';
      currentTurnAssistantChunks = [];
      // Mark-LVII second-line repeat guard across multi-turn tool completions
      if (assistantTxt && assistantTxt.length >= REPEAT_CHUNK_MIN_LEN && lastAssistantLoggedText && lastAssistantLoggedText.includes(assistantTxt)) {
        assistantTxt = '';
      }
      const assistantResponded = Boolean(assistantTxt || turnAudioChunks > 0);
      emitDebug('ws_turn_complete', {
        model: activeLiveModel,
        allowedTurn,
        audioChunks: turnAudioChunks,
        assistantResponded,
        ctrlLeakDetected,
        stallStreak: silentStallStreak,
        userPreview: (userTxt || '').slice(0, 70),
        assistantPreview: (assistantTxt || '').slice(0, 70)
      });
      const isIgnoredAmbientWakeword = listenMode === 'wakeword' && !assistantResponded && !isHandlingToolCall;
      if (isIgnoredAmbientWakeword) {
        activeUserBubble?.remove();
      } else {
        if (userTxt && !/^<noise>$/i.test(userTxt)) {
          lastAssistantLoggedText = '';
          persistHistoryMessage('user', userTxt);
          rememberLiveTurn('user', userTxt);
        }
        if (assistantTxt) {
          lastAssistantLoggedText = assistantTxt;
          persistHistoryMessage('assistant', assistantTxt);
          rememberLiveTurn('assistant', assistantTxt);
        }
        if (listenMode === 'wakeword' && assistantResponded && !wasDirectOnly) {
          // Keep Tattoo awake for 22s after replying so follow-up speech (and short WhatsApp audios) feels natural
          wakeUpAssistant(22000);
        }
      }
      activeUserBubble = null;
      activeAssistantBubble = null;
      resetWakeTurnState();

      if (assistantResponded) {
        silentStallStreak = 0;
      } else if (allowedTurn && !wasDirectOnly && !isHandlingToolCall && userTxt && userTxt.length >= 10) {
        silentStallStreak++;
      }

      // Only auto-heal on genuine <ctrl> leak or 3 consecutive silent stalls (never drop WS on a single quiet turn!)
      if ((ctrlLeakDetected || silentStallStreak >= 3) && turnAudioChunks === 0 && sessionActive) {
        ctrlLeakDetected = false;
        silentStallStreak = 0;
        turnAudioChunks = 0;
        scheduleSeamlessReconnect('Destravando sessão de voz...', 250);
        return;
      }
      turnAudioChunks = 0;
      ctrlLeakDetected = false;

      if (pendingGoAwayReconnect && sessionActive && !isHandlingToolCall) {
        scheduleSeamlessReconnect('Renovando sessão de voz...', 800);
      }
    }
  };

  ws.onerror = () => {
    // onclose handles auto-reconnect or final error display cleanly
  };

  ws.onclose = (ev) => {
    const wasActive = sessionActive;
    const hadSetup = setupDone;
    emitDebug('ws_close', { model: activeLiveModel, code: ev.code, reason: ev.reason || '', wasActive, hadSetup, attempts: autoReconnectAttempts });
    setupDone = false;
    activeToolCalls = 0;
    isHandlingToolCall = false;
    clearGoAwayForceTimer();
    clearToolResponseWatchdog();
    clearTurnStallWatchdog();

    if (!wasActive || ev.code === 1000) return;

    // Step down the Live model ladder automatically on quota / unavailable / model-not-found
    if (noteLiveModelFailure(activeLiveModel, ev.code, ev.reason || '')) {
      autoReconnectAttempts = 0;
      const nextIsModern = /gemini-3|gemini-4/i.test(pickActiveLiveModel());
      disableResumptionFallback = !nextIsModern;
      scheduleSeamlessReconnect('Alternando modelo de voz...', 300);
      return;
    }

    // Never reuse a server session handle after a server error (1007/1008/1011)
    if ([1007, 1008, 1011].includes(ev.code)) {
      sessionResumptionHandle = '';
    }
    if (ev.code === 1011) {
      const now = Date.now();
      recent1011Timestamps = recent1011Timestamps.filter((t) => now - t < 90000);
      recent1011Timestamps.push(now);
      if (recent1011Timestamps.length >= 2 && !disableCompressionFallback) {
        disableCompressionFallback = true;
        emitDebug('fallback_disable_compression', { recent1011Count: recent1011Timestamps.length });
        logLiveDiagnostic('Desativando compressão Live após 1011 repetido');
      }
    }

    // Auto-recover seamlessly on transient Live API drops (enter local offline mode only if local fallback is enabled)
    const allowLocalOffline = Boolean(config?.fallbackLlmEnabled || config?.brainProvider === 'ollama');
    if (allowLocalOffline && (!navigator.onLine || (ev.code === 1006 && !hadSetup && autoReconnectAttempts >= 2))) {
      enterOfflineVoiceMode(!navigator.onLine ? 'sem internet' : 'API de voz indisponível', false);
      return;
    }
    const isTransientLiveDrop = [1001, 1006, 1007, 1008, 1011, 1012, 1013].includes(ev.code);
    if (isTransientLiveDrop && autoReconnectAttempts < 5) {
      autoReconnectAttempts++;
      if (ev.code === 1007) {
        if (sessionResumptionHandle) {
          sessionResumptionHandle = '';
        } else if (useMediaRes) {
          disableMediaResFallback = true;
        } else if (useThinkingZero) {
          disableThinkingConfigFallback = true;
        } else if (!disableNonBlockingFallback) {
          disableNonBlockingFallback = true;
        } else if (!disableVadConfigFallback) {
          disableVadConfigFallback = true;
        } else if (useResumption) {
          disableResumptionFallback = true;
        } else if (useProactive) {
          disableProactivityFallback = true;
        } else if (useCompression) {
          disableCompressionFallback = true;
        } else if (activeLiveModel !== FALLBACK_MODEL) {
          // Last resort on 1007: switch to classic fallback model
          liveModelCooldowns.set(activeLiveModel, Date.now() + 5 * 60 * 1000);
          disableResumptionFallback = true;
        }
      }
      updateLiveDiagStatus(`reconectando (${ev.code})...`);
      logLiveDiagnostic(`Conexão fechada (${ev.code}) — tentativa ${autoReconnectAttempts}/7`);
      setStatus('Reconectando voz...', 'connecting');
      const delay = Math.min(3500, 550 * autoReconnectAttempts);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (sessionActive) openLiveWebSocket();
      }, delay);
      return;
    }

    if (allowLocalOffline) {
      enterOfflineVoiceMode(`reconexão esgotada (${ev.code})`, false);
      return;
    }
    setStatus('Desconectado da voz (clique em Iniciar voz ou verifique a internet)', 'error');
    showError(`Conexão de voz encerrada (código ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}).`);
    stopSession();
  };
}

function enterOfflineVoiceMode(reason = '', pinned = false) {
  offlineVoiceMode = true;
  offlineManualPin = Boolean(pinned);
  offlineBusy = false;
  offlineSpeechActive = false;
  offlineUtteranceChunks = [];
  setupDone = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  clearGoAwayForceTimer();
  clearToolResponseWatchdog();
  clearTurnStallWatchdog();
  if (ws) {
    try { ws.onclose = null; ws.onerror = null; ws.close(1000); } catch {}
    ws = null;
  }
  setStatus('🔌 Modo 100% Offline (Whisper + Ollama + Pocket TTS) — ouvindo você', 'connected');
  logLiveDiagnostic(`🔌 Modo 100% Offline ativado (${reason || 'offline'})`);
  appendTranscriptBubble('tool', '🔌 Modo 100% Offline ativo (Whisper + Ollama Qwen2.5 + Pocket TTS). Pode falar ou digitar normalmente!');
  updateOrbState();

  if (offlineOnlineProbeTimer) clearInterval(offlineOnlineProbeTimer);
  if (!offlineManualPin) {
    offlineOnlineProbeTimer = setInterval(() => {
      if (offlineVoiceMode && !offlineManualPin && !offlineBusy && sessionActive && navigator.onLine && config?.apiKey) {
        logLiveDiagnostic('🌐 Internet restaurada — reconectando voz online...');
        exitOfflineVoiceMode();
      }
    }, 15000);
  }
}

function exitOfflineVoiceMode() {
  if (!offlineVoiceMode) return;
  offlineVoiceMode = false;
  offlineManualPin = false;
  offlineBusy = false;
  offlineSpeechActive = false;
  offlineUtteranceChunks = [];
  if (offlineOnlineProbeTimer) {
    clearInterval(offlineOnlineProbeTimer);
    offlineOnlineProbeTimer = null;
  }
  fetch('/api/local-stt/stop', { method: 'POST' }).catch(() => {});
  fetch('/api/llm/ollama/stop', { method: 'POST' }).catch(() => {});
  if (sessionActive && config?.apiKey) {
    autoReconnectAttempts = 0;
    setStatus('🌐 Reconectando voz online (Gemini)...', 'connecting');
    openLiveWebSocket();
  }
}

async function runOfflineTurn({ text = '', pcmBase64 = '' } = {}) {
  if (offlineBusy) return;
  offlineBusy = true;
  const typedText = String(text || '').trim();
  try {
    if (typedText) {
      appendTranscriptBubble('user', typedText);
      persistHistoryMessage('user', typedText);
      rememberLiveTurn('user', typedText);
      setStatus('🔌 Pensando offline (Ollama Qwen2.5)...', 'connecting');
    } else {
      setStatus('🔌 Transcrevendo voz offline (Whisper)...', 'connecting');
    }

    const requireWakeWord = !typedText && listenMode === 'wakeword' && !isWakeAwake();
    const res = await fetchJsonWithTimeout(
      '/api/offline/chat',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: typedText,
          pcm_b64: pcmBase64,
          speak: true,
          requireWakeWord,
          recentTurns: recentConversationTurns.slice(-4)
        })
      },
      60000
    );

    if (!res?.ok) {
      const errMsg = res?.error || 'Erro no modo offline.';
      appendTranscriptBubble('tool', `⚠ Offline: ${errMsg}`);
      return;
    }
    if (res.empty || res.ignoredWakeWord) return;
    if (listenMode === 'wakeword') {
      lastWakeWordHeardTs = Date.now();
      wakeUpAssistant(25000);
    }

    const spokenUser = String(res.transcript || typedText || '').trim();
    if (!typedText && spokenUser) {
      appendTranscriptBubble('user', spokenUser);
      persistHistoryMessage('user', spokenUser);
      rememberLiveTurn('user', spokenUser);
    }

    if (res.speaker) {
      currentSpeaker = { ...res.speaker, speaker: res.speaker.name };
      updateActiveSpeakerBadge(currentSpeaker);
    }

    const reply = String(res.reply || '').trim();
    if (reply) {
      appendTranscriptBubble('assistant', reply);
      persistHistoryMessage('assistant', reply);
      rememberLiveTurn('assistant', reply);
    }

    if (res.tts?.audioBase64) {
      await ensurePlaybackContext();
      playPcm24kChunk(res.tts.audioBase64);
      flushPlayback();
    }

    loadTasksAndNotes();
    loadAutonomyContext();

    if (/(?:volta(?:r)?\s+para\s+(?:o\s+)?gemini|modo\s+online)/i.test(spokenUser) && navigator.onLine) {
      setTimeout(() => exitOfflineVoiceMode(), 1500);
    }
  } catch (err) {
    appendTranscriptBubble('tool', `⚠ Offline: ${err?.message || 'falha ao processar offline.'}`);
  } finally {
    offlineBusy = false;
    if (offlineVoiceMode && sessionActive) {
      setStatus('🔌 Modo 100% Offline (Whisper + Ollama + Pocket TTS) — ouvindo você', 'connected');
    }
    updateOrbState();
  }
}

window.addEventListener('offline', () => {
  if (sessionActive && !offlineVoiceMode && (config?.fallbackLlmEnabled || config?.brainProvider === 'ollama')) {
    enterOfflineVoiceMode('rede desconectada', false);
  }
});

function stopSession() {
  const wasOffline = offlineVoiceMode;
  offlineVoiceMode = false;
  offlineManualPin = false;
  offlineBusy = false;
  offlineSpeechActive = false;
  offlineUtteranceChunks = [];
  if (offlineOnlineProbeTimer) {
    clearInterval(offlineOnlineProbeTimer);
    offlineOnlineProbeTimer = null;
  }
  fetch('/api/local-stt/stop', { method: 'POST' }).catch(() => {});
  if (wasOffline) {
    fetch('/api/llm/ollama/stop', { method: 'POST' }).catch(() => {});
  }
  sessionActive = false;
  setupDone = false;
  isMuted = false;
  activeToolCalls = 0;
  isHandlingToolCall = false;
  pendingGoAwayReconnect = false;
  interruptedTurnDiscard = false;
  echoTailUntil = 0;
  bargeInHits = 0;
  bargeInPreRoll = [];
  currentTurnAssistantChunks = [];
  silentStallStreak = 0;
  autoReconnectAttempts = 0;
  clearGoAwayForceTimer();
  clearToolResponseWatchdog();
  clearTurnStallWatchdog();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  activeUserBubble = null;
  activeAssistantBubble = null;
  currentTurnUserText = '';

  if (recentConversationTurns.length >= 2) {
    const turnsSnapshot = recentConversationTurns.slice(-30);
    fetch('/api/autonomy/session-summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ turns: turnsSnapshot, language: 'pt-BR' })
    }).catch(() => {});
  }
  stopScreenShare();
  stopMicrophone();
  stopPlayback();

  if (ws) {
    try {
      ws.onclose = null;
      ws.onerror = null;
      ws.close(1000, 'Encerrado pelo usuário');
    } catch {}
    ws = null;
  }

  toggleSessionBtn.classList.remove('btn-danger');
  toggleSessionBtn.classList.add('btn-primary');
  toggleSessionLabel.textContent = 'Iniciar voz';
  muteBtn.disabled = true;
  muteBtn.classList.remove('active');
  muteBtnLabel.textContent = 'Mutar';
  screenBtn.disabled = false;
  updateOrbState();
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 28000, externalSignal = null) {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      const err = new Error('Ação cancelada.');
      err.cancelled = true;
      throw err;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return await res.json();
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (!timedOut && externalSignal?.aborted) {
        const cancelErr = new Error('Ação cancelada pelo usuário.');
        cancelErr.cancelled = true;
        throw cancelErr;
      }
      throw new Error(`Tempo esgotado (${Math.round(timeoutMs / 1000)}s) aguardando resposta da ação.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

function compactToolPayload(payload, maxChars = 6500) {
  if (!payload || typeof payload !== 'object') return payload;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length <= maxChars) return payload;
    return {
      ok: payload.ok !== false,
      truncated: true,
      message: String(payload.message || payload.result || payload.error || serialized.slice(0, maxChars - 300)).slice(
        0,
        maxChars - 300
      )
    };
  } catch {
    return { ok: true, message: 'Ação concluída.' };
  }
}

async function handleToolCalls(functionCalls) {
  const callWs = ws;
  activeToolCalls++;
  isHandlingToolCall = true;
  const isAg = functionCalls.some((c) => c.name === 'ask_antigravity');
  const waAudioCall = functionCalls.find(
    (c) =>
      (c.name === 'whatsapp' &&
        ['send_audio', 'audio', 'nota_de_voz', 'gravar_audio', 'mandar_audio'].includes(
          String(c.args?.action || '').toLowerCase()
        )) ||
      (c.name === 'executar_tarefa' &&
        /(?:mand|envi|grav|fala).{0,30}(?:audio|áudio|nota de voz|mensagem de voz)/i.test(String(c.args?.pedido || '')))
  );
  let releasedMicForWaAudio = false;
  let hidOrbForScreenAction = false;
  const needsUnobstructedScreen = functionCalls.some(
    (c) =>
      c.name === 'whatsapp' ||
      c.name === 'autonomous_task' ||
      (c.name === 'executar_tarefa' &&
        /whatsapp|zap|clica|clique|tela|janela|chrome|navegador|digita|site|print|aba|guia|mouse|arrast|rolar|rola|desce|sobe|bot[aã]o/i.test(String(c.args?.pedido || ''))) ||
      (c.name === 'keyboard_and_mouse' && Boolean(c.args?.target_element || c.args?.x_percent !== undefined))
  );
  if (needsUnobstructedScreen && window.auraDesktop?.setVisible) {
    window.auraDesktop.setVisible(false);
    hidOrbForScreenAction = true;
    emitDebug('orb_hidden_for_action', { tools: functionCalls.map((c) => c.name) });
  }
  if (waAudioCall) {
    const dur = Math.max(3, Math.min(35, Math.round(Number(waAudioCall.args?.duration_seconds || 7))));
    // Fully release the Windows WASAPI microphone device so Chrome/WhatsApp Web captures crisp audio!
    if (micStream || micAudioCtx) {
      stopMicrophone();
      releasedMicForWaAudio = true;
      emitDebug('mic_released_for_wa_audio', { dur });
    }
    setStatus(`🎙️ Preparando WhatsApp (${dur}s) — aguarde o bip-bip para falar!`, 'connecting');
    appendTranscriptBubble('tool', `🎙️ WhatsApp: preparando gravação de ${dur}s${waAudioCall.args?.contact ? ` para ${waAudioCall.args.contact}` : ''} — aguarde o bip-bip para falar!`);
  } else if (isAg) {
    setStatus('Antigravity executando sua tarefa...', 'connecting');
    antigravityPill.textContent = 'Antigravity trabalhando...';
    antigravityPill.className = 'ag-pill working';
    appendTranscriptBubble('tool', '✦ Enviado ao Antigravity — aguarde um instante...');
  } else {
    setStatus('Executando ação no computador...', 'connecting');
  }

  const functionResponses = [];

  try {
  for (const call of functionCalls) {
    const label = TOOL_LABELS[call.name] || `Ação: ${call.name}`;
    const callAbort = new AbortController();
    inFlightToolAborts.set(call.id, { controller: callAbort, isBrain: call.name === 'executar_tarefa' });
    try {
      workModeOnToolStart(call.name, call.args || {});
      if (cancelledToolIds.has(call.id)) {
        cancelledToolIds.delete(call.id);
        continue;
      }
      let result;
      if (call.name === 'executar_tarefa') {
        const pedido = String(call.args?.pedido || call.args?.goal || '').trim();
        setStatus(
          screenStream
            ? `🧠 Pensando e executando: ${pedido.slice(0, 38)}...`
            : `🧠👁️ Executando (visão sob demanda): ${pedido.slice(0, 32)}...`,
          'connecting'
        );
        const activeSpeakerPayload =
          voiceIdState?.enabled && voiceIdState?.profiles?.length > 0 && currentSpeaker
            ? {
                name: currentSpeaker.speaker || 'Desconhecido',
                role: currentSpeaker.role || 'guest',
                identified: Boolean(currentSpeaker.identified),
                percent: Number(currentSpeaker.percent || 0)
              }
            : null;
        // Always provide real-time screen awareness to Brain whenever Live Eyes are active!
        const freshFrame = screenStream
          ? captureAndBroadcastVisionFrame({ force: true, highRes: true, reason: 'brain_task' })
          : null;
        result = await fetchJsonWithTimeout(
          '/api/brain/execute',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              pedido,
              contexto_visual: call.args?.contexto_visual || '',
              screenFrameBase64:
                freshFrame?.base64 || (Date.now() - visionLastFrameTs < 8000 ? visionLastFrameB64 : ''),
              screenFrameMime: 'image/jpeg',
              recentTurns: recentConversationTurns.slice(-4),
              speaker: activeSpeakerPayload
            })
          },
          55000,
          callAbort.signal
        );
        // Refresh sidebar panels smoothly after brain runs
        loadTasksAndNotes();
        loadAutonomyContext();
        loadAutonomyEngineState();
        loadUndoState();
        loadLearnedRulesState();
      } else if (
        call.name === 'ask_antigravity' &&
        voiceIdState?.enabled &&
        voiceIdState?.profiles?.length > 0 &&
        currentSpeaker &&
        currentSpeaker.role !== 'owner'
      ) {
        result = {
          ok: false,
          blockedByVoiceId: true,
          error: `O Antigravity é restrito à voz do Evandro (estou reconhecendo ${currentSpeaker.speaker || 'outra voz'} agora).`
        };
      } else if (call.name === 'controle_rapido') {
        const act = String(call.args?.acao || call.args?.action || '').toLowerCase().trim();
        const val = call.args?.valor ?? call.args?.percent;
        const localSelfMap = {
          open_menu: 'open_menu',
          open_work: 'open_work',
          open_chat: 'open_chat',
          open_tasks: 'open_tasks',
          open_autonomy: 'open_autonomy',
          open_settings: 'open_settings',
          close_drawer: 'close_drawer',
          hide_orb: 'hide_orb',
          show_orb: 'show_orb',
          mute_mic: 'mute_mic',
          unmute_mic: 'unmute_mic',
          diagnose: 'diagnose',
          restart_app: 'restart_app',
          quit_app: 'quit_app'
        };
        if (['ag_focus_on', 'foco_antigravity_on', 'ativar_foco_antigravity'].includes(act)) {
          applyAgFocusMode(true, true, true, 1800);
          playUiChime('unmute');
          result = {
            ok: true,
            agFocusMode: true,
            message: 'Modo Foco Antigravity ativado! Agora vou refinar seus pedidos técnicos pro Antigravity e aceitar aprovações por voz.'
          };
        } else if (['ag_focus_off', 'foco_antigravity_off', 'desativar_foco_antigravity', 'sair_foco_antigravity'].includes(act)) {
          applyAgFocusMode(false, true, true, 1800);
          playUiChime('mute');
          result = {
            ok: true,
            agFocusMode: false,
            message: 'Modo Foco Antigravity desativado. Voltei ao modo assistente geral!'
          };
        } else if (['ag_focus_toggle', 'alternar_foco_antigravity'].includes(act)) {
          const next = !agFocusMode;
          applyAgFocusMode(next, true, true, 1800);
          playUiChime(next ? 'unmute' : 'mute');
          result = {
            ok: true,
            agFocusMode: next,
            message: next ? 'Modo Foco Antigravity ativado!' : 'Modo Foco Antigravity desativado.'
          };
        } else if (act === 'start_vision' || act === 'abrir_olhos' || act === 'ver_tela' || act === 'ligar_olhos') {
          result = await startScreenShare({ silent: false });
        } else if (act === 'stop_vision' || act === 'fechar_olhos' || act === 'parar_tela' || act === 'desligar_olhos') {
          stopScreenShare({ notifyServer: true });
          playUiChime('mute');
          result = { ok: true, message: 'Olhos fechados! Parei de observar sua tela.' };
        } else if (act === 'voice_volume' || act === 'volume_voz') {
          const pct = Number.isFinite(Number(val)) ? Math.max(0, Math.min(150, Math.round(Number(val)))) : 100;
          applyVoiceVolume(pct / 100, true);
          result = { ok: true, percent: pct, message: `Volume da voz ajustado para ${pct}%.` };
        } else if (['start_game_audio', 'start_translator', 'ligar_tradutor', 'tradutor', 'audio_translator'].includes(act)) {
          const started = await startAudioTranslator();
          result = started.ok ? { ok: true, message: 'Tradutor simultâneo de áudio ligado pro Pyetro!' } : started;
        } else if (['stop_game_audio', 'stop_translator', 'desligar_tradutor', 'parar_tradutor'].includes(act)) {
          stopAudioTranslator();
          result = { ok: true, message: 'Tradutor simultâneo de áudio desligado.' };
        } else if (['start_screen_translator', 'ligar_tradutor_legendas', 'traduzir_legendas_tela', 'modo_legenda'].includes(act)) {
          result = startScreenSubtitleTranslator();
        } else if (['stop_screen_translator', 'desligar_tradutor_legendas', 'parar_tradutor_legendas', 'parar_legenda'].includes(act)) {
          result = stopScreenSubtitleTranslator();
        } else if (['read_screen', 'ler_tela', 'ler_texto'].includes(act)) {
          result = await readScreenOrTabNow({ mode: 'screen', translate: false });
        } else if (['read_tab', 'ler_aba', 'ler_site', 'ler_pagina'].includes(act)) {
          result = await readScreenOrTabNow({ mode: 'tab', translate: false });
        } else if (['read_antigravity', 'ler_antigravity'].includes(act)) {
          result = await readScreenOrTabNow({ mode: 'antigravity', translate: false });
        } else if (['read_clipboard', 'ler_copiado', 'ler_clipboard'].includes(act)) {
          result = await readScreenOrTabNow({ mode: 'clipboard', translate: false });
        } else if (['translate_screen', 'traduzir_tela', 'ler_e_traduzir'].includes(act)) {
          result = await readScreenOrTabNow({ mode: 'screen', translate: true });
        } else if (act === 'start_music_lyrics') {
          if (window.auraDesktop?.toggleLyrics) await window.auraDesktop.toggleLyrics(true);
          else window.open('/lyrics.html', 'tattoo_lyrics', 'width=700,height=140');
          if (lyricsBtn) lyricsBtn.classList.add('active');
          result = { ok: true, message: 'Legenda sincronizada de música aberta.' };
        } else if (act === 'stop_music_lyrics') {
          if (window.auraDesktop?.toggleLyrics) await window.auraDesktop.toggleLyrics(false);
          if (lyricsBtn) lyricsBtn.classList.remove('active');
          result = { ok: true, message: 'Legenda de música fechada.' };
        } else if (localSelfMap[act]) {
          // Reuse tattoo_self client actions directly
          if (act === 'diagnose') {
            const res = await fetch('/api/diagnose');
            const diag = await res.json();
            result = {
              ...diag,
              client: {
                voiceConnected: Boolean(ws && ws.readyState === WebSocket.OPEN && setupDone),
                micActive: Boolean(micStream && !isMuted),
                eyesActive: Boolean(screenStream),
                eyesFramesSent: visionFramesSent,
                hybridBrainMode: config?.hybridBrainMode !== false,
                voiceToolsCount: (config?.hybridBrainMode !== false ? HYBRID_VOICE_TOOLS : TOOL_DECLARATIONS).length
              }
            };
          } else if (act === 'open_menu' || act === 'open_chat' || act === 'open_tasks' || act === 'open_autonomy') {
            window.auraDesktop?.setVisible?.(true);
            await setDrawerOpen(true);
            switchTab(act.replace('open_', ''));
            result = { ok: true, message: `Abri a aba ${act.replace('open_', '')} do Tattoo.` };
          } else if (act === 'open_settings') {
            window.auraDesktop?.setVisible?.(true);
            await setDrawerOpen(true);
            openSettings();
            result = { ok: true, message: 'Configurações do Tattoo abertas.' };
          } else if (act === 'close_drawer') {
            closeSettings();
            await setDrawerOpen(false);
            result = { ok: true, message: 'Voltei só para a esfera.' };
          } else if (act === 'hide_orb') {
            window.auraDesktop?.setVisible?.(false);
            result = { ok: true, message: 'Esfera escondida! Aperte Alt+T para mostrar de novo.' };
          } else if (act === 'show_orb') {
            window.auraDesktop?.setVisible?.(true);
            result = { ok: true, message: 'Esfera na tela!' };
          } else if (act === 'mute_mic') {
            isMuted = true;
            muteBtn.classList.add('active');
            muteBtnLabel.textContent = 'Desmutar';
            playUiChime('mute');
            updateOrbState();
            result = { ok: true, message: 'Microfone mutado.' };
          } else if (act === 'unmute_mic') {
            isMuted = false;
            muteBtn.classList.remove('active');
            muteBtnLabel.textContent = 'Mutar';
            playUiChime('unmute');
            updateOrbState();
            result = { ok: true, message: 'Microfone desmutado.' };
          } else if (act === 'restart_app') {
            setTimeout(() => {
              if (window.auraDesktop?.relaunch) window.auraDesktop.relaunch();
              else window.location.reload();
            }, 2200);
            result = { ok: true, message: 'Reiniciando o Tattoo em 2 segundinhos!' };
          } else if (act === 'quit_app') {
            setTimeout(() => {
              if (window.auraDesktop?.quit) window.auraDesktop.quit();
              else window.close();
            }, 2400);
            result = { ok: true, message: 'Encerrando o Tattoo agora. Até mais!' };
          }
        } else {
          result = await fetchJsonWithTimeout(
            '/api/tool',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'controle_rapido', args: call.args || {} })
            },
            15000,
            callAbort.signal
          );
        }
      } else if (call.name === 'tattoo_self' || call.name === 'control_tattoo_app') {
        const act = String(call.args?.action || '').toLowerCase().trim();
        if (act === 'diagnose' || act === 'auto_diagnostico' || act === 'diagnostico') {
          const res = await fetch('/api/diagnose');
          const diag = await res.json();
          result = {
            ...diag,
            client: {
              voiceConnected: Boolean(ws && ws.readyState === WebSocket.OPEN && setupDone),
              micActive: Boolean(micStream && !isMuted),
              translatorActive: Boolean(translatorActive),
              listenMode,
              voiceVolumePercent: Math.round(voiceVolume * 100),
              totalSuperTools: TOOL_DECLARATIONS.length
            }
          };
        } else if (act === 'set_volume' || act === 'volume') {
          const rawPct = Number(call.args?.percent);
          const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(150, Math.round(rawPct))) : 100;
          applyVoiceVolume(pct / 100, true);
          result = { ok: true, percent: pct, message: `Volume da voz ajustado para ${pct}%.` };
        } else if (act === 'open_menu' || act === 'menu') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          switchTab('menu');
          result = { ok: true, message: 'Pronto! Abri a aba Menu do Tattoo.' };
        } else if (act === 'open_work' || act === 'trabalho' || act === 'modo_trabalho') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          switchTab('work');
          result = { ok: true, message: 'Pronto! Abri a aba Modo Trabalho.' };
        } else if (act === 'open_chat' || act === 'conversa') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          switchTab('chat');
          result = { ok: true, message: 'Pronto! Abri a aba de Conversa.' };
        } else if (act === 'open_tasks' || act === 'tarefas') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          switchTab('tasks');
          result = { ok: true, message: 'Pronto! Abri a aba de Tarefas e Notas.' };
        } else if (act === 'open_autonomy' || act === 'autonomia') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          switchTab('autonomy');
          result = { ok: true, message: 'Pronto! Abri a aba de Autonomia.' };
        } else if (act === 'open_settings' || act === 'configuracoes') {
          window.auraDesktop?.setVisible?.(true);
          await setDrawerOpen(true);
          openSettings();
          result = { ok: true, message: 'Pronto! Abri as Configurações do Tattoo.' };
        } else if (act === 'close_settings') {
          closeSettings();
          result = { ok: true, message: 'Fechei as Configurações.' };
        } else if (act === 'close_drawer' || act === 'orb_only' || act === 'esfera') {
          closeSettings();
          await setDrawerOpen(false);
          result = { ok: true, message: 'Pronto! Fechei o painel e voltei só para a esfera.' };
        } else if (act === 'hide_orb' || act === 'esconder') {
          window.auraDesktop?.setVisible?.(false);
          result = { ok: true, message: 'Beleza, escondi a esfera! Continuo aqui na bandeja ou se você apertar Alt+T.' };
        } else if (act === 'show_orb' || act === 'mostrar' || act === 'aparecer') {
          window.auraDesktop?.setVisible?.(true);
          result = { ok: true, message: 'Tô na área! Mostrei a esfera na tela.' };
        } else if (act === 'mute_mic' || act === 'mutar') {
          isMuted = true;
          muteBtn.classList.add('active');
          muteBtnLabel.textContent = 'Desmutar';
          playUiChime('mute');
          updateOrbState();
          result = { ok: true, message: 'Microfone mutado! Aperte Alt+Espaço quando quiser me chamar de volta.' };
        } else if (act === 'unmute_mic' || act === 'desmutar') {
          isMuted = false;
          muteBtn.classList.remove('active');
          muteBtnLabel.textContent = 'Mutar';
          playUiChime('unmute');
          updateOrbState();
          result = { ok: true, message: 'Microfone desmutado!' };
        } else if (act === 'restart_app' || act === 'reiniciar') {
          setTimeout(() => {
            if (window.auraDesktop?.relaunch) window.auraDesktop.relaunch();
            else window.location.reload();
          }, 2400);
          result = {
            ok: true,
            status: 'REINICIANDO',
            message: 'Beleza! Já vou me reiniciar em 2 segundinhos — diga uma despedida bem curta agora.'
          };
        } else if (act === 'quit_app' || act === 'sair' || act === 'fechar') {
          setTimeout(() => {
            if (window.auraDesktop?.quit) window.auraDesktop.quit();
            else window.close();
          }, 2600);
          result = {
            ok: true,
            status: 'ENCERRANDO',
            message: 'Fechou! O Tattoo será encerrado em 2 segundos — dê um tchau curto e amigável agora.'
          };
        } else {
          result = { ok: false, error: `Ação de autocontrole desconhecida: ${act}` };
        }
      } else if (call.name === 'whatsapp' && ['summarize_audio', 'transcribe_audio', 'resumir_audio', 'transcrever_audio'].includes(String(call.args?.action || '').toLowerCase().trim())) {
        result = await captureAndSummarizeWhatsAppAudio(call.args || {});
      } else if (call.name === 'translate_and_vision') {
        const act = String(call.args?.action || 'translate_screen').toLowerCase().trim();
        if (act === 'start_game_audio' || act === 'ligar_tradutor') {
          const started = await startAudioTranslator();
          result = started.ok
            ? { ok: true, status: 'TRADUTOR_AUDIO_ATIVADO', message: 'Fechou! Tradutor simultâneo de áudio ligado pro Pyetro!' }
            : started;
        } else if (act === 'stop_game_audio' || act === 'desligar_tradutor') {
          stopAudioTranslator();
          result = { ok: true, status: 'TRADUTOR_AUDIO_DESATIVADO', message: 'Pronto! Desliguei o tradutor simultâneo de áudio do PC.' };
        } else if (act === 'start_music_lyrics' || act === 'ligar_musica') {
          if (window.auraDesktop?.toggleLyrics) await window.auraDesktop.toggleLyrics(true);
          else window.open('/lyrics.html', 'tattoo_lyrics', 'width=700,height=140');
          if (lyricsBtn) lyricsBtn.classList.add('active');
          result = { ok: true, status: 'TRADUCAO_ATIVADA', message: 'Pronto! Abri a legenda sincronizada de música na parte de baixo da tela.' };
        } else if (act === 'stop_music_lyrics' || act === 'fechar_musica') {
          if (window.auraDesktop?.toggleLyrics) await window.auraDesktop.toggleLyrics(false);
          if (lyricsBtn) lyricsBtn.classList.remove('active');
          result = { ok: true, status: 'TRADUCAO_FECHADA', message: 'Pronto! Fechei a legenda de música.' };
        } else if (act === 'now_playing') {
          const np = await (await fetch('/api/music/now-playing')).json();
          result = np.ok
            ? { ok: true, title: np.title, artist: np.artist, message: `Está tocando ${np.artist ? np.artist + ' - ' : ''}${np.title}.` }
            : { ok: false, error: 'Nenhuma música está tocando no momento.' };
        } else if (['extract_code', 'ler_codigo', 'codigo_tela', 'boleto', 'pix', 'copiar_codigo'].includes(act)) {
          result = await fetchJsonWithTimeout(
            '/api/tool',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'translate_and_vision', args: { action: 'extract_code', focus: call.args?.focus || '' } })
            },
            22000
          );
        } else {
          result = await fetchJsonWithTimeout(
            '/api/tool',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: 'translate_screen_text', args: { focus: call.args?.focus || '' } })
            },
            22000
          );
        }
      } else if (call.name === 'self_diagnose') {
        const res = await fetch('/api/diagnose');
        const diag = await res.json();
        result = {
          ...diag,
          client: {
            voiceConnected: Boolean(ws && ws.readyState === WebSocket.OPEN && setupDone),
            micActive: Boolean(micStream && !isMuted),
            translatorActive: Boolean(translatorActive),
            listenMode,
            voiceVolumePercent: Math.round(voiceVolume * 100),
            totalToolsLoaded: TOOL_DECLARATIONS.length
          }
        };
      } else if (call.name === 'set_voice_volume') {
        const rawPct = Number(call.args?.percent);
        const pct = Number.isFinite(rawPct) ? Math.max(0, Math.min(150, Math.round(rawPct))) : 100;
        applyVoiceVolume(pct / 100, true);
        result = {
          ok: true,
          percent: pct,
          message: `Volume da voz ajustado para ${pct}%.`
        };
      } else if (call.name === 'music_translation') {
        const act = String(call.args?.action || 'start').toLowerCase();
        if (act === 'stop' || act === 'fechar' || act === 'parar') {
          if (window.auraDesktop?.toggleLyrics) {
            await window.auraDesktop.toggleLyrics(false);
          }
          if (lyricsBtn) lyricsBtn.classList.remove('active');
          result = {
            ok: true,
            status: 'TRADUCAO_FECHADA',
            message: 'Pronto! Fechei a legenda de tradução simultânea.'
          };
        } else if (act === 'now_playing') {
          const np = await (await fetch('/api/music/now-playing')).json();
          result = np.ok
            ? {
                ok: true,
                title: np.title,
                artist: np.artist,
                status: np.status,
                message: `Está tocando ${np.artist ? np.artist + ' - ' : ''}${np.title}.`
              }
            : { ok: false, error: 'Nenhuma música está tocando no momento.' };
        } else {
          if (window.auraDesktop?.toggleLyrics) {
            await window.auraDesktop.toggleLyrics(true);
          } else {
            window.open('/lyrics.html', 'tattoo_lyrics', 'width=700,height=140');
          }
          if (lyricsBtn) lyricsBtn.classList.add('active');
          const np = await (await fetch('/api/music/now-playing')).json().catch(() => ({ ok: false }));
          result = {
            ok: true,
            status: 'TRADUCAO_ATIVADA',
            nowPlaying: np.ok ? `${np.artist ? np.artist + ' - ' : ''}${np.title}` : null,
            message: np.ok
              ? `Pronto! Abri a legenda de tradução simultânea para ${np.artist ? np.artist + ' - ' : ''}${np.title} na parte de baixo da tela.`
              : 'Pronto! Abri a barra de tradução simultânea na tela — assim que você der play em uma música no YouTube ou Spotify, a tradução aparece ao vivo.'
          };
        }
      } else if (call.name === 'audio_translator') {
        const act = String(call.args?.action || 'start').toLowerCase();
        if (act === 'stop' || act === 'desligar' || act === 'parar' || act === 'fechar') {
          stopAudioTranslator();
          result = {
            ok: true,
            status: 'TRADUTOR_AUDIO_DESATIVADO',
            message: 'Pronto! Desliguei o tradutor simultâneo de áudio do PC.'
          };
        } else {
          const started = await startAudioTranslator();
          result = started.ok
            ? {
                ok: true,
                status: 'TRADUTOR_AUDIO_ATIVADO',
                message:
                  'Fechou! Tradutor simultâneo de áudio ligado pro Pyetro — tudo que falarem em inglês ou outro idioma nos jogos e vídeos do PC eu vou traduzir falando em português na hora!'
              }
            : started;
        }
      } else {
        const isWaAudio =
          call.name === 'whatsapp' &&
          ['send_audio', 'audio', 'nota_de_voz', 'gravar_audio', 'mandar_audio'].includes(
            String(call.args?.action || '').toLowerCase()
          );
        const toolTimeoutMs =
          call.name === 'autonomous_task'
            ? 95000
            : isWaAudio
              ? 55000
              : call.name === 'ask_antigravity'
                ? 45000
                : 28000;
        result = await fetchJsonWithTimeout(
          '/api/tool',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: call.name, args: call.args || {} })
          },
          toolTimeoutMs,
          callAbort.signal
        );
      }

      workModeOnToolEnd(call.name, result);

      if (call.name === 'ask_antigravity') {
        if (result.ok && result.async) {
          appendTranscriptBubble('tool', '🚀 Antigravity trabalhando em segundo plano — pode continuar conversando normalmente!');
        } else if (result.ok && result.response) {
          appendAntigravityCard(result.response, result.toolsUsed || []);
        } else if (result.ok && result.message) {
          appendTranscriptBubble('tool', `✦ Antigravity: ${result.message}`);
        } else {
          appendTranscriptBubble('tool', `⚠ Antigravity: ${result.error || 'Erro ao executar.'}`);
        }
      } else if (result?.silent) {
        // Silent memory save (Mark-LVII style): no UI noise
      } else if (result.ok === false) {
        appendTranscriptBubble('tool', `⚠ ${label}: ${result.error || 'Falha na execução.'}`);
        logLiveDiagnostic(`⚠ ${call.name}: ${String(result.error || 'falha').slice(0, 60)}`);
      } else {
        appendTranscriptBubble('tool', `⚡ ${label}`);
        logLiveDiagnostic(`⚡ ${call.name}${call.args?.action ? `.${call.args.action}` : ''}`);
        playUiChime('action');
      }

      if (['tasks_and_notes', 'add_task', 'complete_task', 'delete_task', 'save_note'].includes(call.name)) {
        loadTasksAndNotes();
      }
      if (['memory_and_history', 'save_memory', 'reminders', 'routines', 'remember_fact', 'forget_fact', 'save_routine', 'delete_routine', 'set_reminder', 'cancel_reminder'].includes(call.name)) {
        loadAutonomyContext();
      }
      if (['autonomy_rules', 'autonomous_task'].includes(call.name)) {
        loadAutonomyEngineState();
        loadUndoState();
        loadLearnedRulesState();
      }
      if ((call.name === 'routines' || call.name === 'run_routine') && Array.isArray(result.clientActions)) {
        for (const ca of result.clientActions) {
          if (ca.tool === 'audio_translator') {
            if (ca.args?.action === 'stop') stopAudioTranslator();
            else await startAudioTranslator();
          } else if (ca.tool === 'music_translation' && window.auraDesktop?.toggleLyrics) {
            await window.auraDesktop.toggleLyrics(ca.args?.action !== 'stop');
          } else if (ca.tool === 'set_voice_volume' && ca.args?.percent !== undefined) {
            applyVoiceVolume(Number(ca.args.percent) / 100, true);
          }
        }
      }

      if (cancelledToolIds.has(call.id)) {
        cancelledToolIds.delete(call.id);
        continue;
      }

      const toolPayload =
        call.name === 'ask_antigravity' && result.ok
          ? {
              ok: true,
              ...(result.async ? { async: true } : {}),
              result: String(result.response || result.message || 'Tarefa enviada ao Antigravity.').slice(0, 5000),
              toolsUsed: result.toolsUsed || []
            }
          : result?.readAloud && result.ok
            ? {
                ok: true,
                MODO_LEITURA_LITERAL: true,
                instrucao: 'LEIA EM VOZ ALTA EXATAMENTE O TEXTO ABAIXO PARA O USUÁRIO, PALAVRA POR PALAVRA, SEM RESUMIR E SEM EXPLICAR O QUE ESTÁ ACONTECENDO:',
                texto_para_ler: String(result.spokenSummary || result.message || result.text || '').slice(0, 4500)
              }
              : result;

      functionResponses.push({
        id: call.id,
        name: call.name,
        response: compactToolPayload(toolPayload)
      });
    } catch (err) {
      if (err?.cancelled || cancelledToolIds.has(call.id)) {
        cancelledToolIds.delete(call.id);
      } else {
        appendTranscriptBubble('tool', `⚠ Erro local (${label}): ${err?.message || 'servidor indisponível'}`);
        functionResponses.push({
          id: call.id,
          name: call.name,
          response: { ok: false, error: err?.message || 'Erro ao executar ferramenta.' }
        });
      }
    } finally {
      inFlightToolAborts.delete(call.id);
    }
  }

  if (isAg) {
    const isAsyncAg = functionResponses.some((r) => r.name === 'ask_antigravity' && r.response?.async);
    if (!isAsyncAg) {
      checkAntigravityStatus();
      syncUiVersion(true);
    }
    setStatus(sessionActive ? 'Conectado — ouvindo você' : 'Pronto', sessionActive ? 'connected' : 'ready');
  }

  if (functionResponses.length > 0 && callWs && callWs === ws && callWs.readyState === WebSocket.OPEN) {
    const allSilentTool = functionResponses.every((r) => r.response?.handledSilentlyByTool);
    const fallbackSpoken = allSilentTool
      ? ''
      : functionResponses
          .map((r) => String(r.response?.spokenSummary || r.response?.message || '').trim())
          .filter(Boolean)
          .join(' ');
    callWs.send(
      JSON.stringify({
        toolResponse: { functionResponses }
      })
    );
    clearToolResponseWatchdog();
    if (!allSilentTool) {
    toolResponseWatchdog = setTimeout(() => {
      toolResponseWatchdog = null;
      if (sessionActive && ws === callWs && !isAssistantSpeaking && !isHandlingToolCall) {
        emitDebug('tool_response_watchdog_fired', { tools: functionResponses.map((r) => r.name) });
        if (fallbackSpoken && callWs.readyState === WebSocket.OPEN) {
          // NEVER call Pocket TTS / speechSynthesis during an active Gemini Live session
          // (avoids mixing a second quieter voice in the background!). Nudge Gemini's OWN voice instead.
          try {
            grantDirectTurnPermission(0);
            callWs.send(
              JSON.stringify({
                clientContent: {
                  turns: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `[RESULTADO DA TAREFA] Avise o usuário com sua voz natural em 1 frase curta e direta (não chame nenhuma ferramenta): ${fallbackSpoken}`
                        }
                      ]
                    }
                  ],
                  turnComplete: true
                }
              })
            );
          } catch {
            appendTranscriptBubble('assistant', fallbackSpoken);
          }
        } else if (fallbackSpoken) {
          appendTranscriptBubble('assistant', fallbackSpoken);
          scheduleSeamlessReconnect('Destravando resposta de voz...', 250);
        }
      }
    }, 6500);
    }
  }
  } finally {
    if (hidOrbForScreenAction && window.auraDesktop?.setVisible) {
      window.auraDesktop.setVisible(true);
    }
    if (releasedMicForWaAudio && sessionActive && !micStream) {
      try {
        await startMicrophone();
        emitDebug('mic_restored_after_wa_audio', { ok: true });
      } catch (err) {
        emitDebug('mic_restored_after_wa_audio', { ok: false, error: String(err?.message || err) });
      }
    }
    activeToolCalls = Math.max(0, activeToolCalls - 1);
    isHandlingToolCall = activeToolCalls > 0;
    if (!isHandlingToolCall) {
      if (sessionActive) {
        setStatus(
          offlineVoiceMode
            ? '🔌 Modo 100% Offline (Whisper + Ollama + Pocket TTS) — ouvindo você'
            : 'Conectado — ouvindo você',
          'connected'
        );
      } else {
        setStatus('Pronto', 'ready');
      }
      flushAntigravityNarrations();
      // Immediately refresh Live Eyes after a tool action so the voice model sees the updated screen!
      if (screenStream && sessionActive) {
        setTimeout(() => {
          if (screenStream && !isHandlingToolCall) {
            captureAndBroadcastVisionFrame({ force: true, highRes: true, reason: 'tool_done' });
          }
        }, 350);
      }
    }
    if (listenMode === 'wakeword') wakeUpAssistant(22000);
    updateOrbState();
  }
}

async function sendTextMessage(text) {
  const clean = text.trim();
  if (!clean) return;

  // Immediate True Offline route for text messages (works 100% without internet!)
  if (offlineVoiceMode || !navigator.onLine || (sessionActive && (!ws || ws.readyState !== WebSocket.OPEN))) {
    await runOfflineTurn({ text: clean });
    return;
  }

  if (!sessionActive) {
    await startSession();
    if (offlineVoiceMode) {
      await runOfflineTurn({ text: clean });
      return;
    }
    // Wait briefly for setupComplete
    const startedAt = Date.now();
    while (!setupDone && sessionActive && !offlineVoiceMode && Date.now() - startedAt < 4500) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  if (offlineVoiceMode || !ws || ws.readyState !== WebSocket.OPEN || !setupDone) {
    await runOfflineTurn({ text: clean });
    return;
  }

  activeUserBubble = null;
  activeAssistantBubble = null;
  currentTurnUserText = '';
  appendTranscriptBubble('user', clean);
  persistHistoryMessage('user', clean);
  grantDirectTurnPermission(12000);

  if (screenStream) {
    captureAndBroadcastVisionFrame({ force: true, highRes: true, reason: 'text_turn' });
  }

  ws.send(
    JSON.stringify({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text: clean }]
          }
        ],
        turnComplete: true
      }
    })
  );
  armTurnStallWatchdog('text_turn');
}

// Settings Modal
function openSettings() {
  settingsModal.classList.remove('hidden');
  apiKeyInput.focus();
}

function closeSettings() {
  settingsModal.classList.add('hidden');
}

// Event Listeners
toggleSessionBtn.addEventListener('click', () => {
  if (sessionActive) stopSession();
  else startSession();
});

// Drag the floating transparent window when dragging the orb; short click toggles voice
let dragActive = false;
let dragMoved = false;
let lastScreenX = 0;
let lastScreenY = 0;

function attachWindowDragHandle(el) {
  if (!el) return;
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !window.auraDesktop?.moveBy) return;
    if (e.target && e.target.closest && e.target.closest('button, input, select, textarea, a, label')) return;
    dragActive = true;
    dragMoved = false;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
  });
}

orbWrapper.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !window.auraDesktop?.moveBy) return;
  dragActive = true;
  dragMoved = false;
  lastScreenX = e.screenX;
  lastScreenY = e.screenY;
});

attachWindowDragHandle(document.querySelector('.drawer-header'));
attachWindowDragHandle(workDragHeader);

window.addEventListener('mousemove', (e) => {
  if (!dragActive) return;
  const dx = e.screenX - lastScreenX;
  const dy = e.screenY - lastScreenY;
  if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
    dragMoved = true;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    window.auraDesktop.moveBy(dx, dy);
  }
});

window.addEventListener('mouseup', () => {
  dragActive = false;
});

orbWrapper.addEventListener('click', () => {
  if (dragMoved) {
    dragMoved = false;
    return;
  }
  if (sessionActive) stopSession();
  else startSession();
});

// Right-click on the sphere or dark stage toggles the full interface drawer
orbStage.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  toggleDrawer();
});

closeDrawerBtn.addEventListener('click', () => setDrawerOpen(false));

orbWrapper.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    e.stopPropagation();
    if (sessionActive) stopSession();
    else startSession();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!settingsModal.classList.contains('hidden')) {
      closeSettings();
    } else if (document.body.classList.contains('drawer-open')) {
      setDrawerOpen(false);
    }
    return;
  }
  if (e.code !== 'Space') return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
  if (!settingsModal.classList.contains('hidden')) return;
  e.preventDefault();

  if (listenMode === 'ptt') {
    if (!sessionActive) {
      startSession();
    }
    setPttActive(true);
    return;
  }

  if (e.repeat) return;
  if (sessionActive) stopSession();
  else startSession();
});

document.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && listenMode === 'ptt') {
    setPttActive(false);
  }
});

muteBtn.addEventListener('click', () => {
  if (!sessionActive) return;
  isMuted = !isMuted;
  muteBtn.classList.toggle('active', isMuted);
  muteBtnLabel.textContent = isMuted ? 'Desmutar' : 'Mutar';
  updateOrbState();
});

screenBtn.addEventListener('click', toggleScreenShare);

if (visionSnapBtn) {
  visionSnapBtn.addEventListener('click', () => {
    if (!screenStream) return;
    captureAndBroadcastVisionFrame({ force: true, highRes: true, reason: 'snap' });
    playUiChime('action');
  });
}

if (refreshMonitorsBtn) {
  refreshMonitorsBtn.addEventListener('click', () => {
    populateMonitorSources().catch(() => {});
  });
}

if (visionMonitorSelect) {
  visionMonitorSelect.addEventListener('change', async () => {
    selectedVisionSourceId = visionMonitorSelect.value || '';
    const opt = visionMonitorSelect.selectedOptions?.[0];
    visionSourceLabel = opt?.textContent || 'Monitor Principal';
    if (window.auraDesktop?.setVisionSource) {
      await window.auraDesktop.setVisionSource(selectedVisionSourceId);
    }
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visionSourceId: selectedVisionSourceId })
    }).catch(() => {});
    if (screenStream) {
      stopScreenShare({ notifyServer: false });
      await startScreenShare({ silent: false });
    }
  });
}

if (visionFpsSelect) {
  visionFpsSelect.addEventListener('change', () => {
    const ms = Number(visionFpsSelect.value);
    if (!Number.isFinite(ms)) return;
    visionIntervalMs = Math.max(800, Math.min(8000, ms));
    if (screenStream) restartVisionTimer();
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visionIntervalMs })
    }).catch(() => {});
  });
}

if (autoLiveVisionToggle) {
  autoLiveVisionToggle.addEventListener('change', () => {
    autoLiveVision = Boolean(autoLiveVisionToggle.checked);
    if (autoLiveVisionSettingsToggle) autoLiveVisionSettingsToggle.checked = autoLiveVision;
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoLiveVision })
    }).catch(() => {});
    if (autoLiveVision && sessionActive && setupDone && !screenStream) {
      startScreenShare({ silent: true }).catch(() => {});
    } else if (!autoLiveVision && screenStream) {
      stopScreenShare({ notifyServer: true });
    }
  });
}

if (lyricsBtn) {
  lyricsBtn.addEventListener('click', async () => {
    if (window.auraDesktop?.toggleLyrics) {
      const open = await window.auraDesktop.toggleLyrics();
      lyricsBtn.classList.toggle('active', Boolean(open));
      if (open && !translatorActive) {
        window.auraDesktop.pushLiveSubtitle?.({ mode: 'music' });
      }
    } else {
      window.open('/lyrics.html', 'tattoo_lyrics', 'width=700,height=140');
    }
  });
}

if (audioTranslatorBtn) {
  audioTranslatorBtn.addEventListener('click', async () => {
    if (translatorActive) {
      stopAudioTranslator();
    } else {
      const res = await startAudioTranslator();
      if (!res.ok) {
        showError(res.error || 'Não foi possível iniciar o tradutor de áudio.');
      }
    }
  });
}

if (screenTranslatorBtn) {
  screenTranslatorBtn.addEventListener('click', () => {
    if (screenTranslatorActive) {
      stopScreenSubtitleTranslator();
    } else {
      startScreenSubtitleTranslator();
    }
  });
}

if (readScreenBtn) {
  readScreenBtn.addEventListener('click', () => {
    readScreenOrTabNow({ mode: 'tab', translate: false });
  });
}

const areaAskBtn = document.getElementById('areaAskBtn');
if (areaAskBtn) {
  areaAskBtn.addEventListener('click', async () => {
    areaAskBtn.disabled = true;
    try {
      window.auraDesktop?.setVisible?.(false);
      await new Promise((r) => setTimeout(r, 140));
      const res = await fetch('/api/screen/area-ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interactive: true })
      });
      const data = await res.json();
      window.auraDesktop?.setVisible?.(true);
      if (data?.cancelled) return;
      if (data?.ok) {
        const txt = String(data.ocrText || '').trim();
        if (txt) {
          appendTranscriptBubble('assistant', `🎯 Área selecionada:\n${txt}`);
          if (typeof speakTranslatedTextPtBr === 'function') speakTranslatedTextPtBr(txt.slice(0, 400));
        } else {
          appendTranscriptBubble('assistant', '🎯 Área capturada! Nenhum texto legível detectado pelo OCR offline.');
        }
      } else {
        showError(data?.error || 'Não foi possível capturar a área da tela.');
      }
    } catch (err) {
      window.auraDesktop?.setVisible?.(true);
      showError(err?.message || 'Erro ao recortar área da tela.');
    } finally {
      areaAskBtn.disabled = false;
    }
  });
}

const THEME_ACCENTS = {
  default: { primary: '#00b8ff', secondary: '#ff2ec4' },
  'arc-blue': { primary: '#38bdf8', secondary: '#0284c7' },
  emerald: { primary: '#34d399', secondary: '#10b981' },
  amber: { primary: '#fbbf24', secondary: '#f97316' },
  crimson: { primary: '#fb7185', secondary: '#e11d48' }
};
function applyHudThemeAccent(key) {
  const palette = THEME_ACCENTS[key] || THEME_ACCENTS.default;
  document.documentElement.style.setProperty('--accent', palette.primary);
  document.documentElement.style.setProperty('--accent-2', palette.secondary);
  try { localStorage.setItem('tattoo_theme_accent', key); } catch {}
}
const themeAccentSelect = document.getElementById('themeAccentSelect');
if (themeAccentSelect) {
  const savedAccent = (() => { try { return localStorage.getItem('tattoo_theme_accent') || 'default'; } catch { return 'default'; } })();
  themeAccentSelect.value = THEME_ACCENTS[savedAccent] ? savedAccent : 'default';
  applyHudThemeAccent(themeAccentSelect.value);
  themeAccentSelect.addEventListener('change', (e) => applyHudThemeAccent(e.target.value));
}

if (readAgBtn) {
  readAgBtn.addEventListener('click', () => {
    readScreenOrTabNow({ mode: 'antigravity', translate: false });
  });
}

if (agNarrateBtn) {
  agNarrateBtn.addEventListener('click', () => {
    applyAgLiveNarrate(!agLiveNarrate, true);
    playUiChime(agLiveNarrate ? 'unmute' : 'mute');
  });
}

if (agFocusBtn) {
  agFocusBtn.addEventListener('click', () => {
    applyAgFocusMode(!agFocusMode, true, true, 0);
    playUiChime(agFocusMode ? 'unmute' : 'mute');
  });
}

if (antigravityPill) {
  antigravityPill.addEventListener('click', () => {
    applyAgFocusMode(!agFocusMode, true, true, 0);
    playUiChime(agFocusMode ? 'unmute' : 'mute');
  });
}

if (whatsappBtn) {
  whatsappBtn.addEventListener('click', async () => {
    playUiChime('action');
    if (window.auraDesktop?.openWhatsApp) {
      await window.auraDesktop.openWhatsApp();
    } else {
      await fetch('/api/whatsapp/open', { method: 'POST' }).catch(() => {});
    }
    setTimeout(refreshWhatsAppStatus, 1500);
  });
}

if (waAutoReadBtn) {
  waAutoReadBtn.addEventListener('click', () => {
    applyWaAutoRead(!waAutoRead, true);
    playUiChime(waAutoRead ? 'unmute' : 'mute');
  });
}

if (voiceVolumeSlider) {
  voiceVolumeSlider.addEventListener('input', () => {
    const pct = Number(voiceVolumeSlider.value);
    applyVoiceVolume(pct / 100, true);
  });
}

if (voiceMuteToggleBtn) {
  voiceMuteToggleBtn.addEventListener('click', () => {
    if (voiceVolume > 0) {
      applyVoiceVolume(0, true);
    } else {
      applyVoiceVolume(lastNonZeroVolume || 1.0, true);
    }
  });
}

if (listenModePills) {
  listenModePills.querySelectorAll('.mode-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-mode');
      if (mode) applyListenMode(mode, true);
    });
  });
}

if (pttHoldBtn) {
  pttHoldBtn.addEventListener('mousedown', () => setPttActive(true));
  window.addEventListener('mouseup', () => {
    if (pttPressed) setPttActive(false);
  });
  pttHoldBtn.addEventListener('mouseleave', () => {
    if (pttPressed) setPttActive(false);
  });
}

if (noiseGateSlider) {
  noiseGateSlider.addEventListener('input', () => {
    applyNoiseGate(Number(noiseGateSlider.value), true);
  });
}

if (refreshMicsBtn) {
  refreshMicsBtn.addEventListener('click', () => {
    populateMicrophoneDevices();
  });
}

if (micDeviceSelect) {
  micDeviceSelect.addEventListener('change', async () => {
    selectedMicDeviceId = micDeviceSelect.value || '';
    fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ micDeviceId: selectedMicDeviceId })
    }).catch(() => {});
    if (sessionActive) {
      try {
        stopMicrophone();
        await startMicrophone();
        logLiveDiagnostic(`Microfone alterado: ${micDeviceSelect.selectedOptions[0]?.textContent || 'Padrão'}`);
      } catch (err) {
        showError(`Não foi possível trocar para este microfone: ${err?.message || err}`);
      }
    }
  });
}

if (calibrateNoiseBtn) {
  calibrateNoiseBtn.addEventListener('click', async () => {
    if (!sessionActive || !micStream) {
      if (micMeterStatus) micMeterStatus.textContent = 'Inicie a voz primeiro para calibrar o ruído da sala.';
      return;
    }
    if (calibratingNoiseSamples) return;
    calibratingNoiseSamples = [];
    calibrateNoiseBtn.disabled = true;
    calibrateNoiseBtn.textContent = '⏳ Silêncio (2s)...';
    if (micMeterStatus) micMeterStatus.textContent = 'Calibrando ruído da sala — fique 2 segundos em silêncio...';
    await new Promise((r) => setTimeout(r, 2000));
    const samples = calibratingNoiseSamples || [];
    calibratingNoiseSamples = null;
    calibrateNoiseBtn.disabled = false;
    calibrateNoiseBtn.textContent = '🎯 Calibrar (2s)';
    if (samples.length < 5) {
      if (micMeterStatus) micMeterStatus.textContent = 'Não foi possível medir o microfone. Verifique se ele não está mutado.';
      return;
    }
    samples.sort((a, b) => a - b);
    // Use 90th percentile of room noise * 1.45 safety headroom so fans/AC stay blocked while voice passes cleanly
    const p90 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.9))];
    const targetRms = Math.min(0.055, Math.max(0.004, p90 * 1.45 + 0.002));
    const newGate = thresholdToNoiseGateSlider(targetRms);
    applyNoiseGate(newGate, true);
    if (micMeterStatus) {
      micMeterStatus.textContent = `✅ Calibrado! Ruído da sala: ${(p90 * 1000).toFixed(1)} → Filtro ideal: ${newGate}%`;
    }
    logLiveDiagnostic(`Ruído calibrado: P90=${(p90 * 1000).toFixed(1)} -> filtro ${newGate}%`);
  });
}

textForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = textInput.value;
  textInput.value = '';
  await sendTextMessage(val);
});

let isWorkWide = false;

async function applyWorkWideMode(wide) {
  isWorkWide = Boolean(wide);
  document.body.classList.toggle('work-wide', isWorkWide);
  if (workExpandBtn) {
    workExpandBtn.textContent = isWorkWide ? '🗗 Compactar' : '⛶ Expandir';
  }
  if (window.auraDesktop?.setWorkWide) {
    try {
      await window.auraDesktop.setWorkWide(isWorkWide);
    } catch {}
  }
}

if (workExpandBtn) {
  workExpandBtn.addEventListener('click', () => {
    void applyWorkWideMode(!isWorkWide);
  });
}

if (workInputForm) {
  workInputForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const txt = String(workTextInput?.value || '').trim();
    if (!txt) return;
    if (workTextInput) workTextInput.value = '';
    if (workSendBtn) {
      workSendBtn.disabled = true;
      setTimeout(() => { workSendBtn.disabled = false; }, 500);
    }
    sendTextMessage(txt);
  });
}

function switchTab(target) {
  document.querySelectorAll('.tab').forEach((t) => {
    t.classList.toggle('active', t.getAttribute('data-tab') === target);
  });
  document.querySelectorAll('.tab-content').forEach((c) => {
    c.classList.toggle('active', c.id === `tab-${target}`);
  });
  if (target === 'work') {
    resetWorkModeNatural();
    void applyWorkWideMode(true);
  } else if (isWorkWide) {
    void applyWorkWideMode(false);
  }
}

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const prompt = chip.getAttribute('data-prompt');
    if (prompt) {
      switchTab('chat');
      sendTextMessage(prompt);
    }
  });
});

resetAgBtn.addEventListener('click', async () => {
  resetAgBtn.disabled = true;
  await fetch('/api/antigravity/reset', { method: 'POST' });
  appendTranscriptBubble('tool', '✦ Memória do agente Antigravity reiniciada');
  resetAgBtn.disabled = false;
});

clearChatBtn.addEventListener('click', async () => {
  transcriptEl.innerHTML =
    '<div class="empty-state"><p><strong>Histórico limpo.</strong></p><p>Pode continuar conversando normalmente.</p></div>';
  activeUserBubble = null;
  activeAssistantBubble = null;
  currentTurnUserText = '';
  await fetch('/api/history', { method: 'DELETE' }).catch(() => {});
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const target = tab.getAttribute('data-tab');
    if (target) switchTab(target);
  });
});

addTaskForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = newTaskInput.value.trim();
  if (!title) return;
  newTaskInput.value = '';
  await fetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title })
  });
  resetWorkModeNatural();
await loadTasksAndNotes();
});

if (addReminderForm) {
  addReminderForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = newReminderText.value.trim();
    const minutes = Math.max(1, Number(newReminderMins.value) || 5);
    if (!message) return;
    newReminderText.value = '';
    await fetch('/api/autonomy/reminder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, minutes })
    });
    playUiChime('action');
    await loadAutonomyContext();
  });
}

if (addMemoryForm) {
  addMemoryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fact = newMemoryInput.value.trim();
    if (!fact) return;
    newMemoryInput.value = '';
    await fetch('/api/autonomy/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fact, category: 'geral' })
    });
    playUiChime('action');
    await loadAutonomyContext();
  });
}

// Global Hotkeys & System Tray actions from Electron main process
if (window.auraDesktop?.onGlobalAction) {
  window.auraDesktop.onGlobalAction(async (action) => {
    if (!action || !action.type) return;
    if (action.type === 'toggle_voice_or_mute') {
      if (!sessionActive) {
        await startSession();
      } else {
        isMuted = !isMuted;
        muteBtn.classList.toggle('active', isMuted);
        muteBtnLabel.textContent = isMuted ? 'Desmutar' : 'Mutar';
        playUiChime(isMuted ? 'mute' : 'unmute');
        updateOrbState();
      }
    } else if (action.type === 'toggle_vision') {
      await toggleScreenShare();
    } else if (action.type === 'toggle_translator') {
      if (translatorActive) {
        stopAudioTranslator();
        playUiChime('mute');
      } else {
        const res = await startAudioTranslator();
        if (!res.ok) showError(res.error || 'Não foi possível ligar o tradutor.');
      }
    } else if (action.type === 'cycle_listen_mode') {
      cycleListenModeShortcut();
    } else if (action.type === 'reconnect_voice') {
      logLiveDiagnostic('Reconexão manual acionada');
      if (sessionActive) scheduleSeamlessReconnect('Reconectando voz...', 120);
      else await startSession();
    } else if (action.type === 'daily_briefing') {
      await sendTextMessage('Bom dia, Tattoo! Faz meu briefing diário com clima, tarefas, lembretes, WhatsApp e saúde do PC.');
    } else if (action.type === 'run_routine' && action.name) {
      await triggerRoutineFromUi(action.name);
    } else if (action.type === 'open_drawer') {
      await setDrawerOpen(true);
    } else if (action.type === 'lyrics_closed') {
      if (screenTranslatorActive) {
        stopScreenSubtitleTranslator();
      }
    }
  });
}

window.addEventListener('beforeunload', () => {
  if (screenTranslatorTimer) {
    clearInterval(screenTranslatorTimer);
    screenTranslatorTimer = null;
  }
  screenTranslatorActive = false;
  try {
    window.auraDesktop?.closeLyrics?.();
  } catch {}
});

openSettingsBtn.addEventListener('click', openSettings);
if (reconnectVoiceBtn) {
  reconnectVoiceBtn.addEventListener('click', () => {
    logLiveDiagnostic('Reconexão manual pelo painel');
    playUiChime('action');
    if (sessionActive) scheduleSeamlessReconnect('Reconectando voz...', 120);
    else startSession();
  });
}
bannerConfigBtn.addEventListener('click', openSettings);
closeSettingsBtn.addEventListener('click', closeSettings);
cancelSettingsBtn.addEventListener('click', closeSettings);
dismissErrorBtn.addEventListener('click', hideError);

fallbackModelBtn.addEventListener('click', async () => {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: FALLBACK_MODEL })
  });
  config = await res.json();
  applyConfigToUI();
  hideError();
  startSession();
});

settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const editedPrompt = systemPromptInput.value.trim();
  const payload = {
    apiKey: apiKeyInput.value.trim(),
    assistantName: assistantNameInput.value.trim() || 'Tattoo',
    voiceName: voiceSelect.value,
    model: modelSelect.value,
    antigravityModel: agModelSelect.value,
    antigravityWorkspace: agWorkspaceInput.value.trim(),
    brainProvider: document.getElementById('brainProviderSelect')?.value || 'gemini',
    customLlmModel: document.getElementById('customLlmModelInput')?.value.trim() || '',
    customLlmBaseUrl: document.getElementById('customLlmBaseUrlInput')?.value.trim() || '',
    customLlmApiKey: document.getElementById('customLlmApiKeyInput')?.value.trim() || '',
    fallbackLlmEnabled: Boolean(document.getElementById('fallbackLlmToggle')?.checked),
    fallbackLlmProvider: document.getElementById('fallbackLlmProviderSelect')?.value || 'ollama',
    startWithWindows: startWithWindowsToggle ? startWithWindowsToggle.checked : true,
    soundEffects: soundEffectsToggle ? soundEffectsToggle.checked : true,
    agLiveNarrate: agLiveNarrateToggle ? agLiveNarrateToggle.checked : true,
    waConfirmBeforeSend: waConfirmBeforeSendToggle ? waConfirmBeforeSendToggle.checked : false,
    proactiveMonitor: proactiveMonitorToggle ? proactiveMonitorToggle.checked : true,
    autoLiveVision: autoLiveVisionSettingsToggle ? autoLiveVisionSettingsToggle.checked : autoLiveVision,
    enableGoogleSearch: googleSearchToggle.checked,
    ...(editedPrompt && editedPrompt !== loadedSystemPrompt ? { systemPrompt: editedPrompt } : {})
  };

  if (window.auraDesktop?.setStartWithWindows) {
    await window.auraDesktop.setStartWithWindows(payload.startWithWindows);
  }

  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  config = await res.json();
  applyConfigToUI();
  closeSettings();
  hideError();

  if (sessionActive) {
    stopSession();
    startSession();
  }
});

if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
  Notification.requestPermission().catch(() => {});
}

// Autonomia 3.0 Dashboard Sync & Controls
async function loadAutonomyEngineState() {
  try {
    const res = await fetch('/api/autonomy-engine/state');
    const data = await res.json();
    if (!data?.ok) return;
    autonomyEngineState = data;

    // Focus Mode UI
    const fm = data.focusMode || {};
    if (toggleFocusBtn && focusStatusText) {
      if (fm.active) {
        toggleFocusBtn.classList.remove('btn-primary');
        toggleFocusBtn.classList.add('btn-danger');
        toggleFocusBtn.textContent = '⏹ Encerrar Foco';
        focusStatusText.textContent = `${fm.remainingMinutes || 1} min · ${fm.heldCount || 0} seguradas`;
      } else {
        toggleFocusBtn.classList.remove('btn-danger');
        toggleFocusBtn.classList.add('btn-primary');
        toggleFocusBtn.textContent = '🎯 Ativar Foco';
        focusStatusText.textContent = data.obsQuietActive ? 'OBS aberto (silencioso)' : 'Desativado';
      }
    }

    // Quiet Hours UI sync
    const qh = data.quietHours || {};
    const qhToggle = document.getElementById('quietHoursToggle');
    const qhStart = document.getElementById('quietHoursStart');
    const qhEnd = document.getElementById('quietHoursEnd');
    const qhStatus = document.getElementById('quietHoursStatusText');
    if (qhToggle) qhToggle.checked = Boolean(qh.enabled);
    if (qhStart && qh.start) qhStart.value = qh.start;
    if (qhEnd && qh.end) qhEnd.value = qh.end;
    if (qhStatus) {
      qhStatus.textContent = qh.enabled
        ? `Ativo: ${qh.start || '23:00'} até ${qh.end || '07:00'}${qh.activeNow ? ' · Em vigor agora 🌙' : ''}`
        : 'Desativado';
    }

    // Reactive Triggers UI sync
    if (Array.isArray(data.triggers)) {
      renderTriggersList(data.triggers);
    }

    // VIP Contacts UI
    if (vipListEl) {
      vipListEl.innerHTML = '';
      const vips = Array.isArray(data.vipContacts) ? data.vipContacts : [];
      if (vips.length === 0) {
        vipListEl.innerHTML = '<div class="empty-mini">Nenhum contato VIP.</div>';
      } else {
        for (const v of vips) {
          const row = document.createElement('div');
          row.className = 'autonomy-item';
          row.innerHTML = `<span class="autonomy-item-title">⭐ ${v}</span><button class="task-delete" title="Remover VIP">✕</button>`;
          row.querySelector('.task-delete').addEventListener('click', async () => {
            await fetch(`/api/autonomy-engine/vip/${encodeURIComponent(v)}`, { method: 'DELETE' });
            loadAutonomyEngineState();
        loadUndoState();
        loadLearnedRulesState();
          });
          vipListEl.appendChild(row);
        }
      }
    }

    // Recurring Schedules UI
    if (schedulesListEl) {
      schedulesListEl.innerHTML = '';
      const scheds = Array.isArray(data.schedules) ? data.schedules : [];
      if (scheds.length === 0) {
        schedulesListEl.innerHTML = '<div class="empty-mini">Nenhum agendamento recorrente.</div>';
      } else {
        for (const s of scheds) {
          const row = document.createElement('div');
          row.className = 'autonomy-item';
          const btnToggle = document.createElement('button');
          btnToggle.className = `btn btn-sm ${s.enabled ? 'btn-primary' : 'btn-ghost'}`;
          btnToggle.textContent = s.enabled ? 'ON' : 'OFF';
          btnToggle.addEventListener('click', async () => {
            await fetch('/api/autonomy-engine/schedule/toggle', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: s.id })
            });
            loadAutonomyEngineState();
        loadUndoState();
        loadLearnedRulesState();
          });
          const title = document.createElement('span');
          title.className = 'autonomy-item-title';
          title.textContent = `${s.timeHHMM} · ${s.name}`;
          const btnDel = document.createElement('button');
          btnDel.className = 'task-delete';
          btnDel.textContent = '✕';
          btnDel.addEventListener('click', async () => {
            await fetch(`/api/autonomy-engine/schedule/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
            loadAutonomyEngineState();
        loadUndoState();
        loadLearnedRulesState();
          });
          row.append(btnToggle, title, btnDel);
          schedulesListEl.appendChild(row);
        }
      }
    }

    // CDP Status UI
    if (cdpStatusText) {
      const cdp = data.cdp || {};
      cdpStatusText.textContent = cdp.connected
        ? `CDP ativo (${cdp.browser || 'Navegador'} :${cdp.port}) · ${cdp.tabCount || 0} abas${cdp.whatsappTabFound ? ' · WhatsApp OK' : ''}`
        : 'CDP desligado — clique abaixo para ativar controle instantâneo de abas';
    }
  } catch {
    // ignore transient poll error
  }
}

if (toggleFocusBtn) {
  toggleFocusBtn.addEventListener('click', async () => {
    const active = Boolean(autonomyEngineState?.focusMode?.active);
    const minutes = Math.max(5, Number(focusMinutesInput?.value) || 45);
    const res = await fetch('/api/autonomy-engine/focus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(active ? { action: 'stop' } : { action: 'start', minutes })
    });
    const out = await res.json();
    playUiChime('action');
    if (out?.message) appendTranscriptBubble('tool', `🎯 ${out.message}`);
    loadAutonomyEngineState();
  });
}

if (addVipForm) {
  addVipForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const contact = newVipInput?.value?.trim() || '';
    if (!contact) return;
    newVipInput.value = '';
    await fetch('/api/autonomy-engine/vip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contact })
    });
    playUiChime('action');
    loadAutonomyEngineState();
  });
}

if (addScheduleForm) {
  addScheduleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = newSchedName?.value?.trim() || '';
    const time = newSchedTime?.value || '08:30';
    const action_type = newSchedAction?.value || 'briefing';
    if (!name) return;
    newSchedName.value = '';
    await fetch('/api/autonomy-engine/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, time, action_type, days: 'daily' })
    });
    playUiChime('action');
    loadAutonomyEngineState();
  });
}

if (enableCdpBtn) {
  enableCdpBtn.addEventListener('click', async () => {
    enableCdpBtn.disabled = true;
    try {
      const res = await fetch('/api/cdp/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restart: false })
      });
      const out = await res.json();
      appendTranscriptBubble('tool', `🌐 ${out.message || out.error || 'Status CDP atualizado.'}`);
      loadAutonomyEngineState();
    } finally {
      enableCdpBtn.disabled = false;
    }
  });
}

if (cancelAgentBtn) {
  cancelAgentBtn.addEventListener('click', async () => {
    const res = await fetch('/api/agent/cancel', { method: 'POST' });
    const out = await res.json();
    appendTranscriptBubble('tool', `⏹ ${out.message || 'Solicitação de cancelamento enviada.'}`);
  });
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function roleLabelPt(role) {
  if (role === 'owner') return 'Dono';
  if (role === 'child') return 'Filho';
  if (role === 'family') return 'Familiar';
  return 'Visitante';
}

function updateActiveSpeakerBadge(res) {
  if (!activeSpeakerBadge) return;
  activeSpeakerBadge.classList.remove('child', 'guest');
  if (!voiceIdState?.profiles?.length) {
    activeSpeakerBadge.textContent = '🎙️ Aguardando cadastro de vozes';
    return;
  }
  if (!res) {
    activeSpeakerBadge.textContent = `🎙️ Biometria ativa (${voiceIdState.profiles.length} voz${voiceIdState.profiles.length > 1 ? 'es' : ''})`;
    return;
  }
  if (res.identified) {
    const icon = res.role === 'owner' ? '👑' : res.role === 'child' ? '🎮' : '🏠';
    activeSpeakerBadge.textContent = `${icon} ${res.speaker} (${roleLabelPt(res.role)} • ${res.percent}%)`;
    if (res.role === 'child') activeSpeakerBadge.classList.add('child');
  } else {
    activeSpeakerBadge.textContent = `👤 Desconhecido (${res.percent || 0}%)`;
    activeSpeakerBadge.classList.add('guest');
  }
}

function renderVoiceIdState() {
  if (voiceRejectUnknownToggle) {
    voiceRejectUnknownToggle.checked = Boolean(voiceIdState.rejectUnknown);
  }
  const thrSlider = document.getElementById('voiceThresholdSlider');
  const thrVal = document.getElementById('voiceThresholdValue');
  const pct = Math.round(Number(voiceIdState.threshold || 0.54) * 100);
  if (thrSlider) thrSlider.value = String(Math.max(42, Math.min(72, pct)));
  if (thrVal) thrVal.textContent = `${pct}%`;
  updateActiveSpeakerBadge(currentSpeaker);
  if (!voiceProfilesList) return;
  voiceProfilesList.innerHTML = '';
  const profiles = voiceIdState.profiles || [];
  if (profiles.length === 0) {
    const li = document.createElement('li');
    li.className = 'voice-profile-sub';
    li.textContent = 'Nenhuma voz cadastrada ainda. Cadastre Evandro, Pyetro e familiares acima.';
    voiceProfilesList.appendChild(li);
    return;
  }
  for (const p of profiles) {
    const li = document.createElement('li');
    li.className = 'voice-profile-item';
    const meta = document.createElement('div');
    meta.className = 'voice-profile-meta';
    const title = document.createElement('strong');
    const icon = p.role === 'owner' ? '👑' : p.role === 'child' ? '🎮' : '🏠';
    title.textContent = `${icon} ${p.name}`;
    const sub = document.createElement('span');
    sub.className = 'voice-profile-sub';
    sub.textContent = `${roleLabelPt(p.role)} • ${p.samplesCount || 1} amostra${(p.samplesCount || 1) > 1 ? 's' : ''}`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'voice-profile-actions';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-secondary btn-sm';
    addBtn.textContent = '+ Amostra';
    addBtn.title = `Gravar mais 4s da voz de ${p.name} para aumentar ainda mais a precisão`;
    addBtn.addEventListener('click', () => runVoiceEnrollment(p.name, p.role, addBtn));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-sm';
    delBtn.textContent = '✕';
    delBtn.title = `Remover perfil de ${p.name}`;
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/voice-id/profile/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      if (currentSpeaker?.profileId === p.id) currentSpeaker = null;
      await loadVoiceIdState();
    });

    actions.append(addBtn, delBtn);
    li.append(meta, actions);
    voiceProfilesList.appendChild(li);
  }
}

async function loadVoiceIdState() {
  try {
    const res = await fetch('/api/voice-id/state');
    if (res.ok) {
      voiceIdState = await res.json();
      renderVoiceIdState();
    }
  } catch {}
}

async function recordMicPcmSample(seconds = 4, onTick = null) {
  const durationMs = Math.max(1500, Math.round(seconds * 1000));
  isRecordingVoiceSample = true;
  voiceSampleCaptureChunks = [];

  let tempStream = null;
  let tempCtx = null;
  let tempWorklet = null;

  try {
    if (!micStream || !micWorkletNode) {
      const audioConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        ...(selectedMicDeviceId ? { deviceId: { ideal: selectedMicDeviceId } } : {})
      };
      tempStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      tempCtx = new AudioContext();
      await tempCtx.audioWorklet.addModule('/audio-processor.js?v=43');
      const src = tempCtx.createMediaStreamSource(tempStream);
      tempWorklet = new AudioWorkletNode(tempCtx, 'mic-pcm-processor');
      tempWorklet.port.onmessage = (ev) => {
        if (ev.data?.type === 'audio' && Array.isArray(voiceSampleCaptureChunks)) {
          voiceSampleCaptureChunks.push(new Uint8Array(ev.data.pcm.slice(0)));
          updateLiveMicMeter(ev.data.rms || 0, true);
        }
      };
      src.connect(tempWorklet);
    }

    const start = Date.now();
    while (Date.now() - start < durationMs) {
      const left = Math.max(1, Math.ceil((durationMs - (Date.now() - start)) / 1000));
      if (typeof onTick === 'function') onTick(left);
      await new Promise((r) => setTimeout(r, 200));
    }

    const merged = concatUint8Arrays(voiceSampleCaptureChunks || []);
    return uint8ToBase64(merged);
  } finally {
    voiceSampleCaptureChunks = null;
    isRecordingVoiceSample = false;
    if (tempWorklet) {
      try { tempWorklet.disconnect(); } catch {}
    }
    if (tempCtx) {
      tempCtx.close().catch(() => {});
    }
    if (tempStream) {
      tempStream.getTracks().forEach((t) => t.stop());
    }
  }
}

async function runVoiceEnrollment(name, role, triggerBtn = null) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    if (voiceIdStatusText) voiceIdStatusText.textContent = 'Digite um nome antes de gravar (ex: Evandro ou Pyetro).';
    return;
  }
  const prevText = triggerBtn?.textContent;
  if (triggerBtn) triggerBtn.disabled = true;
  if (enrollVoiceBtn) enrollVoiceBtn.disabled = true;
  try {
    if (voiceIdStatusText) {
      voiceIdStatusText.textContent = `🎙️ ${cleanName}, fale uma frase natural agora (ex: "Oi Tattoo, sou o ${cleanName}, estou testando minha voz")...`;
    }
    const pcm_b64 = await recordMicPcmSample(4, (secLeft) => {
      if (triggerBtn) triggerBtn.textContent = `⏺ ${secLeft}s...`;
    });
    if (voiceIdStatusText) voiceIdStatusText.textContent = `🧠 Extraindo assinatura biométrica de ${cleanName}...`;
    const res = await fetch('/api/voice-id/enroll', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cleanName, role, pcm_b64, sampleRate: 16000 })
    });
    const out = await res.json();
    if (out.ok) {
      if (voiceIdStatusText) {
        voiceIdStatusText.textContent = `✅ ${out.message} (${out.activeSeconds || 0}s de voz útil em ${out.latencyMs || 0}ms)`;
      }
      if (voiceProfileName && triggerBtn === enrollVoiceBtn) voiceProfileName.value = '';
      playUiChime('action');
      await loadVoiceIdState();
    } else {
      if (voiceIdStatusText) voiceIdStatusText.textContent = `⚠ ${out.error || 'Falha ao cadastrar voz.'}`;
    }
  } catch (err) {
    if (voiceIdStatusText) voiceIdStatusText.textContent = `⚠ Erro ao gravar microfone: ${err?.message || err}`;
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = prevText;
    }
    if (enrollVoiceBtn) enrollVoiceBtn.disabled = false;
  }
}

async function identifyLiveSpeakerBatch(chunks) {
  if (speakerIdInFlight || !chunks || chunks.length === 0) return;
  speakerIdInFlight = true;
  lastSpeakerIdTs = Date.now();
  try {
    const pcm_b64 = uint8ToBase64(concatUint8Arrays(chunks));
    const res = await fetch('/api/voice-id/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pcm_b64, sampleRate: 16000 })
    });
    const out = await res.json();
    if (!out?.ok || out.skipped) return;

    // Mid-monologue background re-check (no 90s grace window! Immediately updates speaker or blocks if voice changed to TV/stranger)
    currentSpeaker = out;
    updateActiveSpeakerBadge(out);

    if (out.identified) {
      consecutiveUnknownVoiceCount = 0;
      turnBlockedUnknownSpeaker = false;
      lastVerifiedOwnerTs = Date.now();
    } else {
      consecutiveUnknownVoiceCount++;
      if (voiceIdState.rejectUnknown && (lastSysPeakNow >= 0.014 || consecutiveUnknownVoiceCount >= 2)) {
        utteranceGateState = 'blocked';
        turnBlockedUnknownSpeaker = true;
        logLiveDiagnostic(`🔒 Voz desconhecida bloqueada (${out.percent}%)`);
        return;
      }
    }

    // IMPORTANT: Never inject clientContent mid-speech into Gemini Live WebSocket!
    // Mixing clientContent with realtimeInput breaks VAD, causes silent turns, and leaks raw tag text into audio.
    // Speaker identity is enforced locally and passed cleanly in the Brain Orchestrator payload.
    const speakerKey = `${out.speaker}:${out.role}`;
    if (speakerKey !== lastInjectedSpeakerKey) {
      lastInjectedSpeakerKey = speakerKey;
      logLiveDiagnostic(`🎙️ Locutor: ${out.speaker} (${out.percent}%, ${out.latencyMs}ms)`);
    }
  } catch {
    // non-fatal
  } finally {
    speakerIdInFlight = false;
  }
}

if (enrollVoiceForm) {
  enrollVoiceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await runVoiceEnrollment(voiceProfileName?.value || '', voiceProfileRole?.value || 'owner', enrollVoiceBtn);
  });
}

if (testVoiceIdBtn) {
  testVoiceIdBtn.addEventListener('click', async () => {
    if (!voiceIdState?.profiles?.length) {
      if (voiceIdStatusText) voiceIdStatusText.textContent = 'Cadastre pelo menos 1 voz primeiro para testar.';
      return;
    }
    const prev = testVoiceIdBtn.textContent;
    testVoiceIdBtn.disabled = true;
    try {
      if (voiceIdStatusText) voiceIdStatusText.textContent = '🔍 Fale qualquer frase por 3 segundos para testar quem está falando...';
      const pcm_b64 = await recordMicPcmSample(3, (secLeft) => {
        testVoiceIdBtn.textContent = `⏺ ${secLeft}s...`;
      });
      const res = await fetch('/api/voice-id/identify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pcm_b64, sampleRate: 16000 })
      });
      const out = await res.json();
      if (out.ok) {
        currentSpeaker = out;
        updateActiveSpeakerBadge(out);
        const detail = (out.scores || []).map((s) => `${s.name}: ${s.percent}%`).join(' | ');
        if (voiceIdStatusText) {
          voiceIdStatusText.textContent = out.identified
            ? `✅ Reconhecido: ${out.speaker} (${out.percent}% em ${out.latencyMs}ms) — [${detail}]`
            : `👤 Desconhecido (limiar ${Math.round((out.threshold || 0.52) * 100)}%) — [${detail}]`;
        }
      } else {
        if (voiceIdStatusText) voiceIdStatusText.textContent = `⚠ ${out.error || 'Não foi possível identificar.'}`;
      }
    } finally {
      testVoiceIdBtn.disabled = false;
      testVoiceIdBtn.textContent = prev;
    }
  });
}

if (voiceRejectUnknownToggle) {
  voiceRejectUnknownToggle.addEventListener('change', async () => {
    const res = await fetch('/api/voice-id/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rejectUnknown: voiceRejectUnknownToggle.checked })
    });
    if (res.ok) {
      voiceIdState = await res.json();
      renderVoiceIdState();
    }
  });
}

document.getElementById('voiceThresholdSlider')?.addEventListener('change', async (e) => {
  const pct = Math.max(42, Math.min(72, Number(e.target.value) || 54));
  const thrVal = document.getElementById('voiceThresholdValue');
  if (thrVal) thrVal.textContent = `${pct}%`;
  const res = await fetch('/api/voice-id/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ threshold: Number((pct / 100).toFixed(2)) })
  });
  if (res.ok) {
    voiceIdState = await res.json();
    renderVoiceIdState();
  }
});

document.getElementById('voiceThresholdSlider')?.addEventListener('input', (e) => {
  const thrVal = document.getElementById('voiceThresholdValue');
  if (thrVal) thrVal.textContent = `${e.target.value}%`;
});

document.getElementById('nearFieldMicToggle')?.addEventListener('change', async (e) => {
  nearFieldMic = Boolean(e.target.checked);
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nearFieldMic })
  }).catch(() => {});
  if (sessionActive) {
    stopMicrophone();
    await startMicrophone().catch(() => {});
  }
});

document.getElementById('systemAudioCancelToggle')?.addEventListener('change', async (e) => {
  systemAudioCancel = Boolean(e.target.checked);
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ systemAudioCancel })
  }).catch(() => {});
  if (sessionActive) {
    if (systemAudioCancel) startSystemAudioMonitor().catch(() => {});
    else stopSystemAudioMonitor();
  }
});

// Reactive Triggers ("Se X -> Faça Y") UI
function renderTriggersList(triggers = []) {
  const listEl = document.getElementById('triggersList');
  if (!listEl) return;
  listEl.innerHTML = '';
  if (!Array.isArray(triggers) || triggers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-mini';
    empty.textContent = 'Nenhuma regra reativa configurada.';
    listEl.appendChild(empty);
    return;
  }
  for (const tr of triggers) {
    const row = document.createElement('div');
    row.className = 'autonomy-item';
    const lbl = document.createElement('span');
    lbl.textContent = `${tr.enabled ? '🟢' : '⚪'} ${tr.name} (${tr.match})`;
    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '4px';

    const togBtn = document.createElement('button');
    togBtn.type = 'button';
    togBtn.className = 'btn btn-ghost btn-sm';
    togBtn.textContent = tr.enabled ? 'Pausar' : 'Ativar';
    togBtn.addEventListener('click', async () => {
      await fetch('/api/autonomy-engine/trigger/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: tr.id })
      });
      loadAutonomyEngineState();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-ghost btn-sm';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async () => {
      await fetch(`/api/autonomy-engine/trigger/${encodeURIComponent(tr.id)}`, { method: 'DELETE' });
      loadAutonomyEngineState();
    });

    actions.append(togBtn, delBtn);
    row.append(lbl, actions);
    listEl.appendChild(row);
  }
}

document.getElementById('addTriggerForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('newTriggerName')?.value.trim() || '';
  const match = document.getElementById('newTriggerMatch')?.value.trim() || '';
  const actionType = document.getElementById('newTriggerAction')?.value || 'speak';
  const target = document.getElementById('newTriggerTarget')?.value.trim() || '';
  if (!name || !match) return;
  const res = await fetch('/api/autonomy-engine/trigger', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      whenType: actionType === 'organize_downloads' ? 'downloads_count' : 'app_open',
      match,
      actionType,
      target
    })
  });
  if (res.ok) {
    document.getElementById('newTriggerName').value = '';
    document.getElementById('newTriggerMatch').value = '';
    document.getElementById('newTriggerTarget').value = '';
    loadAutonomyEngineState();
  }
});

// =========================================================================
// Tattoo Ultimate: Confirmation Gate, Quiet Hours, Undo, Deep Research,
// Plugins, Clipboard Intelligence, Multi-LLM Test & Mobile QR Remote
// =========================================================================
let activeConfirmationId = null;

async function pollPendingConfirmations() {
  const banner = document.getElementById('confirmGateBanner');
  const txtEl = document.getElementById('confirmGateText');
  if (!banner || !txtEl) return;
  try {
    const res = await fetch('/api/confirmations/pending');
    const data = await res.json();
    const list = Array.isArray(data?.pending) ? data.pending : [];
    if (list.length === 0) {
      activeConfirmationId = null;
      banner.classList.add('hidden');
      return;
    }
    const first = list[0];
    activeConfirmationId = first.id;
    txtEl.textContent = `⚠️ Confirmar ação crítica: ${first.label}`;
    banner.classList.remove('hidden');
  } catch {}
}

document.getElementById('confirmGateApproveBtn')?.addEventListener('click', async () => {
  if (!activeConfirmationId) return;
  const id = activeConfirmationId;
  try {
    const res = await fetch(`/api/confirmations/${encodeURIComponent(id)}/approve`, { method: 'POST' });
    const data = await res.json();
    appendTranscriptBubble('assistant', data.message || data.error || 'Ação confirmada e executada.');
  } catch {}
  pollPendingConfirmations();
});

document.getElementById('confirmGateCancelBtn')?.addEventListener('click', async () => {
  if (!activeConfirmationId) return;
  const id = activeConfirmationId;
  try {
    const res = await fetch(`/api/confirmations/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    const data = await res.json();
    appendTranscriptBubble('assistant', data.message || 'Ação crítica cancelada.');
  } catch {}
  pollPendingConfirmations();
});

async function saveQuietHoursFromUI() {
  const enabled = Boolean(document.getElementById('quietHoursToggle')?.checked);
  const start = document.getElementById('quietHoursStart')?.value || '23:00';
  const end = document.getElementById('quietHoursEnd')?.value || '07:00';
  try {
    const res = await fetch('/api/autonomy-engine/quiet-hours', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, start, end })
    });
    const data = await res.json();
    const st = document.getElementById('quietHoursStatusText');
    if (st) st.textContent = data.message || (enabled ? `Ativo (${start}-${end})` : 'Desativado');
  } catch {}
}
document.getElementById('saveQuietHoursBtn')?.addEventListener('click', saveQuietHoursFromUI);
document.getElementById('quietHoursToggle')?.addEventListener('change', saveQuietHoursFromUI);

async function loadUndoState() {
  const st = document.getElementById('undoStatusText');
  const listEl = document.getElementById('undoHistoryList');
  if (!st || !listEl) return;
  try {
    const res = await fetch('/api/undo');
    const data = await res.json();
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    const quickUndoBtn = document.getElementById('quickUndoBtn');
    if (quickUndoBtn) {
      quickUndoBtn.disabled = entries.length === 0;
      quickUndoBtn.textContent = entries.length > 0 ? `↩️ Desfazer (${entries.length})` : '↩️ Desfazer';
      quickUndoBtn.title = entries.length > 0
        ? `Desfazer: ${entries[0].summary || entries[0].type}`
        : 'Nenhuma ação recente no disco para desfazer';
    }
    st.textContent = entries.length > 0
      ? `${entries.length} ação(ões) reversível(is) disponível(is).`
      : 'Nenhuma ação recente para desfazer.';
    listEl.innerHTML = '';
    for (const entry of entries.slice(0, 4)) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const label = document.createElement('span');
      label.textContent = `↩️ ${entry.summary || entry.type}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-sm';
      btn.textContent = 'Desfazer';
      btn.addEventListener('click', async () => {
        const r = await fetch(`/api/undo/${encodeURIComponent(entry.id)}`, { method: 'POST' });
        const d = await r.json();
        appendTranscriptBubble('assistant', d.message || d.error || 'Ação desfeita.');
        loadUndoState();
      });
      row.append(label, btn);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('undoLastBtn')?.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/undo/last', { method: 'POST' });
    const data = await res.json();
    appendTranscriptBubble('assistant', data.message || data.error || 'Verifiquei o histórico de desfazer.');
    loadUndoState();
  } catch {}
});

document.getElementById('quickUndoBtn')?.addEventListener('click', async () => {
  try {
    const res = await fetch('/api/undo/last', { method: 'POST' });
    const data = await res.json();
    appendTranscriptBubble('assistant', data.message || data.error || 'Verifiquei o histórico de desfazer.');
    loadUndoState();
  } catch {}
});

async function loadLearnedRulesState() {
  const st = document.getElementById('learnedRulesStatusText');
  const listEl = document.getElementById('learnedRulesList');
  if (!st || !listEl) return;
  try {
    const res = await fetch('/api/rules');
    const data = await res.json();
    const rules = Array.isArray(data?.rules) ? data.rules : [];
    st.textContent = rules.length > 0
      ? `${rules.length} regra(s) ativa(s) aplicadas automaticamente pelo Tattoo.${data.hasObsidianRules ? ' (+ regras do Obsidian)' : ''}`
      : 'Nenhuma regra aprendida ainda. Adicione abaixo ou diga "Tattoo, sempre faça X".';
    listEl.innerHTML = '';
    for (const r of rules.slice(0, 12)) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const label = document.createElement('span');
      const cat = r.category ? `[${r.category}] ` : '';
      label.textContent = `🧠 ${cat}${r.rule || r.text || ''}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-sm';
      btn.textContent = '✕';
      btn.title = 'Remover regra';
      btn.addEventListener('click', async () => {
        await fetch('/api/rules', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: r.id || r.rule })
        }).catch(() => {});
        loadLearnedRulesState();
      });
      row.append(label, btn);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('addLearnedRuleForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('newLearnedRuleInput');
  const cat = document.getElementById('newLearnedRuleCategory');
  const rule = (inp?.value || '').trim();
  if (!rule) return;
  try {
    const res = await fetch('/api/rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rule, category: cat?.value || 'geral' })
    });
    const data = await res.json();
    if (data?.ok !== false && inp) inp.value = '';
    loadLearnedRulesState();
  } catch {}
});

async function loadDeepResearchState() {
  const st = document.getElementById('deepResearchStatusText');
  const listEl = document.getElementById('deepResearchList');
  if (!st || !listEl) return;
  try {
    const [jobsRes, repRes] = await Promise.all([
      fetch('/api/research/jobs').then((r) => r.json()),
      fetch('/api/research/reports').then((r) => r.json())
    ]);
    const jobs = Array.isArray(jobsRes?.jobs) ? jobsRes.jobs : [];
    const reports = Array.isArray(repRes?.reports) ? repRes.reports : [];
    const running = jobs.find((j) => j.status === 'running' || j.status === 'queued');
    if (running) {
      st.textContent = `⏳ Pesquisando "${running.topic}" · Etapa: ${running.stage || 'PLAN'}`;
    } else {
      st.textContent = reports.length > 0
        ? `${reports.length} relatório(s) salvo(s) em reports/.`
        : 'Relatórios salvos em reports/ com citações verificadas.';
    }
    listEl.innerHTML = '';
    for (const r of reports.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const label = document.createElement('span');
      label.textContent = `📄 ${r.filename} (${r.sizeKB} KB)`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost btn-sm';
      btn.textContent = 'Ler';
      btn.addEventListener('click', async () => {
        const rr = await fetch(`/api/research/report?name=${encodeURIComponent(r.filename)}`);
        const rd = await rr.json();
        if (rd.ok && rd.content) {
          appendTranscriptBubble('assistant', `📄 ${rd.filename}\n\n${rd.content.slice(0, 2800)}`);
          switchTab('chat');
        }
      });
      row.append(label, btn);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('deepResearchForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = document.getElementById('deepResearchTopicInput');
  const topic = inp?.value.trim() || '';
  if (!topic) return;
  inp.value = '';
  try {
    const res = await fetch('/api/research/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic })
    });
    const data = await res.json();
    appendTranscriptBubble('assistant', data.message || data.error || 'Pesquisa iniciada.');
    loadDeepResearchState();
  } catch {}
});

async function loadPluginsState() {
  const st = document.getElementById('pluginsStatusText');
  const listEl = document.getElementById('pluginsList');
  if (!st || !listEl) return;
  try {
    const res = await fetch('/api/plugins');
    const data = await res.json();
    const list = Array.isArray(data?.plugins) ? data.plugins : [];
    st.textContent = `${list.length} plugin(s) ativo(s) em plugins/`;
    listEl.innerHTML = '';
    for (const p of list) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const label = document.createElement('span');
      label.textContent = `🧩 ${p.name} · ${p.file}`;
      row.appendChild(label);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('reloadPluginsBtn')?.addEventListener('click', async () => {
  try {
    await fetch('/api/plugins/reload', { method: 'POST' });
    await loadPluginsState();
  } catch {}
});

async function loadMobileRemoteInfo() {
  const toggle = document.getElementById('mobileRemoteToggle');
  const st = document.getElementById('mobileRemoteStatusText');
  const qrBox = document.getElementById('mobileQrBox');
  const urlEl = document.getElementById('mobileUrlText');
  if (!toggle || !st || !qrBox || !urlEl) return;
  try {
    const res = await fetch('/api/mobile/info');
    const info = await res.json();
    toggle.checked = Boolean(info.running || info.enabled);
    if (info.running && info.qrSvg) {
      st.textContent = `Ativo na rede local (${info.lanIp}:${info.port}) — escaneie no celular!`;
      qrBox.innerHTML = info.qrSvg;
      qrBox.classList.remove('hidden');
      urlEl.textContent = info.url || '';
      urlEl.classList.remove('hidden');
    } else {
      st.textContent = 'Desativado (somente localhost).';
      qrBox.innerHTML = '';
      qrBox.classList.add('hidden');
      urlEl.classList.add('hidden');
    }
  } catch {}
}

document.getElementById('mobileRemoteToggle')?.addEventListener('change', async (e) => {
  const enabled = Boolean(e.target.checked);
  try {
    await fetch('/api/mobile/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled })
    });
    await loadMobileRemoteInfo();
  } catch {}
});

async function triggerClipboardIntel(mode) {
  const outEl = document.getElementById('clipIntelResult');
  if (outEl) outEl.textContent = '⏳ Processando texto copiado...';
  try {
    const res = await fetch('/api/clipboard/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    const data = await res.json();
    if (data.ok && data.result) {
      if (outEl) outEl.textContent = data.result.slice(0, 240);
      appendTranscriptBubble('assistant', `📋 Clipboard (${mode}):\n${data.result}`);
    } else {
      if (outEl) outEl.textContent = data.error || 'Falha ao processar clipboard.';
    }
  } catch {
    if (outEl) outEl.textContent = 'Erro de conexão com o servidor.';
  }
}
document.getElementById('clipTranslateBtn')?.addEventListener('click', () => triggerClipboardIntel('translate'));
document.getElementById('clipSummarizeBtn')?.addEventListener('click', () => triggerClipboardIntel('summarize'));
document.getElementById('clipExplainBtn')?.addEventListener('click', () => triggerClipboardIntel('explain'));
document.getElementById('clipFixBtn')?.addEventListener('click', () => triggerClipboardIntel('fix'));

document.getElementById('testLlmBtn')?.addEventListener('click', async () => {
  const outEl = document.getElementById('testLlmResult');
  if (outEl) outEl.textContent = '⏳ Testando conexão...';
  try {
    const provider = document.getElementById('brainProviderSelect')?.value || 'gemini';
    const baseUrl = document.getElementById('customLlmBaseUrlInput')?.value.trim() || '';
    const apiKey = provider === 'gemini'
      ? (apiKeyInput?.value.trim() || '')
      : (document.getElementById('customLlmApiKeyInput')?.value.trim() || '');
    const model = document.getElementById('customLlmModelInput')?.value.trim() || '';
    const res = await fetch('/api/llm/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, baseUrl, apiKey, model })
    });
    const data = await res.json();
    if (outEl) {
      outEl.textContent = data.ok
        ? `✅ Conectado! (${data.provider} · ${data.model} · ${data.latencyMs}ms)`
        : `❌ Falhou: ${data.error || 'Erro desconhecido'}`;
    }
  } catch (err) {
    if (outEl) outEl.textContent = `❌ Erro: ${err?.message || err}`;
  }
});

// =========================================================================
// Tattoo v3 Autonomia Máxima: Canonical Flows, NOVA Plugin Forge,
// Screen Timeline, Universal MCP Hub & WhatsApp Remote Control
// =========================================================================
async function loadCanonicalFlows() {
  const st = document.getElementById('flowsStatusText');
  const listEl = document.getElementById('flowsList');
  if (!st || !listEl) return;
  try {
    const res = await fetch('/api/flows');
    const data = await res.json();
    const flows = Array.isArray(data?.flows) ? data.flows : [];
    st.textContent = flows.length > 0
      ? `${flows.length} fluxo(s) aprendido(s) prontos para replay em <1s.`
      : 'Tarefas multi-passo bem-sucedidas são memorizadas para replay em 1s.';
    listEl.innerHTML = '';
    for (const f of flows.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const lbl = document.createElement('span');
      lbl.textContent = `${f.enabled ? '⚡' : '⏸️'} ${f.trigger} (${f.steps?.length || 0} etapas · ${f.successCount || 1}x)`;
      const acts = document.createElement('div');
      acts.style.display = 'flex';
      acts.style.gap = '4px';
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'btn btn-ghost btn-sm';
      runBtn.textContent = '▶';
      runBtn.addEventListener('click', async () => {
        const r = await fetch(`/api/flows/${encodeURIComponent(f.id)}/replay`, { method: 'POST' });
        const d = await r.json();
        appendTranscriptBubble('assistant', d.message || d.error || 'Fluxo executado.');
        loadCanonicalFlows();
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-ghost btn-sm';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async () => {
        await fetch(`/api/flows/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
        loadCanonicalFlows();
      });
      acts.append(runBtn, delBtn);
      row.append(lbl, acts);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('forgePluginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nameEl = document.getElementById('forgePluginName');
  const goalEl = document.getElementById('forgePluginGoal');
  const st = document.getElementById('forgePluginStatus');
  const name = nameEl?.value.trim() || '';
  const goal = goalEl?.value.trim() || '';
  if (!goal) return;
  if (st) st.textContent = '🛠️ Gerando e auditando plugin com segurança...';
  try {
    const res = await fetch('/api/plugins/forge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, goal })
    });
    const data = await res.json();
    if (st) st.textContent = data.message || data.error || 'Concluído.';
    if (data.ok) {
      if (nameEl) nameEl.value = '';
      if (goalEl) goalEl.value = '';
      pollPendingConfirmations();
    }
  } catch {
    if (st) st.textContent = 'Erro ao gerar plugin.';
  }
});

async function loadTimelineState(query = '') {
  const st = document.getElementById('timelineStatusText');
  const listEl = document.getElementById('timelineResultsList');
  if (!st || !listEl) return;
  try {
    const url = query ? `/api/timeline/search?q=${encodeURIComponent(query)}` : '/api/timeline?limit=6';
    const res = await fetch(url);
    const data = await res.json();
    const items = Array.isArray(data?.entries) ? data.entries : [];
    st.textContent = query
      ? (data.message || `${items.length} resultado(s).`)
      : `${data.total || items.length} registro(s) indexados (sem vídeo, filtra bancos/senhas).`;
    listEl.innerHTML = '';
    for (const item of items.slice(0, 5)) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const lbl = document.createElement('span');
      const hhmm = new Date(item.ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      lbl.textContent = `⏳ ${hhmm} · ${item.app || 'PC'} — ${(item.title || item.url || '').slice(0, 68)}`;
      row.appendChild(lbl);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('timelineSearchForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = document.getElementById('timelineQueryInput')?.value.trim() || '';
  await loadTimelineState(q);
});

document.getElementById('timelineClearBtn')?.addEventListener('click', async () => {
  await fetch('/api/timeline', { method: 'DELETE' });
  await loadTimelineState('');
});

async function loadMcpHubState() {
  const st = document.getElementById('mcpStatusText');
  const listEl = document.getElementById('mcpServersList');
  if (!st || !listEl) return;
  try {
    const res = await fetch('/api/mcp/servers');
    const data = await res.json();
    const servers = Array.isArray(data?.servers) ? data.servers : [];
    const builtIn = Array.isArray(data?.builtInMcp) ? data.builtInMcp : [];
    const totalTools = (data.toolsCount || 0) + builtIn.reduce((s, b) => s + (b.toolsCount || 0), 0);
    st.textContent = `${builtIn.length} MCP nativo(s) + ${servers.length} externo(s) · ${totalTools} ferramenta(s) ativas`;
    listEl.innerHTML = '';
    for (const b of builtIn) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const lbl = document.createElement('span');
      lbl.textContent = `${b.connected ? '🟢' : '🟡'} ${b.name} (${b.toolsCount || 0} tools)`;
      row.appendChild(lbl);
      listEl.appendChild(row);
    }
    for (const s of servers) {
      const row = document.createElement('div');
      row.className = 'autonomy-item';
      const lbl = document.createElement('span');
      lbl.textContent = `${s.connected ? '🟢' : s.enabled ? '🟡' : '⚪'} ${s.name} (${s.toolsCount || 0} tools)`;
      const tog = document.createElement('button');
      tog.type = 'button';
      tog.className = 'btn btn-ghost btn-sm';
      tog.textContent = s.enabled ? 'Desligar' : 'Ligar';
      tog.addEventListener('click', async () => {
        await fetch('/api/mcp/server/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: s.name })
        });
        loadMcpHubState();
      });
      row.append(lbl, tog);
      listEl.appendChild(row);
    }
  } catch {}
}

document.getElementById('mcpReloadBtn')?.addEventListener('click', async () => {
  await fetch('/api/mcp/reload', { method: 'POST' });
  await loadMcpHubState();
});

async function loadWhatsAppRemoteState() {
  const tog = document.getElementById('waRemoteToggle');
  const contacts = document.getElementById('waRemoteContactsInput');
  const prefix = document.getElementById('waRemotePrefixInput');
  const st = document.getElementById('waRemoteStatusText');
  if (!tog || !st) return;
  try {
    const res = await fetch('/api/whatsapp-remote/state');
    const data = await res.json();
    tog.checked = Boolean(data.enabled);
    if (contacts && Array.isArray(data.authorizedContacts)) contacts.value = data.authorizedContacts.join(', ');
    if (prefix && data.prefix) prefix.value = data.prefix;
    st.textContent = data.enabled
      ? `Ativo para [${(data.authorizedContacts || []).join(', ')}] · Prefixo "${data.prefix}"${data.hasPin ? ' · PIN ativo 🔒' : ''}`
      : `Desativado. Ex: mande "${data.prefix || '/tattoo'} saúde do pc" para Você no WhatsApp.`;
  } catch {}
}

async function saveWhatsAppRemoteFromUI() {
  const enabled = Boolean(document.getElementById('waRemoteToggle')?.checked);
  const authorizedContacts = document.getElementById('waRemoteContactsInput')?.value.trim() || 'Você, Evandro';
  const prefix = document.getElementById('waRemotePrefixInput')?.value.trim() || '/tattoo';
  const pinInput = document.getElementById('waRemotePinInput');
  const body = { enabled, authorizedContacts, prefix };
  if (pinInput && pinInput.value.trim()) body.pin = pinInput.value.trim();
  await fetch('/api/whatsapp-remote/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  await loadWhatsAppRemoteState();
}
document.getElementById('waRemoteSaveBtn')?.addEventListener('click', saveWhatsAppRemoteFromUI);
document.getElementById('waRemoteToggle')?.addEventListener('change', saveWhatsAppRemoteFromUI);

// Local CPU AI Controls (Indra OCR + Kyutai Pocket TTS)
document.getElementById('localOcrScreenBtn')?.addEventListener('click', async () => {
  const st = document.getElementById('localAiStatusText');
  if (st) st.textContent = '🧾 Lendo monitor offline com Indra OCR (CPU)...';
  try {
    const res = await fetch('/api/local-ocr/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ screen: true, autoCopy: true })
    });
    const data = await res.json();
    if (data.ok) {
      const code = data.entities?.primaryCode;
      if (code) {
        const msg = `✅ Indra OCR (${data.latencyMs}ms): ${data.entities.primaryType === 'boleto' ? 'Boleto' : 'Pix'} copiado! (${code.slice(0, 26)}...)`;
        if (st) st.textContent = msg;
        appendTranscriptBubble('assistant', `${msg}\nValores: ${(data.entities.values || []).join(', ') || 'n/d'} · Datas: ${(data.entities.dates || []).join(', ') || 'n/d'}`);
      } else {
        const preview = String(data.text || '').slice(0, 220);
        if (st) st.textContent = `✅ Indra OCR (${data.latencyMs}ms): ${preview || 'Texto extraído.'}`;
        appendTranscriptBubble('assistant', `🧾 Indra OCR (${data.latencyMs}ms):\n${String(data.text || '').slice(0, 1200)}`);
      }
    } else {
      if (st) st.textContent = `⚠️ ${data.error || 'Falha no Indra OCR.'}`;
    }
  } catch {
    if (st) st.textContent = '⚠️ Erro de conexão com Indra OCR.';
  }
});

document.getElementById('localTtsTestBtn')?.addEventListener('click', async () => {
  const st = document.getElementById('localAiStatusText');
  const voice = document.getElementById('pocketTtsVoiceSelect')?.value || 'rafael';
  if (st) st.textContent = `🗣️ Gerando voz local PT-BR (${voice}) na CPU...`;
  try {
    const res = await fetch('/api/local-tts/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Olá Evandro! Essa é a minha nova voz local em português rodando direto no seu processador, sem precisar de internet!',
        voice,
        format: 'pcm24k'
      })
    });
    const data = await res.json();
    if (data.ok && data.audioBase64) {
      await ensurePlaybackContext();
      playPcm24kChunk(data.audioBase64);
      if (st) st.textContent = `✅ Pocket TTS (${voice}): ${data.durationSec}s gerados em ${data.latencyMs}ms na CPU!`;
    } else {
      if (st) st.textContent = `⚠️ ${data.error || 'Falha ao testar Pocket TTS.'}`;
    }
  } catch {
    if (st) st.textContent = '⚠️ Erro ao chamar Pocket TTS.';
  }
});

document.getElementById('pocketTtsVoiceSelect')?.addEventListener('change', async (e) => {
  const pocketTtsVoice = e.target.value || 'rafael';
  if (config) config.pocketTtsVoice = pocketTtsVoice;
  await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pocketTtsVoice })
  }).catch(() => {});
});

async function loadRamGuardStatus() {
  const el = document.getElementById('ramGuardStatusText');
  if (!el) return;
  try {
    const res = await fetch('/api/system/ram-guard');
    const data = await res.json();
    if (data?.ok) {
      const pct = data.ramPercent != null ? `${data.ramPercent}%` : '--';
      const gb = data.ramUsedGB != null && data.ramTotalGB != null ? ` (${data.ramUsedGB}/${data.ramTotalGB} GB)` : '';
      const loaded = Array.isArray(data.loadedLocalWorkers) && data.loadedLocalWorkers.length
        ? ` · Ativos: ${data.loadedLocalWorkers.join(', ')}`
        : ' · Motores locais: 0 MB';
      el.textContent = `Guardião RAM (>${data.threshold || 90}%): ${pct}${gb}${loaded}`;
    }
  } catch {}
}

document.getElementById('ramReclaimBtn')?.addEventListener('click', async () => {
  const el = document.getElementById('ramGuardStatusText');
  if (el) el.textContent = '🧹 Liberando motores locais da RAM...';
  try {
    const res = await fetch('/api/system/ram-reclaim', { method: 'POST' });
    const data = await res.json();
    if (el) {
      const pct = data.ramPercent != null ? ` · RAM atual: ${data.ramPercent}%` : '';
      el.textContent = `${data.message || 'RAM verificada.'}${pct}`;
    }
    if (data?.message) appendTranscriptBubble('assistant', data.message);
  } catch {
    if (el) el.textContent = 'Falha ao liberar RAM.';
  }
});

// Boot
await loadConfig();
await loadVoiceIdState();
await loadAutonomyContext();
await loadAutonomyEngineState();
await loadUndoState();
await loadLearnedRulesState();
await loadRamGuardStatus();
await loadDeepResearchState();
await loadPluginsState();
await loadMobileRemoteInfo();
await loadCanonicalFlows();
await loadTimelineState('');
await loadMcpHubState();
await loadWhatsAppRemoteState();
await pollPendingConfirmations();
resetWorkModeNatural();
await loadTasksAndNotes();
await loadConversationHistory();
await checkAntigravityStatus();
await pollAntigravityLiveFeed();
await refreshWhatsAppStatus();
await pollWhatsAppEvents();
await pollProactiveEvents();
await syncUiVersion(false);
setInterval(() => syncUiVersion(true), 15000);
setInterval(checkDueReminders, 6000);
setInterval(pollPendingConfirmations, 2500);
setInterval(pollAntigravityLiveFeed, 3500);
setInterval(pollWhatsAppEvents, 6000);
setInterval(pollProactiveEvents, 3500);
setInterval(loadAutonomyEngineState, 30000);
setInterval(loadUndoState, 20000);
setInterval(loadDeepResearchState, 12000);
setInterval(refreshWhatsAppStatus, 25000);
setInterval(() => {
  if (!sessionActive) return;
  emitDebug('heartbeat', {
    wsState: ws ? ws.readyState : -1,
    setupDone,
    listenMode,
    isMuted,
    isSpeaking: isAssistantSpeaking,
    activeToolCalls,
    isHandlingToolCall,
    micRms: Math.round(micLevel * 1000) / 1000,
    rawMicRms: Math.round(lastRawMicRms * 1000) / 1000,
    gateThr: Math.round(getNoiseGateRmsThreshold() * 10000) / 10000,
    gateState: utteranceGateState,
    micCtx: micAudioCtx?.state || 'none',
    playCtx: playbackCtx?.state || 'none',
    micTrackEnabled: micStream ? micStream.getAudioTracks().every((t) => t.enabled && t.readyState === 'live') : false
  });
}, 15000);
setInterval(tickReminderCountdowns, 1000);

// --- Modo Zeus (Manutenção, Rede & Proteção) ---
(() => {
  const outEl = document.getElementById('zeusOutputText');
  const scamInput = document.getElementById('zeusScamInput');
  const scamBtn = document.getElementById('zeusScamBtn');
  const healthBtn = document.getElementById('zeusHealthBtn');
  const dnsBtn = document.getElementById('zeusDnsBtn');
  const cleanTempBtn = document.getElementById('zeusCleanTempBtn');
  const flushDnsBtn = document.getElementById('zeusFlushDnsBtn');
  const wingetBtn = document.getElementById('zeusWingetBtn');
  const dupesBtn = document.getElementById('zeusDupesBtn');
  const powerSel = document.getElementById('zeusPowerSelect');

  const setOut = (msg) => {
    if (outEl) outEl.textContent = msg;
  };

  async function runZeusAction(btn, loadingMsg, fn) {
    if (btn) btn.disabled = true;
    setOut(loadingMsg);
    try {
      await fn();
    } catch (err) {
      setOut(`Erro: ${err?.message || err}`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  scamBtn?.addEventListener('click', () =>
    runZeusAction(scamBtn, '🛡️ Analisando sinais de golpe...', async () => {
      const res = await fetch('/api/zeus/scam-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: scamInput?.value || '' })
      });
      const d = await res.json();
      if (!d.ok) return setOut(d.error || 'Cole um texto ou copie algo antes de verificar.');
      const icon = d.risk === 'alto' ? '🚨' : d.risk === 'medio' ? '⚠️' : '✅';
      const detail = d.reasons?.length ? `\n• ${d.reasons.join('\n• ')}` : '';
      setOut(`${icon} Risco ${String(d.risk || '').toUpperCase()} (score ${d.score}): ${d.verdict}${detail}`);
    })
  );

  healthBtn?.addEventListener('click', () =>
    runZeusAction(healthBtn, '🩺 Lendo saúde de SSDs, volumes e sistema...', async () => {
      const d = await (await fetch('/api/zeus/health')).json();
      if (!d.ok) return setOut(d.error || 'Falha ao ler saúde do PC.');
      const disks = (d.disks || []).map((x) => `${x.name} (${x.health}${x.tempC != null ? `, ${x.tempC}°C` : ''}${x.wearPct != null ? `, desgaste ${x.wearPct}%` : ''})`).join(' | ');
      const vols = (d.volumes || []).map((v) => `${v.drive}: ${v.freeGB}GB livres (${v.usedPct}%)`).join(' · ');
      const alerts = d.alerts?.length ? `\n⚠️ Alertas: ${d.alerts.join(' | ')}` : '\n✅ Nenhum alerta crítico detectado.';
      setOut(`💻 ${d.os} · RAM livre ${d.ramFreeGB}/${d.ramTotalGB}GB · Uptime ${d.uptimeHours}h\n💾 Discos: ${disks || 'n/d'}\n📂 Volumes: ${vols || 'n/d'}${alerts}`);
    })
  );

  dnsBtn?.addEventListener('click', () =>
    runZeusAction(dnsBtn, '🌐 Medindo ping e velocidade dos servidores DNS...', async () => {
      const d = await (await fetch('/api/zeus/net-dns')).json();
      const lines = (d.dns || []).map((x) => `${x.name}: ${x.ok ? `${x.ms} ms` : 'falhou'}`).join(' | ');
      setOut(`🌐 ${d.summary}\n${lines}`);
    })
  );

  cleanTempBtn?.addEventListener('click', () =>
    runZeusAction(cleanTempBtn, '🧹 Limpando arquivos temporários antigos...', async () => {
      const d = await (await fetch('/api/zeus/clean-temp', { method: 'POST' })).json();
      setOut(`🧹 ${d.message || 'Limpeza concluída.'}`);
    })
  );

  flushDnsBtn?.addEventListener('click', () =>
    runZeusAction(flushDnsBtn, '🔄 Limpando cache DNS do Windows...', async () => {
      const d = await (await fetch('/api/zeus/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'flush_dns' })
      })).json();
      setOut(`🔄 ${d.message || d.error}`);
    })
  );

  wingetBtn?.addEventListener('click', () =>
    runZeusAction(wingetBtn, '📦 Verificando atualizações via winget...', async () => {
      const d = await (await fetch('/api/zeus/winget/list')).json();
      if (!d.ok) return setOut(d.error || 'Winget indisponível.');
      const top = (d.updates || []).slice(0, 6).map((u) => `• ${u.name} (${u.version} → ${u.available})`).join('\n');
      setOut(`📦 ${d.message}${top ? `\n${top}` : ''}`);
    })
  );

  dupesBtn?.addEventListener('click', () =>
    runZeusAction(dupesBtn, '🗂️ Procurando arquivos duplicados...', async () => {
      const folder = document.getElementById('zeusFolderSelect')?.value || 'downloads';
      const d = await (await fetch(`/api/zeus/duplicates?folder=${encodeURIComponent(folder)}`)).json();
      if (!d.ok) return setOut(d.error || 'Erro ao buscar duplicados.');
      setOut(`🗂️ ${d.message}`);
    })
  );

  powerSel?.addEventListener('change', () => {
    const mode = powerSel.value;
    if (!mode) return;
    runZeusAction(null, `⚡ Alterando plano de energia para ${mode}...`, async () => {
      const d = await (await fetch('/api/zeus/power', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      })).json();
      setOut(`⚡ ${d.message || d.error}`);
      powerSel.value = '';
    });
  });

  // Sub-tabs inside ⚡ Zeus
  document.querySelectorAll('.zeus-subtab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const zt = btn.getAttribute('data-ztab');
      document.querySelectorAll('.zeus-subtab').forEach((b) => {
        b.classList.toggle('btn-primary', b === btn);
        b.classList.toggle('btn-secondary', b !== btn);
      });
      document.querySelectorAll('.zeus-pane').forEach((p) => {
        p.classList.toggle('hidden', p.id !== `zeusPane-${zt}`);
      });
      if (zt === 'programas') loadZeusCatalog();
      if (zt === 'familia') loadZeusMeds();
    });
  });

  // Environment Profiles (1-click)
  document.querySelectorAll('.zeus-profile-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prof = btn.getAttribute('data-profile');
      runZeusAction(btn, `🚀 Ativando perfil "${prof}"...`, async () => {
        const d = await (await fetch('/api/zeus/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile: prof })
        })).json();
        setOut(d.message || d.error || 'Perfil executado.');
      });
    });
  });

  // Startup programs
  const startupBtn = document.getElementById('zeusStartupBtn');
  startupBtn?.addEventListener('click', () =>
    runZeusAction(startupBtn, '🚀 Lendo programas que abrem com o Windows...', async () => {
      const d = await (await fetch('/api/zeus/startup')).json();
      const top = (d.items || []).slice(0, 12).map((i) => `• ${i.name} (${i.scope})`).join('\n');
      setOut(`🚀 ${d.count || 0} programa(s) na inicialização:${top ? `\n${top}` : ''}`);
    })
  );

  // Strong password generator
  const passBtn = document.getElementById('zeusPassBtn');
  passBtn?.addEventListener('click', () =>
    runZeusAction(passBtn, '🔑 Gerando senha forte...', async () => {
      const d = await (await fetch('/api/zeus/password?length=18')).json();
      if (d.ok && d.password) {
        try { await navigator.clipboard.writeText(d.password); } catch {}
        setOut(`🔑 Senha forte gerada e copiada:\n${d.password}`);
      }
    })
  );

  // Repair icon cache
  const repairIconsBtn = document.getElementById('zeusRepairIconsBtn');
  repairIconsBtn?.addEventListener('click', () =>
    runZeusAction(repairIconsBtn, '🖼️ Atualizando cache de ícones...', async () => {
      const d = await (await fetch('/api/zeus/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'icons' })
      })).json();
      setOut(`🖼️ ${d.message || d.error}`);
    })
  );

  // Winget catalog & upgrade all
  let zeusCatalogLoaded = false;
  async function loadZeusCatalog() {
    if (zeusCatalogLoaded) return;
    const host = document.getElementById('zeusCatalogList');
    if (!host) return;
    try {
      const d = await (await fetch('/api/zeus/catalog')).json();
      zeusCatalogLoaded = true;
      host.innerHTML = (d.catalog || [])
        .map((c) => `<button class="btn btn-secondary btn-sm" data-wg-id="${escapeHtml(c.id)}" title="Instalar ${escapeHtml(c.name)} via winget">⬇ ${escapeHtml(c.name)}</button>`)
        .join('');
      host.querySelectorAll('[data-wg-id]').forEach((b) => {
        b.addEventListener('click', () => {
          const id = b.getAttribute('data-wg-id');
          runZeusAction(b, `📦 Instalando ${id} via winget (pode levar 1 min)...`, async () => {
            const r = await (await fetch('/api/zeus/winget/run', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ mode: 'install', query: id })
            })).json();
            setOut(`📦 ${r.message || r.error}`);
          });
        });
      });
    } catch {}
  }

  const wingetAllBtn = document.getElementById('zeusWingetAllBtn');
  wingetAllBtn?.addEventListener('click', () =>
    runZeusAction(wingetAllBtn, '⬆️ Atualizando todos os programas via winget...', async () => {
      const r = await (await fetch('/api/zeus/winget/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'upgrade_all' })
      })).json();
      setOut(`⬆️ ${r.message || r.error}`);
    })
  );

  // Quick folder backup
  const backupBtn = document.getElementById('zeusBackupBtn');
  backupBtn?.addEventListener('click', () =>
    runZeusAction(backupBtn, '💾 Executando backup rápido da pasta...', async () => {
      const source = document.getElementById('zeusFolderSelect')?.value || 'documentos';
      const destination = document.getElementById('zeusBackupDestInput')?.value || '';
      const r = await (await fetch('/api/zeus/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source, destination })
      })).json();
      setOut(`💾 ${r.message || r.error}`);
    })
  );

  // Pomodoro timer (25 min)
  let pomoSec = 25 * 60;
  let pomoTimer = null;
  const pomoDisp = document.getElementById('zeusPomoDisplay');
  const pomoStartBtn = document.getElementById('zeusPomoStartBtn');
  const pomoResetBtn = document.getElementById('zeusPomoResetBtn');
  const renderPomo = () => {
    if (!pomoDisp) return;
    const m = String(Math.floor(pomoSec / 60)).padStart(2, '0');
    const s = String(pomoSec % 60).padStart(2, '0');
    pomoDisp.textContent = `${m}:${s}`;
  };
  pomoStartBtn?.addEventListener('click', () => {
    if (pomoTimer) {
      clearInterval(pomoTimer);
      pomoTimer = null;
      pomoStartBtn.textContent = '▶ Retomar';
      return;
    }
    pomoStartBtn.textContent = '⏸ Pausar';
    pomoTimer = setInterval(() => {
      pomoSec = Math.max(0, pomoSec - 1);
      renderPomo();
      if (pomoSec === 0) {
        clearInterval(pomoTimer);
        pomoTimer = null;
        pomoStartBtn.textContent = '▶ Iniciar';
        setOut('⏱️ Pomodoro concluído! Faça uma pausa de 5 minutos.');
        try { playUiChime('unmute'); } catch {}
      }
    }, 1000);
  });
  pomoResetBtn?.addEventListener('click', () => {
    if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
    pomoSec = 25 * 60;
    renderPomo();
    if (pomoStartBtn) pomoStartBtn.textContent = '▶ Iniciar';
  });

  // Family medications
  async function loadZeusMeds() {
    const listEl = document.getElementById('zeusMedList');
    if (!listEl) return;
    try {
      const d = await (await fetch('/api/zeus/meds')).json();
      const meds = d.medications || [];
      if (!meds.length) {
        listEl.textContent = 'Nenhum remédio cadastrado ainda.';
        return;
      }
      listEl.innerHTML = meds
        .map((m) => `<div style="display:flex; justify-content:space-between; align-items:center; padding:3px 0;"><span>💊 <strong>${escapeHtml(m.time)}</strong> · ${escapeHtml(m.name)}</span><button class="btn btn-ghost btn-sm" data-del-med="${escapeHtml(m.id)}">✕</button></div>`)
        .join('');
      listEl.querySelectorAll('[data-del-med]').forEach((b) => {
        b.addEventListener('click', async () => {
          await fetch('/api/zeus/meds', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', id: b.getAttribute('data-del-med') })
          });
          loadZeusMeds();
        });
      });
    } catch {}
  }

  const medAddBtn = document.getElementById('zeusMedAddBtn');
  medAddBtn?.addEventListener('click', () =>
    runZeusAction(medAddBtn, '💊 Salvando lembrete de remédio...', async () => {
      const nameEl = document.getElementById('zeusMedNameInput');
      const timeEl = document.getElementById('zeusMedTimeInput');
      const r = await (await fetch('/api/zeus/meds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', name: nameEl?.value || '', time: timeEl?.value || '08:00' })
      })).json();
      setOut(r.message || r.error || 'Salvo.');
      if (r.ok && nameEl) nameEl.value = '';
      loadZeusMeds();
    })
  );
})();

updateOrbState();

// Auto-start voice immediately on launch when API key is already configured!
if (config?.apiKey) {
  startSession();
}

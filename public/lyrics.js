const lyricsBar = document.getElementById('lyricsBar');
const trackNameEl = document.getElementById('trackName');
const lineOrigEl = document.getElementById('lineOrig');
const linePtEl = document.getElementById('linePt');
const lineNextEl = document.getElementById('lineNext');
const syncMinusBtn = document.getElementById('syncMinusBtn');
const syncPlusBtn = document.getElementById('syncPlusBtn');
const offsetLabel = document.getElementById('offsetLabel');
const speakLyricsBtn = document.getElementById('speakLyricsBtn');
const closeLyricsBtn = document.getElementById('closeLyricsBtn');

let currentTrackKey = '';
let lyricsData = null;
let lastPollPos = 0;
let lastPollTs = 0;
let isPlaying = false;
let syncOffsetSec = 0;
let unsyncedStartedAt = 0;
let loadingTrack = false;
let speakMusicEnabled = false;
let lastSpokenIdx = -1;
let translatorModeActive = false;
let translatorLastAt = 0;
let translatorLastLine = '';

// Receive real-time game/video translator subtitles pushed from main Tattoo window
if (window.auraDesktop?.onLiveSubtitle) {
  window.auraDesktop.onLiveSubtitle((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.mode === 'translator') {
      const txt = String(payload.text || '').trim();
      if (!txt) return;
      translatorModeActive = true;
      translatorLastAt = Date.now();
      trackNameEl.textContent = payload.title || '🎮 Tradutor Simultâneo (Ao Vivo)';
      lineOrigEl.textContent = translatorLastLine || 'Observando em tempo real...';
      linePtEl.textContent = txt;
      lineNextEl.textContent = '';
      translatorLastLine = txt;
      return;
    }
    if (payload.mode === 'music' || payload.mode === 'clear') {
      translatorModeActive = false;
      translatorLastLine = '';
      if (lyricsData && lyricsData.ok && lyricsData.lines?.length) {
        const label = `${lyricsData.artist ? lyricsData.artist + ' — ' : ''}${lyricsData.title}${lyricsData.synced ? '' : ' (rolagem automática)'}`;
        trackNameEl.textContent = label;
        renderCurrentLine();
      } else {
        pollNowPlaying();
      }
    }
  });
}

function speakPortugueseLine(text) {
  if (!speakMusicEnabled || !text || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'pt-BR';
    utter.rate = 1.15;
    const voices = window.speechSynthesis.getVoices();
    const ptVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt-br')) ||
                    voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
    if (ptVoice) utter.voice = ptVoice;
    window.speechSynthesis.speak(utter);
  } catch {}
}

if (speakLyricsBtn) {
  speakLyricsBtn.addEventListener('click', () => {
    speakMusicEnabled = !speakMusicEnabled;
    speakLyricsBtn.textContent = speakMusicEnabled ? '🔊 Voz' : '🔇 Voz';
    speakLyricsBtn.style.borderColor = speakMusicEnabled ? '#00b8ff' : '';
    if (!speakMusicEnabled && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  });
}

// Drag floating subtitle bar anywhere on screen
let dragging = false;
let lastX = 0;
let lastY = 0;

lyricsBar.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  dragging = true;
  lastX = e.screenX;
  lastY = e.screenY;
});

window.addEventListener('mousemove', (e) => {
  if (!dragging || !window.auraDesktop?.moveLyricsBy) return;
  const dx = e.screenX - lastX;
  const dy = e.screenY - lastY;
  if (dx !== 0 || dy !== 0) {
    lastX = e.screenX;
    lastY = e.screenY;
    window.auraDesktop.moveLyricsBy(dx, dy);
  }
});

window.addEventListener('mouseup', () => {
  dragging = false;
});

function updateOffsetLabel() {
  offsetLabel.textContent = `${syncOffsetSec >= 0 ? '+' : ''}${syncOffsetSec.toFixed(1)}s`;
}

syncMinusBtn.addEventListener('click', () => {
  syncOffsetSec = Math.max(-15, Math.round((syncOffsetSec - 0.5) * 10) / 10);
  updateOffsetLabel();
  renderCurrentLine();
});

syncPlusBtn.addEventListener('click', () => {
  syncOffsetSec = Math.min(15, Math.round((syncOffsetSec + 0.5) * 10) / 10);
  updateOffsetLabel();
  renderCurrentLine();
});

closeLyricsBtn.addEventListener('click', () => {
  if (window.auraDesktop?.closeLyrics) {
    window.auraDesktop.closeLyrics();
  } else {
    window.close();
  }
});

async function fetchLyricsFor(title, artist) {
  loadingTrack = true;
  trackNameEl.textContent = `Traduzindo: ${artist ? artist + ' — ' : ''}${title}...`;
  lineOrigEl.textContent = '';
  linePtEl.textContent = 'Buscando letra sincronizada e traduzindo para português...';
  lineNextEl.textContent = '';

  try {
    const res = await fetch('/api/music/lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, artist })
    });
    const data = await res.json();
    lyricsData = data;
    unsyncedStartedAt = performance.now();

    if (data.ok && Array.isArray(data.lines) && data.lines.length > 0) {
      const label = `${data.artist ? data.artist + ' — ' : ''}${data.title}${data.synced ? '' : ' (rolagem automática)'}`;
      trackNameEl.textContent = label;
      renderCurrentLine();
    } else {
      trackNameEl.textContent = `${artist ? artist + ' — ' : ''}${title}`;
      lineOrigEl.textContent = '';
      linePtEl.textContent = data.error || 'Letra sincronizada não encontrada para esta faixa.';
      lineNextEl.textContent = 'Assim que trocar para outra música, eu traduzo automaticamente!';
    }
  } catch {
    linePtEl.textContent = 'Erro ao buscar tradução da música.';
  } finally {
    loadingTrack = false;
  }
}

const NON_MUSIC_VIDEO_RX =
  /\b(reposit[oó]rios?|github|tutorial|como\s+fazer|review|unboxing|aula\s*\d*|curso\s+de|not[ií]cias|podcast|gameplay|epis[oó]dio|ep\.?\s*\d+|programac[aã]o|python|javascript|vscode|antigravity)\b/i;

async function pollNowPlaying() {
  if (translatorModeActive) {
    return;
  }
  try {
    const res = await fetch('/api/music/now-playing');
    const np = await res.json();

    if (!np.ok || !np.title) {
      if (translatorModeActive) return;
      if (!lyricsData) {
        trackNameEl.textContent = 'Aguardando música no PC...';
        lineOrigEl.textContent = '';
        linePtEl.textContent = 'Dê play em uma música no YouTube ou Spotify';
        lineNextEl.textContent = '';
      }
      isPlaying = false;
      return;
    }

    isPlaying = np.status === 'Playing';
    // Ignore paused background browser tabs or obvious non-music videos (tutorials/podcasts/coding)
    if (!isPlaying || NON_MUSIC_VIDEO_RX.test(`${np.artist || ''} ${np.title || ''}`)) {
      if (!lyricsData) {
        trackNameEl.textContent = 'Aguardando música tocando...';
        lineOrigEl.textContent = '';
        linePtEl.textContent = 'Dê play em uma música para ver a letra traduzida.';
        lineNextEl.textContent = '';
      }
      return;
    }

    lastPollPos = Number(np.position || 0);
    lastPollTs = performance.now();

    const key = `${np.artist || ''}::${np.title || ''}`.toLowerCase();
    if (key !== currentTrackKey && !loadingTrack) {
      currentTrackKey = key;
      syncOffsetSec = 0;
      lastSpokenIdx = -1;
      updateOffsetLabel();
      await fetchLyricsFor(np.title, np.artist || '');
    }
  } catch {
    // ignore transient poll error
  }
}

function getEffectivePosition() {
  if (!lyricsData?.synced && lastPollPos === 0) {
    return (performance.now() - unsyncedStartedAt) / 1000 + syncOffsetSec;
  }
  const elapsed = isPlaying ? (performance.now() - lastPollTs) / 1000 : 0;
  return Math.max(0, lastPollPos + elapsed + syncOffsetSec);
}

function renderCurrentLine() {
  if (translatorModeActive) return;
  if (!lyricsData || !lyricsData.ok || !lyricsData.lines?.length) return;

  const pos = getEffectivePosition();
  const lines = lyricsData.lines;

  let activeIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeSec <= pos + 0.2) {
      activeIdx = i;
    } else {
      break;
    }
  }

  if (activeIdx === -1) {
    lineOrigEl.textContent = '♪ Instrumental / introdução ♪';
    linePtEl.textContent = lines[0]?.translated || '...';
    lineNextEl.textContent = lines[1]?.translated ? `A seguir: ${lines[1].translated}` : '';
    return;
  }

  const cur = lines[activeIdx];
  const next = lines[activeIdx + 1];

  lineOrigEl.textContent = cur.original;
  linePtEl.textContent = cur.translated;
  lineNextEl.textContent = next ? next.translated : '';

  if (activeIdx !== lastSpokenIdx) {
    lastSpokenIdx = activeIdx;
    if (speakMusicEnabled && isPlaying && cur.translated) {
      speakPortugueseLine(cur.translated);
    }
  }
}

// Dedicated synced music lyrics polling (2s GSMTC poll + 120ms smooth sync loop)
pollNowPlaying();
setInterval(pollNowPlaying, 2000);
setInterval(renderCurrentLine, 120);

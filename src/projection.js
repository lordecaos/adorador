'use strict';
/**
 * Tela de projeção.
 *
 * O vídeo entra por um <iframe> direto do YouTube (embed), sem depender do
 * script externo iframe_api: na v0.2.0, se aquela API ou o YT.Player não
 * inicializava, a tela ficava preta e nenhum erro aparecia (o onError só
 * existia dentro do player que nunca nasceu). Agora:
 *  - overlay "Carregando o hino…" até o vídeo tocar de verdade;
 *  - watchdog: se não tocar em ~10s, mostra o motivo e cai para o plano B
 *    (página do vídeo na própria janela, via processo principal);
 *  - erro do YouTube (postMessage onError) aparece na tela com o código.
 */
let current = { mode: 'welcome', item: null, next: null, playing: false };
let frame = null;          // iframe do vídeo atual
let preloadFrame = null;   // iframe escondido do próximo item
let currentVideoId = null;
let preloadedVideoId = null;
let playerState = -1;      // -1 desconhecido, 1 tocando, 2 pausado, 0 terminou
let currentTime = 0;
let watchdog = null;
let fallbackSentFor = null;
let desiredVolume = 100;   // volume definido no operador/celular
let desiredMuted = false;

const $ = (s) => document.querySelector(s);
const SCREENS = ['#welcome', '#textScreen', '#black', '#loading', '#bibleScreen'];

function show(id) {
  for (const el of SCREENS) $(el).classList.toggle('hidden', el !== id);
  $('#playerWrap').style.visibility = id && id !== '#loading' ? 'hidden' : 'visible';
}

function report(message) {
  if (window.adorador && window.adorador.command) {
    window.adorador.command({ type: 'projection-status', message }).catch(() => {});
  }
}

function embedUrl(videoId, autoplay) {
  const params = new URLSearchParams({
    autoplay: autoplay ? '1' : '0',
    controls: '0', rel: '0', modestbranding: '1', playsinline: '1',
    enablejsapi: '1', fs: '0', iv_load_policy: '3', disablekb: '1',
  });
  if (location.protocol.startsWith('http')) params.set('origin', location.origin);
  return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params}`;
}

function makeFrame(videoId, autoplay, muted) {
  const iframe = document.createElement('iframe');
  iframe.src = embedUrl(videoId, autoplay) + (muted ? '&mute=1' : '');
  iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.title = 'Vídeo do YouTube';
  return iframe;
}

function syncVolume(p) {
  if (!p) return;
  if (typeof p.volume === 'number') desiredVolume = Math.min(100, Math.max(0, p.volume));
  if (typeof p.muted === 'boolean') desiredMuted = p.muted;
}

// Aplica o volume definido ANTES de o som sair: o iframe nasce mudo
// quando o volume é menor que 100 (ou está no mudo) e só desmuta já
// com o volume certo, para o hino não começar alto.
function applyVolume() {
  postToPlayer('setVolume', [desiredVolume]);
  postToPlayer(desiredMuted ? 'mute' : 'unMute');
}

function scheduleApplyVolume(videoId) {
  applyVolume();
  for (const ms of [300, 900, 1800]) {
    setTimeout(() => { if (currentVideoId === videoId) applyVolume(); }, ms);
  }
}

function postToPlayer(func, args) {
  if (frame && frame.contentWindow) {
    frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
  }
}

function clearWatchdog() {
  if (watchdog) { clearTimeout(watchdog); watchdog = null; }
}

function startWatchdog(videoId) {
  clearWatchdog();
  watchdog = setTimeout(() => {
    if (currentVideoId !== videoId || !current.playing || playerState === 1) return;
    // Não tocou: mostra o motivo e usa o plano B (página do vídeo).
    $('#textTitle').textContent = 'O vídeo demorou a tocar';
    $('#textBody').textContent = 'Abrindo o hino de outro jeito…\nSe continuar assim, confira a internet do PC.';
    show('#textScreen');
    report('⚠️ O vídeo não tocou no player embutido; abrindo pela página do YouTube (plano B).');
    fallback(videoId);
  }, 10000);
}

function fallback(videoId) {
  if (fallbackSentFor === videoId) return;
  fallbackSentFor = videoId;
  if (window.adorador && window.adorador.fallbackWatch) {
    window.adorador.fallbackWatch(videoId).catch(() => {});
  }
}

function showError(code, videoId) {
  clearWatchdog();
  const motivos = {
    2: 'link do vídeo inválido',
    5: 'erro no player do YouTube',
    100: 'vídeo removido ou privado',
    101: 'o dono do vídeo não permite tocar fora do YouTube',
    150: 'o dono do vídeo não permite tocar fora do YouTube',
    153: 'o YouTube recusou o player embutido neste programa',
  };
  $('#textTitle').textContent = 'Não consegui tocar este vídeo';
  $('#textBody').textContent =
    `O YouTube recusou a reprodução (erro ${code}${motivos[code] ? ': ' + motivos[code] : ''}).\n` +
    'Tentando abrir pela página do vídeo…';
  show('#textScreen');
  report(`⚠️ YouTube recusou o vídeo (erro ${code}); abrindo pela página do vídeo (plano B).`);
  // Vídeo removido/privado não adianta plano B; os demais, tenta.
  if (code !== 100 && code !== 2) setTimeout(() => fallback(videoId), 1500);
}

// Mensagens do player do YouTube (enablejsapi=1).
window.addEventListener('message', (event) => {
  if (!/youtube(-nocookie)?\.com$/.test(new URL(event.origin).hostname)) return;
  let data;
  try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
  if (!data || !frame || event.source !== frame.contentWindow) return;
  if (data.event === 'onReady') {
    applyVolume();
    if (current.playing) postToPlayer('playVideo');
  } else if (data.event === 'onStateChange') {
    playerState = data.info;
    if (data.info === 1) { // tocando: some o overlay
      applyVolume();
      clearWatchdog();
      if (current.mode === 'item') show(null);
      report('▶ Vídeo tocando na projeção.');
    } else if (data.info === 0) { // terminou: próximo da fila
      if (window.adorador) window.adorador.command({ type: 'next' }).catch(() => {});
    }
  } else if (data.event === 'onError') {
    showError(data.info, currentVideoId);
  } else if (data.event === 'infoDelivery' && data.info) {
    if (typeof data.info.currentTime === 'number') currentTime = data.info.currentTime;
    if (typeof data.info.playerState === 'number' && data.info.playerState !== playerState) {
      playerState = data.info.playerState;
      if (playerState === 1) { applyVolume(); clearWatchdog(); if (current.mode === 'item') show(null); }
    }
  }
});

function apply(p) {
  current = p;
  syncVolume(p);
  if (p.mode === 'black') {
    clearWatchdog(); show('#black'); postToPlayer('pauseVideo'); return;
  }
  if (p.mode === 'bible' && p.bible) {
    clearWatchdog();
    $('#bibleRef').textContent = p.bible.reference || '';
    const box = $('#bibleVerses');
    box.innerHTML = '';
    for (const v of p.bible.verses || []) {
      const span = document.createElement('span');
      const n = document.createElement('span');
      n.className = 'n'; n.textContent = v.number;
      span.append(n, document.createTextNode((v.text || '').trim() + ' '));
      box.appendChild(span);
    }
    // Muitos versículos: fonte menor para caber no telão.
    const total = (p.bible.verses || []).reduce((n, v) => n + (v.text || '').length, 0);
    box.style.fontSize = total > 700 ? '2.2vw' : total > 350 ? '2.8vw' : '3.4vw';
    $('#bibleTranslation').textContent = p.bible.translation || '';
    show('#bibleScreen');
    postToPlayer('pauseVideo');
    return;
  }
  if (p.mode === 'welcome' || !p.item) {
    clearWatchdog(); show('#welcome'); postToPlayer('pauseVideo'); return;
  }
  if (p.item.type === 'text') {
    clearWatchdog();
    $('#textTitle').textContent = p.item.title || '';
    $('#textBody').textContent = p.item.text || '';
    show('#textScreen');
    postToPlayer('pauseVideo');
    return;
  }
  if (!p.item.videoId) {
    $('#textTitle').textContent = 'Item sem vídeo';
    $('#textBody').textContent = 'Este item não tem link de vídeo do YouTube.';
    show('#textScreen');
    report('⚠️ Item projetado sem videoId.');
    return;
  }
  if (p.item.videoId !== currentVideoId || !frame) {
    currentVideoId = p.item.videoId;
    fallbackSentFor = null;
    playerState = -1;
    currentTime = 0;
    // Nasce mudo se o volume definido é baixo/mudo; applyVolume desmuta
    // já no volume certo (ver scheduleApplyVolume no load).
    frame = makeFrame(currentVideoId, p.playing, desiredMuted || desiredVolume < 100);
    frame.addEventListener('load', () => {
      // Handshake para receber onReady/onStateChange/onError.
      if (frame.contentWindow) {
        frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'adorador' }), '*');
      }
      scheduleApplyVolume(currentVideoId);
      if (current.playing) postToPlayer('playVideo');
    });
    $('#playerWrap').replaceChildren(frame);
    $('#loadingTitle').textContent = p.item.title || '';
    show(p.playing ? '#loading' : null);
    if (p.playing) startWatchdog(currentVideoId);
    report('⏳ Carregando na projeção: ' + (p.item.title || currentVideoId));
  } else if (p.playing) {
    applyVolume();
    postToPlayer('playVideo');
    if (playerState !== 1) startWatchdog(currentVideoId);
  } else {
    clearWatchdog();
    show(null);
    postToPlayer('pauseVideo');
  }
  // Pré-carrega o próximo item escondido, pausado e mudo.
  const nextId = p.next && p.next.type === 'video' ? p.next.videoId : null;
  if (nextId && nextId !== preloadedVideoId) {
    preloadedVideoId = nextId;
    preloadFrame = makeFrame(nextId, false, true);
    $('#preloadWrap').replaceChildren(preloadFrame);
  }
}

if (window.adorador) {
  window.adorador.onPlayback(apply);
  window.adorador.onSeek((seconds) => {
    postToPlayer('seekTo', [Math.max(0, currentTime + seconds), true]);
  });
  window.adorador.onVolume((payload) => {
    if (typeof payload === 'number') syncVolume({ volume: payload });
    else syncVolume(payload);
    applyVolume();
  });
  window.adorador.getPlayback().then(apply).catch((e) => {
    $('#textTitle').textContent = 'Erro na projeção';
    $('#textBody').textContent = String(e && e.message || e);
    show('#textScreen');
  });
} else {
  // Preload não carregou: melhor avisar na tela do que ficar preto mudo.
  $('#textTitle').textContent = 'Erro na projeção';
  $('#textBody').textContent = 'O programa não conseguiu ligar esta janela ao controle. Feche e abra a projeção de novo.';
  show('#textScreen');
}

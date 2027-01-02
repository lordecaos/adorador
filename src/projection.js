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
let endedSentForSeq = -1;  // já avisamos o fim deste item (uma vez só)
let lastProgressAt = 0;
let startAtAppliedForSeq = -1;

// Avisa posição/duração para a barra de progresso do celular/operador
// e para "continuar de onde parei" (no máximo a cada 2s).
function reportProgress(position, duration) {
  const now = Date.now();
  if (now - lastProgressAt < 2000) return;
  lastProgressAt = now;
  if (window.adorador && current.mode === 'item') {
    window.adorador.command({
      type: 'progress', playSeq: current.playSeq,
      position: position || 0, duration: duration || 0,
    }).catch(() => {});
  }
}

const $ = (s) => document.querySelector(s);
const SCREENS = ['#welcome', '#textScreen', '#black', '#loading', '#bibleScreen', '#localScreen', '#testScreen'];

function show(id) {
  for (const el of SCREENS) $(el).classList.toggle('hidden', el !== id);
  $('#playerWrap').style.visibility = id && id !== '#loading' ? 'hidden' : 'visible';
  if (id !== '#localScreen') {
    const lv = $('#localVideo');
    if (lv && !lv.paused) lv.pause();
  }
}

// Arquivo local do PC (música/filme): toca no <video> da própria
// projeção, com volume/mudo/±10s do operador e do celular, e avisa o
// fim para a fila avançar igual ao vídeo do YouTube.
let localFileKey = null;
function applyLocalItem(p) {
  clearWatchdog();
  // Veio de um vídeo do YouTube: encerra o iframe, não só pausa.
  if (frame || currentVideoId) {
    const keepKey = localFileKey;
    stopPrevious();
    localFileKey = keepKey;
  }
  const video = $('#localVideo');
  const isAudio = p.item.kind === 'audio' ||
    /\.(mp3|wav|ogg|oga|opus|m4a|flac|aac)(\?|$)/i.test(p.item.url || p.item.file || p.item.path || '');
  $('#localAudio').classList.toggle('hidden', !isAudio);
  video.style.visibility = isAudio ? 'hidden' : 'visible';
  $('#localTitle').textContent = p.item.title || '';
  $('#localAudio').classList.toggle('playing', !!p.playing);
  const key = p.item.path || p.item.file || p.item.url || '';
  if (key !== localFileKey || startAtAppliedForSeq !== p.playSeq) {
    const sameFile = key === localFileKey;
    localFileKey = key;
    if (!sameFile) video.src = p.item.url || '';
    // Retomar de onde parou (álbum com o interruptor ligado).
    if (p.startAt > 0 && startAtAppliedForSeq !== p.playSeq) {
      startAtAppliedForSeq = p.playSeq;
      const jump = () => { try { video.currentTime = p.startAt; } catch { /* ainda carregando */ } };
      if (video.readyState >= 1) jump();
      else video.addEventListener('loadedmetadata', jump, { once: true });
    }
    video.onended = () => reportEnded();
    video.ontimeupdate = () => reportProgress(video.currentTime, video.duration || 0);
    video.onloadedmetadata = () => reportProgress(video.currentTime, video.duration || 0);
    video.onerror = () => {
      $('#textTitle').textContent = 'Não consegui tocar este arquivo';
      $('#textBody').textContent = 'O formato pode não ser aceito pelo programa (MP4/WebM e MP3/WAV funcionam melhor).';
      show('#textScreen');
      report('⚠️ Arquivo local não tocou: ' + (p.item.title || key));
    };
  }
  video.volume = Math.min(1, Math.max(0, desiredVolume / 100));
  video.muted = desiredMuted;
  show('#localScreen');
  if (p.playing) {
    video.play().then(() => report('▶ Arquivo do PC tocando na projeção.')).catch(() => {});
  } else if (!video.paused) video.pause();
}

// Encerra de vez o que estava tocando antes: pausa e SOLTA o arquivo
// local / o iframe do YouTube. Só pausar deixava o filme anterior
// "pendurado" na tela e ele podia reaparecer quando a música nova
// terminava (bug da v0.8.0). Reabrir o item recria o player.
function stopPrevious() {
  clearWatchdog();
  postToPlayer('pauseVideo');
  frame = null;
  currentVideoId = null;
  preloadFrame = null;
  preloadedVideoId = null;
  playerState = -1;
  const wrap = $('#playerWrap');
  if (wrap) wrap.replaceChildren();
  const preload = $('#preloadWrap');
  if (preload) preload.replaceChildren();
  const lv = $('#localVideo');
  if (lv) {
    try { lv.pause(); } catch { /* já parado */ }
    lv.removeAttribute('src');
    try { lv.load(); } catch { /* sem fonte: é o objetivo */ }
  }
  localFileKey = null;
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
  // Durante entrada/saída suave, quem manda é o volume efetivo da
  // rampa; fora dela, o volume alvo do slider.
  const v = typeof p.effectiveVolume === 'number' ? p.effectiveVolume : p.volume;
  if (typeof v === 'number') desiredVolume = Math.min(100, Math.max(0, v));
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

// Avisa UMA vez que o item atual terminou, com o número de sequência
// dele. O processo principal ignora aviso repetido ou de item antigo —
// era isso que consumia a fila inteira em cascata ao pular de música.
function reportEnded() {
  if (!current || current.mode !== 'item') return;
  if (endedSentForSeq === current.playSeq) return;
  endedSentForSeq = current.playSeq;
  if (window.adorador) {
    window.adorador.command({ type: 'ended', playSeq: current.playSeq }).catch(() => {});
  }
}

function onPlayerState(state) {
  playerState = state;
  if (state === 1) { // tocando: some o overlay
    applyVolume();
    clearWatchdog();
    if (current.mode === 'item') show(null);
    report('▶ Vídeo tocando na projeção.');
  } else if (state === 0) { // terminou: próximo da fila entra sozinho
    reportEnded();
  }
}

// Mensagens do player do YouTube (enablejsapi=1). O fim do vídeo é
// escutado nos DOIS eventos: na v0.5.0 só o onStateChange era tratado
// para "terminou", e quando ele não vinha a fila não avançava sozinha
// (o infoDelivery, que chega sempre, era ignorado nesse ponto).
window.addEventListener('message', (event) => {
  let hostname = '';
  try { hostname = new URL(event.origin).hostname; } catch { return; }
  if (!/youtube(-nocookie)?\.com$/.test(hostname)) return;
  let data;
  try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
  if (!data || !frame || event.source !== frame.contentWindow) return;
  if (data.event === 'onReady') {
    applyVolume();
    if (current.startAt > 0 && startAtAppliedForSeq !== current.playSeq) {
      startAtAppliedForSeq = current.playSeq;
      postToPlayer('seekTo', [current.startAt, true]);
    }
    if (current.playing) postToPlayer('playVideo');
  } else if (data.event === 'onStateChange') {
    onPlayerState(data.info);
  } else if (data.event === 'onError') {
    showError(data.info, currentVideoId);
  } else if (data.event === 'infoDelivery' && data.info) {
    if (typeof data.info.currentTime === 'number') currentTime = data.info.currentTime;
    reportProgress(currentTime, data.info.duration || 0);
    if (typeof data.info.playerState === 'number' && data.info.playerState !== playerState) {
      onPlayerState(data.info.playerState);
    }
    // Rede de segurança: chegou no fim da duração tocando = terminou,
    // mesmo se nenhum evento de estado vier.
    const d = data.info.duration;
    if (typeof d === 'number' && d > 0 && current.playing && playerState === 1
      && currentTime >= d - 0.4) {
      onPlayerState(0);
    }
  }
});

function apply(p) {
  current = p;
  syncVolume(p);
  if (p.mode === 'black') {
    stopPrevious(); show('#black'); return;
  }
  if (p.mode === 'test') {
    // Teste pré-culto: tela identificável, sem internet/YouTube.
    stopPrevious(); show('#testScreen');
    report('✓ Tela de teste projetada. Confirme no operador se viu no telão.');
    return;
  }
  if (p.mode === 'service') {
    // O serviço está numa janela própria por cima; aqui pausa TUDO
    // (YouTube, arquivo local e fundo de tela) para não tocar atrás.
    stopPrevious();
    const wv = $('#welcomeVideo'); if (wv && !wv.paused) wv.pause();
    return;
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
    stopPrevious();
    show('#bibleScreen');
    return;
  }
  if (p.mode === 'screen' || p.mode === 'welcome' || !p.item) {
    clearWatchdog();
    // Tela de espera personalizável: imagem/vídeo de fundo + título/texto.
    const s = p.screen || { title: 'Adorador', text: 'Sejam bem-vindos à casa do Senhor', media: null };
    const img = $('#welcomeImg');
    const video = $('#welcomeVideo');
    const media = s.media && s.media.url ? s.media : null;
    img.classList.toggle('hidden', !(media && media.kind === 'image'));
    video.classList.toggle('hidden', !(media && media.kind === 'video'));
    $('#welcomeShade').classList.toggle('hidden', !media);
    $('#welcomeIcon').classList.toggle('hidden', !!media);
    if (media && media.kind === 'image' && img.dataset.src !== media.url) {
      img.dataset.src = media.url; img.src = media.url;
    }
    if (media && media.kind === 'video') {
      if (video.dataset.src !== media.url) { video.dataset.src = media.url; video.src = media.url; }
      video.play().catch(() => {});
    } else if (!video.paused) video.pause();
    $('#welcomeTitle').textContent = s.title || '';
    $('#welcomeText').textContent = s.text || '';
    stopPrevious();
    show('#welcome'); return;
  }
  if (p.item.type === 'text') {
    clearWatchdog();
    $('#textTitle').textContent = p.item.title || '';
    $('#textBody').textContent = p.item.text || '';
    stopPrevious();
    show('#textScreen');
    return;
  }
  if (p.item.type === 'file') { applyLocalItem(p); return; }
  if (!p.item.videoId) {
    $('#textTitle').textContent = 'Item sem vídeo';
    $('#textBody').textContent = 'Este item não tem link de vídeo do YouTube.';
    show('#textScreen');
    report('⚠️ Item projetado sem videoId.');
    return;
  }
  if (localFileKey) {
    // Veio de filme/música local: solta o arquivo, não só pausa.
    const lv = $('#localVideo');
    try { lv.pause(); } catch { /* já parado */ }
    lv.removeAttribute('src');
    try { lv.load(); } catch { /* sem fonte: é o objetivo */ }
    localFileKey = null;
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

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && window.adorador) {
    e.preventDefault();
    window.adorador.command({ type: 'projection-close' }).catch(() => {});
  }
});

if (window.adorador) {
  window.adorador.onPlayback(apply);
  window.adorador.onSeek((seconds) => {
    if (current.item && current.item.type === 'file') {
      const lv = $('#localVideo');
      lv.currentTime = Math.max(0, lv.currentTime + seconds);
      return;
    }
    postToPlayer('seekTo', [Math.max(0, currentTime + seconds), true]);
  });
  window.adorador.onSeekTo((seconds) => {
    // Barra de progresso do celular/operador: ir direto ao ponto.
    if (current.item && current.item.type === 'file') {
      $('#localVideo').currentTime = Math.max(0, seconds);
      return;
    }
    currentTime = Math.max(0, seconds);
    postToPlayer('seekTo', [currentTime, true]);
  });
  window.adorador.onVolume((payload) => {
    if (typeof payload === 'number') syncVolume({ volume: payload });
    else syncVolume(payload);
    applyVolume();
    const lv = $('#localVideo');
    lv.volume = Math.min(1, Math.max(0, desiredVolume / 100));
    lv.muted = desiredMuted;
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

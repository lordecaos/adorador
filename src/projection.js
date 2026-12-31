'use strict';
let player = null;
let preloadPlayer = null;
let apiReady = false;
let current = { mode: 'welcome', item: null, next: null, playing: false };
let currentVideoId = null;
let preloadedVideoId = null;

const $ = (s) => document.querySelector(s);

function show(id) {
  for (const el of ['#welcome', '#textScreen', '#black']) $(el).classList.toggle('hidden', el !== id);
  $('#player').style.visibility = id ? 'hidden' : 'visible';
}

function makePlayer(el, videoId, autoplay) {
  return new YT.Player(el, {
    videoId: videoId || undefined,
    playerVars: { autoplay: autoplay ? 1 : 0, controls: 0, rel: 0, modestbranding: 1, playsinline: 1 },
    events: {
      onReady: (e) => { if (autoplay) e.target.playVideo(); },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.ENDED) window.adorador.command({ type: 'next' });
      },
    },
  });
}

window.onYouTubeIframeAPIReady = () => {
  apiReady = true;
  player = makePlayer('player', null, false);
  preloadPlayer = makePlayer('preload', null, false);
  apply(current);
};

function apply(p) {
  current = p;
  if (p.mode === 'black') { show('#black'); if (player && player.pauseVideo) player.pauseVideo(); return; }
  if (p.mode === 'welcome' || !p.item) { show('#welcome'); if (player && player.pauseVideo) player.pauseVideo(); return; }
  if (p.item.type === 'text') {
    $('#textTitle').textContent = p.item.title || '';
    $('#textBody').textContent = p.item.text || '';
    show('#textScreen');
    if (player && player.pauseVideo) player.pauseVideo();
    return;
  }
  show(null);
  if (!apiReady || !player || !player.loadVideoById) return;
  if (p.item.videoId !== currentVideoId) {
    currentVideoId = p.item.videoId;
    player.loadVideoById(p.item.videoId);
  }
  if (p.playing) player.playVideo(); else player.pauseVideo();
  // Pré-carrega o próximo item escondido e pausado.
  const nextId = p.next && p.next.type === 'video' ? p.next.videoId : null;
  if (nextId && nextId !== preloadedVideoId && preloadPlayer && preloadPlayer.cueVideoById) {
    preloadedVideoId = nextId;
    preloadPlayer.mute();
    preloadPlayer.cueVideoById(nextId);
  }
}

window.adorador.onPlayback(apply);
window.adorador.onSeek((seconds) => {
  if (player && player.getCurrentTime) player.seekTo(Math.max(0, player.getCurrentTime() + seconds), true);
});
window.adorador.onVolume((value) => {
  if (player && player.setVolume) player.setVolume(value);
});
window.adorador.getPlayback().then(apply);

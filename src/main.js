'use strict';
/**
 * Adorador — processo principal (Electron).
 * Janela do operador + janela de projeção + servidor local do celular.
 * Dados em JSON na pasta do usuário (app.getPath('userData')).
 */
const { app, BrowserWindow, dialog, ipcMain, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const yt = require('./lib/youtube');
const bible = require('./lib/bible');
const playbackLib = require('./lib/playback');
const folderLib = require('./lib/folder');
const updaterLib = require('./lib/updater');
const themesLib = require('./lib/themes');
const browserLib = require('./lib/browser');
const backupLib = require('./lib/backup');
const preflightLib = require('./lib/preflight');
const fadeLib = require('./lib/fade');
const { startRemoteServer } = require('./lib/remote-server');

// A projeção toca sem clique naquela janela: sem isto o Chromium bloqueia
// o autoplay com som e o vídeo fica parado/preto.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let operatorWin = null;
let projectionWin = null;
let loginWin = null;
let serviceWin = null; // serviço de streaming aberto na TV/projeção
let browseWin = null; // YouTube aberto dentro do programa para navegar
let browseState = null; // { url, title, videoId, playlistId } da página atual
let projectionFallback = false; // projeção mostrando a página do vídeo (plano B)
let externalBrowser = null; // { proc, name, controllable } serviço no navegador do PC
let remoteInfo = null;
let lastPhoneAccess = null; // { at, ip, kind } último acesso do celular ao controle

// Sessão persistente própria do YouTube: a janela de projeção e a janela de
// login usam a MESMA sessão, então entrar numa conta com Premium na janela de
// login vale para os vídeos projetados (cookies salvos neste PC).
const YT_PARTITION = 'persist:adorador-youtube';
// Serviços de streaming têm sessão própria e persistente (login salvo
// neste PC), separada da do YouTube e sem o bloqueador de anúncios,
// que poderia atrapalhar o player deles.
const SERVICE_PARTITION = 'persist:adorador-servicos';
const ytSession = () => session.fromPartition(YT_PARTITION);

// Bloqueador de anúncios (listas EasyList/uBlock via @ghostery/adblocker,
// o mesmo tipo de lista que o Brave usa). Ajuda a bloquear anúncios, mas não
// promete 100%: anúncio servido pelo próprio domínio do YouTube pode passar.
// Por isso o login Premium continua sendo o caminho garantido.
let adblocker = null;
let adblockState = 'off'; // 'off' | 'loading' | 'on' | 'error'
const adblockEnabled = () => !library || !library.settings || library.settings.adblock !== false;

async function setupAdblock() {
  if (!adblockEnabled() || adblocker) { applyAdblock(); return; }
  adblockState = 'loading';
  try {
    const { ElectronBlocker } = require('@ghostery/adblocker-electron');
    adblocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch, {
      path: path.join(app.getPath('userData'), 'adblock-engine.bin'),
      read: fs.promises.readFile,
      write: fs.promises.writeFile,
    });
    applyAdblock();
  } catch (e) {
    adblockState = 'error';
    console.error('Bloqueador de anúncios indisponível:', e && e.message);
  }
  sendYoutubeStatus();
}

function applyAdblock() {
  if (!adblocker) { if (!adblockEnabled()) adblockState = 'off'; return; }
  try {
    if (adblockEnabled()) { adblocker.enableBlockingInSession(ytSession()); adblockState = 'on'; }
    else { adblocker.disableBlockingInSession(ytSession()); adblockState = 'off'; }
  } catch (e) {
    adblockState = 'error';
    console.error('Erro ao aplicar bloqueador:', e && e.message);
  }
}

async function youtubeStatus() {
  let loggedIn = false;
  try {
    const cookies = await ytSession().cookies.get({ domain: 'youtube.com' });
    loggedIn = cookies.some((c) => ['LOGIN_INFO', 'SID', '__Secure-3PSID', '__Secure-1PSID'].includes(c.name));
  } catch { /* sem cookies ainda */ }
  return { loggedIn, adblock: adblockEnabled(), adblockState };
}

async function sendYoutubeStatus() { send('youtube-status', await youtubeStatus()); }

function openYoutubeLogin() {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  loginWin = new BrowserWindow({
    width: 980, height: 720, title: 'Adorador — Entrar no YouTube',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    // Mesma sessão da projeção; sem preload e sem fingir ser o Chrome
    // (o Google bloqueia login em navegador embutido com user-agent falso).
    webPreferences: { partition: YT_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  loginWin.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=' +
    encodeURIComponent('https://www.youtube.com/'));
  // Pop-ups do Google/YouTube ficam na mesma sessão; o resto abre fora.
  loginWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(accounts\.google\.com|www\.youtube\.com|myaccount\.google\.com)\//.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { partition: YT_PARTITION } } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  loginWin.webContents.on('did-navigate', () => sendYoutubeStatus());
  loginWin.on('closed', () => { loginWin = null; sendYoutubeStatus(); });
}

// Estado compartilhado (o que está no ar e a fila). A lógica de fila/
// avanço fica em lib/playback.js (testável fora do Electron).
let playback = playbackLib.createState();
// Entrada/saída suaves: volume é o ALVO (slider); effectiveVolume é o
// que está saindo agora durante a rampa (null = igual ao alvo).
playback.fadeIn = false;
playback.fadingOut = false;
playback.effectiveVolume = null;
let volumeBeforeMute = 100; // para o botão de mudo restaurar o volume anterior
let volumeSaveTimer = null;
let library = null; // { tabs: [...], theme: 'moderna-escura'|'moderna-clara'|'minimalista' }

const dataFile = () => path.join(app.getPath('userData'), 'adorador.json');
// Imagens/vídeos das telas de espera, copiados para a pasta do programa.
const screensDir = () => path.join(app.getPath('userData'), 'telas');
// Músicas/filmes do PC adicionados a uma aba, copiados para cá.
const filesDir = () => path.join(app.getPath('userData'), 'arquivos');

const uid = () => Math.random().toString(36).slice(2, 10);

function defaultScreen() {
  return {
    id: 'welcome', name: 'Boas-vindas', title: 'Adorador',
    text: 'Sejam bem-vindos à casa do Senhor', media: null,
  };
}

function defaultLibrary() {
  const tab = (name) => ({ id: uid(), name, items: [], groups: [] });
  return {
    theme: 'moderna-escura',
    settings: {
      adblock: true, volume: 100, muted: false, sortMode: 'auto',
      streamingBrowser: 'auto', // auto|chrome|edge|brave|system
      serviceOpenMode: 'browser', // browser (recomendado) | embedded
      // Modo de uso: padrão 'culto' (uso da igreja; quem já usa está
      // nele). 'pessoal' não apaga nada, só muda o destaque inicial.
      useMode: 'culto', // culto | pessoal
      showWelcomeOnStart: true, // tela de boas-vindas + teste ao abrir
      fadeIn: false, // entrada suave de volume ao iniciar o hino
    },
    // Abas padrão (pedido do Lucas): Bíblia primeiro, depois os cultos.
    tabs: [
      { id: uid(), name: 'Bíblia', kind: 'bible', items: [], groups: [] },
      tab('Hinário'), tab('Sábado'), tab('Domingo'), tab('Quarta'), tab('Louvor Jovem'),
    ],
    screens: [defaultScreen()],
    services: [], // serviços de streaming adicionados pelo usuário
  };
}

// Serviços de streaming salvos (nome + endereço https). O login de cada
// um fica na sessão persistente própria, não aqui.
function ensureServices(lib) {
  if (!Array.isArray(lib.services)) lib.services = [];
  lib.services = lib.services.filter((sv) => sv && typeof sv.name === 'string' && sv.name
    && typeof sv.url === 'string' && /^https:\/\//.test(sv.url));
  for (const sv of lib.services) if (!sv.id) sv.id = uid();
  return lib;
}

// A Bíblia é a PRIMEIRA aba. Biblioteca de quem já usa o programa ganha a
// aba na frente sem apagar nem reordenar o que já existe; se já houver
// uma aba Bíblia, ela só é marcada e trazida para a frente.
function ensureBibleTab(lib) {
  if (!Array.isArray(lib.tabs)) lib.tabs = [];
  let bibleTab = lib.tabs.find((t) => t.kind === 'bible')
    || lib.tabs.find((t) => /^b[ií]blia$/i.test(String(t.name || '').trim()));
  if (!bibleTab) {
    bibleTab = { id: uid(), name: 'Bíblia', kind: 'bible', items: [], groups: [] };
  }
  bibleTab.kind = 'bible';
  if (!Array.isArray(bibleTab.items)) bibleTab.items = [];
  if (!Array.isArray(bibleTab.groups)) bibleTab.groups = [];
  lib.tabs = [bibleTab, ...lib.tabs.filter((t) => t !== bibleTab)];
  return lib;
}

function ensureScreens(lib) {
  if (!Array.isArray(lib.screens) || !lib.screens.length) lib.screens = [defaultScreen()];
  for (const s of lib.screens) {
    if (!s.id) s.id = uid();
    if (typeof s.name !== 'string' || !s.name) s.name = 'Tela';
    if (typeof s.title !== 'string') s.title = '';
    if (typeof s.text !== 'string') s.text = '';
    if (!s.media || !s.media.file || !['image', 'video'].includes(s.media.kind)) s.media = null;
  }
  return lib;
}

function loadLibrary() {
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    if (raw && Array.isArray(raw.tabs) && raw.tabs.length) {
      const normGroups = (groups) => {
        for (const g of groups || []) {
          if (!Array.isArray(g.items)) g.items = [];
          if (!Array.isArray(g.groups)) g.groups = []; // sub-álbuns (pasta-fonte)
          normGroups(g.groups);
        }
      };
      for (const t of raw.tabs) {
        if (!Array.isArray(t.items)) t.items = [];
        if (!Array.isArray(t.groups)) t.groups = []; // biblioteca antiga, sem álbuns
        normGroups(t.groups);
      }
      raw.theme = themesLib.normalizeTheme(raw.theme);
      raw.settings = {
        adblock: true, volume: 100, muted: false, sortMode: 'auto',
        streamingBrowser: 'auto', serviceOpenMode: 'browser',
        useMode: 'culto', showWelcomeOnStart: true, fadeIn: false,
        ...(raw.settings || {}),
      };
      Object.assign(raw.settings, preflightLib.normalizeUseSettings(raw.settings));
      return ensureServices(ensureScreens(ensureBibleTab(raw)));
    }
  } catch { /* primeira vez */ }
  return defaultLibrary();
}

function saveLibrary() {
  fs.mkdirSync(path.dirname(dataFile()), { recursive: true });
  fs.writeFileSync(dataFile(), JSON.stringify(library, null, 2));
}

function send(channel, payload) {
  for (const w of [operatorWin, projectionWin]) {
    if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }
}

// Volume/mudo ficam salvos e valem para os próximos vídeos (e ao reabrir).
function persistVolume() {
  if (!library) return;
  library.settings = { ...(library.settings || {}), volume: playback.volume, muted: playback.muted };
  clearTimeout(volumeSaveTimer);
  volumeSaveTimer = setTimeout(saveLibrary, 400);
}

const effectiveVolume = () =>
  (typeof playback.effectiveVolume === 'number' ? playback.effectiveVolume : playback.volume);

function applyFallbackVolume() {
  const v = Math.min(1, Math.max(0, effectiveVolume() / 100));
  const code = `v.volume = ${v}; v.muted = ${playback.muted ? 'true' : 'false'};`;
  fallbackVideoJs(code);
  serviceVideoJs(code);
}

// ---- Entrada/saída suaves de volume (fade) ----
// Rampa de 4s no processo principal: vale igual para YouTube, arquivo
// local (MP3/filme) e plano B, e o celular/operador veem o estado.
let fadeTimer = null;
function stopFade(restore = true) {
  if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
  playback.fadingOut = false;
  if (restore) playback.effectiveVolume = null;
}
function pushEffectiveVolume() {
  send('volume', { value: effectiveVolume(), muted: playback.muted });
  if (projectionFallback || serviceWin) applyFallbackVolume();
}
function runFade(from, to, onDone) {
  stopFade(false);
  const startedAt = Date.now();
  playback.effectiveVolume = from;
  pushEffectiveVolume();
  fadeTimer = setInterval(() => {
    const now = Date.now();
    const progress = (now - startedAt) / fadeLib.FADE_MS;
    playback.effectiveVolume = fadeLib.fadeVolume(from, to, progress);
    pushEffectiveVolume();
    if (fadeLib.isFadeDone(startedAt, now)) {
      stopFade(false);
      playback.effectiveVolume = to;
      pushEffectiveVolume();
      if (onDone) onDone();
    }
  }, 100);
  if (fadeTimer.unref) fadeTimer.unref();
}
// Entrada suave: hino novo começa baixinho e sobe até o volume alvo.
function maybeFadeIn() {
  if (!playback.fadeIn || playback.mode !== 'item' || playback.muted || playback.volume <= 0) {
    stopFade(true);
    return;
  }
  runFade(0, playback.volume, () => {
    playback.effectiveVolume = null;
    setPlayback({});
  });
  setPlayback({});
}
// Saída suave: diminui até zerar devagar e pausa sem cortar (não
// avança a fila; o volume alvo fica guardado para a próxima).
function fadeOutAndPause() {
  if (playback.mode !== 'item' || !playback.playing) return playback;
  saveCurrentPosition();
  playback.fadingOut = true;
  const from = effectiveVolume();
  runFade(from, 0, () => {
    if (serviceWin && !serviceWin.isDestroyed()) serviceVideoJs('v.pause();');
    if (projectionFallback) fallbackVideoJs('v.pause();');
    playback.fadingOut = false;
    playback.effectiveVolume = null; // alvo volta a valer ao retomar
    setPlayback({ playing: false });
    pushEffectiveVolume();
  });
  return setPlayback({});
}

function setVolume(value) {
  stopFade(true); // mexeu no slider: a rampa para e o alvo manda
  const volume = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
  if (volume > 0) volumeBeforeMute = volume;
  setPlayback({ volume, muted: false });
  send('volume', { value: volume, muted: false });
  if (projectionFallback) applyFallbackVolume();
  persistVolume();
  return playback;
}

function toggleMute() {
  stopFade(true);
  if (playback.muted) {
    const volume = volumeBeforeMute > 0 ? volumeBeforeMute : 100;
    setPlayback({ volume, muted: false });
    send('volume', { value: volume, muted: false });
  } else {
    if (playback.volume > 0) volumeBeforeMute = playback.volume;
    setPlayback({ muted: true });
    send('volume', { value: playback.volume, muted: true });
  }
  if (projectionFallback) applyFallbackVolume();
  persistVolume();
  return playback;
}

function withLocalUrl(item) {
  if (!item || item.type !== 'file') return item;
  // Arquivo de pasta-fonte: fica onde está no PC (não é copiado) e é
  // servido pelo servidor local só se estiver dentro da pasta escolhida.
  if (item.path) {
    const url = remoteInfo && !remoteInfo.error
      ? `http://127.0.0.1:${remoteInfo.port}/pasta/${Buffer.from(item.path).toString('base64url')}`
      : 'file://' + item.path;
    return { ...item, url };
  }
  if (!item.file) return item;
  const url = remoteInfo && !remoteInfo.error
    ? `http://127.0.0.1:${remoteInfo.port}/arquivos/${encodeURIComponent(item.file)}`
    : 'file://' + path.join(filesDir(), item.file);
  return { ...item, url };
}

// Pastas escolhidas como fonte (raízes permitidas no servidor local).
function folderRoots() {
  const roots = [];
  const walk = (groups) => {
    for (const g of groups || []) {
      if (g.kind === 'folder' && g.folderPath) roots.push(g.folderPath);
      walk(g.groups);
    }
  };
  for (const t of (library && library.tabs) || []) walk(t.groups);
  return roots;
}

// Relê as pastas-fonte (no máximo a cada 15s) para o celular também ver
// arquivo novo/apagado sem precisar abrir o operador. Quem preserva
// nome/resume/posições é o refreshFolderGroup.
let lastFolderScan = 0;
function refreshFolderGroups(force = false) {
  if (!library) return false;
  const now = Date.now();
  if (!force && now - lastFolderScan < 15000) return false;
  lastFolderScan = now;
  let changed = false;
  const walk = (groups) => (groups || []).map((g) => {
    if (g.kind === 'folder' && g.folderPath) {
      const fresh = folderLib.refreshFolderGroup(g, folderLib.scanFolder(g.folderPath));
      if (JSON.stringify(fresh) !== JSON.stringify(g)) changed = true;
      return fresh;
    }
    if (g.groups && g.groups.length) return { ...g, groups: walk(g.groups) };
    return g;
  });
  for (const t of library.tabs) t.groups = walk(t.groups);
  if (changed) { saveLibrary(); send('library', library); }
  return changed;
}

function setPlayback(patch) {
  playback = { ...playback, ...patch };
  playback.item = withLocalUrl(playback.item);
  playback.next = withLocalUrl(playback.next);
  playback.queue = (playback.queue || []).map((e) => ({ ...e, item: withLocalUrl(e.item) }));
  send('playback', playback);
  return playback;
}

function currentTab() {
  return (library.tabs || []).find((t) => t.id === playback.tabId) || library.tabs[0];
}

// Lista atual: itens soltos da aba ou itens de um álbum (em qualquer
// nível: sub-álbum de pasta-fonte também vale).
function listFor(tabId, groupId) {
  const tab = library.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  if (!groupId) return tab.items;
  const group = folderLib.findGroup(tab.groups, groupId);
  return group ? group.items : null;
}

function currentGroup() {
  const tab = library.tabs.find((t) => t.id === playback.tabId);
  return tab && playback.groupId ? folderLib.findGroup(tab.groups, playback.groupId) : null;
}

// "Continuar de onde parei" (interruptor por álbum, desligado nos cultos):
// se o álbum tem resume ligado e há posição guardada deste item, retoma
// dali — a não ser que estivesse pertinho do fim, aí recomeça.
function resumeStartAt() {
  const group = currentGroup();
  if (!group || !group.resume || !playback.item) return 0;
  const saved = group.positions && group.positions[playback.item.id];
  if (!saved) return 0;
  const t = typeof saved === 'number' ? saved : Number(saved.t) || 0;
  const d = typeof saved === 'number' ? 0 : Number(saved.d) || 0;
  if (t < 10) return 0;
  if (d > 0 && (t > d - 30 || t > d * 0.95)) return 0;
  return Math.floor(t);
}

function applyStartAt() {
  playback.startAt = resumeStartAt();
  if (playback.startAt) playback.position = playback.startAt;
}

function projectIndex(tabId, groupId, index, itemSnapshot) {
  saveCurrentPosition();
  // "Tocar agora" encerra o item anterior de vez, fila dele incluída:
  // era a fila/contexto antigo que fazia o filme voltar sozinho quando
  // a música nova terminava (bug da v0.8.0).
  playbackLib.project(playback, { tabId, groupId: groupId || null, index, item: itemSnapshot }, listFor, { replace: true });
  applyStartAt();
  const out = setPlayback({});
  maybeFadeIn();
  return out;
}

// Guarda a posição atual se o álbum retoma de onde parou.
let positionSaveTimer = null;
function saveCurrentPosition(clear = false) {
  const group = currentGroup();
  if (!group || !group.resume || !playback.item) return;
  if (!group.positions) group.positions = {};
  if (clear || playback.position < 10) delete group.positions[playback.item.id];
  else group.positions[playback.item.id] = { t: Math.floor(playback.position), d: Math.floor(playback.duration || 0) };
  clearTimeout(positionSaveTimer);
  positionSaveTimer = setTimeout(saveLibrary, 600);
}

// Fila de reprodução: itens enfileirados tocam um depois do outro quando o
// atual termina (ou ao pular). A lógica (somar à fila, pular um só,
// ignorar aviso de fim atrasado/duplicado) fica em lib/playback.js.
function enqueue(refs) {
  playbackLib.enqueue(playback, refs, listFor);
  return setPlayback({});
}

function playNext() {
  saveCurrentPosition();
  const advanced = playbackLib.next(playback, listFor);
  if (!advanced) return projectScreen(); // sem próximo: boas-vindas, não tela preta
  applyStartAt();
  const out = setPlayback({});
  maybeFadeIn();
  return out;
}

// Tela de espera (boas-vindas ou outra criada pelo usuário), com imagem/
// vídeo de fundo servido pelo servidor local.
function projectScreen(screenId) {
  stopFade(true);
  const screens = (library && library.screens) || [];
  const screen = screens.find((s) => s.id === screenId) || screens[0] || defaultScreen();
  const mediaUrl = screen.media && screen.media.file
    ? (remoteInfo && !remoteInfo.error
      ? `http://127.0.0.1:${remoteInfo.port}/media/${encodeURIComponent(screen.media.file)}`
      : 'file://' + path.join(screensDir(), screen.media.file))
    : null;
  return setPlayback({
    mode: 'screen', bible: null, item: null, playing: false,
    screen: {
      id: screen.id, name: screen.name, title: screen.title, text: screen.text,
      media: screen.media ? { kind: screen.media.kind, url: mediaUrl } : null,
    },
  });
}

function projectionUrl() {
  return remoteInfo && !remoteInfo.error
    ? `http://127.0.0.1:${remoteInfo.port}/projection`
    : null;
}

function loadProjectionPage() {
  projectionFallback = false;
  const url = projectionUrl();
  if (url) projectionWin.loadURL(url);
  else projectionWin.loadFile(path.join(__dirname, 'projection.html'));
}

// Plano B: o player embutido não tocou, então a janela de projeção abre a
// página do vídeo no YouTube. Play/pause/±10s/volume continuam valendo
// (mexem no <video> da página); projetar outro item/boas-vindas/tela preta
// recarrega a página de projeção do programa.
function openWatchFallback(videoId) {
  if (!projectionWin || projectionWin.isDestroyed()) createProjection();
  projectionFallback = true;
  projectionWin.loadURL(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&autoplay=1`);
  // Volume definido vale também no plano B, desde o começo do vídeo.
  projectionWin.webContents.once('dom-ready', applyFallbackVolume);
  projectionWin.webContents.once('did-finish-load', applyFallbackVolume);
  for (const ms of [800, 2000]) {
    setTimeout(() => { if (projectionFallback) applyFallbackVolume(); }, ms);
  }
  return true;
}

function fallbackVideoJs(code) {
  if (!projectionWin || projectionWin.isDestroyed()) return;
  projectionWin.webContents.executeJavaScript(
    `(() => { const v = document.querySelector('video'); if (v) { ${code} } })()`, true,
  ).catch(() => {});
}

function serviceVideoJs(code) {
  if (!serviceWin || serviceWin.isDestroyed()) return;
  serviceWin.webContents.executeJavaScript(
    `document.querySelectorAll('video').forEach((v) => { ${code} })`, true,
  ).catch(() => {});
}

// Navegadores instalados neste PC (Chrome/Edge/Brave pelos caminhos
// padrão do Windows). Fora do Windows devolve vazio e o plano B cai
// para o navegador padrão do sistema.
function detectedBrowsers() {
  if (process.platform !== 'win32') return [];
  return browserLib.detectBrowsers(process.env, (exe) => fs.existsSync(exe));
}

function projectionDisplayBounds() {
  const displays = screen.getAllDisplays();
  const target = displays.find((d) => d.id !== screen.getPrimaryDisplay().id) || displays[0];
  return target ? target.bounds : null;
}

// Fecha o navegador externo que NÓS abrimos. Se ele já estava aberto
// antes (o processo novo só entregou a aba e saiu), não há o que
// fechar daqui — a UI avisa isso em vez de fingir controle.
function closeExternalBrowser() {
  if (externalBrowser && externalBrowser.proc && externalBrowser.controllable) {
    try { externalBrowser.proc.kill(); } catch { /* já fechou */ }
  }
  externalBrowser = null;
}

// Plano B recomendado (Prime Video/HBO Max): o serviço abre no
// navegador de verdade do PC, em tela cheia (kiosk) no monitor da
// projeção. O navegador tem o Widevine licenciado, então o vídeo toca;
// nenhum DRM é contornado aqui. O celular continua mandando no que dá:
// fechar o serviço e voltar para as boas-vindas. Pause/volume dentro
// do navegador NÃO dá para controlar daqui sem gambiarra de tecla de
// mídia (que mexeria em qualquer programa tocando) — a UI diz isso.
function openServiceInBrowser(service) {
  saveCurrentPosition();
  if (projectionFallback) fallbackVideoJs('v.pause();');
  playback.playing = false;
  playback.queue = []; // serviço toma a tela: o anterior encerra de vez
  closeService();
  // A projeção fica atrás com as boas-vindas: ao fechar o navegador,
  // é ela que aparece, não uma tela preta.
  if (!projectionWin || projectionWin.isDestroyed()) createProjection();
  else if (projectionFallback) loadProjectionPage();
  const choice = (library.settings && library.settings.streamingBrowser) || 'auto';
  const browser = browserLib.chooseBrowser(choice, detectedBrowsers());
  if (!browser) {
    // Sem Chrome/Edge/Brave detectado (ou escolha = padrão do sistema):
    // abre no navegador padrão; fechar pelo celular não é possível.
    shell.openExternal(service.url);
    externalBrowser = { proc: null, name: 'navegador padrão do sistema', controllable: false };
    return setPlayback({
      mode: 'service', item: null, bible: null, screen: null, playing: true, position: 0, duration: 0,
      service: {
        id: service.id || null, name: service.name, url: service.url,
        mode: 'browser', browser: externalBrowser.name, controllable: false,
        note: 'Aberto no navegador padrão do sistema. Para fechar, use a janela do navegador no PC (deste programa não dá). Pause e volume são no próprio navegador.',
      },
    });
  }
  const { spawn } = require('child_process');
  const args = browserLib.browserArgs(service.url, projectionDisplayBounds());
  const proc = spawn(browser.exe, args, { detached: false, stdio: 'ignore' });
  const openedAt = Date.now();
  externalBrowser = { proc, name: browser.name, controllable: true };
  proc.on('error', () => {
    if (externalBrowser && externalBrowser.proc === proc) externalBrowser = null;
    if (operatorWin && !operatorWin.isDestroyed()) {
      operatorWin.webContents.send('projection-status',
        `⚠️ Não consegui abrir o ${browser.name}. Confira em Configurações qual navegador usar.`);
    }
  });
  proc.on('exit', () => {
    const handedOff = Date.now() - openedAt < 3000;
    if (externalBrowser && externalBrowser.proc === proc) {
      if (handedOff) {
        // O navegador já estava aberto: ele só abriu uma aba na janela
        // existente (kiosk pode não ter valido) e não é nosso para fechar.
        externalBrowser = { proc: null, name: browser.name, controllable: false };
        if (playback.mode === 'service' && playback.service) {
          setPlayback({
            service: {
              ...playback.service, controllable: false,
              note: `O ${browser.name} já estava aberto, então o serviço abriu nele sem tela cheia garantida (aperte F11 no PC se precisar). Para fechar, use a janela do navegador. Pause e volume são no próprio navegador.`,
            },
          });
        }
        return;
      }
      externalBrowser = null;
      if (playback.mode === 'service') projectScreen(); // fechou o navegador: boas-vindas
    }
  });
  return setPlayback({
    mode: 'service', item: null, bible: null, screen: null, playing: true, position: 0, duration: 0,
    service: {
      id: service.id || null, name: service.name, url: service.url,
      mode: 'browser', browser: browser.name, controllable: true,
      note: `Aberto no ${browser.name} em tela cheia. Pelo celular dá para fechar o serviço; pause e volume são no próprio navegador (teclado/mouse do PC).`,
    },
  });
}

// Serviço de streaming (Netflix, Disney+, Globoplay...) aberto em tela
// cheia na TV/projeção, na sessão persistente própria: loga uma vez e
// fica salvo neste PC. Sem preload: o site não enxerga o programa.
// HONESTIDADE: Netflix/Disney+ usam proteção Widevine e o Electron não
// traz a licença completa — pode tocar em qualidade baixa ou recusar.
// Não há contorno de DRM aqui; o aviso aparece ao adicionar o serviço.
function openService(service, mode) {
  if (!service || !/^https:\/\//.test(service.url || '')) return playback;
  const openMode = mode === 'embedded' || mode === 'browser'
    ? mode : ((library.settings && library.settings.serviceOpenMode) || 'browser');
  if (openMode === 'browser') return openServiceInBrowser(service);
  // Abrir o serviço PAUSA o que estava tocando atrás (filme local, hino
  // ou plano B) — era o bug do Prime abrindo com o filme tocando junto.
  saveCurrentPosition();
  if (projectionFallback) fallbackVideoJs('v.pause();');
  playback.playing = false;
  playback.queue = []; // serviço toma a tela: o anterior encerra de vez
  closeExternalBrowser();
  if (!serviceWin || serviceWin.isDestroyed()) {
    const displays = screen.getAllDisplays();
    const target = displays.find((d) => d.id !== screen.getPrimaryDisplay().id) || displays[0];
    serviceWin = new BrowserWindow({
      x: target.bounds.x, y: target.bounds.y,
      width: target.bounds.width, height: target.bounds.height,
      title: 'Adorador — ' + service.name,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      webPreferences: { partition: SERVICE_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    serviceWin.setFullScreen(true);
    serviceWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { partition: SERVICE_PARTITION, sandbox: true } } };
      }
      return { action: 'deny' };
    });
    serviceWin.webContents.on('dom-ready', applyFallbackVolume);
    serviceWin.on('closed', () => {
      serviceWin = null;
      if (playback.mode === 'service') {
        setPlayback({ mode: 'welcome', service: null, playing: false });
      }
    });
  }
  serviceWin.loadURL(service.url);
  serviceWin.focus();
  for (const ms of [1200, 3000]) setTimeout(applyFallbackVolume, ms);
  return setPlayback({
    mode: 'service', item: null, bible: null, screen: null, playing: true, position: 0, duration: 0,
    service: {
      id: service.id || null, name: service.name, url: service.url,
      mode: 'embedded', controllable: true,
      note: 'Aberto dentro do programa. Prime Video/HBO Max podem recusar o vídeo aqui (proteção Widevine); nesse caso abra no navegador.',
    },
  });
}

function closeService() {
  closeExternalBrowser();
  if (serviceWin && !serviceWin.isDestroyed()) serviceWin.close();
  serviceWin = null;
}

// Fechar a projeção de verdade (pedido do celular): fecha a janela da
// TV e qualquer serviço aberto nela, e o estado volta para as
// boas-vindas — abrir de novo mostra a imagem escolhida, não o filme
// antigo. Não fecha o operador.
function closeProjection() {
  closeService();
  if (projectionWin && !projectionWin.isDestroyed()) projectionWin.close();
  projectionWin = null;
  projectionFallback = false;
  playback.projectionOpen = false;
  return projectScreen();
}

function openProjection() {
  createProjection();
  playback.projectionOpen = true;
  if (playback.mode === 'welcome') return projectScreen();
  return setPlayback({});
}

// YouTube dentro do programa: janela de navegação na mesma sessão do
// Premium (sem preload). A tela do operador recebe a página atual e o
// botão "Adicionar ao Adorador" manda o vídeo/playlist para a aba/álbum
// escolhido, sem copiar link.
function sendBrowseState() {
  if (!browseWin || browseWin.isDestroyed()) { browseState = null; }
  else {
    const url = browseWin.webContents.getURL();
    browseState = {
      url,
      title: browseWin.webContents.getTitle(),
      videoId: yt.videoIdFromUrl(url),
      playlistId: yt.playlistIdFromUrl(url),
    };
  }
  if (operatorWin && !operatorWin.isDestroyed()) {
    operatorWin.webContents.send('youtube-browse', browseState);
  }
  return browseState;
}

function openYoutubeBrowse() {
  if (browseWin && !browseWin.isDestroyed()) { browseWin.focus(); return sendBrowseState(); }
  browseWin = new BrowserWindow({
    width: 1180, height: 780, title: 'Adorador — YouTube',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { partition: YT_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  browseWin.loadURL('https://www.youtube.com/');
  browseWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(www\.)?(youtube\.com|google\.com|accounts\.google\.com)\//.test(url)) {
      browseWin.loadURL(url);
      return { action: 'deny' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-finish-load']) {
    browseWin.webContents.on(ev, () => setTimeout(sendBrowseState, 300));
  }
  browseWin.on('closed', () => { browseWin = null; sendBrowseState(); });
  return true;
}

// Espelho da tela do serviço no celular: foto periódica da janela.
// HONESTIDADE: vídeo protegido (Widevine) pode sair preto na foto em
// alguns serviços; a navegação/catálogo aparece e dá para tocar nela.
async function serviceScreen() {
  if (!serviceWin || serviceWin.isDestroyed()) return null;
  const image = await serviceWin.webContents.capturePage();
  const size = image.getSize();
  const resized = size.width > 960 ? image.resize({ width: 960 }) : image;
  return resized.toJPEG(62);
}

// Toque do celular na foto do serviço = clique de verdade na janela da
// TV, na mesma proporção. Arrastar = rolagem (roda do mouse).
function serviceTap(xRatio, yRatio) {
  if (!serviceWin || serviceWin.isDestroyed()) return;
  const [w, h] = serviceWin.getContentSize();
  const x = Math.round(Math.min(1, Math.max(0, Number(xRatio) || 0)) * w);
  const y = Math.round(Math.min(1, Math.max(0, Number(yRatio) || 0)) * h);
  serviceWin.focus();
  serviceWin.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  serviceWin.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  serviceWin.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
}

function serviceScroll(deltaY) {
  if (!serviceWin || serviceWin.isDestroyed()) return;
  const [w, h] = serviceWin.getContentSize();
  serviceWin.webContents.sendInputEvent({
    type: 'mouseWheel', x: Math.round(w / 2), y: Math.round(h / 2),
    deltaY: Math.round(Number(deltaY) || 0), canScroll: true,
  });
}

function handleCommand(cmd) {
  // Comandos do operador e do celular passam pelo mesmo caminho.
  const type = cmd && cmd.type;
  if (type === 'projection-status') {
    if (operatorWin && !operatorWin.isDestroyed()) {
      operatorWin.webContents.send('projection-status', cmd.message || '');
    }
    return playback;
  }
  // Serviço de streaming: abrir, fechar, voltar e teclas do "controle"
  // do celular (setas/Enter/Esc na janela do serviço, como uma TV).
  if (type === 'service-open') {
    const service = (library.services || []).find((sv) => sv.id === cmd.serviceId)
      || (cmd.url ? { name: cmd.name || 'Serviço', url: cmd.url } : null);
    if (cmd.mode === 'browser' || cmd.mode === 'embedded') {
      library.settings = { ...(library.settings || {}), serviceOpenMode: cmd.mode };
      saveLibrary();
    }
    return openService(service, cmd.mode);
  }
  // Fechar/abrir a projeção (botão no celular e no operador).
  if (type === 'projection-close') return closeProjection();
  if (type === 'projection-open') return openProjection();
  if (type === 'projection-toggle') {
    return (projectionWin && !projectionWin.isDestroyed()) ? closeProjection() : openProjection();
  }
  // Tema escolhido no PC ou no celular vale nos dois e fica salvo.
  if (type === 'theme') {
    library.theme = themesLib.normalizeTheme(cmd.theme);
    saveLibrary();
    send('library', library);
    return setPlayback({});
  }
  // Navegador do streaming escolhido em Configurações (PC ou celular).
  if (type === 'streaming-browser') {
    const choices = ['auto', 'chrome', 'edge', 'brave', 'system'];
    if (choices.includes(cmd.browser)) {
      library.settings = { ...(library.settings || {}), streamingBrowser: cmd.browser };
      saveLibrary();
      send('library', library);
    }
    return setPlayback({});
  }
  // "Continuar de onde parei" ligado/desligado de dentro do álbum
  // aberto, também pelo celular.
  if (type === 'album-resume') {
    const tab = library.tabs.find((t) => t.id === cmd.tabId);
    const group = tab ? folderLib.findGroup(tab.groups, cmd.groupId) : null;
    if (group) {
      group.resume = !!cmd.resume;
      saveLibrary();
      send('library', library);
    }
    return setPlayback({});
  }
  // Modo Culto x Pessoal e boas-vindas ao abrir: valem PC e celular,
  // ficam salvos e não apagam nada (só mudam o destaque inicial).
  if (type === 'use-mode') {
    library.settings = {
      ...(library.settings || {}),
      useMode: preflightLib.normalizeUseMode(cmd.mode),
    };
    saveLibrary();
    send('library', library);
    return setPlayback({});
  }
  if (type === 'welcome-pref') {
    library.settings = {
      ...(library.settings || {}),
      showWelcomeOnStart: cmd.show !== false,
    };
    saveLibrary();
    send('library', library);
    return setPlayback({});
  }
  // Tela de teste do pré-culto: imagem bem identificável na projeção,
  // sem depender de internet/YouTube. Quem confirma "vi/não vi" é o
  // operador na tela de boas-vindas.
  if (type === 'preflight-test-screen') {
    closeService();
    if (!projectionWin || projectionWin.isDestroyed()) createProjection();
    else if (projectionFallback) loadProjectionPage();
    playback.projectionOpen = true;
    return setPlayback({
      mode: 'test', item: null, bible: null, screen: null, playing: false,
    });
  }
  // Entrada suave ligada/desligada (fica salva, vale PC e celular) e
  // saída suave (diminui até zerar e pausa, sem cortar o hino).
  if (type === 'fade-in-toggle') {
    playback.fadeIn = cmd.enabled !== undefined ? !!cmd.enabled : !playback.fadeIn;
    library.settings = { ...(library.settings || {}), fadeIn: playback.fadeIn };
    saveLibrary();
    send('library', library);
    return setPlayback({});
  }
  if (type === 'fade-out') {
    // No navegador externo não dá para mandar no volume: não finge.
    if (externalBrowser) return playback;
    return fadeOutAndPause();
  }
  if (type === 'update-check') { checkForUpdates(true); return playback; }
  if (type === 'service-close') {
    closeService();
    return projectScreen();
  }
  if (type === 'service-back') {
    if (externalBrowser) {
      closeService();
      return projectScreen();
    }
    if (serviceWin && !serviceWin.isDestroyed() && serviceWin.webContents.canGoBack()) {
      serviceWin.webContents.goBack();
    } else {
      closeService();
      return projectScreen();
    }
    return playback;
  }
  if (type === 'service-key') {
    const keys = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', enter: 'Enter', escape: 'Escape', tab: 'Tab', space: 'Space' };
    const keyCode = keys[cmd.key];
    if (keyCode && serviceWin && !serviceWin.isDestroyed()) {
      serviceWin.focus();
      serviceWin.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      serviceWin.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    }
    return playback;
  }
  if (type === 'service-tap') { serviceTap(cmd.x, cmd.y); return playback; }
  if (type === 'service-scroll') { serviceScroll(cmd.deltaY); return playback; }
  // Posição/duração avisadas pela projeção (barra de progresso e
  // "continuar de onde parei"). Não redesenha o operador inteiro:
  // manda só o canal 'progress' para ele atualizar a barrinha.
  if (type === 'progress') {
    if (cmd.playSeq === playback.playSeq && playback.mode === 'item') {
      playback.position = Math.max(0, Number(cmd.position) || 0);
      if (Number(cmd.duration) > 0) playback.duration = Number(cmd.duration);
      if (operatorWin && !operatorWin.isDestroyed()) {
        operatorWin.webContents.send('progress', {
          position: playback.position, duration: playback.duration, playing: playback.playing,
        });
      }
      saveCurrentPosition();
    }
    return playback;
  }
  if (type === 'sort-mode') {
    const modes = ['auto', 'numeric', 'alpha', 'playlist', 'date'];
    if (modes.includes(cmd.mode)) {
      library.settings = { ...(library.settings || {}), sortMode: cmd.mode };
      saveLibrary();
      send('library', library);
    }
    return playback;
  }
  // Projetar outra coisa fecha o serviço que estava na TV.
  if (['project', 'next', 'prev', 'bible', 'screen', 'welcome', 'black'].includes(type)) {
    closeService();
  }
  // Clicou num hino (ou próximo/anterior) sem projeção aberta: abre sozinha.
  if (['project', 'next', 'prev', 'bible', 'screen', 'welcome'].includes(type)) {
    if (!projectionWin || projectionWin.isDestroyed()) createProjection();
    else if (projectionFallback) loadProjectionPage();
  }
  // Serviço no navegador externo: pause/±10s/volume de dentro do
  // navegador não dá para mandar daqui — não finge que mandou.
  if (externalBrowser && ['play', 'pause', 'toggle', 'seek', 'seek-to', 'volume', 'mute', 'fade-out'].includes(type)) {
    return playback;
  }
  // Play/pause/±10s também mexem no vídeo do serviço aberto.
  if (serviceWin && !serviceWin.isDestroyed()) {
    if (type === 'play' || (type === 'toggle' && !playback.playing)) serviceVideoJs('v.play();');
    else if (type === 'pause' || (type === 'toggle' && playback.playing)) serviceVideoJs('v.pause();');
    else if (type === 'seek') serviceVideoJs(`v.currentTime = Math.max(0, v.currentTime + ${Number(cmd.seconds) || 0});`);
    else if (type === 'seek-to') serviceVideoJs(`v.currentTime = ${Math.max(0, Number(cmd.seconds) || 0)};`);
  }
  if (projectionFallback) {
    if (['black', 'welcome', 'screen'].includes(type)) loadProjectionPage();
    else if (type === 'play' || (type === 'toggle' && !playback.playing)) fallbackVideoJs('v.play();');
    else if (type === 'pause' || (type === 'toggle' && playback.playing)) fallbackVideoJs('v.pause();');
    else if (type === 'seek') fallbackVideoJs(`v.currentTime = Math.max(0, v.currentTime + ${Number(cmd.seconds) || 0});`);
    else if (type === 'seek-to') fallbackVideoJs(`v.currentTime = ${Math.max(0, Number(cmd.seconds) || 0)};`);
    // volume/mute tratados abaixo (valem para embed e plano B)
  }
  switch (type) {
    case 'project': return projectIndex(cmd.tabId, cmd.groupId || null, cmd.index);
    case 'queue-add': return enqueue(cmd.items || [cmd]);
    case 'queue-remove': playbackLib.removeFromQueue(playback, cmd.queueIndex, listFor); return setPlayback({});
    case 'queue-move': playbackLib.moveInQueue(playback, Number(cmd.from), Number(cmd.to), listFor); return setPlayback({});
    case 'queue-clear': playbackLib.clearQueue(playback, listFor); return setPlayback({});
    case 'bible': stopFade(true); return setPlayback({ mode: 'bible', bible: cmd.bible || null, item: null, screen: null, playing: false });
    case 'next': return playNext();
    // Fim do vídeo avisado pela projeção: só avança se for do item que
    // está no ar (playSeq) e uma única vez — aviso repetido/atrasado
    // era o que consumia a fila inteira em cascata.
    case 'ended': {
      const endedGroup = currentGroup();
      const endedItem = playback.item;
      const advanced = playbackLib.ended(playback, cmd.playSeq, listFor);
      if (advanced) {
        // Terminou de verdade: a posição guardada deste item não vale
        // mais (da próxima vez ele começa do início).
        if (endedGroup && endedGroup.resume && endedGroup.positions && endedItem) {
          delete endedGroup.positions[endedItem.id];
          clearTimeout(positionSaveTimer);
          positionSaveTimer = setTimeout(saveLibrary, 600);
        }
        if (playback.mode === 'welcome') return projectScreen();
        applyStartAt();
        const out = setPlayback({});
        maybeFadeIn();
        return out;
      }
      return setPlayback({});
    }
    case 'prev': return projectIndex(playback.tabId, playback.groupId, Math.max(0, playback.index - 1));
    case 'play': {
      const out = setPlayback({ playing: true });
      maybeFadeIn();
      return out;
    }
    case 'pause': stopFade(true); saveCurrentPosition(); return setPlayback({ playing: false });
    case 'toggle': {
      if (playback.playing) { stopFade(true); saveCurrentPosition(); return setPlayback({ playing: false }); }
      const out = setPlayback({ playing: true });
      maybeFadeIn();
      return out;
    }
    case 'seek': send('seek', cmd.seconds || 0); return playback;
    case 'seek-to': {
      const target = Math.max(0, Number(cmd.seconds) || 0);
      playback.position = target;
      send('seek-to', target);
      saveCurrentPosition();
      return playback;
    }
    case 'volume': return setVolume(cmd.value);
    case 'mute': return toggleMute();
    case 'black': stopFade(true); return setPlayback({ mode: 'black', bible: null, screen: null, playing: false });
    case 'welcome': return projectScreen(cmd.screenId);
    case 'screen': return projectScreen(cmd.screenId);
    default: return playback;
  }
}

function createOperator() {
  operatorWin = new BrowserWindow({
    width: 1180, height: 760, minWidth: 860, minHeight: 560,
    title: 'Adorador — Operador',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  operatorWin.loadFile(path.join(__dirname, 'operator.html'));
  operatorWin.on('closed', () => { operatorWin = null; if (projectionWin) projectionWin.close(); });
}

function createProjection() {
  if (projectionWin && !projectionWin.isDestroyed()) { projectionWin.focus(); return projectionWin; }
  const displays = screen.getAllDisplays();
  const target = displays.find((d) => d.id !== screen.getPrimaryDisplay().id) || displays[0];
  projectionWin = new BrowserWindow({
    x: target.bounds.x, y: target.bounds.y,
    width: target.bounds.width, height: target.bounds.height,
    title: 'Adorador — Projeção',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), partition: YT_PARTITION, contextIsolation: true, nodeIntegration: false },
  });
  // Servida pelo servidor local (http://127.0.0.1): embed do YouTube não
  // funciona a partir de file://. O preload continua valendo nessa página.
  loadProjectionPage();
  projectionWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  projectionWin.setFullScreen(true);
  // ESC fecha a projeção (atalho rápido do Lucas), mesmo com o foco
  // nela — sem isso o ESC só sairia do fullscreen e a tela ficava.
  projectionWin.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      closeProjection();
    }
  });
  playback.projectionOpen = true;
  projectionWin.on('closed', () => {
    projectionWin = null;
    projectionFallback = false;
    playback.projectionOpen = false;
    send('playback', playback);
  });
  return projectionWin;
}

/** Valida/limpa uma configuração importada; devolve null se não servir. */
function sanitizeConfig(data) {
  if (!data || !Array.isArray(data.tabs) || !data.tabs.length) return null;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const cleanItems = (raw) => {
    const items = [];
    for (const i of (Array.isArray(raw) ? raw : []).slice(0, 5000)) {
      if (!i || typeof i.title !== 'string') continue;
      if (i.type === 'text') {
        items.push({ id: uid(), type: 'text', title: i.title.slice(0, 200), text: String(i.text || '').slice(0, 2000) });
      } else if (typeof i.videoId === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(i.videoId)) {
        items.push({
          id: uid(), type: 'video', videoId: i.videoId, title: i.title.slice(0, 300),
          duration: String(i.duration || '').slice(0, 20),
          thumbnail: typeof i.thumbnail === 'string' && i.thumbnail.startsWith('https://')
            ? i.thumbnail : `https://i.ytimg.com/vi/${i.videoId}/mqdefault.jpg`,
        });
      }
    }
    return items;
  };
  const cleanGroups = (raw, depth) => {
    const groups = [];
    if (depth > 5) return groups;
    for (const g of (Array.isArray(raw) ? raw : []).slice(0, 200)) {
      if (!g || typeof g.name !== 'string') continue;
      // Álbum de pasta do PC não viaja (caminho local); nem posições.
      if (g.kind === 'folder' || g.folderPath) continue;
      const items = cleanItems(g.items);
      groups.push({
        id: uid(), name: g.name.slice(0, 80) || 'Álbum',
        sourceUrl: typeof g.sourceUrl === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(g.sourceUrl)
          ? g.sourceUrl.slice(0, 500) : '',
        cover: typeof g.cover === 'string' && g.cover.startsWith('https://')
          ? g.cover : ((items.find((i) => i.thumbnail) || {}).thumbnail || ''),
        resume: !!g.resume,
        positions: {},
        items,
        groups: cleanGroups(g.groups, depth + 1),
      });
    }
    return groups;
  };
  const tabs = [];
  for (const t of data.tabs.slice(0, 50)) {
    if (!t || typeof t.name !== 'string') continue;
    const groups = cleanGroups(t.groups, 0);
    const tab = { id: uid(), name: t.name.slice(0, 60) || 'Aba', items: cleanItems(t.items), groups };
    if (t.kind === 'bible') tab.kind = 'bible';
    tabs.push(tab);
  }
  if (!tabs.length) return null;
  // Telas de espera: título/texto vão no arquivo; imagem/vídeo de fundo
  // são arquivos locais e não viajam na configuração exportada.
  const screens = [];
  for (const s of (Array.isArray(data.screens) ? data.screens : []).slice(0, 30)) {
    if (!s || typeof s.name !== 'string') continue;
    screens.push({
      id: uid(), name: s.name.slice(0, 60) || 'Tela',
      title: String(s.title || '').slice(0, 200),
      text: String(s.text || '').slice(0, 1000),
      media: null,
    });
  }
  return ensureServices(ensureScreens(ensureBibleTab({
    theme: themesLib.normalizeTheme(data.theme),
    settings: {
      adblock: !(data.settings && data.settings.adblock === false),
      volume: Math.min(100, Math.max(0, Number(data.settings && data.settings.volume) || 100)),
      muted: !!(data.settings && data.settings.muted),
      sortMode: ['auto', 'numeric', 'alpha', 'playlist', 'date'].includes(data.settings && data.settings.sortMode)
        ? data.settings.sortMode : 'auto',
      streamingBrowser: ['auto', 'chrome', 'edge', 'brave', 'system'].includes(data.settings && data.settings.streamingBrowser)
        ? data.settings.streamingBrowser : 'auto',
      serviceOpenMode: data.settings && data.settings.serviceOpenMode === 'embedded' ? 'embedded' : 'browser',
      ...preflightLib.normalizeUseSettings(data.settings),
    },
    tabs,
    screens,
    services: (Array.isArray(data.services) ? data.services : [])
      .filter((sv) => sv && typeof sv.name === 'string' && /^https:\/\//.test(sv.url || ''))
      .slice(0, 30)
      .map((sv) => ({ id: uid(), name: sv.name.slice(0, 60), url: String(sv.url).slice(0, 500) })),
  })));
}

// ---- Atualização automática (GitHub Releases) ----
// Ao abrir (e no botão "Verificar atualizações"), confere a release mais
// nova; se houver, avisa no operador, baixa o instalador com progresso e
// roda o instalador por cima. Abas/dados ficam na pasta do usuário.
let updateState = { state: 'idle', current: app.getVersion(), version: '', percent: 0, message: '', file: '', path: '' };
let updateRelease = null;
let updateFile = '';

function sendUpdate() {
  if (operatorWin && !operatorWin.isDestroyed()) {
    operatorWin.webContents.send('update-status', updateState);
  }
  return updateState;
}
function setUpdate(patch) { updateState = { ...updateState, ...patch }; return sendUpdate(); }

async function checkForUpdates(manual) {
  // Já baixada/instalando: conferir de novo não pode apagar esse estado
  // (o botão Instalar sumia e o caminho do instalador se perdia).
  if (['downloading', 'downloaded', 'installing'].includes(updateState.state)) {
    return updateState;
  }
  setUpdate({ state: 'checking', percent: 0, message: 'Procurando atualização…' });
  try {
    const res = await fetch(updaterLib.LATEST_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Adorador/' + app.getVersion() },
    });
    if (res.status === 404) {
      return setUpdate({ state: 'none', message: 'Ainda não há versão lançada para atualizar.' });
    }
    if (!res.ok) throw new Error('GitHub respondeu ' + res.status);
    const rel = updaterLib.newerRelease(app.getVersion(), await res.json());
    if (!rel) {
      updateRelease = null;
      return setUpdate({ state: 'none', version: '', message: `Você já está na versão mais nova (v${app.getVersion()}).` });
    }
    updateRelease = rel;
    return setUpdate({
      state: 'available', version: rel.version,
      message: `Tem versão nova: v${rel.version} (você está na v${app.getVersion()}).`,
    });
  } catch (e) {
    return setUpdate({
      state: 'error',
      message: manual
        ? 'Não consegui conferir agora (sem internet?). Tente de novo depois.'
        : '',
    });
  }
}

const updateDir = () => updaterLib.installerDir(app.getPath('documents'), path.join);

async function downloadUpdate() {
  if (!updateRelease || updateState.state === 'downloading') return updateState;
  // Pasta fácil (Documentos\Adorador): se o Windows barrar a abertura
  // automática, a pessoa acha o instalador sem caçar pasta escondida.
  const dir = updateDir();
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, updateRelease.assetName.replace(/[\\/:*?"<>|]/g, '_'));
  setUpdate({ state: 'downloading', percent: 0, message: `Baixando a v${updateRelease.version}…` });
  try {
    const res = await fetch(updateRelease.assetUrl, {
      headers: { 'User-Agent': 'Adorador/' + app.getVersion() },
    });
    if (!res.ok || !res.body) throw new Error('download respondeu ' + res.status);
    const total = Number(res.headers.get('content-length')) || updateRelease.assetSize || 0;
    let received = 0;
    const out = fs.createWriteStream(dest);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (!out.write(Buffer.from(value))) {
        await new Promise((r) => out.once('drain', r));
      }
      if (total) setUpdate({ percent: Math.min(99, Math.floor((received / total) * 100)) });
    }
    await new Promise((r) => out.end(r));
    if (total && received < total) throw new Error('download incompleto');
    updateFile = dest;
    return setUpdate({
      state: 'downloaded', percent: 100, file: dest, path: dest,
      message: `v${updateRelease.version} baixada em Documentos\Adorador. Toque em "Instalar e reiniciar" — suas abas ficam salvas.`,
    });
  } catch (e) {
    try { fs.unlinkSync(dest); } catch (_) { /* arquivo parcial */ }
    updateFile = '';
    return setUpdate({
      state: 'error', file: '', path: '',
      message: 'O download falhou. Confira a internet e tente de novo.',
    });
  }
}

async function installUpdate() {
  if (!updateFile || !fs.existsSync(updateFile)) {
    return setUpdate({
      state: 'error', file: updateFile || '', path: updateFile || '',
      message: 'Instalador não encontrado. Baixe a atualização de novo.',
    });
  }
  // Roda o instalador por cima e fecha o programa para ele poder trocar
  // os arquivos — mas SÓ fecha se o instalador realmente abriu. Na
  // v0.10.0 o spawn falhou com EACCES (instalador em AppData) e o erro
  // cru foi para a tela; agora: spawn com tratamento de erro, plano B
  // shell.openPath e, se os dois falharem, mensagem amigável com o
  // caminho manual do instalador (lib/updater.js launchInstaller).
  setUpdate({
    state: 'installing', file: updateFile, path: updateFile,
    message: 'Abrindo o instalador da atualização…',
  });
  const { spawn } = require('child_process');
  const result = await updaterLib.launchInstaller({
    file: updateFile,
    spawnFn: (file) => spawn(file, [], { detached: true, stdio: 'ignore' }),
    openPathFn: (file) => shell.openPath(file),
    // Não abriu: abre a pasta Documentos\Adorador com o instalador
    // selecionado, para clicar duas vezes nele.
    openFolderFn: async (file) => {
      shell.showItemInFolder(file);
      await shell.openPath(path.dirname(file));
    },
    // Fecha só em sucesso (launchInstaller garante), com um respiro
    // para o instalador assumir a tela.
    quitFn: () => setTimeout(() => app.quit(), 600),
  });
  if (!result.ok) {
    // Volta para "baixada": o botão Instalar continua disponível e o
    // caminho manual fica na tela. Nada de erro cru.
    return setUpdate({
      state: 'downloaded', percent: 100,
      file: updateFile, path: updateFile, message: result.message,
    });
  }
  return setUpdate({ state: 'installing', message: result.message });
}

// ---- Teste pré-culto (tela de boas-vindas) ----
// Fatos coletados aqui; quem julga passa/falha/pendente é
// lib/preflight.js (lógica pura, testada no smoke).
function displaysInfo() {
  const primaryId = screen.getPrimaryDisplay().id;
  const all = screen.getAllDisplays();
  return {
    count: all.length,
    secondary: all.some((d) => d.id !== primaryId),
    projectionOpen: !!(projectionWin && !projectionWin.isDestroyed()),
    list: all.map((d) => ({
      primary: d.id === primaryId,
      width: d.bounds.width, height: d.bounds.height,
    })),
  };
}

function preflightSnapshot(internet) {
  return {
    displays: displaysInfo(),
    phone: {
      lastSeenAt: lastPhoneAccess ? lastPhoneAccess.at : 0,
      ip: lastPhoneAccess ? lastPhoneAccess.ip : '',
      remoteError: remoteInfo && remoteInfo.error ? String(remoteInfo.error) : '',
      remoteUrl: remoteInfo && !remoteInfo.error ? remoteInfo.url : '',
    },
    internet: internet || { checked: false, ok: false },
    update: updateState,
    useMode: preflightLib.normalizeUseMode(library && library.settings && library.settings.useMode),
    showWelcomeOnStart: preflightLib.shouldShowWelcome(library && library.settings),
    now: Date.now(),
  };
}

// Internet/YouTube: pedido leve com prazo curto, sem travar a tela.
async function checkInternet() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://www.youtube.com/generate_204', {
      signal: controller.signal,
      headers: { 'User-Agent': 'Adorador/' + app.getVersion() },
    });
    return { checked: true, ok: res.status === 204 || res.ok };
  } catch {
    return { checked: true, ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function runPreflight() {
  const internet = await checkInternet();
  // Atualização: confere de novo, mas sem atropelar download pronto
  // (baixada/instalando continua valendo) nem download em andamento.
  if (['idle', 'none', 'error'].includes(updateState.state)) {
    await checkForUpdates(true);
  }
  return preflightSnapshot(internet);
}

app.whenReady().then(async () => {
  // Backup automático da biblioteca ao abrir (cópia datada em
  // userData/backups, últimas 10; não apaga nada do usuário).
  try {
    backupLib.backupLibrary(dataFile(), path.join(app.getPath('userData'), 'backups'), { keep: 10 });
  } catch (e) {
    console.error('Backup automático da biblioteca falhou:', e && e.message);
  }
  // Limpeza pós-atualização: apaga instalador de versão já instalada
  // (Documentos\Adorador e a pasta antiga escondida). Instalador de
  // versão mais nova fica — pode ser atualização ainda não instalada.
  try {
    updaterLib.cleanupInstallers(updateDir(), app.getVersion());
    updaterLib.cleanupInstallers(
      path.join(app.getPath('userData'), 'atualizacoes'), app.getVersion());
  } catch (e) {
    console.error('Limpeza de instaladores antigos falhou:', e && e.message);
  }
  library = loadLibrary();
  if (library.settings && typeof library.settings.volume === 'number') {
    playback.volume = Math.min(100, Math.max(0, library.settings.volume));
    playback.muted = !!library.settings.muted;
    playback.fadeIn = !!library.settings.fadeIn;
    if (playback.volume > 0) volumeBeforeMute = playback.volume;
  }
  createOperator();
  setupAdblock(); // em segundo plano; não trava a abertura do programa

  try {
    remoteInfo = await startRemoteServer({
      mediaDir: screensDir(),
      filesDir: filesDir(),
      folderRoots,
      serviceScreen,
      onRemoteAccess: (info) => { lastPhoneAccess = info; },
      getState: () => {
        refreshFolderGroups(); // pasta-fonte reflete no celular (throttle 15s)
        const slim = (items) => items.map((i) => ({ title: i.title, type: i.type, kind: i.kind || '', thumbnail: i.thumbnail || '' }));
        const slimGroups = (groups) => (groups || []).map((g) => ({
          id: g.id, name: g.name, kind: g.kind || '', resume: !!g.resume,
          cover: g.cover || (g.items.find((i) => i.thumbnail) || {}).thumbnail || '',
          items: slim(g.items),
          groups: slimGroups(g.groups),
        }));
        const tab = currentTab();
        return {
          playback,
          theme: themesLib.normalizeTheme(library.theme),
          themes: themesLib.THEMES,
          projectionOpen: !!(projectionWin && !projectionWin.isDestroyed()),
          browsers: detectedBrowsers().map((b) => ({ id: b.id, name: b.name })),
          streamingBrowser: (library.settings && library.settings.streamingBrowser) || 'auto',
          serviceOpenMode: (library.settings && library.settings.serviceOpenMode) || 'browser',
          update: updateState,
          useMode: preflightLib.normalizeUseMode(library.settings && library.settings.useMode),
          showWelcomeOnStart: preflightLib.shouldShowWelcome(library.settings),
          phoneLastSeenAt: lastPhoneAccess ? lastPhoneAccess.at : 0,
          sortMode: (library.settings && library.settings.sortMode) || 'auto',
          screens: (library.screens || []).map((s) => ({ id: s.id, name: s.name })),
          services: (library.services || []).map((sv) => ({ id: sv.id, name: sv.name })),
          // Compatível com controle antigo + navegação completa (abas/álbuns).
          // A aba Bíblia é do operador; no celular ficam as abas de música.
          tab: tab && tab.kind !== 'bible' ? { id: tab.id, name: tab.name, items: slim(tab.items) } : null,
          tabs: library.tabs.filter((t) => t.kind !== 'bible').map((t) => ({
            id: t.id, name: t.name, items: slim(t.items),
            groups: slimGroups(t.groups),
          })),
        };
      },
      onCommand: (cmd) => handleCommand(cmd),
    });
  } catch (e) {
    remoteInfo = { error: String(e && e.message || e) };
  }

  ipcMain.handle('library:get', () => library);
  ipcMain.handle('library:save', (_e, next) => {
    // O operador pode ter uma cópia antiga do volume: quem manda é o
    // estado atual (operador/celular podem ter mudado depois).
    const volume = playback.volume;
    const muted = playback.muted;
    const fadeIn = playback.fadeIn;
    // A cópia do operador pode estar atrasada nas posições guardadas e
    // na leitura das pastas-fonte (quem atualiza é o processo principal):
    // preserva as daqui para não apagar "continuar de onde parei".
    const mainGroups = new Map();
    const collectMain = (groups) => {
      for (const g of groups || []) { mainGroups.set(g.id, g); collectMain(g.groups); }
    };
    for (const t of (library && library.tabs) || []) collectMain(t.groups);
    const applyMain = (groups) => {
      for (const g of groups || []) {
        const main = mainGroups.get(g.id);
        if (main) {
          if (main.positions && Object.keys(main.positions).length) {
            g.positions = { ...(g.positions || {}), ...main.positions };
          }
          if (g.kind === 'folder' && main.kind === 'folder') {
            g.items = main.items;
            g.groups = main.groups;
          }
        }
        applyMain(g.groups);
      }
    };
    for (const t of (next && next.tabs) || []) applyMain(t.groups);
    const theme = themesLib.normalizeTheme(library && library.theme);
    const streamingBrowser = library && library.settings && library.settings.streamingBrowser;
    const serviceOpenMode = library && library.settings && library.settings.serviceOpenMode;
    const useSettings = preflightLib.normalizeUseSettings(library && library.settings);
    library = ensureServices(ensureScreens(ensureBibleTab(next)));
    library.theme = theme;
    library.settings = {
      ...(library.settings || {}), volume, muted, fadeIn,
      ...(streamingBrowser ? { streamingBrowser } : {}),
      ...(serviceOpenMode ? { serviceOpenMode } : {}),
      ...useSettings,
    };
    saveLibrary(); send('library', library);
    if (adblockEnabled() && !adblocker) setupAdblock(); else applyAdblock();
    sendYoutubeStatus();
    return library;
  });
  ipcMain.handle('youtube:status', () => youtubeStatus());
  ipcMain.handle('youtube:login', () => { openYoutubeLogin(); return true; });
  ipcMain.handle('youtube:logout', async () => {
    await ytSession().clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage'] });
    sendYoutubeStatus();
    return youtubeStatus();
  });
  ipcMain.handle('playback:get', () => playback);
  ipcMain.handle('command', (_e, cmd) => handleCommand(cmd));
  ipcMain.handle('projection:open', () => { openProjection(); return true; });
  ipcMain.handle('browsers:list', () => detectedBrowsers().map((b) => ({ id: b.id, name: b.name })));
  ipcMain.handle('remote:info', async () => {
    if (!remoteInfo || remoteInfo.error) return remoteInfo;
    const qr = await QRCode.toDataURL(remoteInfo.url, { width: 320, margin: 1 });
    return { url: remoteInfo.url, ip: remoteInfo.ip, port: remoteInfo.port, qr };
  });
  ipcMain.handle('youtube:playlist', async (_e, url) => {
    const result = await yt.fetchPlaylist(url, (count) => send('import-progress', count));
    return result;
  });
  ipcMain.handle('youtube:video', async (_e, url) => {
    const videoId = yt.videoIdFromUrl(url);
    if (!videoId) throw new Error('Link de vídeo não reconhecido.');
    return { videoId, title: await yt.fetchVideoTitle(videoId), thumbnail: yt.thumb(videoId) };
  });
  ipcMain.handle('projection:fallback', (_e, videoId) => openWatchFallback(videoId));
  // Bíblia: só traduções de domínio público (ver src/lib/bible.js). O texto
  // de cada livro baixa na primeira vez e fica em cache no PC.
  ipcMain.handle('bible:book', async (_e, translation, code) => {
    if (!bible.TRANSLATIONS.some((t) => t.code === translation) || !bible.bookByCode(code)) {
      throw new Error('Tradução ou livro inválido.');
    }
    const file = path.join(app.getPath('userData'), 'biblia', translation, code + '.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* baixa abaixo */ }
    const url = 'https://raw.githubusercontent.com/Projeto-Euaggelion/biblia.data/main/data/canonical/'
      + translation + '/' + code + '.json';
    const res = await fetch(url);
    if (!res.ok) throw new Error('Não consegui baixar este livro agora (confira a internet). Depois de baixado uma vez, ele fica guardado no PC.');
    const data = await res.json();
    if (!data || !Array.isArray(data.chapters)) throw new Error('Texto do livro veio inválido.');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    return data;
  });
  // Exportar/importar a configuração (abas + itens + ajustes) para outra
  // igreja usar igual. Não vai login/cookie nenhum no arquivo.
  ipcMain.handle('config:export', async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(operatorWin, {
      title: 'Exportar minhas abas do Adorador',
      defaultPath: 'adorador-config.json',
      filters: [{ name: 'Configuração do Adorador', extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    // Arquivo local do PC não viaja na configuração (é arquivo deste
    // computador); conta quantos ficaram de fora para avisar quem exporta.
    let localFiles = 0;
    let folderAlbums = 0;
    const stripLocal = (items) => (items || []).filter((i) => {
      if (i && i.type === 'file') { localFiles++; return false; }
      return true;
    });
    // Álbum de pasta do PC também não viaja: é uma pasta deste computador.
    const stripGroups = (groups) => (groups || [])
      .filter((g) => {
        if (g.kind === 'folder' || g.folderPath) { folderAlbums++; return false; }
        return true;
      })
      .map((g) => ({ ...g, positions: {}, items: stripLocal(g.items), groups: stripGroups(g.groups) }));
    const tabs = library.tabs.map((t) => ({
      ...t,
      items: stripLocal(t.items),
      groups: stripGroups(t.groups),
    }));
    const data = {
      app: 'adorador', kind: 'config', version: 3,
      exportedAt: new Date().toISOString(),
      theme: library.theme, settings: library.settings || {},
      tabs,
      services: library.services || [],
      // Telas vão com título/texto; imagem/vídeo de fundo são arquivos
      // deste PC e não viajam no arquivo de configuração.
      screens: (library.screens || []).map((s) => ({ ...s, media: null })),
    };
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return { filePath, localFiles, folderAlbums };
  });
  ipcMain.handle('config:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(operatorWin, {
      title: 'Importar configuração do Adorador',
      properties: ['openFile'],
      filters: [{ name: 'Configuração do Adorador', extensions: ['json'] }],
    });
    if (canceled || !filePaths.length) return null;
    const data = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    const clean = sanitizeConfig(data);
    if (!clean) throw new Error('Este arquivo não é uma configuração válida do Adorador.');
    return clean; // quem confirma e aplica é a tela do operador
  });
  // Imagem/vídeo de fundo de uma tela de espera: o arquivo escolhido é
  // COPIADO para a pasta do programa, para continuar valendo mesmo se o
  // original sair do pen drive / for apagado.
  ipcMain.handle('screen:pick-media', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(operatorWin, {
      title: 'Escolher imagem ou vídeo de fundo da tela',
      properties: ['openFile'],
      filters: [
        { name: 'Imagem ou vídeo', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'mp4', 'webm', 'mov', 'm4v'] },
      ],
    });
    if (canceled || !filePaths.length) return null;
    const ext = path.extname(filePaths[0]).toLowerCase();
    const kind = ['.mp4', '.webm', '.mov', '.m4v'].includes(ext) ? 'video' : 'image';
    const file = uid() + ext;
    fs.mkdirSync(screensDir(), { recursive: true });
    fs.copyFileSync(filePaths[0], path.join(screensDir(), file));
    return { kind, file };
  });
  ipcMain.handle('youtube:browse', () => openYoutubeBrowse());
  // Arquivo local do PC (música/filme) como item: escolhido no diálogo
  // (vários de uma vez) e COPIADO para a pasta do programa, para tocar
  // na projeção e pelo celular mesmo se o original sair do lugar.
  ipcMain.handle('file:pick-items', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(operatorWin, {
      title: 'Adicionar música ou filme deste computador',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Música ou filme', extensions: ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'flac', 'aac', 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'] },
      ],
    });
    if (canceled || !filePaths.length) return [];
    fs.mkdirSync(filesDir(), { recursive: true });
    const audioExts = ['.mp3', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.flac', '.aac'];
    return filePaths.map((filePath) => {
      const ext = path.extname(filePath).toLowerCase();
      const file = uid() + ext;
      fs.copyFileSync(filePath, path.join(filesDir(), file));
      return {
        id: uid(), type: 'file', kind: audioExts.includes(ext) ? 'audio' : 'video',
        file, title: path.basename(filePath, path.extname(filePath)), duration: '',
      };
    });
  });
  // Pasta do PC como fonte: vira álbum (subpastas = sub-álbuns) sem
  // copiar arquivo nenhum. Atualizar relê a pasta e reflete o disco.
  ipcMain.handle('folder:pick', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(operatorWin, {
      title: 'Escolher a pasta de músicas/filmes deste computador',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths.length) return null;
    return folderLib.scanFolder(filePaths[0]);
  });
  ipcMain.handle('folder:rescan', (_e, group) => {
    if (!group || !group.folderPath) return null;
    return folderLib.refreshFolderGroup(group, folderLib.scanFolder(group.folderPath));
  });
  ipcMain.handle('open-external', (_e, url) => shell.openExternal(url));
  ipcMain.handle('update:status', () => updateState);
  ipcMain.handle('update:check', () => checkForUpdates(true));
  ipcMain.handle('update:download', () => downloadUpdate());
  ipcMain.handle('update:install', () => installUpdate());
  ipcMain.handle('update:open-folder', async () => {
    if (updateFile && fs.existsSync(updateFile)) shell.showItemInFolder(updateFile);
    else {
      try { fs.mkdirSync(updateDir(), { recursive: true }); } catch { /* só abrir */ }
      await shell.openPath(updateDir());
    }
    return updateFile || updateDir();
  });
  ipcMain.handle('preflight:status', () => preflightSnapshot());
  ipcMain.handle('preflight:run', () => runPreflight());
  // Conferência automática ao abrir (só no programa instalado; sem
  // internet, fica quieto e o botão manual continua disponível).
  if (app.isPackaged) setTimeout(() => checkForUpdates(false), 5000);

  app.on('activate', () => { if (!operatorWin) createOperator(); });
});

app.on('window-all-closed', () => app.quit());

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
const { startRemoteServer } = require('./lib/remote-server');

// A projeção toca sem clique naquela janela: sem isto o Chromium bloqueia
// o autoplay com som e o vídeo fica parado/preto.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let operatorWin = null;
let projectionWin = null;
let loginWin = null;
let projectionFallback = false; // projeção mostrando a página do vídeo (plano B)
let remoteInfo = null;

// Sessão persistente própria do YouTube: a janela de projeção e a janela de
// login usam a MESMA sessão, então entrar numa conta com Premium na janela de
// login vale para os vídeos projetados (cookies salvos neste PC).
const YT_PARTITION = 'persist:adorador-youtube';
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
let volumeBeforeMute = 100; // para o botão de mudo restaurar o volume anterior
let volumeSaveTimer = null;
let library = null; // { tabs: [...], theme: 'dark'|'light' }

const dataFile = () => path.join(app.getPath('userData'), 'adorador.json');
// Imagens/vídeos das telas de espera, copiados para a pasta do programa.
const screensDir = () => path.join(app.getPath('userData'), 'telas');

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
    theme: 'dark',
    settings: { adblock: true, volume: 100, muted: false, sortMode: 'auto' },
    // Abas padrão (pedido do Lucas): Bíblia primeiro, depois os cultos.
    tabs: [
      { id: uid(), name: 'Bíblia', kind: 'bible', items: [], groups: [] },
      tab('Hinário'), tab('Sábado'), tab('Domingo'), tab('Quarta'), tab('Louvor Jovem'),
    ],
    screens: [defaultScreen()],
  };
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
      for (const t of raw.tabs) {
        if (!Array.isArray(t.items)) t.items = [];
        if (!Array.isArray(t.groups)) t.groups = []; // biblioteca antiga, sem álbuns
      }
      return ensureScreens(ensureBibleTab(raw));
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

function applyFallbackVolume() {
  const v = Math.min(1, Math.max(0, playback.volume / 100));
  fallbackVideoJs(`v.volume = ${v}; v.muted = ${playback.muted ? 'true' : 'false'};`);
}

function setVolume(value) {
  const volume = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
  if (volume > 0) volumeBeforeMute = volume;
  setPlayback({ volume, muted: false });
  send('volume', { value: volume, muted: false });
  if (projectionFallback) applyFallbackVolume();
  persistVolume();
  return playback;
}

function toggleMute() {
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

function setPlayback(patch) {
  playback = { ...playback, ...patch };
  send('playback', playback);
  return playback;
}

function currentTab() {
  return (library.tabs || []).find((t) => t.id === playback.tabId) || library.tabs[0];
}

// Lista atual: itens soltos da aba ou itens de um álbum (grupo) dela.
function listFor(tabId, groupId) {
  const tab = library.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  if (!groupId) return tab.items;
  const group = (tab.groups || []).find((g) => g.id === groupId);
  return group ? group.items : null;
}

function projectIndex(tabId, groupId, index, itemSnapshot) {
  playbackLib.project(playback, { tabId, groupId: groupId || null, index, item: itemSnapshot }, listFor);
  return setPlayback({});
}

// Fila de reprodução: itens enfileirados tocam um depois do outro quando o
// atual termina (ou ao pular). A lógica (somar à fila, pular um só,
// ignorar aviso de fim atrasado/duplicado) fica em lib/playback.js.
function enqueue(refs) {
  playbackLib.enqueue(playback, refs, listFor);
  return setPlayback({});
}

function playNext() {
  playbackLib.next(playback, listFor);
  return setPlayback({});
}

// Tela de espera (boas-vindas ou outra criada pelo usuário), com imagem/
// vídeo de fundo servido pelo servidor local.
function projectScreen(screenId) {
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

function handleCommand(cmd) {
  // Comandos do operador e do celular passam pelo mesmo caminho.
  const type = cmd && cmd.type;
  if (type === 'projection-status') {
    if (operatorWin && !operatorWin.isDestroyed()) {
      operatorWin.webContents.send('projection-status', cmd.message || '');
    }
    return playback;
  }
  // Clicou num hino (ou próximo/anterior) sem projeção aberta: abre sozinha.
  if (['project', 'next', 'prev', 'bible', 'screen', 'welcome'].includes(type)) {
    if (!projectionWin || projectionWin.isDestroyed()) createProjection();
    else if (projectionFallback) loadProjectionPage();
  }
  if (projectionFallback) {
    if (['black', 'welcome', 'screen'].includes(type)) loadProjectionPage();
    else if (type === 'play' || (type === 'toggle' && !playback.playing)) fallbackVideoJs('v.play();');
    else if (type === 'pause' || (type === 'toggle' && playback.playing)) fallbackVideoJs('v.pause();');
    else if (type === 'seek') fallbackVideoJs(`v.currentTime = Math.max(0, v.currentTime + ${Number(cmd.seconds) || 0});`);
    // volume/mute tratados abaixo (valem para embed e plano B)
  }
  switch (type) {
    case 'project': return projectIndex(cmd.tabId, cmd.groupId || null, cmd.index);
    case 'queue-add': return enqueue(cmd.items || [cmd]);
    case 'queue-remove': playbackLib.removeFromQueue(playback, cmd.queueIndex, listFor); return setPlayback({});
    case 'queue-clear': playbackLib.clearQueue(playback, listFor); return setPlayback({});
    case 'bible': return setPlayback({ mode: 'bible', bible: cmd.bible || null, item: null, screen: null, playing: false });
    case 'next': return playNext();
    // Fim do vídeo avisado pela projeção: só avança se for do item que
    // está no ar (playSeq) e uma única vez — aviso repetido/atrasado
    // era o que consumia a fila inteira em cascata.
    case 'ended': playbackLib.ended(playback, cmd.playSeq, listFor); return setPlayback({});
    case 'prev': return projectIndex(playback.tabId, playback.groupId, Math.max(0, playback.index - 1));
    case 'play': return setPlayback({ playing: true });
    case 'pause': return setPlayback({ playing: false });
    case 'toggle': return setPlayback({ playing: !playback.playing });
    case 'seek': send('seek', cmd.seconds || 0); return playback;
    case 'volume': return setVolume(cmd.value);
    case 'mute': return toggleMute();
    case 'black': return setPlayback({ mode: 'black', bible: null, screen: null, playing: false });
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
  projectionWin.on('closed', () => { projectionWin = null; projectionFallback = false; });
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
  const tabs = [];
  for (const t of data.tabs.slice(0, 50)) {
    if (!t || typeof t.name !== 'string') continue;
    const groups = [];
    for (const g of (Array.isArray(t.groups) ? t.groups : []).slice(0, 200)) {
      if (!g || typeof g.name !== 'string') continue;
      const items = cleanItems(g.items);
      groups.push({
        id: uid(), name: g.name.slice(0, 80) || 'Álbum',
        sourceUrl: typeof g.sourceUrl === 'string' && /^https:\/\/(www\.)?youtube\.com\//.test(g.sourceUrl)
          ? g.sourceUrl.slice(0, 500) : '',
        cover: typeof g.cover === 'string' && g.cover.startsWith('https://')
          ? g.cover : ((items.find((i) => i.thumbnail) || {}).thumbnail || ''),
        items,
      });
    }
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
  return ensureScreens(ensureBibleTab({
    theme: data.theme === 'light' ? 'light' : 'dark',
    settings: {
      adblock: !(data.settings && data.settings.adblock === false),
      volume: Math.min(100, Math.max(0, Number(data.settings && data.settings.volume) || 100)),
      muted: !!(data.settings && data.settings.muted),
      sortMode: ['auto', 'numeric', 'alpha', 'playlist'].includes(data.settings && data.settings.sortMode)
        ? data.settings.sortMode : 'auto',
    },
    tabs,
    screens,
  }));
}

app.whenReady().then(async () => {
  library = loadLibrary();
  if (library.settings && typeof library.settings.volume === 'number') {
    playback.volume = Math.min(100, Math.max(0, library.settings.volume));
    playback.muted = !!library.settings.muted;
    if (playback.volume > 0) volumeBeforeMute = playback.volume;
  }
  createOperator();
  setupAdblock(); // em segundo plano; não trava a abertura do programa

  try {
    remoteInfo = await startRemoteServer({
      mediaDir: screensDir(),
      getState: () => {
        const slim = (items) => items.map((i) => ({ title: i.title, type: i.type, thumbnail: i.thumbnail || '' }));
        const tab = currentTab();
        return {
          playback,
          sortMode: (library.settings && library.settings.sortMode) || 'auto',
          screens: (library.screens || []).map((s) => ({ id: s.id, name: s.name })),
          // Compatível com controle antigo + navegação completa (abas/álbuns).
          // A aba Bíblia é do operador; no celular ficam as abas de música.
          tab: tab && tab.kind !== 'bible' ? { id: tab.id, name: tab.name, items: slim(tab.items) } : null,
          tabs: library.tabs.filter((t) => t.kind !== 'bible').map((t) => ({
            id: t.id, name: t.name, items: slim(t.items),
            groups: (t.groups || []).map((g) => ({
              id: g.id, name: g.name,
              cover: g.cover || (g.items.find((i) => i.thumbnail) || {}).thumbnail || '',
              items: slim(g.items),
            })),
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
    library = ensureScreens(ensureBibleTab(next));
    library.settings = { ...(library.settings || {}), volume, muted };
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
  ipcMain.handle('projection:open', () => { createProjection(); return true; });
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
    const data = {
      app: 'adorador', kind: 'config', version: 3,
      exportedAt: new Date().toISOString(),
      theme: library.theme, settings: library.settings || {},
      tabs: library.tabs,
      // Telas vão com título/texto; imagem/vídeo de fundo são arquivos
      // deste PC e não viajam no arquivo de configuração.
      screens: (library.screens || []).map((s) => ({ ...s, media: null })),
    };
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return filePath;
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
  ipcMain.handle('open-external', (_e, url) => shell.openExternal(url));

  app.on('activate', () => { if (!operatorWin) createOperator(); });
});

app.on('window-all-closed', () => app.quit());

'use strict';
/**
 * Adorador — processo principal (Electron).
 * Janela do operador + janela de projeção + servidor local do celular.
 * Dados em JSON na pasta do usuário (app.getPath('userData')).
 */
const { app, BrowserWindow, ipcMain, screen, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const yt = require('./lib/youtube');
const { startRemoteServer } = require('./lib/remote-server');

// A projeção toca sem clique naquela janela: sem isto o Chromium bloqueia
// o autoplay com som e o vídeo fica parado/preto.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let operatorWin = null;
let projectionWin = null;
let loginWin = null;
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

// Estado compartilhado (o que está no ar e a fila da aba atual).
let playback = { mode: 'welcome', item: null, next: null, tabId: null, index: -1, playing: false };
let library = null; // { tabs: [...], theme: 'dark'|'light' }

const dataFile = () => path.join(app.getPath('userData'), 'adorador.json');

function defaultLibrary() {
  const tab = (name) => ({ id: Math.random().toString(36).slice(2, 10), name, items: [] });
  return { theme: 'dark', settings: { adblock: true }, tabs: [tab('Hinário'), tab('Quarta'), tab('Quinta'), tab('Sábado')] };
}

function loadLibrary() {
  try {
    const raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    if (raw && Array.isArray(raw.tabs) && raw.tabs.length) return raw;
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

function setPlayback(patch) {
  playback = { ...playback, ...patch };
  send('playback', playback);
  return playback;
}

function currentTab() {
  return (library.tabs || []).find((t) => t.id === playback.tabId) || library.tabs[0];
}

function projectIndex(tabId, index) {
  const tab = library.tabs.find((t) => t.id === tabId);
  if (!tab || !tab.items[index]) return playback;
  return setPlayback({
    mode: 'item', tabId, index, item: tab.items[index],
    next: tab.items[index + 1] || null, playing: true,
  });
}

function handleCommand(cmd) {
  // Comandos do operador e do celular passam pelo mesmo caminho.
  switch (cmd && cmd.type) {
    case 'project': return projectIndex(cmd.tabId, cmd.index);
    case 'next': return projectIndex(playback.tabId, playback.index + 1);
    case 'prev': return projectIndex(playback.tabId, Math.max(0, playback.index - 1));
    case 'play': return setPlayback({ playing: true });
    case 'pause': return setPlayback({ playing: false });
    case 'toggle': return setPlayback({ playing: !playback.playing });
    case 'seek': send('seek', cmd.seconds || 0); return playback;
    case 'volume': send('volume', cmd.value); return playback;
    case 'black': return setPlayback({ mode: 'black', playing: false });
    case 'welcome': return setPlayback({ mode: 'welcome', playing: false });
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
  if (remoteInfo && !remoteInfo.error) {
    projectionWin.loadURL(`http://127.0.0.1:${remoteInfo.port}/projection`);
  } else {
    projectionWin.loadFile(path.join(__dirname, 'projection.html'));
  }
  projectionWin.setFullScreen(true);
  projectionWin.on('closed', () => { projectionWin = null; });
  return projectionWin;
}

app.whenReady().then(async () => {
  library = loadLibrary();
  createOperator();
  setupAdblock(); // em segundo plano; não trava a abertura do programa

  try {
    remoteInfo = await startRemoteServer({
      getState: () => {
        const tab = currentTab();
        return {
          playback,
          tab: tab ? { id: tab.id, name: tab.name, items: tab.items.map((i) => ({ title: i.title, type: i.type })) } : null,
        };
      },
      onCommand: (cmd) => handleCommand(cmd),
    });
  } catch (e) {
    remoteInfo = { error: String(e && e.message || e) };
  }

  ipcMain.handle('library:get', () => library);
  ipcMain.handle('library:save', (_e, next) => {
    library = next; saveLibrary(); send('library', library);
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
  ipcMain.handle('open-external', (_e, url) => shell.openExternal(url));

  app.on('activate', () => { if (!operatorWin) createOperator(); });
});

app.on('window-all-closed', () => app.quit());

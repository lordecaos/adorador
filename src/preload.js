'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('adorador', {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  saveLibrary: (lib) => ipcRenderer.invoke('library:save', lib),
  getPlayback: () => ipcRenderer.invoke('playback:get'),
  command: (cmd) => ipcRenderer.invoke('command', cmd),
  openProjection: () => ipcRenderer.invoke('projection:open'),
  fallbackWatch: (videoId) => ipcRenderer.invoke('projection:fallback', videoId),
  exportConfig: () => ipcRenderer.invoke('config:export'),
  importConfig: () => ipcRenderer.invoke('config:import'),
  onProjectionStatus: (fn) => ipcRenderer.on('projection-status', (_e, m) => fn(m)),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  youtubeStatus: () => ipcRenderer.invoke('youtube:status'),
  youtubeLogin: () => ipcRenderer.invoke('youtube:login'),
  youtubeLogout: () => ipcRenderer.invoke('youtube:logout'),
  onYoutubeStatus: (fn) => ipcRenderer.on('youtube-status', (_e, s) => fn(s)),
  bibleBook: (translation, code) => ipcRenderer.invoke('bible:book', translation, code),
  pickScreenMedia: () => ipcRenderer.invoke('screen:pick-media'),
  importPlaylist: (url) => ipcRenderer.invoke('youtube:playlist', url),
  importVideo: (url) => ipcRenderer.invoke('youtube:video', url),
  onPlayback: (fn) => ipcRenderer.on('playback', (_e, p) => fn(p)),
  onSeek: (fn) => ipcRenderer.on('seek', (_e, s) => fn(s)),
  onVolume: (fn) => ipcRenderer.on('volume', (_e, v) => fn(v)),
  onImportProgress: (fn) => ipcRenderer.on('import-progress', (_e, n) => fn(n)),
});

'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('adorador', {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  saveLibrary: (lib) => ipcRenderer.invoke('library:save', lib),
  getPlayback: () => ipcRenderer.invoke('playback:get'),
  command: (cmd) => ipcRenderer.invoke('command', cmd),
  openProjection: () => ipcRenderer.invoke('projection:open'),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  youtubeStatus: () => ipcRenderer.invoke('youtube:status'),
  youtubeLogin: () => ipcRenderer.invoke('youtube:login'),
  youtubeLogout: () => ipcRenderer.invoke('youtube:logout'),
  onYoutubeStatus: (fn) => ipcRenderer.on('youtube-status', (_e, s) => fn(s)),
  importPlaylist: (url) => ipcRenderer.invoke('youtube:playlist', url),
  importVideo: (url) => ipcRenderer.invoke('youtube:video', url),
  onPlayback: (fn) => ipcRenderer.on('playback', (_e, p) => fn(p)),
  onSeek: (fn) => ipcRenderer.on('seek', (_e, s) => fn(s)),
  onVolume: (fn) => ipcRenderer.on('volume', (_e, v) => fn(v)),
  onImportProgress: (fn) => ipcRenderer.on('import-progress', (_e, n) => fn(n)),
});

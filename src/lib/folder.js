'use strict';
/**
 * Pasta do PC como fonte (v0.8.0): a pasta vira um álbum que lista os
 * arquivos de mídia dela SEM copiar nada; subpastas viram sub-álbuns.
 * Ao atualizar, relê a pasta e reflete o que foi adicionado/apagado,
 * preservando nome/resume/posições do álbum que já existia.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const AUDIO_EXTS = ['.mp3', '.wav', '.ogg', '.oga', '.opus', '.m4a', '.flac', '.aac'];
const VIDEO_EXTS = ['.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi'];
const MEDIA_EXTS = [...AUDIO_EXTS, ...VIDEO_EXTS];
const MAX_DEPTH = 5;

// Id estável pelo caminho: o mesmo arquivo mantém o id entre atualizações
// (é o que faz "continuar de onde parei" sobreviver ao reler a pasta).
const stableId = (prefix, p) =>
  prefix + crypto.createHash('sha1').update(String(p).toLowerCase()).digest('hex').slice(0, 14);

const natural = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });

function scanFolder(dir, depth = 0) {
  const items = [];
  const groups = [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { entries = []; }
  entries.sort((a, b) => natural(a.name, b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth >= MAX_DEPTH) continue;
      const sub = scanFolder(full, depth + 1);
      // Subpasta vazia (sem mídia nem sub-álbuns com mídia) não vira cartão.
      if (sub.items.length || sub.groups.length) groups.push(sub);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!MEDIA_EXTS.includes(ext)) continue;
      items.push({
        id: stableId('f', full),
        type: 'file',
        kind: AUDIO_EXTS.includes(ext) ? 'audio' : 'video',
        path: full,
        title: path.basename(entry.name, path.extname(entry.name)),
        duration: '',
      });
    }
  }
  return {
    id: stableId('pasta-', dir),
    name: path.basename(dir) || dir,
    kind: 'folder',
    folderPath: dir,
    cover: '',
    sourceUrl: '',
    resume: false,
    positions: {},
    items,
    groups,
  };
}

// Atualiza um álbum-pasta existente com a leitura nova da pasta,
// preservando o que é do usuário: nome (se renomeou), resume e posições
// (inclusive dos sub-álbuns, casados pelo caminho da pasta).
function refreshFolderGroup(existing, scanned) {
  if (!existing || !scanned) return scanned;
  const byPath = new Map();
  const collect = (g) => {
    if (g && g.folderPath) byPath.set(g.folderPath, g);
    for (const sub of (g && g.groups) || []) collect(sub);
  };
  collect(existing);
  const apply = (g) => {
    const old = byPath.get(g.folderPath);
    if (old) {
      g.id = old.id;
      if (old.name) g.name = old.name;
      g.resume = !!old.resume;
      g.positions = old.positions || {};
    }
    for (const sub of g.groups || []) apply(sub);
    return g;
  };
  return apply(scanned);
}

// Acha um álbum (grupo) em qualquer nível dentro de uma lista de álbuns.
function findGroup(groups, groupId) {
  for (const g of groups || []) {
    if (g.id === groupId) return g;
    const found = findGroup(g.groups, groupId);
    if (found) return found;
  }
  return null;
}

// Caminho de álbuns até o groupId (para a migalha "Aba › Álbum › Sub").
function groupPath(groups, groupId, trail = []) {
  for (const g of groups || []) {
    if (g.id === groupId) return [...trail, g];
    const found = groupPath(g.groups, groupId, [...trail, g]);
    if (found) return found;
  }
  return null;
}

const countItems = (group) =>
  (group.items || []).length + (group.groups || []).reduce((n, g) => n + countItems(g), 0);

module.exports = { scanFolder, refreshFolderGroup, findGroup, groupPath, countItems, MEDIA_EXTS, AUDIO_EXTS, VIDEO_EXTS };

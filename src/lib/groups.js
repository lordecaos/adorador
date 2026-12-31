'use strict';
/**
 * Álbuns (grupos) dentro de uma aba — lógica pura, sem DOM, para dar
 * para testar fora do Electron. No operador entra como
 * window.AdoradorGroups; no Node (testes), via require.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AdoradorGroups = api;
})(typeof self !== 'undefined' ? self : this, function () {
  function createGroup(name, uid, cover, sourceUrl) {
    // sourceUrl: playlist de origem, para "Atualizar álbum" somar os novos.
    return { id: uid(), name: String(name || '').trim(), cover: cover || '', sourceUrl: sourceUrl || '', items: [] };
  }
  // Adiciona vídeos a uma lista sem duplicar videoId já presente.
  function addVideos(list, videos, uid) {
    const known = new Set(list.filter((i) => i.videoId).map((i) => i.videoId));
    let added = 0;
    for (const v of videos || []) {
      if (!v || !v.videoId || known.has(v.videoId)) continue;
      known.add(v.videoId);
      list.push({ id: uid(), type: 'video', ...v });
      added++;
    }
    return added;
  }
  // "Importar como álbum": cria o grupo na aba e põe os vídeos DENTRO dele
  // (não soltos na aba). Devolve { group, added }.
  function importPlaylistAsGroup(tab, name, videos, uid, sourceUrl) {
    if (!Array.isArray(tab.groups)) tab.groups = [];
    const group = createGroup(name, uid, ((videos || [])[0] || {}).thumbnail || '', sourceUrl);
    tab.groups.push(group);
    const added = addVideos(group.items, videos, uid);
    return { group, added };
  }
  return { createGroup, addVideos, importPlaylistAsGroup };
});

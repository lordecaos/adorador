'use strict';
/**
 * Busca do celular priorizando a pasta/aba onde a pessoa está
 * (pedido do Lucas): quem está na pasta Sábado vê primeiro os
 * resultados de Sábado; os das outras pastas vêm depois, sem sumir.
 * Lógica pura, usada pelo remote.js e testada no smoke.
 *
 * Entradas: { item:{title}, tabId, groupId, origin }
 * Atual:    { tabId, groupId } (groupId null = itens soltos da aba)
 */
(function (root) {
  // 0 = mesma pasta/álbum, 1 = mesma aba, 2 = outra aba
  function localityRank(entry, current) {
    if (!current || !current.tabId) return 2;
    if (entry.tabId !== current.tabId) return 2;
    if ((entry.groupId || null) === (current.groupId || null)) return 0;
    return 1;
  }

  // Filtra pela busca (número do hino com exato primeiro, como antes)
  // e ordena: pasta atual primeiro, estável dentro de cada grupo.
  function rankEntries(entries, query, current) {
    const q = String(query || '').trim().toLowerCase();
    const list = (entries || []).map((e, i) => ({ e, i }));
    let found;
    if (!q) {
      found = list;
    } else if (/^\d+$/.test(q)) {
      const wanted = String(parseInt(q, 10));
      found = list
        .map(({ e, i }) => {
          const m = String(e.item.title).match(/\d+/);
          return { e, i, num: m ? parseInt(m[0], 10) : null };
        })
        .filter((x) => x.num !== null && String(x.num).startsWith(wanted))
        .sort((a, b) =>
          localityRank(a.e, current) - localityRank(b.e, current) ||
          (b.num === Number(wanted)) - (a.num === Number(wanted)) ||
          a.num - b.num || a.i - b.i);
      return found.map((x) => x.e);
    } else {
      found = list.filter(({ e }) =>
        String(e.item.title).toLowerCase().includes(q) ||
        String(e.origin || '').toLowerCase().includes(q));
    }
    return found
      .sort((a, b) => localityRank(a.e, current) - localityRank(b.e, current) || a.i - b.i)
      .map((x) => x.e);
  }

  const api = { localityRank, rankEntries };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorSearch = api;
})(typeof window !== 'undefined' ? window : null);

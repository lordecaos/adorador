'use strict';
/**
 * Organização da lista de itens — lógica pura.
 * No operador/celular entra como window.AdoradorSort; no Node, require.
 *
 * Modos: 'auto' (padrão inteligente), 'numeric', 'alpha', 'playlist'.
 * 'auto': se a maioria dos itens tem número no título (hinário!),
 * ordena pelo número; senão mantém a ordem da playlist.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AdoradorSort = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MODES = ['auto', 'numeric', 'alpha', 'playlist'];

  function titleNumber(title) {
    const m = String(title || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  function effectiveMode(entries, mode) {
    if (mode && mode !== 'auto' && MODES.includes(mode)) return mode;
    const list = entries || [];
    if (!list.length) return 'playlist';
    const withNumber = list.filter((e) => titleNumber(e.item && e.item.title) !== null).length;
    return withNumber > list.length / 2 ? 'numeric' : 'playlist';
  }

  // Não mexe na lista original; 'playlist' devolve como veio.
  function sortEntries(entries, mode) {
    const list = (entries || []).slice();
    const effective = effectiveMode(list, mode);
    if (effective === 'playlist') return list;
    if (effective === 'alpha') {
      return list.sort((a, b) =>
        String(a.item.title || '').localeCompare(String(b.item.title || ''), 'pt-BR', { numeric: true }));
    }
    // numeric: quem tem número primeiro, em ordem crescente (001 = 1);
    // sem número vai para o fim, em ordem alfabética.
    return list.sort((a, b) => {
      const na = titleNumber(a.item.title);
      const nb = titleNumber(b.item.title);
      if (na === null && nb === null) {
        return String(a.item.title || '').localeCompare(String(b.item.title || ''), 'pt-BR');
      }
      if (na === null) return 1;
      if (nb === null) return -1;
      return na - nb ||
        String(a.item.title || '').localeCompare(String(b.item.title || ''), 'pt-BR');
    });
  }

  return { MODES, titleNumber, effectiveMode, sortEntries };
});

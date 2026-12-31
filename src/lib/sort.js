'use strict';
/**
 * Organização da lista de itens — lógica pura.
 * No operador/celular entra como window.AdoradorSort; no Node, require.
 *
 * Modos: 'auto' (padrão inteligente), 'numeric', 'alpha', 'playlist', 'date'.
 * 'auto': se a maioria dos itens tem data no título (Provai e Vede!),
 * ordena pela data; senão, se a maioria tem número (hinário!), pelo
 * número; senão mantém a ordem da playlist.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AdoradorSort = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const MODES = ['auto', 'numeric', 'alpha', 'playlist', 'date'];

  function titleNumber(title) {
    const m = String(title || '').match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  const MONTHS = {
    janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
    julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
    jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8,
    set: 9, out: 10, nov: 11, dez: 12,
  };
  const stripAccents = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // Data no título: "27 de maio", "27 de maio de 2027", "27/05", "27-05-2027".
  // Devolve um número comparável (ano*10000 + mês*100 + dia) ou null.
  // Sem ano no título, usa o ano que aparecer no título (ex.: álbum 2027)
  // ou 0 — o que importa é a ordem dentro do ano.
  function titleDate(title) {
    const t = stripAccents(title).toLowerCase();
    let day = null; let month = null; let year = 0;
    let m = t.match(/(\d{1,2})\s+de\s+([a-z]{3,9})(?:\s+de\s+(\d{4}))?/);
    if (m && MONTHS[m[2]]) { day = Number(m[1]); month = MONTHS[m[2]]; year = Number(m[3] || 0); }
    if (!month) {
      m = t.match(/(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?/);
      if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
        day = Number(m[1]); month = Number(m[2]);
        year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : 0;
      }
    }
    if (!month || !day || day < 1 || day > 31) return null;
    if (!year) {
      const y = t.match(/\b(20\d{2})\b/);
      if (y) year = Number(y[1]);
    }
    return year * 10000 + month * 100 + day;
  }

  function effectiveMode(entries, mode) {
    if (mode && mode !== 'auto' && MODES.includes(mode)) return mode;
    const list = entries || [];
    if (!list.length) return 'playlist';
    const withDate = list.filter((e) => titleDate(e.item && e.item.title) !== null).length;
    if (withDate > list.length / 2) return 'date';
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
    if (effective === 'date') {
      // Quem tem data primeiro, do mais antigo ao mais novo; sem data
      // vai para o fim, em ordem alfabética.
      return list.sort((a, b) => {
        const da = titleDate(a.item.title);
        const db = titleDate(b.item.title);
        if (da === null && db === null) {
          return String(a.item.title || '').localeCompare(String(b.item.title || ''), 'pt-BR');
        }
        if (da === null) return 1;
        if (db === null) return -1;
        return da - db ||
          String(a.item.title || '').localeCompare(String(b.item.title || ''), 'pt-BR');
      });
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

  return { MODES, titleNumber, titleDate, effectiveMode, sortEntries };
});

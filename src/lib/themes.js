'use strict';
/**
 * Temas do Adorador (v0.9.0) — compartilhado entre operador (PC) e
 * celular. A troca feita num lugar vale no outro: o tema fica salvo na
 * biblioteca (library.theme) e o processo principal avisa os dois.
 * As cores de cada tema ficam em src/themes.css (variáveis CSS +
 * body[data-theme="..."]); aqui só a lista e a normalização.
 * A tela de projeção NÃO usa tema: ela mantém o visual próprio.
 */
(function (root) {
  const THEMES = [
    { id: 'moderna-escura', name: 'Moderna escura', hint: 'Roxo escuro, para o culto à noite' },
    { id: 'moderna-clara', name: 'Moderna clara', hint: 'Lilás claro, fácil de ler de dia' },
    { id: 'minimalista', name: 'Minimalista', hint: 'Branco e preto, sem enfeite' },
  ];

  // Biblioteca antiga tinha theme 'dark'/'light': migra sem perder a
  // preferência de quem já usava claro/escuro.
  function normalizeTheme(theme) {
    if (THEMES.some((t) => t.id === theme)) return theme;
    if (theme === 'light') return 'moderna-clara';
    return 'moderna-escura';
  }

  function applyTheme(doc, theme) {
    const id = normalizeTheme(theme);
    if (doc && doc.body) {
      doc.body.dataset.theme = id;
      doc.body.classList.remove(
        'theme-moderna-escura', 'theme-moderna-clara', 'theme-minimalista', 'light');
      doc.body.classList.add('theme-' + id);
    }
    return id;
  }

  const api = { THEMES, normalizeTheme, applyTheme };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorThemes = api;
})(typeof window !== 'undefined' ? window : null);

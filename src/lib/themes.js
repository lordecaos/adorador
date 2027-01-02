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
    { id: 'minimalista', name: 'Minimalista clara', hint: 'Branco e preto, sem enfeite' },
    { id: 'minimalista-escura', name: 'Minimalista escura', hint: 'Preto e branco, sem enfeite' },
    { id: 'imagem-moderna-escura', name: 'Moderna da imagem escura', hint: 'Fiel à imagem aprovada (opção 2)' },
    { id: 'imagem-moderna-clara', name: 'Moderna da imagem clara', hint: 'Fiel à imagem aprovada (opção 2 clara)' },
    { id: 'imagem-minimalista-clara', name: 'Minimalista da imagem clara', hint: 'Fiel à imagem aprovada (opção 5)' },
    { id: 'imagem-minimalista-escura', name: 'Minimalista da imagem escura', hint: 'Opção 5 em preto e branco' },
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
        'theme-moderna-escura', 'theme-moderna-clara', 'theme-minimalista',
        'theme-minimalista-escura', 'theme-imagem-moderna-escura',
        'theme-imagem-moderna-clara', 'theme-imagem-minimalista-clara',
        'theme-imagem-minimalista-escura', 'light');
      doc.body.classList.add('theme-' + id);
    }
    return id;
  }

  const api = { THEMES, normalizeTheme, applyTheme };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorThemes = api;
})(typeof window !== 'undefined' ? window : null);

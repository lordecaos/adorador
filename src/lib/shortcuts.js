'use strict';
/**
 * Atalhos de teclado do operador (v0.9.0) — lógica pura e testável.
 * Não atrapalha digitação: dentro de campo de texto/busca/seleção ou
 * com Ctrl/Alt/Meta, nenhum atalho dispara.
 *
 *   Espaço          play/pause
 *   ← / →           voltar/avançar 10 segundos
 *   Shift + ← / →   item anterior / próximo
 *   B               tela de boas-vindas
 *   P               tela preta
 *   F               fechar/abrir a projeção
 *   Q               mostrar/esconder a fila
 *   ESC             fechar a tela de projeção
 */
(function (root) {
  const HELP = 'Atalhos: Espaço = play/pause · ←/→ = ±10s · Shift+←/→ = anterior/próximo · ' +
    'B = boas-vindas · P = tela preta · F = fechar/abrir projeção · Q = fila · ESC = fechar projeção. ' +
    'Não funcionam enquanto você digita numa busca ou campo.';

  function isTypingTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    const tag = String(target.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  // event: { key, shiftKey, ctrlKey, altKey, metaKey, target }
  // Devolve o comando ({type:...}) ou null.
  function shortcutForEvent(event) {
    if (!event || event.ctrlKey || event.altKey || event.metaKey) return null;
    if (isTypingTarget(event.target)) return null;
    const key = String(event.key || '');
    // Espaço/Enter num botão focado é o clique dele: não rouba.
    const tag = String((event.target && event.target.tagName) || '').toUpperCase();
    if ((key === ' ' || key === 'Spacebar') && tag !== 'BUTTON') return { type: 'toggle' };
    if (key === 'ArrowLeft') {
      return event.shiftKey ? { type: 'prev' } : { type: 'seek', seconds: -10 };
    }
    if (key === 'ArrowRight') {
      return event.shiftKey ? { type: 'next' } : { type: 'seek', seconds: 10 };
    }
    if (key === 'Escape') return { type: 'projection-close' };
    if (event.shiftKey) return null;
    switch (key.toLowerCase()) {
      case 'b': return { type: 'welcome' };
      case 'p': return { type: 'black' };
      case 'f': return { type: 'projection-toggle' };
      case 'q': return { type: 'queue-toggle' };
      default: return null;
    }
  }

  const api = { HELP, shortcutForEvent, isTypingTarget };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorShortcuts = api;
})(typeof window !== 'undefined' ? window : null);

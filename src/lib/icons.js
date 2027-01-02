'use strict';
/**
 * Ícones do Adorador que mudam com o tema (v0.11.0) — compartilhado
 * entre operador (PC) e celular (servido em /lib/icons.js).
 *
 * Nas imagens aprovadas os ícones mudavam junto com o tema; com emoji
 * eles ficavam sempre iguais. Aqui cada ícone é SVG inline com uma
 * variante por FAMÍLIA de tema:
 *  - moderna:             forma cheia, cantos redondos, cor de destaque;
 *  - minimalista:         só contorno fino, na cor do texto, sem enfeite;
 *  - imagem-moderna:      forma cheia dentro de um círculo colorido
 *                         (como os cartões coloridos da imagem opção 2);
 *  - imagem-minimalista:  contorno fino dentro de um quadrado de cantos
 *                         retos (opção 5, preto e branco).
 * A versão clara/escura de cada família muda a cor (variáveis CSS em
 * themes.css + classe ic-clara/ic-escura), não a forma.
 *
 * Uso no HTML: <span class="iconSlot" data-icon="play"></span> Play
 * e applyIcons(document, tema) preenche todos os [data-icon].
 * Em código: icon('play', tema) devolve o SVG; iconLabel('play','Play',tema)
 * devolve ícone + texto para botões cujo rótulo muda (mudo, projeção...).
 */
(function (root) {
  // Família e tom de cada tema (mesmos ids de lib/themes.js).
  const THEME_FAMILY = {
    'moderna-escura': 'moderna',
    'moderna-clara': 'moderna',
    'minimalista': 'minimalista',
    'minimalista-escura': 'minimalista',
    'imagem-moderna-escura': 'imagem-moderna',
    'imagem-moderna-clara': 'imagem-moderna',
    'imagem-minimalista-clara': 'imagem-minimalista',
    'imagem-minimalista-escura': 'imagem-minimalista',
  };
  const LIGHT_THEMES = ['moderna-clara', 'minimalista', 'imagem-moderna-clara', 'imagem-minimalista-clara'];
  const FAMILIES = ['moderna', 'minimalista', 'imagem-moderna', 'imagem-minimalista'];

  function iconFamily(theme) { return THEME_FAMILY[theme] || 'moderna'; }
  function iconTone(theme) { return LIGHT_THEMES.includes(theme) ? 'clara' : 'escura'; }

  // Cada ícone tem duas artes: "fill" (forma cheia, famílias modernas) e
  // "line" (contorno, famílias minimalistas). viewBox 24x24.
  const P = (d) => `<path d="${d}"/>`;
  const ICONS = {
    play: { fill: P('M8 5.5v13l11-6.5z'), line: P('M8 5.5v13l11-6.5z') },
    pause: { fill: P('M7 5h3.6v14H7zM13.4 5H17v14h-3.6z'), line: P('M7 5h3.6v14H7zM13.4 5H17v14h-3.6z') },
    playPause: {
      fill: P('M5 5.5v13l9-6.5zM15.5 5h2.6v14h-2.6zM19.6 5h2.6v14h-2.6z'),
      line: P('M5 5.5v13l9-6.5zM15.5 5h2.6v14h-2.6zM19.6 5h2.6v14h-2.6z'),
    },
    next: { fill: P('M5.5 6l8.5 6-8.5 6zM16.5 6H19v12h-2.5z'), line: P('M5.5 6l8.5 6-8.5 6zM16.5 6H19v12h-2.5z') },
    prev: { fill: P('M18.5 6L10 12l8.5 6zM5 6h2.5v12H5z'), line: P('M18.5 6L10 12l8.5 6zM5 6h2.5v12H5z') },
    seekBack: {
      fill: P('M11 6l-7 6 7 6zM20 6l-7 6 7 6z'),
      line: P('M11 6l-7 6 7 6zM20 6l-7 6 7 6z'),
    },
    seekForward: {
      fill: P('M13 6l7 6-7 6zM4 6l7 6-7 6z'),
      line: P('M13 6l7 6-7 6zM4 6l7 6-7 6z'),
    },
    volume: {
      fill: P('M4 9.5v5h3.5L13 19V5L7.5 9.5z') +
        '<path d="M16 9.2a4 4 0 0 1 0 5.6M18.4 6.8a7.4 7.4 0 0 1 0 10.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
      line: P('M4 9.5v5h3.5L13 19V5L7.5 9.5z') +
        '<path d="M16 9.2a4 4 0 0 1 0 5.6M18.4 6.8a7.4 7.4 0 0 1 0 10.4"/>',
    },
    mute: {
      fill: P('M4 9.5v5h3.5L13 19V5L7.5 9.5z') +
        '<path d="M16.2 9.8l5 5M21.2 9.8l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      line: P('M4 9.5v5h3.5L13 19V5L7.5 9.5z') + P('M16.2 9.8l5 5M21.2 9.8l-5 5'),
    },
    search: {
      fill: '<circle cx="10.8" cy="10.8" r="6.2" fill="none" stroke="currentColor" stroke-width="2.6"/>' +
        '<path d="M15.6 15.6L21 21" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
      line: '<circle cx="10.8" cy="10.8" r="6.2"/><path d="M15.6 15.6L21 21"/>',
    },
    queue: {
      fill: P('M4 6h13v2.4H4zM4 10.8h9v2.4H4zM4 15.6h9V18H4zM15.5 14.5l6 3.5-6 3.5z'),
      line: P('M4 6h13M4 12h9M4 18h9M15.5 14.5l6 3.5-6 3.5z'),
    },
    control: {
      fill: '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="3.4"/>',
      line: '<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="3.2"/>',
    },
    themes: {
      fill: '<circle cx="12" cy="12" r="8.8" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
        '<circle cx="8.6" cy="9.4" r="1.7"/><circle cx="14.8" cy="7.6" r="1.7"/><circle cx="16.4" cy="13.4" r="1.7"/><circle cx="10" cy="15.8" r="1.7"/>',
      line: '<circle cx="12" cy="12" r="8.8"/>' +
        '<circle cx="8.6" cy="9.4" r="1.5"/><circle cx="14.8" cy="7.6" r="1.5"/><circle cx="16.4" cy="13.4" r="1.5"/><circle cx="10" cy="15.8" r="1.5"/>',
    },
    settings: {
      fill: '<circle cx="12" cy="12" r="3.4"/>' +
        '<path d="M12 2.8v3.4M12 17.8v3.4M2.8 12h3.4M17.8 12h3.4M5.5 5.5l2.4 2.4M16.1 16.1l2.4 2.4M18.5 5.5l-2.4 2.4M7.9 16.1l-2.4 2.4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
      line: '<circle cx="12" cy="12" r="3.4"/>' +
        '<path d="M12 2.8v3.4M12 17.8v3.4M2.8 12h3.4M17.8 12h3.4M5.5 5.5l2.4 2.4M16.1 16.1l2.4 2.4M18.5 5.5l-2.4 2.4M7.9 16.1l-2.4 2.4"/>',
    },
    projection: {
      fill: P('M3 5h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-6.5l1.8 2.6H8.7L10.5 18H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1.5 2v9h15V7z'),
      line: P('M3 5h18v13H3zM12 18v2.6M8.5 21h7'),
    },
    close: {
      fill: '<path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
      line: P('M6 6l12 12M18 6L6 18'),
    },
    welcome: {
      fill: P('M12 3l9 8h-2.6v9.2H14v-6h-4v6H5.6V11H3z'),
      line: P('M4 11.5L12 4l8 7.5M6 9.8V20h12V9.8M10 20v-5h4v5'),
    },
    black: {
      fill: '<rect x="4" y="4" width="16" height="16" rx="2.5"/>',
      line: '<rect x="4" y="4" width="16" height="16"/>',
    },
    home: {
      fill: P('M12 3l9 8h-2.6v9.2H14v-6h-4v6H5.6V11H3z'),
      line: P('M4 11.5L12 4l8 7.5M6 9.8V20h12V9.8M10 20v-5h4v5'),
    },
    library: {
      fill: P('M5 3.5h3.4v17H5zM10.4 3.5h3.4v17h-3.4zM15.9 4.4l3.3-.9 4 16.5-3.3.9z'),
      line: P('M5 3.5h3.4v17H5zM10.4 3.5h3.4v17h-3.4zM15.9 4.4l3.3-.9 4 16.5-3.3.9z'),
    },
    bible: {
      fill: P('M6 3h13v18H6.5A2.5 2.5 0 0 1 4 18.5v-13A2.5 2.5 0 0 1 6 3zm5.5 4v3H9v2h2.5v4.5h2V12H16V9h-2.5V7z'),
      line: P('M6 3h13v18H6.5A2.5 2.5 0 0 1 4 18.5v-13A2.5 2.5 0 0 1 6 3zM12 7v9M9 10.5h6'),
    },
    update: {
      fill: '<path d="M20 12a8 8 0 1 1-2.3-5.6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>' +
        P('M20.5 3.5v5h-5z'),
      line: P('M20 12a8 8 0 1 1-2.3-5.6M20.5 3.5v5h-5'),
    },
    download: {
      fill: P('M10.8 3h2.4v9.2l3.1-3.1 1.7 1.7-6 6-6-6 1.7-1.7 3.1 3.1zM4.5 19h15v2.2h-15z'),
      line: P('M12 3v11M7.5 10L12 14.5 16.5 10M4.5 19.5h15'),
    },
    check: {
      fill: '<path d="M4.5 12.8l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
      line: P('M4.5 12.8l5 5L19.5 7'),
    },
    warning: {
      fill: P('M12 3.5L22 20.5H2zM11 10v5h2v-5zM11 16.8v2h2v-2z'),
      line: P('M12 3.5L22 20.5H2zM12 10v5M12 17.6v.4'),
    },
    phone: {
      fill: P('M7 2.5h10A1.5 1.5 0 0 1 18.5 4v16a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5zm3.2 16.8h3.6v1.9h-3.6z'),
      line: P('M7 2.5h10v19H7zM10.5 18.6h3'),
    },
    wifi: {
      fill: '<path d="M3.5 9.5a13 13 0 0 1 17 0M6.3 13a8.6 8.6 0 0 1 11.4 0M9.2 16.4a4.2 4.2 0 0 1 5.6 0" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="12" cy="19.4" r="1.7"/>',
      line: P('M3.5 9.5a13 13 0 0 1 17 0M6.3 13a8.6 8.6 0 0 1 11.4 0M9.2 16.4a4.2 4.2 0 0 1 5.6 0M12 19.2v.4'),
    },
    flame: {
      fill: P('M12.6 2.5c.4 3.4-1.2 5.2-2.8 7C8.3 11.2 7 12.7 7 15a5 5 0 0 0 10 0c0-1.9-.9-3.2-1.9-4.6-.5 1-1.2 1.8-2.2 2.3.6-3.4-.1-7-2.3-10.2zM12 21.7A6.9 6.9 0 0 1 5.1 14.8c0-3 1.7-5 3.2-6.7C10 6.2 11.4 4.6 11.2 2l-.1-1.2 1 .7c3 2.2 4.2 5.3 3.8 8.6.6-.6 1-1.3 1.3-2.1l.4-1.1.8.9c1.4 1.7 2.5 3.6 2.5 5.9A6.9 6.9 0 0 1 12 21.7z'),
      line: P('M12 21.5a6.5 6.5 0 0 1-6.5-6.5c0-2.8 1.6-4.7 3-6.3 1.6-1.9 3-3.4 2.8-5.9 2.6 1.9 3.7 4.6 3.3 7.7.6-.6 1-1.3 1.3-2.1 1.3 1.6 2.6 3.5 2.6 6.6A6.5 6.5 0 0 1 12 21.5z'),
    },
    back: {
      fill: P('M20 10.8H8.6l4-4L11 5.2 4.2 12 11 18.8l1.6-1.6-4-4H20z'),
      line: P('M20 12H5M10.5 5.5L4 12l6.5 6.5'),
    },
    music: {
      fill: P('M9 18.5V6l11-2.2V16h-2.2V6.9L11.2 8.4v10.1z') +
        '<circle cx="6.4" cy="18.5" r="2.9"/><circle cx="15.2" cy="16" r="2.9"/>',
      line: P('M9 18.5V6l11-2.2V16M9 8.4l11-2.2') +
        '<circle cx="6.4" cy="18.5" r="2.7"/><circle cx="17.4" cy="16" r="2.7"/>',
    },
    film: {
      fill: P('M4 4.5h16A1.5 1.5 0 0 1 21.5 6v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5zm1.7 2.2v2.6h2.6V6.7zm0 5v2.6h2.6v-2.6zm0 5v2.6h2.6v-2.6zm10 0v2.6h2.6v-2.6zm0-5v2.6h2.6v-2.6zm0-5v2.6h2.6V6.7z'),
      line: P('M3.5 5h17v14h-17zM8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5'),
    },
    tv: {
      fill: P('M4 6.5h16A1.5 1.5 0 0 1 21.5 8v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V8A1.5 1.5 0 0 1 4 6.5zm6.5 3.3v6.4l5.5-3.2z'),
      line: P('M3.5 6.5h17v13h-17zM10.5 10v6l5-3z'),
    },
    folder: {
      fill: P('M3 5.5A1.5 1.5 0 0 1 4.5 4h5l2 2.5h8A1.5 1.5 0 0 1 21 8v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z'),
      line: P('M3 6.5V19h18V8.5H11L9 6z'),
    },
    image: {
      fill: P('M4 4.5h16A1.5 1.5 0 0 1 21.5 6v12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V6A1.5 1.5 0 0 1 4 4.5zm3.6 3.4a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8zM5 17.5l4.8-5.4 3.4 3.6 2.8-2.9 3 3.2v1.5z'),
      line: P('M3.5 5h17v14h-17z') + '<circle cx="8.6" cy="9.8" r="1.8"/>' + P('M3.5 17.5l5-5.4 3.6 3.6 2.9-2.9 5.5 5.2'),
    },
    sun: {
      fill: '<circle cx="12" cy="12" r="4.2"/>' +
        '<path d="M12 2.8v2.8M12 18.4v2.8M2.8 12h2.8M18.4 12h2.8M5.4 5.4l2 2M16.6 16.6l2 2M18.6 5.4l-2 2M7.4 16.6l-2 2" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>',
      line: '<circle cx="12" cy="12" r="4.2"/>' +
        P('M12 2.8v2.8M12 18.4v2.8M2.8 12h2.8M18.4 12h2.8M5.4 5.4l2 2M16.6 16.6l2 2M18.6 5.4l-2 2M7.4 16.6l-2 2'),
    },
    moon: {
      fill: P('M20.5 15.8A8.8 8.8 0 1 1 8.2 3.5a7.2 7.2 0 1 0 12.3 12.3z'),
      line: P('M20.5 15.8A8.8 8.8 0 1 1 8.2 3.5a7.2 7.2 0 1 0 12.3 12.3z'),
    },
    half: {
      fill: '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2.3"/>' +
        P('M12 3.4a8.6 8.6 0 0 1 0 17.2z'),
      line: '<circle cx="12" cy="12" r="8.6"/>' + P('M12 3.4v17.2'),
    },
    plus: {
      fill: P('M10.8 4h2.4v6.8H20v2.4h-6.8V20h-2.4v-6.8H4v-2.4h6.8z'),
      line: P('M12 4v16M4 12h16'),
    },
    clock: {
      fill: '<circle cx="12" cy="12" r="8.8" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
        '<path d="M12 7v5.2l3.6 2.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
      line: '<circle cx="12" cy="12" r="8.8"/>' + P('M12 7v5.2l3.6 2.2'),
    },
  };

  const escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  /**
   * SVG do ícone no tema pedido. Forma/cor mudam por família; a classe
   * ic-clara/ic-escura e as variáveis CSS cuidam do tom.
   */
  function icon(name, theme) {
    const art = ICONS[name] || ICONS.play;
    const family = iconFamily(theme);
    const tone = iconTone(theme);
    const cls = `ic ic-${name} ic-fam-${family} ic-${tone}`;
    const open = `<svg class="${cls}" data-icon-name="${name}" data-icon-family="${family}" ` +
      `data-icon-tone="${tone}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"`;
    if (family === 'moderna') {
      // Cheio, redondo, cor de destaque (CSS .ic-fam-moderna).
      return `${open} fill="currentColor" stroke="none">${art.fill}</svg>`;
    }
    if (family === 'imagem-moderna') {
      // Cheio dentro do círculo colorido da imagem aprovada.
      return `${open} fill="currentColor" stroke="none">` +
        '<circle class="ic-badge" cx="12" cy="12" r="11.4"/>' +
        `<g class="ic-badge-art" transform="translate(4.4 4.4) scale(0.633)">${art.fill}</g></svg>`;
    }
    if (family === 'imagem-minimalista') {
      // Contorno fino dentro do quadrado reto, preto e branco.
      return `${open} fill="none" stroke="currentColor" stroke-width="1.5" ` +
        'stroke-linecap="square" stroke-linejoin="miter">' +
        '<rect class="ic-frame" x="1.4" y="1.4" width="21.2" height="21.2"/>' +
        `<g transform="translate(3.8 3.8) scale(0.683)">${art.line}</g></svg>`;
    }
    // minimalista: só contorno fino, cantos redondos, sem moldura.
    return `${open} fill="none" stroke="currentColor" stroke-width="1.7" ` +
      `stroke-linecap="round" stroke-linejoin="round">${art.line}</svg>`;
  }

  /** Ícone + texto (para botões cujo rótulo muda em código). */
  function iconLabel(name, label, theme) {
    return `<span class="iconSlot" data-icon="${name}">${icon(name, theme)}</span>` +
      `<span class="iconLabel">${escapeHtml(label)}</span>`;
  }

  /**
   * Preenche todos os [data-icon] do documento com a variante do tema
   * e marca o body com a família (CSS usa isso para cor/forma).
   * Idempotente: trocar de tema e chamar de novo redesenha os ícones.
   */
  function applyIcons(doc, theme) {
    const family = iconFamily(theme);
    if (doc && doc.body) {
      doc.body.dataset.iconFamily = family;
      doc.body.dataset.iconTone = iconTone(theme);
    }
    if (doc && doc.querySelectorAll) {
      doc.querySelectorAll('[data-icon]').forEach((el) => {
        el.innerHTML = icon(el.dataset.icon, theme);
      });
    }
    return family;
  }

  const api = {
    ICONS, FAMILIES, THEME_FAMILY, icon, iconLabel, iconFamily, iconTone, applyIcons,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AdoradorIcons = api;
})(typeof window !== 'undefined' ? window : null);

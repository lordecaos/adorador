'use strict';
const send = (cmd) => fetch('/api/command', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd),
}).then(refresh).catch(() => {});

document.querySelectorAll('[data-cmd]').forEach((b) => { b.onclick = () => send({ type: b.dataset.cmd }); });
document.querySelectorAll('[data-seek]').forEach((b) => {
  b.onclick = () => send({ type: 'seek', seconds: Number(b.dataset.seek) });
});

// Navegação local do celular: aba escolhida e álbum aberto (null = raiz).
let navTabId = null;
let navGroupId = null;
let lastState = null;
let queueOpen = false; // fila recolhida; abre no botão
let currentView = 'inicio'; // inicio | buscar | fila | controle
// Ícone do tema atual + texto (botões cujo rótulo muda em código).
const iconLabel = (name, label) => window.AdoradorIcons
  ? window.AdoradorIcons.iconLabel(name, label, lastState && lastState.theme)
  : label;
function clearSearch() {
  const input = document.querySelector('#search');
  if (input.value) input.value = '';
  render();
}
const expandedTabIds = new Set(); // abas expansíveis no celular

// Navegação inferior: Início/Buscar/Fila/Controle. A busca fica sempre
// no topo; "Buscar" só leva o dedo até ela e mostra os resultados.
function setView(view) {
  currentView = view;
  document.querySelectorAll('#bottomNav [data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === view);
  });
  document.querySelector('#homeSection').classList.toggle('hidden', view === 'controle' || view === 'fila');
  document.querySelector('#controlPanel').classList.toggle('hidden', view !== 'controle');
  document.querySelector('#queueSection').classList.toggle('hidden', view !== 'fila');
  if (view === 'fila') { queueOpen = true; render(); }
  if (view === 'buscar') {
    document.querySelector('#homeSection').classList.remove('hidden');
    window.scrollTo({ top: 0 });
    document.querySelector('#search').focus();
  }
}

// Diálogo de duas escolhas (igual ao PC).
function askChoice({ title, text, nowLabel, queueLabel, nowIcon = 'play', queueIcon = 'queue' }) {
  return new Promise((resolve) => {
    const dlg = document.querySelector('#choiceDialog');
    document.querySelector('#choiceTitle').textContent = title;
    document.querySelector('#choiceText').textContent = text;
    document.querySelector('#choiceNow').innerHTML = iconLabel(nowIcon, nowLabel);
    document.querySelector('#choiceQueue').innerHTML = iconLabel(queueIcon, queueLabel);
    dlg.classList.remove('hidden');
    const done = (value) => {
      document.querySelector('#choiceNow').onclick = null;
      document.querySelector('#choiceQueue').onclick = null;
      document.querySelector('#choiceCancel').onclick = null;
      dlg.classList.add('hidden');
      resolve(value);
    };
    document.querySelector('#choiceNow').onclick = () => done('now');
    document.querySelector('#choiceQueue').onclick = () => done('queue');
    document.querySelector('#choiceCancel').onclick = () => done(null);
  });
}

// Igual ao PC: com algo tocando, clicar numa música pergunta antes.
function askPlayChoice(title) {
  return askChoice({
    title,
    text: 'Já tem algo tocando. "Tocar agora" substitui e encerra o anterior (a fila dele sai). "Tocar em seguida" coloca na fila.',
    nowLabel: 'Tocar agora',
    queueLabel: 'Tocar em seguida',
  });
}

// Serviço: navegador (recomendado p/ Prime/HBO) ou dentro do programa.
function askServiceChoice(service) {
  return askChoice({
    title: service.name,
    text: 'Abrir no navegador (recomendado para Prime Video e HBO Max): abre em tela cheia na TV no navegador do PC, que tem a proteção Widevine licenciada, e o vídeo toca. Daqui dá para fechar; pause e volume são no próprio navegador.\n\n' +
      'Abrir dentro do programa: o celular espelha a tela, mas Prime/HBO podem recusar o vídeo (Widevine).',
    nowLabel: 'Abrir no navegador (recomendado p/ Prime/HBO)',
    queueLabel: 'Abrir dentro do programa',
    nowIcon: 'tv', queueIcon: 'projection',
  });
}

async function playEntry(entry) {
  const p = (lastState && lastState.playback) || {};
  if (p.mode === 'item' && p.playing) {
    const choice = await askPlayChoice(entry.item.title);
    if (choice === 'queue') {
      send({ type: 'queue-add', items: [{ tabId: entry.tabId, groupId: entry.groupId, index: entry.index }] });
      clearSearch();
      return;
    }
    if (choice !== 'now') return;
  }
  send({ type: 'project', tabId: entry.tabId, groupId: entry.groupId, index: entry.index });
  clearSearch();
}

function filterEntries(entries, q) {
  if (!q) return entries;
  if (/^\d+$/.test(q)) {
    const wanted = String(parseInt(q, 10));
    return entries
      .map((e) => {
        const m = String(e.item.title).match(/\d+/);
        return { ...e, num: m ? parseInt(m[0], 10) : null };
      })
      .filter((e) => e.num !== null && String(e.num).startsWith(wanted))
      .sort((a, b) => (b.num === Number(wanted)) - (a.num === Number(wanted)) || a.num - b.num);
  }
  return entries.filter((e) =>
    e.item.title.toLowerCase().includes(q) || (e.origin || '').toLowerCase().includes(q));
}

function findGroupIn(groups, groupId) {
  for (const g of groups || []) {
    if (g.id === groupId) return g;
    const found = findGroupIn(g.groups, groupId);
    if (found) return found;
  }
  return null;
}
function groupTrail(groups, groupId, trail = []) {
  for (const g of groups || []) {
    if (g.id === groupId) return [...trail, g];
    const found = groupTrail(g.groups, groupId, [...trail, g]);
    if (found) return found;
  }
  return null;
}
const groupCount = (g) => (g.items || []).length + (g.groups || []).reduce((n, sub) => n + groupCount(sub), 0);
function tabEntries(tab) {
  const out = tab.items.map((item, index) => ({ item, index, tabId: tab.id, groupId: null, origin: tab.name }));
  const walk = (groups, origin) => {
    for (const g of groups || []) {
      const here = `${origin} › ${g.name}`;
      g.items.forEach((item, index) => out.push({
        item, index, tabId: tab.id, groupId: g.id, origin: here,
      }));
      walk(g.groups, here);
    }
  };
  walk(tab.groups, tab.name);
  return out;
}

function render() {
  const s = lastState;
  if (!s) return;
  const p = s.playback || {};
  // Tema escolhido no PC vale aqui (e vice-versa).
  if (window.AdoradorThemes) window.AdoradorThemes.applyTheme(document, s.theme);
  document.querySelectorAll('[data-theme-choice]').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeChoice === s.theme);
  });
  const projectionOpen = s.projectionOpen !== undefined ? s.projectionOpen : p.projectionOpen;
  const projHtml = iconLabel(projectionOpen ? 'close' : 'projection',
    projectionOpen ? 'Fechar projeção' : 'Abrir projeção');
  document.querySelector('#projectionCloseBtn').innerHTML = projHtml;
  document.querySelector('#controlProjectionBtn').querySelector('b').innerHTML = projHtml;
  const fixedProj = document.querySelector('#fixedProjectionBtn');
  if (fixedProj) fixedProj.innerHTML = projHtml;
  const fadeInBtn = document.querySelector('#fadeInBtn');
  if (fadeInBtn) {
    fadeInBtn.setAttribute('aria-pressed', p.fadeIn ? 'true' : 'false');
    fadeInBtn.textContent = p.fadeIn ? '↗ Entrada: ligada' : '↗ Entrada suave';
  }
  const fadeOutBtn = document.querySelector('#fadeOutBtn');
  if (fadeOutBtn) {
    fadeOutBtn.disabled = !!p.fadingOut;
    fadeOutBtn.textContent = p.fadingOut ? '↘ Saindo…' : '↘ Saída suave';
  }
  document.querySelector('#nextLine').textContent = p.next
    ? 'A seguir na fila: ' + p.next.title : '';
  const serviceNote = document.querySelector('#serviceNote');
  serviceNote.textContent = p.mode === 'service' && p.service && p.service.note ? p.service.note : '';
  serviceNote.classList.toggle('hidden', !serviceNote.textContent);
  const browserSel = document.querySelector('#streamingBrowser');
  if (document.activeElement !== browserSel && s.streamingBrowser) {
    browserSel.value = s.streamingBrowser;
  }
  document.querySelector('#browsersFound').textContent = (s.browsers || []).length
    ? 'Encontrados no PC: ' + s.browsers.map((b) => b.name).join(', ') + '.'
    : 'Nenhum Chrome/Edge/Brave encontrado no PC: abre no navegador padrão do sistema.';
  if (s.update) {
    document.querySelector('#updateStatusRemote').textContent =
      s.update.message || ('Versão atual: v' + (s.update.current || '') + '.');
  }
  document.querySelector('#muteBtn').innerHTML =
    iconLabel(p.muted ? 'mute' : 'volume', p.muted ? 'Mudo' : 'Som');
  document.querySelector('#fixedToggle').innerHTML = iconLabel(
    p.mode === 'item' && p.playing ? 'pause' : 'play',
    p.mode === 'item' && p.playing ? 'Pausar' : 'Tocar');
  const vol = document.querySelector('#volume');
  if (typeof p.volume === 'number' && document.activeElement !== vol) {
    vol.value = p.volume;
    document.querySelector('#volumeVal').textContent = p.muted ? 'mudo' : String(p.volume);
  }
  const qbox = document.querySelector('#queueBox');
  const queue = p.queue || [];
  document.querySelector('#queueToggle').innerHTML = iconLabel('queue',
    'Fila' + (queue.length ? ' (' + queue.length + ')' : '') + (queueOpen ? ' ▾' : ' ▸'));
  document.querySelector('#controlQueueTitle').innerHTML = iconLabel('queue',
    'Fila' + (queue.length ? ' (' + queue.length + ')' : ''));
  document.querySelector('#controlQueueSub').textContent = queue.length
    ? queue.map((e) => e.item && e.item.title).filter(Boolean).join(' → ')
    : 'o que toca em seguida';
  qbox.classList.toggle('hidden', !queueOpen);
  qbox.innerHTML = queue.length ? '' : '<p class="muted">Fila vazia. Com algo tocando, toque numa música e escolha “Tocar em seguida”.</p>';
  queue.forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'queueItem';
    const label = document.createElement('span');
    label.textContent = (i + 1) + '. ' + (entry.item ? entry.item.title : 'Item');
    const up = document.createElement('button');
    up.textContent = '↑';
    up.title = 'Subir na fila';
    up.onclick = () => send({ type: 'queue-move', from: i, to: i - 1 });
    const down = document.createElement('button');
    down.textContent = '↓';
    down.title = 'Descer na fila';
    down.onclick = () => send({ type: 'queue-move', from: i, to: i + 1 });
    const del = document.createElement('button');
    del.textContent = '✕';
    del.onclick = () => send({ type: 'queue-remove', queueIndex: i });
    row.append(label, up, down, del);
    qbox.appendChild(row);
  });
  document.querySelector('#now').innerHTML =
    p.mode === 'item' && p.item ? iconLabel('play', p.item.title) :
    p.mode === 'bible' && p.bible ? iconLabel('bible', p.bible.reference) :
    p.mode === 'black' ? iconLabel('black', 'Tela preta') :
    p.mode === 'test' ? iconLabel('check', 'Tela de teste do pré-culto') :
    p.mode === 'screen' && p.screen ? iconLabel('welcome', p.screen.name) :
    p.mode === 'service' && p.service ? iconLabel('tv', p.service.name + ' na TV')
      : iconLabel('welcome', 'Tela de boas-vindas');
  document.querySelector('#serviceBox').classList.toggle('hidden', p.mode !== 'service');
  const embeddedService = p.mode === 'service' && p.service && p.service.mode !== 'browser';
  document.querySelector('#serviceMirror').classList.toggle('hidden', !embeddedService);
  document.querySelector('#mirrorNote').classList.toggle('hidden', !embeddedService);
  document.querySelector('.dpad').classList.toggle('hidden', !embeddedService);
  document.querySelector('#serviceBoxHint').textContent = embeddedService
    ? 'Toque na foto da TV para clicar onde quer (escolher o filme); arraste para rolar a página.'
    : 'Serviço aberto no navegador do PC. Daqui dá para fechar o serviço e voltar para as boas-vindas; pause e volume são no próprio navegador.';
  // Barra de progresso: posição/duração e arrastar para ir ao ponto.
  const progressBox = document.querySelector('#progressBox');
  const showProgress = p.mode === 'item' && (p.duration || 0) > 0;
  progressBox.classList.toggle('hidden', !showProgress);
  if (showProgress) {
    const bar = document.querySelector('#progress');
    bar.max = Math.floor(p.duration);
    if (document.activeElement !== bar && !progressDragging) bar.value = Math.floor(p.position || 0);
    document.querySelector('#progressTime').textContent =
      fmtTime(p.position) + ' / ' + fmtTime(p.duration);
  }
  const serviceChips = document.querySelector('#serviceChips');
  serviceChips.innerHTML = '';
  for (const service of s.services || []) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.innerHTML = iconLabel('tv', service.name);
    b.onclick = async () => {
      const choice = await askServiceChoice(service);
      if (!choice) return;
      send({ type: 'service-open', serviceId: service.id, mode: choice === 'now' ? 'browser' : 'embedded' });
    };
    serviceChips.appendChild(b);
  }
  const sortSel = document.querySelector('#sortMode');
  if (document.activeElement !== sortSel && s.sortMode) sortSel.value = s.sortMode;
  const useModeSel = document.querySelector('#useModeRemote');
  if (document.activeElement !== useModeSel && s.useMode) useModeSel.value = s.useMode;
  const showWelcomeBox = document.querySelector('#showWelcomeRemote');
  if (document.activeElement !== showWelcomeBox) {
    showWelcomeBox.checked = s.showWelcomeOnStart !== false;
  }
  // Telas de espera para projetar pelo celular (boas-vindas e outras).
  const screenChips = document.querySelector('#screenChips');
  screenChips.innerHTML = '';
  for (const screen of s.screens || []) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.innerHTML = iconLabel('welcome', screen.name);
    b.onclick = () => send({ type: 'screen', screenId: screen.id });
    screenChips.appendChild(b);
  }

  const tabs = s.tabs && s.tabs.length ? s.tabs : (s.tab ? [{ ...s.tab, groups: [] }] : []);
  if (!tabs.find((t) => t.id === navTabId)) {
    navTabId = (p.tabId && tabs.find((t) => t.id === p.tabId)) ? p.tabId : (tabs[0] && tabs[0].id);
    navGroupId = null;
  }
  const tab = tabs.find((t) => t.id === navTabId) || tabs[0];
  const group = tab ? findGroupIn(tab.groups, navGroupId) : null;
  const trail = group ? (groupTrail(tab.groups, group.id) || [group]) : [];
  if (navGroupId && !group) navGroupId = null;

  const chips = document.querySelector('#tabs');
  chips.innerHTML = '';
  for (const t of tabs) {
    const b = document.createElement('button');
    b.className = 'chip' + (tab && t.id === tab.id ? ' active' : '');
    b.textContent = t.name + ((t.groups || []).length ? (expandedTabIds.has(t.id) ? ' ▾' : ' ▸') : '');
    b.onclick = () => {
      document.querySelector('#search').value = '';
      if (navTabId === t.id && (t.groups || []).length) {
        expandedTabIds.has(t.id) ? expandedTabIds.delete(t.id) : expandedTabIds.add(t.id);
      } else if ((t.groups || []).length) expandedTabIds.add(t.id);
      navTabId = t.id; navGroupId = null; render();
    };
    chips.appendChild(b);
  }
  const oldAlbums = document.querySelector('#tabAlbums');
  if (oldAlbums) oldAlbums.remove();
  if (tab && expandedTabIds.has(tab.id) && (tab.groups || []).length && !group) {
    const albums = document.createElement('div');
    albums.id = 'tabAlbums';
    albums.className = 'tabAlbums';
    for (const g of tab.groups) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.innerHTML = iconLabel('music', g.name);
      b.onclick = () => { navGroupId = g.id; render(); };
      albums.appendChild(b);
    }
    chips.after(albums);
  }

  const q = document.querySelector('#search').value.trim().toLowerCase();
  document.querySelector('#searchClear').classList.toggle('hidden', !q);
  document.querySelector('#tabName').textContent = q
    ? 'Resultados logo abaixo da busca'
    : group ? `${tab.name} › ${trail.map((g) => g.name).join(' › ')}` : (tab ? 'Aba: ' + tab.name : '');

  const box = document.querySelector('#content');
  box.innerHTML = '';
  const sortedEntries = (entries) => (window.AdoradorSort
    ? window.AdoradorSort.sortEntries(entries, s.sortMode || 'auto') : entries);
  const addItems = (entries, showOrigin, targetBox) => {
    const box = targetBox || document.querySelector('#content');
    entries.slice(0, 200).forEach((e) => {
      const row = document.createElement('div');
      row.className = 'row';
      const b = document.createElement('button');
      const onAir = p.mode === 'item' && p.tabId === e.tabId &&
        (p.groupId || null) === (e.groupId || null) && p.index === e.index;
      b.className = 'item' + (onAir ? ' onair' : '');
      b.innerHTML = iconLabel(
        e.item.type === 'text' ? 'bible'
          : e.item.type === 'file' ? (e.item.kind === 'video' ? 'film' : 'music') : 'music',
        e.item.title);
      if (showOrigin) {
        const small = document.createElement('small');
        small.textContent = e.origin;
        b.appendChild(small);
      }
      b.onclick = () => playEntry(e);
      const q = document.createElement('button');
      q.className = 'qbtn';
      q.innerHTML = '<span class="iconSlot" data-icon="queue"></span>';
      q.title = 'Tocar em seguida (fila)';
      q.onclick = () => send({ type: 'queue-add', items: [{ tabId: e.tabId, groupId: e.groupId, index: e.index }] });
      row.append(b, q);
      box.appendChild(row);
    });
    // Sem itens soltos NÃO apaga a caixa: os cartões de álbuns já estão nela
    // (era isso que fazia a aba Sábado abrir vazia no celular).
    if (!entries.length && !box.children.length) {
      box.innerHTML = '<p class="muted">Nada aqui ainda. Adicione conteúdo no computador, em ⚙ Configurações.</p>';
    }
  };

  const addGroupCards = (groups) => {
    if (!(groups || []).length) return;
    const grid = document.createElement('div');
    grid.className = 'groups';
    for (const g of groups) {
      const card = document.createElement('button');
      card.className = 'group';
      card.innerHTML = `${g.cover ? `<img src="${g.cover}" alt="">` : `<div class="cover"><span class="iconSlot" data-icon="${g.kind === 'folder' ? 'folder' : 'music'}"></span></div>`}
        <b></b><small>${groupCount(g)} item(ns)${(g.groups || []).length ? ` · ${g.groups.length} sub-álbum(ns)` : ''}</small>`;
      card.querySelector('b').textContent = g.name;
      card.onclick = () => { navGroupId = g.id; render(); };
      grid.appendChild(card);
    }
    box.appendChild(grid);
  };

  const resultsBox = document.querySelector('#searchResults');
  if (q) {
    // Resultados IMEDIATOS logo abaixo do campo de busca (painel que
    // abre ali, sem rolar a página). Limpar/Esc fecha; tocar fecha.
    // Prioriza a pasta/aba onde a pessoa está; as outras vêm depois.
    const current = { tabId: tab ? tab.id : navTabId, groupId: group ? group.id : navGroupId };
    const all = tabs.flatMap(tabEntries);
    const found = window.AdoradorSearch
      ? (/^\d+$/.test(q)
        ? window.AdoradorSearch.rankEntries(all, q, current)
        : window.AdoradorSearch.rankEntries(sortedEntries(all), q, current))
      : filterEntries(all, q);
    resultsBox.innerHTML = '';
    const head = document.createElement('h2');
    head.innerHTML = iconLabel('search',
      found.length ? `Resultados (${found.length}) — toque para tocar` : 'Nada encontrado');
    resultsBox.appendChild(head);
    if (!found.length) {
      const none = document.createElement('p');
      none.className = 'muted';
      none.textContent = 'Confira o nome ou o número do hino e tente de novo.';
      resultsBox.appendChild(none);
    }
    addItems(found, true, resultsBox);
    resultsBox.classList.remove('hidden');
    box.innerHTML = '<p class="muted">Os resultados estão logo abaixo da busca, no topo.</p>';
  } else if (group) {
    resultsBox.classList.add('hidden');
    const back = document.createElement('button');
    back.className = 'item';
    back.innerHTML = iconLabel('back',
      'Voltar para ' + (trail.length > 1 ? trail[trail.length - 2].name : tab.name));
    back.onclick = () => {
      navGroupId = trail.length > 1 ? trail[trail.length - 2].id : null;
      render();
    };
    box.appendChild(back);
    const resumeLabel = document.createElement('label');
    resumeLabel.className = 'resumeSwitch';
    const resumeInput = document.createElement('input');
    resumeInput.type = 'checkbox';
    resumeInput.id = 'resumeToggle';
    resumeInput.checked = !!group.resume;
    resumeInput.onchange = () => send({
      type: 'album-resume', tabId: tab.id, groupId: group.id, resume: resumeInput.checked,
    });
    const resumeText = document.createElement('span');
    resumeText.innerHTML = iconLabel('playPause', 'Continuar de onde parei') + '<br><small>neste álbum (bom para filmes)</small>';
    resumeLabel.append(resumeInput, resumeText);
    box.appendChild(resumeLabel);
    addGroupCards(group.groups);
    addItems(sortedEntries(group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id,
      origin: `${tab.name} › ${trail.map((g) => g.name).join(' › ')}`,
    }))), false);
  } else if (tab) {
    resultsBox.classList.add('hidden');
    addGroupCards(tab.groups);
    addItems(sortedEntries(tab.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: null, origin: tab.name,
    }))), false);
  }
  if (!q && !group && !tab) resultsBox.classList.add('hidden');
  // Ícones reagem ao tema (forma/cor por família) também no celular.
  if (window.AdoradorIcons) window.AdoradorIcons.applyIcons(document, s.theme);
}

async function refresh() {
  try {
    lastState = await (await fetch('/api/state')).json();
    render();
  } catch {
    document.querySelector('#now').textContent = 'Sem conexão com o PC. Confira o Wi-Fi.';
  }
}
document.querySelector('#search').addEventListener('input', () => {
  if (document.querySelector('#search').value.trim() && currentView !== 'inicio') {
    currentView = 'inicio';
    document.querySelectorAll('#bottomNav [data-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === 'inicio');
    });
    document.querySelector('#homeSection').classList.remove('hidden');
    document.querySelector('#controlPanel').classList.add('hidden');
    document.querySelector('#queueSection').classList.add('hidden');
  }
  render();
});
document.querySelector('#searchClear').onclick = () => {
  clearSearch();
  document.querySelector('#search').focus();
};
document.querySelector('#search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); clearSearch(); }
});
document.querySelector('#useModeRemote').addEventListener('change', (e) => {
  if (lastState) lastState.useMode = e.target.value;
  send({ type: 'use-mode', mode: e.target.value });
});
document.querySelector('#showWelcomeRemote').addEventListener('change', (e) => {
  if (lastState) lastState.showWelcomeOnStart = e.target.checked;
  send({ type: 'welcome-pref', show: e.target.checked });
});
document.querySelectorAll('#bottomNav [data-view]').forEach((b) => {
  b.onclick = () => setView(b.dataset.view);
});
document.querySelector('#controlQueueBtn').onclick = () => setView('fila');
document.querySelector('#projectionCloseBtn').onclick = () => send({ type: 'projection-toggle' });
document.querySelector('#fixedProjectionBtn').onclick = () => send({ type: 'projection-toggle' });
document.querySelector('#fadeInBtn').onclick = () => send({ type: 'fade-in-toggle' });
document.querySelector('#fadeOutBtn').onclick = () => send({ type: 'fade-out' });
document.querySelector('#controlProjectionBtn').onclick = () => send({ type: 'projection-toggle' });
document.querySelectorAll('[data-theme-choice]').forEach((b) => {
  b.onclick = () => {
    if (window.AdoradorThemes) window.AdoradorThemes.applyTheme(document, b.dataset.themeChoice);
    if (window.AdoradorIcons) window.AdoradorIcons.applyIcons(document, b.dataset.themeChoice);
    if (lastState) lastState.theme = b.dataset.themeChoice;
    send({ type: 'theme', theme: b.dataset.themeChoice });
  };
});
document.querySelector('#streamingBrowser').addEventListener('change', (e) => {
  send({ type: 'streaming-browser', browser: e.target.value });
});
document.querySelector('#updateCheckBtn').onclick = () => send({ type: 'update-check' });
document.querySelector('#queueToggle').onclick = () => { queueOpen = !queueOpen; render(); };
document.querySelector('#sortMode').addEventListener('change', (e) => {
  // A organização escolhida no celular vale no PC também (fica salva).
  if (lastState) lastState.sortMode = e.target.value;
  send({ type: 'sort-mode', mode: e.target.value });
});
document.querySelectorAll('[data-key]').forEach((b) => {
  b.onclick = () => send({ type: 'service-key', key: b.dataset.key });
});
document.querySelector('#serviceClose').onclick = () => send({ type: 'service-close' });
document.querySelector('#volume').addEventListener('input', (e) => {
  document.querySelector('#volumeVal').textContent = e.target.value;
  send({ type: 'volume', value: Number(e.target.value) });
});
const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
let progressDragging = false;
const progressBar = document.querySelector('#progress');
progressBar.addEventListener('pointerdown', () => { progressDragging = true; });
progressBar.addEventListener('change', (e) => {
  progressDragging = false;
  send({ type: 'seek-to', seconds: Number(e.target.value) });
});

// Espelho da tela do serviço: foto atualizando sozinha; toque clica na
// TV na mesma proporção, arrastar rola a página (era o que faltava para
// escolher o filme no Prime sem levantar do sofá).
const mirror = document.querySelector('#serviceMirror');
let mirrorTimer = null;
function refreshMirror() {
  const p = (lastState && lastState.playback) || {};
  if (p.mode !== 'service' || (p.service && p.service.mode === 'browser')) return;
  mirror.src = '/api/service-screen?t=' + Date.now();
}
setInterval(refreshMirror, 1500);
let touchStart = null;
let lastTouchY = null;
let scrollSentAt = 0;
mirror.addEventListener('pointerdown', (e) => {
  touchStart = { x: e.clientX, y: e.clientY };
  lastTouchY = e.clientY;
});
mirror.addEventListener('pointermove', (e) => {
  if (!touchStart) return;
  const dy = lastTouchY - e.clientY;
  lastTouchY = e.clientY;
  const now = Date.now();
  if (Math.abs(dy) > 4 && now - scrollSentAt > 120) {
    scrollSentAt = now;
    send({ type: 'service-scroll', deltaY: -dy * 3 });
  }
});
mirror.addEventListener('pointerup', (e) => {
  if (!touchStart) return;
  const moved = Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y);
  touchStart = null;
  if (moved > 12) return; // foi rolagem, não toque
  const r = mirror.getBoundingClientRect();
  send({
    type: 'service-tap',
    x: (e.clientX - r.left) / r.width,
    y: (e.clientY - r.top) / r.height,
  });
  setTimeout(refreshMirror, 700);
});
refresh();
setInterval(refresh, 3000);

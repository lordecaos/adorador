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

// Igual ao PC: com algo tocando, clicar numa música pergunta antes.
function askPlayChoice(title) {
  return new Promise((resolve) => {
    const dlg = document.querySelector('#choiceDialog');
    document.querySelector('#choiceTitle').textContent = title;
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

async function playEntry(entry) {
  const p = (lastState && lastState.playback) || {};
  if (p.mode === 'item' && p.playing) {
    const choice = await askPlayChoice(entry.item.title);
    if (choice === 'queue') {
      send({ type: 'queue-add', items: [{ tabId: entry.tabId, groupId: entry.groupId, index: entry.index }] });
      return;
    }
    if (choice !== 'now') return;
  }
  send({ type: 'project', tabId: entry.tabId, groupId: entry.groupId, index: entry.index });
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
  document.querySelector('#muteBtn').textContent = p.muted ? '🔇 Mudo' : '🔊 Som';
  const vol = document.querySelector('#volume');
  if (typeof p.volume === 'number' && document.activeElement !== vol) {
    vol.value = p.volume;
    document.querySelector('#volumeVal').textContent = p.muted ? 'mudo' : String(p.volume);
  }
  const qbox = document.querySelector('#queueBox');
  const queue = p.queue || [];
  document.querySelector('#queueToggle').textContent =
    '⏭ Fila' + (queue.length ? ' (' + queue.length + ')' : '') + (queueOpen ? ' ▾' : ' ▸');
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
  document.querySelector('#now').textContent =
    p.mode === 'item' && p.item ? '▶ ' + p.item.title :
    p.mode === 'bible' && p.bible ? '📖 ' + p.bible.reference :
    p.mode === 'black' ? '⬛ Tela preta' :
    p.mode === 'screen' && p.screen ? '🖼️ ' + p.screen.name :
    p.mode === 'service' && p.service ? '📺 ' + p.service.name + ' na TV' : 'Tela de boas-vindas';
  document.querySelector('#serviceBox').classList.toggle('hidden', p.mode !== 'service');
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
    b.textContent = '📺 ' + service.name;
    b.onclick = () => send({ type: 'service-open', serviceId: service.id });
    serviceChips.appendChild(b);
  }
  const sortSel = document.querySelector('#sortMode');
  if (document.activeElement !== sortSel && s.sortMode) sortSel.value = s.sortMode;
  // Telas de espera para projetar pelo celular (boas-vindas e outras).
  const screenChips = document.querySelector('#screenChips');
  screenChips.innerHTML = '';
  for (const screen of s.screens || []) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = '🖼️ ' + screen.name;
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
    b.textContent = t.name;
    b.onclick = () => { document.querySelector('#search').value = ''; navTabId = t.id; navGroupId = null; render(); };
    chips.appendChild(b);
  }

  const q = document.querySelector('#search').value.trim().toLowerCase();
  document.querySelector('#tabName').textContent = q
    ? '🔎 Resultados em todas as abas'
    : group ? `${tab.name} › ${trail.map((g) => g.name).join(' › ')}` : (tab ? 'Aba: ' + tab.name : '');

  const box = document.querySelector('#content');
  box.innerHTML = '';
  const sortedEntries = (entries) => (window.AdoradorSort
    ? window.AdoradorSort.sortEntries(entries, s.sortMode || 'auto') : entries);
  const addItems = (entries, showOrigin) => {
    entries.slice(0, 200).forEach((e) => {
      const row = document.createElement('div');
      row.className = 'row';
      const b = document.createElement('button');
      const onAir = p.mode === 'item' && p.tabId === e.tabId &&
        (p.groupId || null) === (e.groupId || null) && p.index === e.index;
      b.className = 'item' + (onAir ? ' onair' : '');
      b.textContent = (e.item.type === 'text' ? '📖 ' : e.item.type === 'file' ? (e.item.kind === 'video' ? '🎬 ' : '🎵 ') : '🎵 ') + e.item.title;
      if (showOrigin) {
        const small = document.createElement('small');
        small.textContent = e.origin;
        b.appendChild(small);
      }
      b.onclick = () => playEntry(e);
      const q = document.createElement('button');
      q.className = 'qbtn';
      q.textContent = '⏭';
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
      card.innerHTML = `${g.cover ? `<img src="${g.cover}" alt="">` : `<div class="cover">${g.kind === 'folder' ? '🗂️' : '💿'}</div>`}
        <b></b><small>${groupCount(g)} item(ns)${(g.groups || []).length ? ` · ${g.groups.length} sub-álbum(ns)` : ''}</small>`;
      card.querySelector('b').textContent = g.name;
      card.onclick = () => { navGroupId = g.id; render(); };
      grid.appendChild(card);
    }
    box.appendChild(grid);
  };

  if (q) {
    addItems(/^\d+$/.test(q) ? filterEntries(tabs.flatMap(tabEntries), q) : sortedEntries(filterEntries(tabs.flatMap(tabEntries), q)), true);
  } else if (group) {
    const back = document.createElement('button');
    back.className = 'item';
    back.textContent = '⬅ Voltar para ' + (trail.length > 1 ? trail[trail.length - 2].name : tab.name);
    back.onclick = () => {
      navGroupId = trail.length > 1 ? trail[trail.length - 2].id : null;
      render();
    };
    box.appendChild(back);
    addGroupCards(group.groups);
    addItems(sortedEntries(group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id,
      origin: `${tab.name} › ${trail.map((g) => g.name).join(' › ')}`,
    }))), false);
  } else if (tab) {
    addGroupCards(tab.groups);
    addItems(sortedEntries(tab.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: null, origin: tab.name,
    }))), false);
  }
}

async function refresh() {
  try {
    lastState = await (await fetch('/api/state')).json();
    render();
  } catch {
    document.querySelector('#now').textContent = 'Sem conexão com o PC. Confira o Wi-Fi.';
  }
}
document.querySelector('#search').addEventListener('input', render);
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
  if (p.mode !== 'service') return;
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

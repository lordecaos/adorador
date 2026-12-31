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

function tabEntries(tab) {
  const out = tab.items.map((item, index) => ({ item, index, tabId: tab.id, groupId: null, origin: tab.name }));
  for (const g of tab.groups || []) {
    g.items.forEach((item, index) => out.push({
      item, index, tabId: tab.id, groupId: g.id, origin: `${tab.name} › ${g.name}`,
    }));
  }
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
  qbox.innerHTML = queue.length ? '<h2 style="font-size:18px">⏭ Fila (' + queue.length + ')</h2>' : '';
  queue.forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'queueItem';
    const label = document.createElement('span');
    label.textContent = (i + 1) + '. ' + (entry.item ? entry.item.title : 'Item');
    const del = document.createElement('button');
    del.textContent = '✕';
    del.onclick = () => send({ type: 'queue-remove', queueIndex: i });
    row.append(label, del);
    qbox.appendChild(row);
  });
  document.querySelector('#now').textContent =
    p.mode === 'item' && p.item ? '▶ ' + p.item.title :
    p.mode === 'bible' && p.bible ? '📖 ' + p.bible.reference :
    p.mode === 'black' ? '⬛ Tela preta' :
    p.mode === 'screen' && p.screen ? '🖼️ ' + p.screen.name : 'Tela de boas-vindas';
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
  const group = tab && (tab.groups || []).find((g) => g.id === navGroupId);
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
    : group ? `${tab.name} › ${group.name}` : (tab ? 'Aba: ' + tab.name : '');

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
      b.textContent = (e.item.type === 'text' ? '📖 ' : '🎵 ') + e.item.title;
      if (showOrigin) {
        const small = document.createElement('small');
        small.textContent = e.origin;
        b.appendChild(small);
      }
      b.onclick = () => send({ type: 'project', tabId: e.tabId, groupId: e.groupId, index: e.index });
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

  if (q) {
    addItems(/^\d+$/.test(q) ? filterEntries(tabs.flatMap(tabEntries), q) : sortedEntries(filterEntries(tabs.flatMap(tabEntries), q)), true);
  } else if (group) {
    const back = document.createElement('button');
    back.className = 'item';
    back.textContent = '⬅ Voltar para ' + tab.name;
    back.onclick = () => { navGroupId = null; render(); };
    box.appendChild(back);
    addItems(sortedEntries(group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id, origin: `${tab.name} › ${group.name}`,
    }))), false);
  } else if (tab) {
    if ((tab.groups || []).length) {
      const grid = document.createElement('div');
      grid.className = 'groups';
      for (const g of tab.groups) {
        const card = document.createElement('button');
        card.className = 'group';
        card.innerHTML = `${g.cover ? `<img src="${g.cover}" alt="">` : '<div class="cover">💿</div>'}
          <b></b><small>${g.items.length} item(ns)</small>`;
        card.querySelector('b').textContent = g.name;
        card.onclick = () => { navGroupId = g.id; render(); };
        grid.appendChild(card);
      }
      box.appendChild(grid);
    }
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
document.querySelector('#volume').addEventListener('input', (e) => {
  document.querySelector('#volumeVal').textContent = e.target.value;
  send({ type: 'volume', value: Number(e.target.value) });
});
refresh();
setInterval(refresh, 3000);

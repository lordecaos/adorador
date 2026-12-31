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
  document.querySelector('#now').textContent =
    p.mode === 'item' && p.item ? '▶ ' + p.item.title :
    p.mode === 'black' ? '⬛ Tela preta' : 'Tela de boas-vindas';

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
  const addItems = (entries, showOrigin) => {
    entries.slice(0, 200).forEach((e) => {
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
      box.appendChild(b);
    });
    if (!entries.length) box.innerHTML = '<p class="muted">Nada encontrado.</p>';
  };

  if (q) {
    addItems(filterEntries(tabs.flatMap(tabEntries), q), true);
  } else if (group) {
    const back = document.createElement('button');
    back.className = 'item';
    back.textContent = '⬅ Voltar para ' + tab.name;
    back.onclick = () => { navGroupId = null; render(); };
    box.appendChild(back);
    addItems(group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id, origin: `${tab.name} › ${group.name}`,
    })), false);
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
    addItems(tab.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: null, origin: tab.name,
    })), false);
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
refresh();
setInterval(refresh, 3000);

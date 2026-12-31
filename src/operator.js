'use strict';
const $ = (s) => document.querySelector(s);
let library = null;
let activeTabId = null;
let activeGroupId = null; // null = raiz da aba (cartões de álbuns + itens soltos)
let editMode = false;
let queueOpen = false; // fila recolhida por padrão, abre no botão
let browseState = null; // página atual do YouTube dentro do programa
let playback = { mode: 'welcome', item: null, tabId: null, groupId: null, index: -1 };

const uid = () => Math.random().toString(36).slice(2, 10);
const activeTab = () => library.tabs.find((t) => t.id === activeTabId) || library.tabs[0];
const activeGroup = () => {
  const tab = activeTab();
  return (tab.groups || []).find((g) => g.id === activeGroupId) || null;
};
const status = (msg) => { $('#status').textContent = msg; };
const tabCount = (tab) => tab.items.length + (tab.groups || []).reduce((n, g) => n + g.items.length, 0);

async function save() { library = await window.adorador.saveLibrary(library); }

// Diálogo próprio de texto (overlay). O Electron NÃO implementa
// window.prompt() (devolve null sem mostrar nada) e o <dialog> nativo
// não deixava digitar no PC do Lucas — por isso overlay próprio, com
// foco garantido no campo e OK vazio avisando sem fechar.
function askText(title, initial = '', { multiline = false, allowEmpty = false } = {}) {
  return new Promise((resolve) => {
    const dlg = $('#askDialog');
    const input = multiline ? $('#askText') : $('#askInput');
    $('#askTitle').textContent = title;
    $('#askError').textContent = '';
    $('#askInput').classList.toggle('hidden', multiline);
    $('#askText').classList.toggle('hidden', !multiline);
    input.value = initial || '';
    dlg.classList.remove('hidden');
    const done = (value) => {
      $('#askOk').onclick = null;
      $('#askCancel').onclick = null;
      dlg.onkeydown = null;
      dlg.classList.add('hidden');
      resolve(value);
    };
    const confirm = () => {
      if (!allowEmpty && !input.value.trim()) {
        $('#askError').textContent = 'Digite um nome para continuar (ou toque em Cancelar).';
        input.focus();
        return;
      }
      done(input.value);
    };
    $('#askOk').onclick = confirm;
    $('#askCancel').onclick = () => done(null);
    dlg.onkeydown = (e) => {
      if (e.key === 'Enter' && !multiline) { e.preventDefault(); confirm(); }
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
    };
    // Foco depois de mostrar (e de novo um instante depois, por segurança).
    requestAnimationFrame(() => { input.focus(); input.select(); });
    setTimeout(() => { if (!dlg.classList.contains('hidden')) input.focus(); }, 60);
  });
}

// "Tocar agora ou em seguida?" quando já tem algo tocando.
function askPlayChoice(title) {
  return new Promise((resolve) => {
    const dlg = $('#choiceDialog');
    $('#choiceTitle').textContent = title;
    $('#choiceText').textContent = 'Já tem algo tocando. Quer substituir agora ou colocar na fila para tocar em seguida?';
    dlg.classList.remove('hidden');
    const done = (value) => {
      $('#choiceNow').onclick = null;
      $('#choiceQueue').onclick = null;
      $('#choiceCancel').onclick = null;
      dlg.classList.add('hidden');
      resolve(value);
    };
    $('#choiceNow').onclick = () => done('now');
    $('#choiceQueue').onclick = () => done('queue');
    $('#choiceCancel').onclick = () => done(null);
  });
}

// Menu ⋯ simples, ancorado no botão clicado.
function openMenu(anchor, options) {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const menu = document.createElement('div');
  menu.className = 'menu';
  for (const [label, fn] of options) {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { menu.remove(); fn(); };
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + 'px';
  setTimeout(() => {
    const close = (e) => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('click', close); } };
    document.addEventListener('click', close);
  }, 0);
}

const isPlayingItem = () => playback.mode === 'item' && playback.playing;
const refOf = (e) => ({ tabId: e.tabId, groupId: e.groupId || null, index: e.index });

async function playEntry(entry) {
  if (isPlayingItem()) {
    const choice = await askPlayChoice(entry.item.title);
    if (choice === 'queue') {
      await window.adorador.command({ type: 'queue-add', items: [refOf(entry)] });
      status(`⏭ Na fila: "${entry.item.title}" toca em seguida.`);
      return;
    }
    if (choice !== 'now') return;
  }
  window.adorador.command({ type: 'project', ...refOf(entry) });
}

async function queueEntry(entry) {
  await window.adorador.command({ type: 'queue-add', items: [refOf(entry)] });
  status(`⏭ Na fila: "${entry.item.title}".`);
}

// Busca: número puro usa a regra do hino (001 = 1, exato primeiro, depois
// os que começam com o número, em ordem crescente); texto procura no título
// e também no nome da aba/álbum (para "Adoradores" achar o álbum inteiro).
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
    e.item.title.toLowerCase().includes(q) ||
    (e.origin || '').toLowerCase().includes(q));
}

// Todas as entradas de uma aba (itens soltos + itens dos álbuns), com origem.
function tabEntries(tab) {
  const out = tab.items.map((item, index) => ({
    item, index, tabId: tab.id, groupId: null, origin: tab.name, list: tab.items,
  }));
  for (const g of tab.groups || []) {
    g.items.forEach((item, index) => out.push({
      item, index, tabId: tab.id, groupId: g.id, origin: `${tab.name} › ${g.name}`, list: g.items,
    }));
  }
  return out;
}
const allEntries = () => library.tabs.filter((t) => t.kind !== 'bible').flatMap(tabEntries);
const sortMode = () => (library.settings && library.settings.sortMode) || 'auto';
const sorted = (entries) => window.AdoradorSort.sortEntries(entries, sortMode());

function itemElement(entry, { showOrigin = false, reorder = false } = {}) {
  const { item, index, tabId, groupId, list } = entry;
  const el = document.createElement('div');
  const onAir = playback.mode === 'item' && playback.tabId === tabId &&
    (playback.groupId || null) === (groupId || null) && playback.index === index;
  el.className = 'item' + (onAir ? ' onair' : '');
  el.innerHTML = `
    ${item.thumbnail ? `<img src="${item.thumbnail}" alt="">` : `<div style="width:96px;text-align:center;font-size:28px">${item.type === 'file' ? (item.kind === 'audio' ? '🎵' : '🎬') : '📖'}</div>`}
    <div class="t"><b></b><small>${item.type === 'text' ? 'Texto' : item.type === 'file' ? (item.kind === 'audio' ? 'Música deste PC' : 'Filme/vídeo deste PC') : (item.duration || 'Vídeo do YouTube')}</small></div>
    ${showOrigin ? '<span class="origin"></span>' : ''}
    ${onAir ? '<span class="badge">NO AR</span>' : ''}
    ${reorder && editMode ? '<button data-a="up" title="Subir">↑</button><button data-a="down" title="Descer">↓</button><button data-a="del" title="Remover">🗑</button>' : ''}
    <button data-a="dots" title="Mais opções">⋯</button>
    <button data-a="play" class="primary">▶ Projetar</button>`;
  el.querySelector('b').textContent = item.title;
  if (showOrigin) el.querySelector('.origin').textContent = entry.origin;
  el.querySelector('[data-a=play]').onclick = () => playEntry(entry);
  el.querySelector('[data-a=dots]').onclick = (e) => openMenu(e.currentTarget, [
    ['▶ Tocar agora', () => window.adorador.command({ type: 'project', ...refOf(entry) })],
    ['⏭ Tocar em seguida (fila)', () => queueEntry(entry)],
  ]);
  if (reorder && editMode) {
    el.querySelector('[data-a=del]').onclick = async () => {
      if (!confirm(`Remover "${item.title}"?`)) return;
      list.splice(index, 1); await save(); render();
    };
    el.querySelector('[data-a=up]').onclick = async () => {
      if (index === 0) return;
      [list[index - 1], list[index]] = [list[index], list[index - 1]];
      await save(); render();
    };
    el.querySelector('[data-a=down]').onclick = async () => {
      if (index >= list.length - 1) return;
      [list[index + 1], list[index]] = [list[index], list[index + 1]];
      await save(); render();
    };
  }
  return el;
}

function renderItems(box, entries, opts) {
  const list = document.createElement('div');
  list.className = 'items';
  const shown = entries.slice(0, 200);
  if (!shown.length) {
    list.innerHTML = '<p class="muted">Nada aqui ainda.' +
      (editMode ? ' Importe uma playlist ou adicione um vídeo.' : ' Toque em ⚙ Configurações para adicionar conteúdo.') + '</p>';
  }
  for (const e of shown) list.appendChild(itemElement(e, opts));
  if (entries.length > shown.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = `Mostrando ${shown.length} de ${entries.length}. Use a busca para achar os demais pelo nome ou número.`;
    list.appendChild(p);
  }
  box.appendChild(list);
}

function render() {
  document.body.classList.toggle('light', library.theme === 'light');
  $('#themeBtn').textContent = library.theme === 'light' ? '🌙 Escuro' : '☀️ Claro';
  $('#settingsBtn').classList.toggle('editing', editMode);
  $('#settingsBtn').textContent = editMode ? '✔ Concluir edição' : '⚙ Configurações';
  $('#editTools').classList.toggle('hidden', !editMode);
  $('#settingsPanel').classList.toggle('hidden', !editMode);

  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const tab of library.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = tab.kind === 'bible' ? `📖 ${tab.name}` : `${tab.name} (${tabCount(tab)})`;
    el.appendChild(label);
    if (editMode && tab.kind !== 'bible') {
      const rename = document.createElement('button');
      rename.textContent = '✎';
      rename.title = `Renomear a aba "${tab.name}"`;
      rename.onclick = async (e) => {
        e.stopPropagation();
        const name = await askText('Nome da aba:', tab.name);
        if (!name || !name.trim()) return;
        tab.name = name.trim();
        await save(); render();
      };
      el.appendChild(rename);
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.title = `Excluir a aba "${tab.name}"`;
      del.onclick = async (e) => {
        e.stopPropagation();
        if (library.tabs.length === 1) return alert('Precisa existir pelo menos uma aba.');
        if (!confirm(`Excluir a aba "${tab.name}" e seus ${tabCount(tab)} itens?\n\nDica: exporte suas abas antes se quiser guardar uma cópia.`)) return;
        library.tabs = library.tabs.filter((t) => t.id !== tab.id);
        if (activeTabId === tab.id) { activeTabId = library.tabs[0].id; activeGroupId = null; }
        await save(); render();
        status(`Aba "${tab.name}" excluída.`);
      };
      el.appendChild(del);
    }
    el.onclick = () => {
      // Trocar de aba sai dos resultados da busca global.
      $('#globalSearch').value = '';
      activeTabId = tab.id; activeGroupId = null; render();
    };
    // Arrastar a aba para mudar a ordem (a Bíblia fica fixa na frente).
    if (tab.kind !== 'bible') {
      el.draggable = true;
      el.title = 'Arraste para mudar a ordem das abas';
      el.ondragstart = (e) => {
        e.dataTransfer.setData('text/plain', tab.id);
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
      };
      el.ondragend = () => el.classList.remove('dragging');
      el.ondragover = (e) => { e.preventDefault(); el.classList.add('dragover'); };
      el.ondragleave = () => el.classList.remove('dragover');
      el.ondrop = async (e) => {
        e.preventDefault();
        el.classList.remove('dragover');
        const draggedId = e.dataTransfer.getData('text/plain');
        if (!draggedId || draggedId === tab.id) return;
        const from = library.tabs.findIndex((t) => t.id === draggedId);
        const to = library.tabs.findIndex((t) => t.id === tab.id);
        if (from < 1 || to < 1) return; // posição 0 é a Bíblia
        const [moved] = library.tabs.splice(from, 1);
        library.tabs.splice(to, 0, moved);
        await save(); render();
        status(`Aba "${moved.name}" movida.`);
      };
    }
    tabs.appendChild(el);
  }
  if (editMode) {
    const add = document.createElement('button');
    add.textContent = '+ Nova aba';
    add.onclick = async () => {
      const name = await askText('Nome da nova aba (ex.: Louvor Jovem):');
      if (!name || !name.trim()) return;
      const tab = { id: uid(), name: name.trim(), items: [], groups: [] };
      library.tabs.push(tab); activeTabId = tab.id; activeGroupId = null;
      await save(); render();
    };
    tabs.appendChild(add);
  }

  const tab = activeTab();
  const group = activeGroup();
  if (activeGroupId && !group) activeGroupId = null;
  $('#crumb').classList.toggle('hidden', !group);
  if (group) $('#crumbTitle').textContent = `${tab.name} › ${group.name} (${group.items.length})`;
  $('#newGroup').classList.toggle('hidden', !!group);
  $('#importAsGroup').classList.toggle('hidden', !!group);
  $('#clearLoose').classList.toggle('hidden', !!group);
  $('#clearGroup').classList.toggle('hidden', !group);
  $('#updateGroup').classList.toggle('hidden', !group);
  $('#editHint').textContent = group
    ? `Importar/adicionar agora entra dentro do álbum "${group.name}".`
    : 'Importar playlist entra como itens soltos nesta aba; "Importar como álbum" cria um cartão (ex.: Adoradores 1) com as músicas dentro.';

  const globalQEarly = $('#globalSearch').value.trim().toLowerCase();
  const isBibleTab = tab.kind === 'bible' && !globalQEarly;
  $('#biblePanel').classList.toggle('hidden', !isBibleTab);
  $('#content').classList.toggle('hidden', isBibleTab);
  $('#searchRow').classList.toggle('hidden', isBibleTab);
  if (isBibleTab) $('#editTools').classList.add('hidden');

  const box = $('#content');
  box.innerHTML = '';
  const globalQ = $('#globalSearch').value.trim().toLowerCase();
  const q = $('#search').value.trim().toLowerCase();

  if (globalQ) {
    const h = document.createElement('h3');
    h.textContent = '🔎 Resultados em todas as abas';
    box.appendChild(h);
    renderItems(box, /^\d+$/.test(globalQ) ? filterEntries(allEntries(), globalQ) : sorted(filterEntries(allEntries(), globalQ)), { showOrigin: true });
  } else if (group) {
    const entries = group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id, origin: `${tab.name} › ${group.name}`, list: group.items,
    }));
    renderItems(box, q && !/^\d+$/.test(q) ? sorted(filterEntries(entries, q)) : (q ? filterEntries(entries, q) : sorted(entries)), { reorder: !q && sortMode() === 'playlist' });
  } else if (q) {
    // Busca dentro da aba alcança itens soltos e álbuns, mostrando a origem.
    renderItems(box, /^\d+$/.test(q) ? filterEntries(tabEntries(tab), q) : sorted(filterEntries(tabEntries(tab), q)), { showOrigin: true });
  } else {
    if ((tab.groups || []).length) {
      const grid = document.createElement('div');
      grid.className = 'groups';
      for (const g of tab.groups) {
        const cover = g.cover || (g.items.find((i) => i.thumbnail) || {}).thumbnail;
        const card = document.createElement('div');
        card.className = 'group';
        card.innerHTML = `
          ${cover ? `<img src="${cover}" alt="">` : '<div class="cover">💿</div>'}
          <button class="dots" data-a="dots" title="Opções do álbum">⋯</button>
          <b></b><small>${g.items.length} item(ns) — toque para abrir</small>
          ${editMode ? '<div class="tools"><button data-a="rename">✎ Renomear</button><button data-a="del">✕ Excluir</button></div>' : ''}`;
        card.querySelector('b').textContent = g.name;
        card.onclick = () => { activeGroupId = g.id; render(); };
        card.querySelector('[data-a=dots]').onclick = (e) => {
          e.stopPropagation();
          const refs = g.items.map((item, index) => ({ tabId: tab.id, groupId: g.id, index }));
          const options = [
            ['▶ Tocar álbum inteiro', async () => {
              if (!refs.length) return status('Este álbum está vazio.');
              await window.adorador.command({ type: 'project', ...refs[0] });
              if (refs.length > 1) await window.adorador.command({ type: 'queue-add', items: refs.slice(1) });
              status(`▶ Tocando o álbum "${g.name}" inteiro.`);
            }],
            ['⏭ Enfileirar álbum inteiro', async () => {
              if (!refs.length) return status('Este álbum está vazio.');
              await window.adorador.command({ type: 'queue-add', items: refs });
              status(`⏭ Álbum "${g.name}" na fila (${refs.length} itens).`);
            }],
            ['🔄 Atualizar álbum (vídeos novos)', () => updateAlbum(tab, g)],
            ['📂 Abrir álbum', () => { activeGroupId = g.id; render(); }],
          ];
          if (editMode) {
            options.push(
              ['✎ Renomear álbum', async () => {
                const name = await askText('Nome do álbum:', g.name);
                if (!name || !name.trim()) return;
                g.name = name.trim(); await save(); render();
              }],
              ['🧹 Limpar álbum (apagar os itens)', async () => {
                if (!g.items.length) return status('Este álbum já está vazio.');
                if (!confirm(`Apagar os ${g.items.length} itens do álbum "${g.name}"? O álbum continua existindo, vazio.`)) return;
                g.items = []; g.cover = '';
                await save(); render(); status(`Álbum "${g.name}" limpo.`);
              }],
              ['✕ Excluir álbum inteiro', async () => {
                if (!confirm(`Excluir o álbum "${g.name}" e suas ${g.items.length} músicas?`)) return;
                tab.groups = tab.groups.filter((x) => x.id !== g.id);
                await save(); render(); status(`Álbum "${g.name}" excluído.`);
              }],
            );
          }
          openMenu(e.currentTarget, options);
        };
        if (editMode) {
          card.querySelector('[data-a=rename]').onclick = async (e) => {
            e.stopPropagation();
            const name = await askText('Nome do álbum:', g.name);
            if (!name || !name.trim()) return;
            g.name = name.trim();
            await save(); render();
          };
          card.querySelector('[data-a=del]').onclick = async (e) => {
            e.stopPropagation();
            if (!confirm(`Excluir o álbum "${g.name}" e suas ${g.items.length} músicas?`)) return;
            tab.groups = tab.groups.filter((x) => x.id !== g.id);
            await save(); render();
            status(`Álbum "${g.name}" excluído.`);
          };
        }
        grid.appendChild(card);
      }
      box.appendChild(grid);
    }
    if (tab.items.length || !(tab.groups || []).length) {
      if ((tab.groups || []).length && tab.items.length) {
        const h = document.createElement('h3');
        h.textContent = 'Itens soltos';
        box.appendChild(h);
      }
      const entries = tab.items.map((item, index) => ({
        item, index, tabId: tab.id, groupId: null, origin: tab.name, list: tab.items,
      }));
      renderItems(box, sorted(entries), { reorder: sortMode() === 'playlist' });
    }
  }

  if (typeof playback.volume === 'number' && document.activeElement !== $('#volume')) {
    $('#volume').value = playback.volume;
  }
  $('#muteBtn').textContent = playback.muted ? '🔇 Mudo' : '🔊 Som';
  $('#muteBtn').title = playback.muted ? 'Restaurar o som' : 'Silenciar';
  $('#nowPlaying').textContent =
    playback.mode === 'item' && playback.item ? `▶ ${playback.item.title}` :
    playback.mode === 'bible' && playback.bible ? `📖 ${playback.bible.reference}` :
    playback.mode === 'black' ? '⬛ Tela preta' :
    playback.mode === 'screen' && playback.screen ? `🖼️ ${playback.screen.name}` :
    playback.mode === 'service' && playback.service ? `📺 ${playback.service.name} na TV/projeção` : 'Tela de boas-vindas';
  $('#serviceTools').classList.toggle('hidden', playback.mode !== 'service');

  const queue = playback.queue || [];
  $('#queueTitle').textContent = `⏭ Fila de reprodução${queue.length ? ` (${queue.length})` : ''}`;
  $('#queueArrow').textContent = queueOpen ? '▾' : '▸';
  $('#queueBody').classList.toggle('hidden', !queueOpen);
  const qbox = $('#queueList');
  qbox.innerHTML = queue.length ? '' : '<p class="muted">Fila vazia. Com algo tocando, clique num item e escolha “Tocar em seguida”.</p>';
  queue.forEach((entry, i) => {
    const row = document.createElement('div');
    row.className = 'queueItem';
    row.draggable = true;
    row.title = 'Arraste para mudar a ordem da fila';
    const grip = document.createElement('span');
    grip.className = 'grip';
    grip.textContent = '⠿';
    const label = document.createElement('span');
    label.textContent = `${i + 1}. ${entry.item ? entry.item.title : 'Item'}`;
    const del = document.createElement('button');
    del.textContent = '✕';
    del.title = 'Tirar da fila';
    del.onclick = () => window.adorador.command({ type: 'queue-remove', queueIndex: i });
    row.append(grip, label, del);
    row.ondragstart = (e) => {
      e.dataTransfer.setData('text/plain', String(i));
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    };
    row.ondragend = () => row.classList.remove('dragging');
    row.ondragover = (e) => { e.preventDefault(); row.classList.add('dragover'); };
    row.ondragleave = () => row.classList.remove('dragover');
    row.ondrop = (e) => {
      e.preventDefault();
      row.classList.remove('dragover');
      const from = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isInteger(from) && from !== i) {
        window.adorador.command({ type: 'queue-move', from, to: i });
      }
    };
    qbox.appendChild(row);
  });
  $('#queueTools').classList.toggle('hidden', !queue.length);
  renderScreens();
  renderServices();
  renderBrowseDest();
}


// ---- Telas de espera (boas-vindas e outras, com imagem/vídeo de fundo) ----
function renderScreens() {
  const box = $('#screenList');
  box.innerHTML = '';
  for (const screen of library.screens || []) {
    const row = document.createElement('div');
    row.className = 'queueItem';
    const label = document.createElement('span');
    label.textContent = (screen.media ? (screen.media.kind === 'video' ? '🎬 ' : '🖼️ ') : '🔥 ') + screen.name;
    const show = document.createElement('button');
    show.className = 'primary';
    show.textContent = 'Projetar';
    show.onclick = () => {
      window.adorador.command({ type: 'screen', screenId: screen.id });
      status(`🖼️ Projetando a tela "${screen.name}".`);
    };
    row.append(label, show);
    if (editMode) {
      const dots = document.createElement('button');
      dots.textContent = '⋯';
      dots.title = 'Editar esta tela';
      dots.onclick = (e) => openMenu(e.currentTarget, [
        ['✎ Nome da tela', async () => {
          const name = await askText('Nome da tela (ex.: Avisos):', screen.name);
          if (!name || !name.trim()) return;
          screen.name = name.trim(); await save(); render();
        }],
        ['✎ Título e texto', async () => {
          const title = await askText('Título grande na projeção:', screen.title, { allowEmpty: true });
          if (title === null) return;
          const text = await askText('Texto abaixo do título:', screen.text, { multiline: true, allowEmpty: true });
          if (text === null) return;
          screen.title = title; screen.text = text; await save(); render();
          status(`Tela "${screen.name}" atualizada.`);
        }],
        ['🖼️ Imagem/vídeo de fundo…', async () => {
          try {
            const media = await window.adorador.pickScreenMedia();
            if (!media) return;
            screen.media = media; await save(); render();
            status(`Fundo da tela "${screen.name}" definido (arquivo copiado para a pasta do programa).`);
          } catch (err) { status('❌ ' + err.message); }
        }],
        ...(screen.media ? [['🧹 Tirar o fundo', async () => {
          screen.media = null; await save(); render();
        }]] : []),
        ...((library.screens || []).length > 1 ? [['✕ Excluir esta tela', async () => {
          if (!confirm(`Excluir a tela "${screen.name}"?`)) return;
          library.screens = library.screens.filter((x) => x.id !== screen.id);
          await save(); render();
        }]] : []),
      ]);
      row.appendChild(dots);
    }
    box.appendChild(row);
  }
  if (editMode) {
    const add = document.createElement('button');
    add.textContent = '+ Nova tela';
    add.onclick = async () => {
      const name = await askText('Nome da nova tela (ex.: Avisos, Oferta, Ceia):');
      if (!name || !name.trim()) return;
      library.screens.push({ id: uid(), name: name.trim(), title: name.trim(), text: '', media: null });
      await save(); render();
      status(`Tela "${name.trim()}" criada. No ⋯ dela dá para pôr título, texto e imagem/vídeo de fundo.`);
    };
    box.appendChild(add);
  }
}

// ---- Serviços de streaming (Netflix, Disney+, Globoplay...) ----
const KNOWN_SERVICES = [
  { name: 'Netflix', url: 'https://www.netflix.com/', widevine: true },
  { name: 'YouTube', url: 'https://www.youtube.com/' },
  { name: 'Disney+', url: 'https://www.disneyplus.com/', widevine: true },
  { name: 'Prime Video', url: 'https://www.primevideo.com/' },
  { name: 'Globoplay', url: 'https://globoplay.globo.com/' },
];

async function addService(service) {
  if (service.widevine && !confirm(
    `Aviso honesto sobre o ${service.name}: ele usa uma proteção de vídeo (Widevine) ` +
    'que este programa não traz licenciada. Pode tocar em qualidade baixa ou o ' +
    'serviço pode recusar a reprodução aqui. Quer adicionar mesmo assim?')) return;
  if (!Array.isArray(library.services)) library.services = [];
  if (library.services.some((sv) => sv.url === service.url)) {
    return status(`O serviço "${service.name}" já está na lista.`);
  }
  library.services.push({ id: uid(), name: service.name, url: service.url });
  await save(); render();
  status(`📺 Serviço "${service.name}" adicionado. Toque nele para abrir na TV/projeção e entrar na sua conta uma vez.`);
}

function renderServices() {
  const box = $('#serviceList');
  box.innerHTML = '';
  for (const service of library.services || []) {
    const row = document.createElement('div');
    row.className = 'serviceRow';
    const open = document.createElement('button');
    open.className = 'open';
    open.textContent = '📺 ' + service.name;
    open.title = 'Abrir na TV/projeção';
    open.onclick = () => {
      window.adorador.command({ type: 'service-open', serviceId: service.id });
      status(`📺 Abrindo ${service.name} na TV/projeção. Volume, pause e voltar pelo celular ou aqui.`);
    };
    row.appendChild(open);
    if (editMode) {
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = `Tirar ${service.name} da lista (o login continua salvo)`;
      del.onclick = async () => {
        if (!confirm(`Tirar "${service.name}" da lista de serviços?`)) return;
        library.services = library.services.filter((sv) => sv.id !== service.id);
        await save(); render();
      };
      row.appendChild(del);
    }
    box.appendChild(row);
  }
  const add = document.createElement('button');
  add.textContent = '+ Adicionar serviço';
  add.onclick = (e) => openMenu(e.currentTarget, [
    ...KNOWN_SERVICES.map((sv) => [sv.name + (sv.widevine ? ' (pode recusar: Widevine)' : ''), () => addService(sv)]),
    ['Outro endereço…', async () => {
      const name = await askText('Nome do serviço (ex.: Max):');
      if (!name || !name.trim()) return;
      const url = await askText('Endereço do serviço (começando com https://):');
      if (!url || !/^https:\/\//.test(url.trim())) return status('Endereço inválido: precisa começar com https://');
      addService({ name: name.trim(), url: url.trim() });
    }],
  ]);
  box.appendChild(add);
}

// ---- YouTube dentro do programa: mandar vídeo/playlist para aba/álbum ----
function renderBrowseDest() {
  const sel = $('#browseDest');
  const current = sel.value;
  sel.innerHTML = '';
  for (const tab of library.tabs.filter((t) => t.kind !== 'bible')) {
    const o = document.createElement('option');
    o.value = tab.id + '|';
    o.textContent = `Aba ${tab.name} (itens soltos)`;
    sel.appendChild(o);
    for (const g of tab.groups || []) {
      const og = document.createElement('option');
      og.value = tab.id + '|' + g.id;
      og.textContent = `${tab.name} › álbum ${g.name}`;
      sel.appendChild(og);
    }
  }
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
}

function browseDestination() {
  const [tabId, groupId] = ($('#browseDest').value || '').split('|');
  const tab = library.tabs.find((t) => t.id === tabId) || library.tabs.find((t) => t.kind !== 'bible');
  const group = tab && groupId ? (tab.groups || []).find((g) => g.id === groupId) : null;
  return { tab, group };
}

function renderBrowseState() {
  const box = $('#browseNow');
  if (!browseState || !browseState.url || browseState.url === 'about:blank') {
    box.textContent = 'Abra o YouTube aqui dentro, ache o vídeo ou a playlist e mande direto para uma aba/álbum, sem copiar link.';
    return;
  }
  const kind = browseState.playlistId ? 'playlist' : browseState.videoId ? 'vídeo' : 'página';
  box.textContent = `Agora no YouTube (${kind}): ${browseState.title || browseState.url}`;
}

function renderYoutubeStatus(s) {
  if (!s) return;
  $('#ytStatus').textContent = s.loggedIn
    ? '✅ Conta do YouTube conectada neste PC. Se ela tiver Premium, a projeção toca sem anúncios.'
    : 'Nenhuma conta do YouTube conectada ainda neste PC.';
  $('#adblockToggle').checked = s.adblock !== false;
}

async function init() {
  library = await window.adorador.getLibrary();
  if (!library.settings) library.settings = { adblock: true };
  for (const t of library.tabs) if (!Array.isArray(t.groups)) t.groups = [];
  if (!Array.isArray(library.services)) library.services = [];
  renderYoutubeStatus(await window.adorador.youtubeStatus());
  window.adorador.onYoutubeStatus(renderYoutubeStatus);
  if (!Array.isArray(library.screens) || !library.screens.length) {
    library.screens = [{ id: 'welcome', name: 'Boas-vindas', title: 'Adorador', text: 'Sejam bem-vindos à casa do Senhor', media: null }];
  }
  $('#sortMode').value = sortMode();
  activeTabId = library.tabs[0].id;
  playback = await window.adorador.getPlayback();
  render();
  const info = await window.adorador.remoteInfo();
  if (info && info.qr) { $('#qr').src = info.qr; $('#remoteUrl').textContent = info.url; }
  else $('#remoteUrl').textContent = 'Controle pelo celular indisponível: ' + ((info && info.error) || 'erro desconhecido');
}

$('#search').addEventListener('input', render);
$('#sortMode').addEventListener('change', async (e) => {
  library.settings.sortMode = e.target.value;
  await save(); render();
});
$('#globalSearch').addEventListener('input', render);
$('#backBtn').onclick = () => { activeGroupId = null; render(); };
$('#settingsBtn').onclick = () => {
  editMode = !editMode;
  render();
  status(editMode
    ? 'Modo edição: renomear/excluir abas e álbuns, criar e importar conteúdo, exportar/importar.'
    : '');
};
$('#themeBtn').onclick = async () => {
  library.theme = library.theme === 'light' ? 'dark' : 'light';
  await save(); render();
};
$('#projectionBtn').onclick = () => window.adorador.openProjection();
$('#ytLogin').onclick = () => window.adorador.youtubeLogin();
$('#ytLogout').onclick = async () => {
  if (!confirm('Sair da conta do YouTube neste PC? O Premium para de valer na projeção até entrar de novo.')) return;
  renderYoutubeStatus(await window.adorador.youtubeLogout());
  status('Conta do YouTube desconectada neste PC.');
};
$('#adblockToggle').onchange = async (e) => {
  library.settings.adblock = e.target.checked;
  await save();
  status(e.target.checked
    ? 'Bloqueio de anúncios ligado (ajuda, mas não garante tirar todos).'
    : 'Bloqueio de anúncios desligado.');
};
document.querySelectorAll('[data-cmd]').forEach((b) => {
  b.onclick = () => window.adorador.command({ type: b.dataset.cmd });
});
document.querySelectorAll('[data-seek]').forEach((b) => {
  b.onclick = () => window.adorador.command({ type: 'seek', seconds: Number(b.dataset.seek) });
});
$('#volume').addEventListener('input', (e) => window.adorador.command({ type: 'volume', value: Number(e.target.value) }));
$('#muteBtn').onclick = () => window.adorador.command({ type: 'mute' });

// Lista onde o conteúdo novo entra: álbum aberto ou itens soltos da aba.
const targetList = () => (activeGroup() ? activeGroup().items : activeTab().items);

async function importPlaylist(asGroup) {
  const url = $('#playlistUrl').value.trim();
  if (!url) return status('Cole primeiro o link da playlist.');
  status('Importando playlist…');
  try {
    const { videos, complete, title } = await window.adorador.importPlaylist(url);
    let groupName = null;
    if (asGroup) {
      // Sugere o nome que já está na playlist; é só confirmar ou trocar.
      groupName = await askText('Nome do álbum (já veio o nome da playlist — confirme ou troque):', title || '');
      if (!groupName || !groupName.trim()) return status('Importação cancelada: o álbum precisa de um nome.');
      groupName = groupName.trim();
    }
    const tab = activeTab();
    let added;
    let where;
    if (asGroup) {
      // Vídeos entram DENTRO do álbum novo; a raiz da aba mostra o cartão.
      ({ added } = window.AdoradorGroups.importPlaylistAsGroup(tab, groupName, videos, uid, url));
      activeGroupId = null;
      where = `no álbum "${groupName}"`;
    } else {
      added = window.AdoradorGroups.addVideos(targetList(), videos, uid);
      if (activeGroup() && !activeGroup().sourceUrl) activeGroup().sourceUrl = url;
      where = activeGroup() ? `no álbum "${activeGroup().name}"` : `na aba "${tab.name}"`;
    }
    await save(); render();
    status(complete
      ? `✅ Playlist importada ${where}: ${videos.length} vídeos (${added} novos).`
      : `⚠️ Importei ${videos.length} vídeos ${where}, mas o YouTube cortou a continuação. Tente importar de novo para completar.`);
  } catch (e) { status('❌ ' + e.message); }
}
$('#importPlaylist').onclick = () => importPlaylist(false);
$('#importAsGroup').onclick = () => importPlaylist(true);
window.adorador.onImportProgress((n) => status(`Importando playlist… ${n} vídeos até agora`));

$('#newGroup').onclick = async () => {
  const name = await askText('Nome do novo álbum (ex.: Adoradores 2):');
  if (!name || !name.trim()) return;
  const g = window.AdoradorGroups.createGroup(name, uid);
  activeTab().groups.push(g);
  activeGroupId = g.id;
  await save(); render();
  status(`Álbum "${g.name}" criado. Importe uma playlist ou adicione vídeos dentro dele.`);
};

$('#importVideo').onclick = async () => {
  const url = $('#videoUrl').value.trim();
  if (!url) return status('Cole primeiro o link do vídeo.');
  try {
    const v = await window.adorador.importVideo(url);
    targetList().push({ id: uid(), type: 'video', ...v });
    $('#videoUrl').value = '';
    await save(); render(); status('✅ Vídeo adicionado.');
  } catch (e) { status('❌ ' + e.message); }
};

$('#addText').onclick = async () => {
  const title = await askText('Título (ex.: Provai e Vede):');
  if (!title) return;
  const text = await askText('Texto que aparece na projeção (versículo/aviso):', '', { multiline: true });
  if (!text) return;
  targetList().push({ id: uid(), type: 'text', title, text });
  await save(); render();
};

window.adorador.onPlayback((p) => { playback = p; render(); });
window.adorador.onProjectionStatus((msg) => { if (msg) status(msg); });

$('#exportConfig').onclick = async () => {
  try {
    const result = await window.adorador.exportConfig();
    if (result) {
      const file = result.filePath || result;
      status('✅ Abas exportadas para ' + file + '. Mande esse arquivo para a outra igreja.' +
        (result.localFiles
          ? ` Atenção: ${result.localFiles} arquivo(s) deste PC não foram no arquivo de configuração (são arquivos locais).`
          : ''));
    }
  } catch (e) { status('❌ ' + e.message); }
};
$('#importConfig').onclick = async () => {
  try {
    const config = await window.adorador.importConfig();
    if (!config) return;
    const total = config.tabs.reduce((n, t) =>
      n + t.items.length + (t.groups || []).reduce((m, g) => m + g.items.length, 0), 0);
    if (!confirm(
      `Importar ${config.tabs.length} aba(s) com ${total} item(ns)?\n\n` +
      'Isso SUBSTITUI suas abas atuais pelas do arquivo. ' +
      'Se quiser guardar as suas, cancele e exporte antes.')) return;
    library = config;
    if (!Array.isArray(library.screens) || !library.screens.length) {
    library.screens = [{ id: 'welcome', name: 'Boas-vindas', title: 'Adorador', text: 'Sejam bem-vindos à casa do Senhor', media: null }];
  }
  $('#sortMode').value = sortMode();
  activeTabId = library.tabs[0].id;
    activeGroupId = null;
    await save(); render();
    status('✅ Configuração importada: suas abas agora são as do arquivo.');
  } catch (e) { status('❌ ' + e.message); }
};
// Atualizar álbum: reimporta a playlist de origem somando só os vídeos
// novos (sem duplicar). Álbum antigo sem link guardado pede o link uma vez.
async function updateAlbum(tab, group) {
  let url = group.sourceUrl;
  if (!url) {
    url = await askText(`Cole o link da playlist de origem do álbum "${group.name}" (fica guardado para as próximas atualizações):`);
    if (!url || !url.trim()) return;
    url = url.trim();
  }
  status(`Atualizando o álbum "${group.name}"…`);
  try {
    const { videos, complete } = await window.adorador.importPlaylist(url);
    const added = window.AdoradorGroups.addVideos(group.items, videos, uid);
    group.sourceUrl = url;
    if (!group.cover && group.items.length) {
      group.cover = (group.items.find((i) => i.thumbnail) || {}).thumbnail || '';
    }
    await save(); render();
    status(added
      ? `✅ Álbum "${group.name}" atualizado: ${added} vídeo(s) novo(s) entraram (total ${group.items.length}).`
      : `✅ Álbum "${group.name}" já estava atualizado: nenhum vídeo novo na playlist.`);
    if (!complete) status('⚠️ O YouTube cortou a continuação da playlist; tente atualizar de novo para completar.');
  } catch (e) { status('❌ ' + e.message); }
}

$('#clearLoose').onclick = async () => {
  const tab = activeTab();
  if (!tab.items.length) return status('Esta aba não tem itens soltos para limpar.');
  if (!confirm(`Apagar os ${tab.items.length} itens soltos da aba "${tab.name}"? Os álbuns da aba ficam.`)) return;
  tab.items = [];
  await save(); render();
  status(`Itens soltos da aba "${tab.name}" apagados.`);
};
$('#clearGroup').onclick = async () => {
  const group = activeGroup();
  if (!group) return;
  if (!group.items.length) return status('Este álbum já está vazio.');
  if (!confirm(`Apagar os ${group.items.length} itens do álbum "${group.name}"? O álbum continua existindo, vazio.`)) return;
  group.items = []; group.cover = '';
  await save(); render();
  status(`Álbum "${group.name}" limpo.`);
};
$('#updateGroup').onclick = () => { const g = activeGroup(); if (g) updateAlbum(activeTab(), g); };
$('#queueSkip').onclick = () => window.adorador.command({ type: 'next' });
$('#queueClear').onclick = () => window.adorador.command({ type: 'queue-clear' });
$('#queueToggle').onclick = () => { queueOpen = !queueOpen; render(); };
$('#serviceBack').onclick = () => window.adorador.command({ type: 'service-back' });
$('#serviceClose').onclick = () => window.adorador.command({ type: 'service-close' });

// Arquivo local do PC como item da aba/álbum aberto.
$('#addLocalFile').onclick = async () => {
  try {
    const items = await window.adorador.pickLocalFiles();
    if (!items || !items.length) return;
    targetList().push(...items);
    await save(); render();
    status(`✅ ${items.length} arquivo(s) deste PC adicionado(s) — já dá para projetar e tocar pelo celular.`);
  } catch (e) { status('❌ ' + e.message); }
};

// YouTube dentro do programa.
$('#browseOpen').onclick = async () => {
  await window.adorador.openYoutubeBrowse();
  status('▶️ YouTube aberto na janela do programa. Ache o vídeo/playlist e volte aqui para adicionar.');
};
window.adorador.onYoutubeBrowse((state) => { browseState = state; renderBrowseState(); });
$('#browseAddVideo').onclick = async () => {
  if (!browseState || !browseState.videoId) {
    return status('Abra um vídeo na janela do YouTube primeiro (o endereço precisa ter o vídeo).');
  }
  const { tab, group } = browseDestination();
  if (!tab) return;
  try {
    const v = await window.adorador.importVideo(browseState.url);
    (group ? group.items : tab.items).push({ id: uid(), type: 'video', ...v });
    await save(); render();
    status(`✅ Vídeo "${v.title}" adicionado em ${group ? `álbum "${group.name}"` : `aba "${tab.name}"`}.`);
  } catch (e) { status('❌ ' + e.message); }
};
$('#browseAddPlaylist').onclick = async () => {
  if (!browseState || !browseState.playlistId) {
    return status('Abra uma playlist na janela do YouTube primeiro.');
  }
  const { tab, group } = browseDestination();
  if (!tab) return;
  status('Importando a playlist do YouTube…');
  try {
    const { videos, complete, title } = await window.adorador.importPlaylist(browseState.url);
    if (group) {
      const added = window.AdoradorGroups.addVideos(group.items, videos, uid);
      if (!group.sourceUrl) group.sourceUrl = browseState.url;
      await save(); render();
      status(`✅ Playlist somada ao álbum "${group.name}": ${added} vídeo(s) novo(s).`);
    } else {
      const name = await askText('Nome do álbum (já veio o nome da playlist — confirme ou troque):', title || '');
      if (!name || !name.trim()) return status('Importação cancelada: o álbum precisa de um nome.');
      window.AdoradorGroups.importPlaylistAsGroup(tab, name.trim(), videos, uid, browseState.url);
      await save(); render();
      status(complete
        ? `✅ Playlist virou o álbum "${name.trim()}" na aba "${tab.name}" (${videos.length} vídeos).`
        : `⚠️ Álbum "${name.trim()}" criado com ${videos.length} vídeos, mas o YouTube cortou a continuação. Atualize o álbum depois para completar.`);
    }
  } catch (e) { status('❌ ' + e.message); }
};
// Organização mudada pelo celular reflete aqui.
window.adorador.onLibrary((lib) => {
  if (!lib || !lib.settings) return;
  library.settings = { ...(library.settings || {}), sortMode: lib.settings.sortMode };
  $('#sortMode').value = sortMode();
  render();
});

// ---- Bíblia no telão (só traduções de domínio público) ----
let bibleBookData = null; // livro carregado { chapters: [{verses:[{number,text}]}] }

function fillSelect(sel, values, selected) {
  sel.innerHTML = '';
  for (const [value, label] of values) {
    const o = document.createElement('option');
    o.value = value; o.textContent = label;
    if (String(value) === String(selected)) o.selected = true;
    sel.appendChild(o);
  }
}

async function loadBibleChapter() {
  const translation = $('#bibleTranslation').value;
  const code = $('#bibleBook').value;
  const chapterNo = Number($('#bibleChapter').value);
  $('#biblePreview').textContent = 'Carregando o texto…';
  try {
    bibleBookData = await window.adorador.bibleBook(translation, code);
  } catch (e) {
    $('#biblePreview').textContent = '❌ ' + e.message;
    return;
  }
  const chapter = (bibleBookData.chapters || []).find((c) => c.number === chapterNo)
    || bibleBookData.chapters[chapterNo - 1];
  const verses = chapter ? chapter.verses : [];
  const nums = verses.map((v) => [v.number, String(v.number)]);
  fillSelect($('#bibleFrom'), nums, verses.length ? verses[0].number : '');
  fillSelect($('#bibleTo'), nums, verses.length ? verses[0].number : '');
  renderBiblePreview();
}

function bibleSelection() {
  if (!bibleBookData) return null;
  const book = window.AdoradorBible.bookByCode($('#bibleBook').value);
  const chapterNo = Number($('#bibleChapter').value);
  const chapter = (bibleBookData.chapters || []).find((c) => c.number === chapterNo)
    || bibleBookData.chapters[chapterNo - 1];
  if (!chapter) return null;
  let from = Number($('#bibleFrom').value);
  let to = Number($('#bibleTo').value);
  if (to < from) [from, to] = [to, from];
  const verses = chapter.verses.filter((v) => v.number >= from && v.number <= to);
  const translation = window.AdoradorBible.TRANSLATIONS.find((t) => t.code === $('#bibleTranslation').value);
  const reference = `${book.name} ${chapterNo}:${from}${to > from ? '-' + to : ''}`;
  return { reference, verses, translation: translation ? translation.name : '' };
}

function renderBiblePreview() {
  const sel = bibleSelection();
  const box = $('#biblePreview');
  if (!sel || !sel.verses.length) { box.textContent = 'Sem versículos aqui.'; return; }
  box.innerHTML = '';
  const h = document.createElement('p');
  h.innerHTML = '<b></b>';
  h.querySelector('b').textContent = sel.reference + ' — ' + sel.translation;
  box.appendChild(h);
  for (const v of sel.verses) {
    const p = document.createElement('p');
    p.textContent = `${v.number} ${v.text.trim()}`;
    box.appendChild(p);
  }
}

function projectBible() {
  const sel = bibleSelection();
  if (!sel || !sel.verses.length) return status('Escolha livro, capítulo e versículo primeiro.');
  window.adorador.command({ type: 'bible', bible: sel });
  status(`📖 Projetando ${sel.reference}.`);
}

function stepBibleVerse(delta) {
  const from = $('#bibleFrom');
  const idx = from.selectedIndex + delta;
  if (idx < 0 || idx >= from.options.length) return status(delta > 0 ? 'Último versículo do capítulo.' : 'Primeiro versículo do capítulo.');
  from.selectedIndex = idx;
  $('#bibleTo').selectedIndex = idx;
  renderBiblePreview();
  projectBible();
}

function initBible() {
  fillSelect($('#bibleTranslation'),
    window.AdoradorBible.TRANSLATIONS.map((t) => [t.code, `${t.name} — ${t.license}`]), 'BLIVRE');
  fillSelect($('#bibleBook'),
    window.AdoradorBible.BOOKS.map((b) => [b.code, b.name]), 'JHN');
  const fillChapters = () => {
    const book = window.AdoradorBible.bookByCode($('#bibleBook').value);
    fillSelect($('#bibleChapter'),
      Array.from({ length: book.chapters }, (_, i) => [i + 1, 'Capítulo ' + (i + 1)]), 1);
  };
  fillChapters();
  $('#bibleBook').onchange = () => { fillChapters(); loadBibleChapter(); };
  $('#bibleChapter').onchange = loadBibleChapter;
  $('#bibleTranslation').onchange = loadBibleChapter;
  $('#bibleFrom').onchange = renderBiblePreview;
  $('#bibleTo').onchange = renderBiblePreview;
  $('#bibleProject').onclick = projectBible;
  $('#bibleNext').onclick = () => stepBibleVerse(1);
  $('#biblePrev').onclick = () => stepBibleVerse(-1);
  loadBibleChapter();
}


init();
initBible();

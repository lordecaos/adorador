'use strict';
const $ = (s) => document.querySelector(s);
let library = null;
let activeTabId = null;
let activeGroupId = null; // null = raiz da aba (cartões de álbuns + itens soltos)
let editMode = false;
let queueOpen = false; // fila recolhida por padrão, abre no botão
const expandedTabIds = new Set(); // abas expansíveis: álbuns abertos no menu lateral
let browseState = null; // página atual do YouTube dentro do programa
let playback = { mode: 'welcome', item: null, tabId: null, groupId: null, index: -1 };
let remoteInfoCache = null; // QR/URL do celular (também na boas-vindas)
let lastUpdateState = null;
// Teste pré-culto: fatos do processo principal + confirmações visuais.
let preflightFacts = null;
let welcomeRefreshTimer = null;
const preflightManual = {
  testShown: false, testConfirmed: null, soundPlayed: false, soundConfirmed: null,
};
// Ícone do tema atual + texto (botões cujo rótulo muda em código).
const iconLabel = (name, label) =>
  window.AdoradorIcons.iconLabel(name, label, library && library.theme);
const useMode = () => window.AdoradorPreflight.normalizeUseMode(
  library && library.settings && library.settings.useMode);

const uid = () => Math.random().toString(36).slice(2, 10);
const activeTab = () => library.tabs.find((t) => t.id === activeTabId) || library.tabs[0];
// Álbum em qualquer nível (sub-álbum de pasta-fonte inclusive).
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
const activeGroup = () => findGroupIn(activeTab().groups, activeGroupId);
const status = (msg) => { $('#status').textContent = msg; };
const groupCount = (g) => (g.items || []).length + (g.groups || []).reduce((n, sub) => n + groupCount(sub), 0);
const tabCount = (tab) => tab.items.length + (tab.groups || []).reduce((n, g) => n + groupCount(g), 0);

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

// Diálogo de duas escolhas (tocar agora/em seguida; serviço no
// navegador/dentro do programa).
function askChoice({ title, text, nowLabel, queueLabel, nowIcon = 'play', queueIcon = 'queue' }) {
  return new Promise((resolve) => {
    const dlg = $('#choiceDialog');
    $('#choiceTitle').textContent = title;
    $('#choiceText').textContent = text;
    $('#choiceNow').innerHTML = iconLabel(nowIcon, nowLabel);
    $('#choiceQueue').innerHTML = iconLabel(queueIcon, queueLabel);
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

// "Tocar agora ou em seguida?" quando já tem algo tocando. Tocar agora
// encerra o anterior de vez (a fila dele sai junto).
function askPlayChoice(title) {
  return askChoice({
    title,
    text: 'Já tem algo tocando. "Tocar agora" substitui e encerra o anterior (a fila dele sai). "Tocar em seguida" coloca na fila.',
    nowLabel: 'Tocar agora',
    queueLabel: 'Tocar em seguida',
  });
}

// Serviço de streaming: navegador (recomendado p/ Prime/HBO) ou dentro
// do programa (com o aviso honesto do Widevine).
function askServiceChoice(service) {
  const remembered = library.settings && library.settings.serviceOpenMode === 'embedded'
    ? ' Da última vez você abriu dentro do programa.' : '';
  return askChoice({
    title: service.name,
    text: 'Abrir no navegador (recomendado para Prime Video e HBO Max): o serviço abre em tela cheia na TV no navegador do PC, que tem a proteção Widevine licenciada, e o vídeo toca. Pelo celular dá para fechar; pause e volume são no próprio navegador.\n\n' +
      'Abrir dentro do programa: o login fica salvo aqui e o celular espelha a tela, mas Prime/HBO podem recusar o vídeo (Widevine).' + remembered,
    nowLabel: 'Abrir no navegador (recomendado p/ Prime/HBO)',
    queueLabel: 'Abrir dentro do programa',
    nowIcon: 'tv', queueIcon: 'projection',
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
  const walk = (groups, origin) => {
    for (const g of groups || []) {
      const here = `${origin} › ${g.name}`;
      g.items.forEach((item, index) => out.push({
        item, index, tabId: tab.id, groupId: g.id, origin: here, list: g.items,
      }));
      walk(g.groups, here);
    }
  };
  walk(tab.groups, tab.name);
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
    ${item.thumbnail ? `<img src="${item.thumbnail}" alt="">` : `<div style="width:96px;text-align:center;font-size:34px"><span class="iconSlot" data-icon="${item.type === 'file' ? (item.kind === 'audio' ? 'music' : 'film') : 'bible'}"></span></div>`}
    <div class="t"><b></b><small>${item.type === 'text' ? 'Texto' : item.type === 'file' ? (item.path ? (item.kind === 'audio' ? 'Música da pasta do PC' : 'Filme/vídeo da pasta do PC') : (item.kind === 'audio' ? 'Música deste PC' : 'Filme/vídeo deste PC')) : (item.duration || 'Vídeo do YouTube')}</small></div>
    ${showOrigin ? '<span class="origin"></span>' : ''}
    ${onAir ? '<span class="badge">NO AR</span>' : ''}
    ${reorder && editMode ? '<button data-a="up" title="Subir">↑</button><button data-a="down" title="Descer">↓</button><button data-a="del" title="Remover"><span class="iconSlot" data-icon="close"></span></button>' : ''}
    <button data-a="dots" title="Mais opções">⋯</button>
    <button data-a="play" class="primary"><span class="iconSlot" data-icon="play"></span><span class="iconLabel">Projetar</span></button>`;
  el.querySelector('b').textContent = item.title;
  if (showOrigin) el.querySelector('.origin').textContent = entry.origin;
  el.querySelector('[data-a=play]').onclick = () => playEntry(entry);
  el.querySelector('[data-a=dots]').onclick = (e) => openMenu(e.currentTarget, [
    ['Tocar agora', () => window.adorador.command({ type: 'project', ...refOf(entry) })],
    ['Tocar em seguida (fila)', () => queueEntry(entry)],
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

// Cartão de álbum (na raiz da aba ou dentro de outro álbum: sub-álbum
// de pasta-fonte). parentGroups é a lista onde ele mora (para excluir).
function groupCard(tab, g, parentGroups) {
  const cover = g.cover || (g.items.find((i) => i.thumbnail) || {}).thumbnail;
  const card = document.createElement('div');
  card.className = 'group';
  const total = groupCount(g);
  const subCount = (g.groups || []).length;
  card.innerHTML = `
    ${cover ? `<img src="${cover}" alt="">` : `<div class="cover"><span class="iconSlot" data-icon="${g.kind === 'folder' ? 'folder' : 'music'}"></span></div>`}
    <button class="dots" data-a="dots" title="Opções do álbum">⋯</button>
    <b></b><small>${total} item(ns)${subCount ? ` · ${subCount} sub-álbum(ns)` : ''}${g.kind === 'folder' ? ' · pasta do PC' : ''}${g.resume ? ' · continua de onde parou' : ''} — toque para abrir</small>
    ${editMode ? '<div class="tools"><button data-a="rename">✎ Renomear</button><button data-a="del">✕ Excluir</button></div>' : ''}`;
  card.querySelector('b').textContent = g.name;
  card.onclick = () => { activeGroupId = g.id; render(); };
  const removeGroup = async () => {
    const extra = g.kind === 'folder'
      ? '\n\nÉ um álbum de pasta: os arquivos continuam na pasta do PC, só sai do programa.'
      : '';
    if (!confirm(`Excluir o álbum "${g.name}" e seus ${total} itens?${extra}`)) return;
    const idx = parentGroups.findIndex((x) => x.id === g.id);
    if (idx >= 0) parentGroups.splice(idx, 1);
    if (activeGroupId === g.id) activeGroupId = null;
    await save(); render(); status(`Álbum "${g.name}" excluído.`);
  };
  card.querySelector('[data-a=dots]').onclick = (e) => {
    e.stopPropagation();
    // Tocar/enfileirar o álbum inteiro inclui os sub-álbuns, na ordem.
    const refs = [];
    const collect = (grp) => {
      grp.items.forEach((item, index) => refs.push({ tabId: tab.id, groupId: grp.id, index }));
      for (const sub of grp.groups || []) collect(sub);
    };
    collect(g);
    const options = [
      ['Tocar álbum inteiro', async () => {
        if (!refs.length) return status('Este álbum está vazio.');
        await window.adorador.command({ type: 'project', ...refs[0] });
        if (refs.length > 1) await window.adorador.command({ type: 'queue-add', items: refs.slice(1) });
        status(`▶ Tocando o álbum "${g.name}" inteiro.`);
      }],
      ['Enfileirar álbum inteiro', async () => {
        if (!refs.length) return status('Este álbum está vazio.');
        await window.adorador.command({ type: 'queue-add', items: refs });
        status(`⏭ Álbum "${g.name}" na fila (${refs.length} itens).`);
      }],
      [g.kind === 'folder' ? 'Atualizar pasta (relê os arquivos)' : 'Atualizar álbum (vídeos novos)',
        () => updateAlbum(tab, g)],
      [`Continuar de onde parei: ${g.resume ? 'ligado' : 'desligado'}`, async () => {
        g.resume = !g.resume;
        await save(); render();
        status(g.resume
          ? `⏯ Álbum "${g.name}": vai continuar de onde parou em cada item.`
          : `Álbum "${g.name}": itens voltam a começar do início.`);
      }],
      ['Abrir álbum', () => { activeGroupId = g.id; render(); }],
    ];
    if (editMode) {
      options.push(
        ['✎ Renomear álbum', async () => {
          const name = await askText('Nome do álbum:', g.name);
          if (!name || !name.trim()) return;
          g.name = name.trim(); await save(); render();
        }],
        ...(g.kind === 'folder' ? [] : [['Limpar álbum (apagar os itens)', async () => {
          if (!g.items.length) return status('Este álbum já está vazio.');
          if (!confirm(`Apagar os ${g.items.length} itens do álbum "${g.name}"? O álbum continua existindo, vazio.`)) return;
          g.items = []; g.cover = '';
          await save(); render(); status(`Álbum "${g.name}" limpo.`);
        }]]),
        ['✕ Excluir álbum inteiro', removeGroup],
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
    card.querySelector('[data-a=del]').onclick = (e) => { e.stopPropagation(); removeGroup(); };
  }
  return card;
}

function renderGroupCards(box, tab, groups) {
  if (!(groups || []).length) return;
  const grid = document.createElement('div');
  grid.className = 'groups';
  for (const g of groups) grid.appendChild(groupCard(tab, g, groups));
  box.appendChild(grid);
}

function render() {
  const theme = window.AdoradorThemes.applyTheme(document, library.theme);
  library.theme = theme;
  document.querySelectorAll('[data-theme-choice]').forEach((b) => {
    b.classList.toggle('active', b.dataset.themeChoice === theme);
  });
  const browserSel = $('#streamingBrowser');
  if (document.activeElement !== browserSel) {
    browserSel.value = (library.settings && library.settings.streamingBrowser) || 'auto';
  }
  $('#settingsBtn').classList.toggle('editing', editMode);
  $('#settingsBtn').innerHTML = iconLabel(editMode ? 'check' : 'settings', editMode ? 'Concluir edição' : 'Configurações');
  $('#editTools').classList.toggle('hidden', !editMode);
  $('#settingsPanel').classList.toggle('hidden', !editMode);

  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const tab of library.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
    const label = document.createElement('span');
    if (tab.kind === 'bible') label.innerHTML = iconLabel('bible', tab.name);
    else label.textContent = `${tab.name} (${tabCount(tab)})`;
    el.appendChild(label);
    if ((tab.groups || []).length) {
      const expand = document.createElement('button');
      expand.className = 'expand';
      expand.textContent = expandedTabIds.has(tab.id) ? '▾' : '▸';
      expand.title = expandedTabIds.has(tab.id) ? 'Fechar os álbuns desta aba' : 'Abrir os álbuns desta aba';
      expand.onclick = (e) => {
        e.stopPropagation();
        expandedTabIds.has(tab.id) ? expandedTabIds.delete(tab.id) : expandedTabIds.add(tab.id);
        render();
      };
      el.appendChild(expand);
    }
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
      refreshTabFolders(tab); // pasta-fonte relê o disco ao abrir a aba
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
    if (expandedTabIds.has(tab.id) && (tab.groups || []).length) {
      const albums = document.createElement('div');
      albums.className = 'tabAlbums';
      for (const g of tab.groups) {
        const b = document.createElement('button');
        b.innerHTML = iconLabel('music', `${g.name} (${groupCount(g)})`);
        b.onclick = () => {
          $('#globalSearch').value = '';
          activeTabId = tab.id; activeGroupId = g.id; render();
          refreshTabFolders(tab);
        };
        albums.appendChild(b);
      }
      tabs.appendChild(albums);
    }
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
  const trail = group ? (groupTrail(tab.groups, group.id) || [group]) : [];
  $('#crumb').classList.toggle('hidden', !group);
  if (group) {
    $('#crumbTitle').textContent =
      `${tab.name} › ${trail.map((g) => g.name).join(' › ')} (${groupCount(group)})`;
    $('#backBtn').innerHTML = iconLabel('back', trail.length > 1 ? trail[trail.length - 2].name : tab.name);
    // Interruptor visível dentro do álbum aberto (não só no menu ⋯).
    $('#resumeToggle').checked = !!group.resume;
  }
  $('#clearLoose').classList.toggle('hidden', !!group);
  $('#clearGroup').classList.toggle('hidden', !group || group.kind === 'folder');
  $('#updateGroup').classList.toggle('hidden', !group);
  $('#updateGroup').innerHTML = iconLabel('update',
    group && group.kind === 'folder' ? 'Atualizar esta pasta' : 'Atualizar este álbum');
  $('#editHint').textContent = group && group.kind === 'folder'
    ? `Álbum da pasta "${group.folderPath}": os arquivos ficam na pasta do PC (nada é copiado). Adicione/apague arquivos lá e toque em "Atualizar esta pasta" — ou reabra a aba.`
    : group
      ? `Importar/adicionar agora entra dentro do álbum "${group.name}".`
      : 'Importar playlist entra como itens soltos nesta aba; "Importar como álbum" cria um cartão (ex.: Adoradores 1) com as músicas dentro. "Pasta deste PC como álbum" lista os arquivos de uma pasta, com subpastas virando sub-álbuns.';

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
    h.innerHTML = iconLabel('search', 'Resultados em todas as abas');
    box.appendChild(h);
    renderItems(box, /^\d+$/.test(globalQ) ? filterEntries(allEntries(), globalQ) : sorted(filterEntries(allEntries(), globalQ)), { showOrigin: true });
  } else if (group) {
    if (!q) renderGroupCards(box, tab, group.groups);
    const origin = `${tab.name} › ${trail.map((g) => g.name).join(' › ')}`;
    const entries = group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id, origin, list: group.items,
    }));
    if (entries.length || !(group.groups || []).length || q) {
      renderItems(box, q && !/^\d+$/.test(q) ? sorted(filterEntries(entries, q)) : (q ? filterEntries(entries, q) : sorted(entries)), { reorder: !q && sortMode() === 'playlist' && group.kind !== 'folder' });
    }
  } else if (q) {
    // Busca dentro da aba alcança itens soltos e álbuns, mostrando a origem.
    renderItems(box, /^\d+$/.test(q) ? filterEntries(tabEntries(tab), q) : sorted(filterEntries(tabEntries(tab), q)), { showOrigin: true });
  } else {
    renderGroupCards(box, tab, tab.groups);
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
  $('#muteBtn').innerHTML = iconLabel(playback.muted ? 'mute' : 'volume', playback.muted ? 'Mudo' : 'Som');
  $('#toggleBtn').innerHTML = iconLabel(
    playback.mode === 'item' && playback.playing ? 'pause' : 'play',
    playback.mode === 'item' && playback.playing ? 'Pausar' : 'Tocar');
  $('#muteBtn').title = playback.muted ? 'Restaurar o som' : 'Silenciar';
  const fadeInBtn = $('#fadeInBtn');
  if (fadeInBtn) {
    fadeInBtn.setAttribute('aria-pressed', playback.fadeIn ? 'true' : 'false');
    fadeInBtn.textContent = playback.fadeIn ? '↗ Entrada suave: ligada' : '↗ Entrada suave';
  }
  const fadeOutBtn = $('#fadeOutBtn');
  if (fadeOutBtn) {
    fadeOutBtn.disabled = !!playback.fadingOut;
    fadeOutBtn.textContent = playback.fadingOut ? '↘ Saindo devagar…' : '↘ Saída suave';
  }
  $('#nowPlaying').innerHTML =
    playback.mode === 'item' && playback.item ? iconLabel('play', playback.item.title) :
    playback.mode === 'bible' && playback.bible ? iconLabel('bible', playback.bible.reference) :
    playback.mode === 'black' ? iconLabel('black', 'Tela preta') :
    playback.mode === 'test' ? iconLabel('check', 'Tela de teste do pré-culto') :
    playback.mode === 'screen' && playback.screen ? iconLabel('welcome', playback.screen.name) :
    playback.mode === 'service' && playback.service ? iconLabel('tv', `${playback.service.name} na TV/projeção`)
      : iconLabel('welcome', 'Tela de boas-vindas');
  $('#nextPlaying').textContent = playback.next
    ? `A seguir na fila: ${playback.next.title}` : '';
  const projectionOpen = !!playback.projectionOpen;
  const projHtml = iconLabel(projectionOpen ? 'close' : 'projection',
    projectionOpen ? 'Fechar projeção' : 'Abrir projeção');
  $('#projectionBtn').innerHTML = projHtml;
  $('#projectionCloseBtn').innerHTML = projHtml;
  $('#controlProjectionBtn').innerHTML = projHtml;
  $('#serviceNote').textContent =
    playback.mode === 'service' && playback.service && playback.service.note
      ? playback.service.note : '';
  $('#serviceTools').classList.toggle('hidden', playback.mode !== 'service');
  renderProgress(playback.position || 0, playback.duration || progressDuration);

  const queue = playback.queue || [];
  $('#queueTitle').innerHTML = iconLabel('queue', `Fila de reprodução${queue.length ? ` (${queue.length})` : ''}`);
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
  // Modo Culto/Pessoal e boas-vindas ao abrir (Configurações do uso).
  document.querySelectorAll('input[name="useMode"]').forEach((r) => {
    r.checked = r.value === useMode();
  });
  $('#showWelcomeToggle').checked =
    window.AdoradorPreflight.shouldShowWelcome(library.settings);
  $('#welcomeShowToggle').checked = $('#showWelcomeToggle').checked;
  // Ícones reagem ao tema (forma/cor por família) em toda a tela.
  window.AdoradorIcons.applyIcons(document, theme);
}


// ---- Telas de espera (boas-vindas e outras, com imagem/vídeo de fundo) ----
function renderScreens() {
  const box = $('#screenList');
  box.innerHTML = '';
  for (const screen of library.screens || []) {
    const row = document.createElement('div');
    row.className = 'queueItem';
    const label = document.createElement('span');
    label.innerHTML = iconLabel(screen.media ? (screen.media.kind === 'video' ? 'film' : 'image') : 'flame', screen.name);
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
  { name: 'HBO Max', url: 'https://play.max.com/', widevine: true },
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
    open.innerHTML = iconLabel('tv', service.name);
    open.title = 'Abrir na TV/projeção';
    open.onclick = async () => {
      const choice = await askServiceChoice(service);
      if (!choice) return;
      const mode = choice === 'now' ? 'browser' : 'embedded';
      await window.adorador.command({ type: 'service-open', serviceId: service.id, mode });
      status(mode === 'browser'
        ? `📺 Abrindo ${service.name} no navegador, em tela cheia na TV. Pelo celular dá para fechar; pause e volume são no navegador.`
        : `📺 Abrindo ${service.name} dentro do programa, na TV/projeção. Se o vídeo for recusado (Widevine), abra no navegador.`);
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
    const walk = (groups, origin) => {
      for (const g of groups || []) {
        if (g.kind === 'folder') continue; // pasta-fonte é espelho do disco
        const og = document.createElement('option');
        og.value = tab.id + '|' + g.id;
        og.textContent = `${origin} › álbum ${g.name}`;
        sel.appendChild(og);
        walk(g.groups, `${origin} › ${g.name}`);
      }
    };
    walk(tab.groups, tab.name);
  }
  if ([...sel.options].some((o) => o.value === current)) sel.value = current;
}

function browseDestination() {
  const [tabId, groupId] = ($('#browseDest').value || '').split('|');
  const tab = library.tabs.find((t) => t.id === tabId) || library.tabs.find((t) => t.kind !== 'bible');
  const group = tab && groupId ? findGroupIn(tab.groups, groupId) : null;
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

function renderUpdateStatus(s) {
  if (!s) return;
  lastUpdateState = s;
  const box = $('#updateStatus');
  const dl = $('#updateDownload');
  const inst = $('#updateInstall');
  dl.classList.toggle('hidden', s.state !== 'available');
  inst.classList.toggle('hidden', s.state !== 'downloaded');
  if (s.state === 'available') dl.innerHTML = iconLabel('download', `Baixar a v${s.version}`);
  if (s.state === 'downloading') {
    box.textContent = `Baixando a v${s.version}… ${s.percent || 0}%`;
  } else if (s.message) {
    box.textContent = s.message;
  } else {
    box.textContent = `Versão atual: v${s.current}. Ao abrir, o programa confere se saiu versão nova.`;
  }
  // Caminho manual do instalador (se o Windows barrar a abertura
  // automática, a pessoa sabe onde ele está) + abrir a pasta.
  const filePath = s.file || s.path || '';
  const pathBox = $('#updateFilePath');
  pathBox.classList.toggle('hidden', !filePath);
  if (filePath) pathBox.textContent = 'Instalador baixado em: ' + filePath;
  $('#updateOpenFolder').classList.toggle('hidden', !filePath);
  // Aviso também na tela de boas-vindas.
  const welcomeUpdate = $('#welcomeUpdate');
  const welcomeShow = ['available', 'downloaded'].includes(s.state);
  welcomeUpdate.classList.toggle('hidden', !welcomeShow);
  if (welcomeShow) {
    welcomeUpdate.innerHTML = iconLabel('update', s.state === 'available'
      ? `Tem versão nova do Adorador: v${s.version}. Melhor atualizar depois do culto, pelo aviso no topo da tela.`
      : `A v${s.version} já está baixada. Instale depois do culto, pelo aviso no topo da tela.`);
  }
  // Banner acionável no topo: baixar/instalar ali mesmo, nada escondido.
  const banner = $('#updateBanner');
  const showBanner = ['available', 'downloading', 'downloaded'].includes(s.state);
  banner.classList.toggle('hidden', !showBanner);
  if (showBanner) {
    $('#updateBannerText').innerHTML = s.state === 'available'
      ? iconLabel('update', `Tem versão nova do Adorador: v${s.version}. Suas abas ficam salvas.`)
      : s.state === 'downloading' ? iconLabel('download', `Baixando a v${s.version}… ${s.percent || 0}%`)
      : iconLabel('check', `v${s.version} baixada. Pronta para instalar.`);
    $('#updateBannerDownload').classList.toggle('hidden', s.state !== 'available');
    $('#updateBannerDownload').innerHTML = iconLabel('download', `Baixar a v${s.version} agora`);
    $('#updateBannerInstall').classList.toggle('hidden', s.state !== 'downloaded');
  }
}

async function init() {
  library = await window.adorador.getLibrary();
  if (!library.settings) library.settings = { adblock: true };
  const normGroups = (groups) => {
    for (const g of groups || []) {
      if (!Array.isArray(g.items)) g.items = [];
      if (!Array.isArray(g.groups)) g.groups = [];
      normGroups(g.groups);
    }
  };
  for (const t of library.tabs) { if (!Array.isArray(t.groups)) t.groups = []; normGroups(t.groups); }
  if (!Array.isArray(library.services)) library.services = [];
  renderYoutubeStatus(await window.adorador.youtubeStatus());
  window.adorador.onYoutubeStatus(renderYoutubeStatus);
  renderUpdateStatus(await window.adorador.updateStatus());
  window.adorador.onUpdateStatus(renderUpdateStatus);
  if (!Array.isArray(library.screens) || !library.screens.length) {
    library.screens = [{ id: 'welcome', name: 'Boas-vindas', title: 'Adorador', text: 'Sejam bem-vindos à casa do Senhor', media: null }];
  }
  $('#sortMode').value = sortMode();
  $('#shortcutHelp').textContent = window.AdoradorShortcuts.HELP;
  $('#shortcutHelpSettings').textContent = '⌨️ ' + window.AdoradorShortcuts.HELP;
  try {
    const browsers = await window.adorador.listBrowsers();
    $('#browsersFound').textContent = browsers.length
      ? 'Encontrados neste PC: ' + browsers.map((b) => b.name).join(', ') + '.'
      : 'Nenhum Chrome/Edge/Brave encontrado nos lugares padrão: o serviço abre no navegador padrão do sistema.';
  } catch { $('#browsersFound').textContent = ''; }
  activeTabId = library.tabs[0].id;
  playback = await window.adorador.getPlayback();
  render();
  const info = await window.adorador.remoteInfo();
  remoteInfoCache = info;
  if (info && info.qr) {
    $('#qr').src = info.qr; $('#remoteUrl').textContent = info.url;
    $('#welcomeQr').src = info.qr; $('#welcomeRemoteUrl').textContent = info.url;
  } else {
    const msg = 'Controle pelo celular indisponível: ' + ((info && info.error) || 'erro desconhecido');
    $('#remoteUrl').textContent = msg;
    $('#welcomeRemoteUrl').textContent = msg;
  }
  render();
  // Tela de boas-vindas ao abrir (opção em Configurações do uso).
  if (window.AdoradorPreflight.shouldShowWelcome(library.settings)) openWelcome();
}

// ---- Boas-vindas + teste pré-culto ----
function renderPreflight() {
  const facts = preflightFacts || {};
  const results = window.AdoradorPreflight.evaluatePreflight({
    displays: facts.displays || {},
    testScreen: { shown: preflightManual.testShown, confirmed: preflightManual.testConfirmed },
    sound: { played: preflightManual.soundPlayed, confirmed: preflightManual.soundConfirmed },
    phone: {
      lastSeenAt: facts.phone ? facts.phone.lastSeenAt : 0,
      now: Date.now(),
      remoteError: facts.phone ? facts.phone.remoteError : '',
    },
    internet: facts.internet || { checked: false, ok: false },
    update: lastUpdateState || facts.update || {},
  });
  const statusIcon = { pass: 'check', fail: 'close', warn: 'warning', pending: 'clock' };
  const statusText = { pass: 'Passou', fail: 'Falhou', warn: 'Atenção', pending: 'Falta confirmar' };
  const list = $('#preflightList');
  list.innerHTML = '';
  for (const r of results) {
    const li = document.createElement('li');
    li.className = 'preflightItem ' + r.status;
    li.innerHTML = `<span class="st"><span class="iconSlot" data-icon="${statusIcon[r.status]}"></span></span>` +
      '<span><b></b><small class="detail"></small><small class="hint"></small></span>';
    li.querySelector('b').textContent = `${r.label} — ${statusText[r.status]}`;
    li.querySelector('.detail').textContent = r.detail;
    li.querySelector('.hint').textContent = r.hint;
    list.appendChild(li);
  }
  $('#preflightSummary').textContent =
    window.AdoradorPreflight.preflightSummary(results).text;
  $('#testScreenConfirm').classList.toggle('hidden', !preflightManual.testShown);
  $('#soundConfirm').classList.toggle('hidden', !preflightManual.soundPlayed);
  window.AdoradorIcons.applyIcons(document, library && library.theme);
}

async function refreshPreflightFacts(run) {
  try {
    preflightFacts = run
      ? await window.adorador.runPreflight()
      : await window.adorador.preflightStatus();
  } catch { /* sem fatos novos: mantém o checklist como está */ }
  renderPreflight();
}

function openWelcome() {
  const culto = useMode() === 'culto';
  $('#welcomeTitle').textContent = culto ? 'Bem-vindo — vamos preparar o culto' : 'Bem-vindo ao Adorador';
  $('#welcomeSubtitle').textContent = culto
    ? 'Modo Culto: confira projeção, som, celular e internet antes de começar. Nada aqui trava o uso se algo falhar.'
    : 'Modo Pessoal: conecte o celular pelo QR Code e, se quiser, rode o teste. Nada aqui trava o uso.';
  $('#preflightTitle').textContent = culto ? 'Teste pré-culto' : 'Teste rápido';
  $('#welcomeModeNote').textContent = culto
    ? ' (modo Culto — dá para trocar em Configurações do uso)'
    : ' (modo Pessoal — dá para trocar em Configurações do uso)';
  $('#welcomeShowToggle').checked =
    window.AdoradorPreflight.shouldShowWelcome(library.settings);
  if (lastUpdateState) renderUpdateStatus(lastUpdateState);
  $('#welcomeOverlay').classList.remove('hidden');
  renderPreflight();
  refreshPreflightFacts(false);
  clearInterval(welcomeRefreshTimer);
  welcomeRefreshTimer = setInterval(() => {
    if (!$('#welcomeOverlay').classList.contains('hidden')) refreshPreflightFacts(false);
  }, 3000);
}

function closeWelcome(start) {
  clearInterval(welcomeRefreshTimer);
  $('#welcomeOverlay').classList.add('hidden');
  // Começar no modo Culto abre a projeção nas boas-vindas. Se a tela
  // de teste estava no telão, volta para as boas-vindas nos dois modos.
  if ((start && useMode() === 'culto') ||
      (playback.mode === 'test' && playback.projectionOpen)) {
    window.adorador.command({ type: 'welcome' });
  }
}

$('#search').addEventListener('input', render);
$('#sortMode').addEventListener('change', async (e) => {
  library.settings.sortMode = e.target.value;
  await save(); render();
});
$('#globalSearch').addEventListener('input', render);
$('#backBtn').onclick = () => {
  const trail = groupTrail(activeTab().groups, activeGroupId) || [];
  activeGroupId = trail.length > 1 ? trail[trail.length - 2].id : null;
  render();
};
$('#settingsBtn').onclick = () => {
  editMode = !editMode;
  render();
  status(editMode
    ? 'Modo edição: renomear/excluir abas e álbuns, criar e importar conteúdo, exportar/importar.'
    : '');
};
document.querySelectorAll('[data-theme-choice]').forEach((b) => {
  b.onclick = async () => {
    // O comando salva e avisa o celular: o tema vale nos dois.
    library.theme = b.dataset.themeChoice;
    render();
    await window.adorador.command({ type: 'theme', theme: library.theme });
    status('🎨 Tema aplicado aqui e no celular.');
  };
});
$('#projectionBtn').onclick = () => window.adorador.command({ type: 'projection-toggle' });
$('#projectionCloseBtn').onclick = () => window.adorador.command({ type: 'projection-toggle' });
$('#controlProjectionBtn').onclick = () => window.adorador.command({ type: 'projection-toggle' });
$('#controlBtn').onclick = () => $('#controlPanel').classList.toggle('open');
$('#updatesBtn').onclick = () => {
  $('#controlPanel').classList.add('open');
  const sec = $('#updatesTitle').closest('details.section');
  if (sec) sec.open = true;
  $('#updatesTitle').scrollIntoView({ behavior: 'smooth' });
};
$('#streamingBrowser').onchange = async (e) => {
  library.settings.streamingBrowser = e.target.value;
  await window.adorador.command({ type: 'streaming-browser', browser: e.target.value });
  status('🌐 Navegador do streaming salvo (vale no celular também).');
};
// Interruptor "Continuar de onde parei" dentro do álbum aberto.
$('#resumeToggle').onchange = async (e) => {
  const group = activeGroup();
  if (!group) return;
  group.resume = e.target.checked;
  await save(); render();
  status(group.resume
    ? `⏯ Álbum "${group.name}": vai continuar de onde parou em cada item.`
    : `Álbum "${group.name}": itens voltam a começar do início.`);
};
// Atalhos de teclado do operador (não atrapalham digitação).
document.addEventListener('keydown', (e) => {
  if (!$('#askDialog').classList.contains('hidden') ||
      !$('#choiceDialog').classList.contains('hidden') ||
      !$('#welcomeOverlay').classList.contains('hidden')) return;
  const cmd = window.AdoradorShortcuts.shortcutForEvent(e);
  if (!cmd) return;
  e.preventDefault();
  if (cmd.type === 'queue-toggle') { queueOpen = !queueOpen; render(); return; }
  window.adorador.command(cmd);
});
$('#welcomeBtn').onclick = openWelcome;
$('#openWelcomeBtn').onclick = openWelcome;
$('#welcomeCloseBtn').onclick = () => closeWelcome(false);
$('#welcomeStartBtn').onclick = () => closeWelcome(true);
$('#runPreflightBtn').onclick = async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  const original = btn.innerHTML;
  btn.innerHTML = iconLabel('clock', 'Rodando os testes…');
  await refreshPreflightFacts(true);
  btn.disabled = false;
  btn.innerHTML = original;
  window.AdoradorIcons.applyIcons(document, library && library.theme);
};
$('#testProjectionBtn').onclick = async () => {
  await window.adorador.command({ type: 'preflight-test-screen' });
  preflightManual.testShown = true;
  preflightManual.testConfirmed = null;
  status('Tela de teste projetada: olhe o telão/TV e confirme na tela de boas-vindas.');
  await refreshPreflightFacts(false);
};
$('#testScreenYes').onclick = () => { preflightManual.testConfirmed = true; renderPreflight(); };
$('#testScreenNo').onclick = () => { preflightManual.testConfirmed = false; renderPreflight(); };
$('#testSoundBtn').onclick = () => {
  // Tom curto pela saída de som deste PC (a mesma da projeção).
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.95);
    osc.onended = () => ctx.close().catch(() => {});
  } catch { /* sem áudio neste PC: a confirmação "Não ouvi" orienta */ }
  preflightManual.soundPlayed = true;
  preflightManual.soundConfirmed = null;
  renderPreflight();
};
$('#soundYes').onclick = () => { preflightManual.soundConfirmed = true; renderPreflight(); };
$('#soundNo').onclick = () => { preflightManual.soundConfirmed = false; renderPreflight(); };
// Modo Culto/Pessoal e mostrar boas-vindas: salva e vale no celular.
document.querySelectorAll('input[name="useMode"]').forEach((r) => {
  r.onchange = async () => {
    if (!r.checked) return;
    library.settings.useMode = r.value;
    await window.adorador.command({ type: 'use-mode', mode: r.value });
    status(r.value === 'culto'
      ? 'Modo Culto: boas-vindas com teste pré-culto ao abrir.'
      : 'Modo Pessoal: boas-vindas opcional; nada foi apagado.');
    render();
  };
});
const setShowWelcome = async (show) => {
  library.settings.showWelcomeOnStart = show;
  await window.adorador.command({ type: 'welcome-pref', show });
  render();
};
$('#showWelcomeToggle').onchange = (e) => setShowWelcome(e.target.checked);
$('#welcomeShowToggle').onchange = (e) => setShowWelcome(e.target.checked);
$('#updateOpenFolder').onclick = () => window.adorador.openUpdateFolder();
$('#updateBannerDownload').onclick = async () => renderUpdateStatus(await window.adorador.downloadUpdate());
$('#updateBannerInstall').onclick = () => $('#updateInstall').click();
$('#updateCheck').onclick = async () => renderUpdateStatus(await window.adorador.checkUpdates());
$('#updateDownload').onclick = async () => renderUpdateStatus(await window.adorador.downloadUpdate());
$('#updateInstall').onclick = async () => {
  if (!confirm('Instalar a atualização agora? O Adorador fecha, o instalador abre por cima e suas abas ficam salvas.')) return;
  // Se o Windows barrar, o programa NÃO fecha e a mensagem amigável
  // com o caminho manual do instalador aparece aqui e em Atualizações.
  renderUpdateStatus(await window.adorador.installUpdate());
};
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
// Barra de progresso: posição/duração do que está tocando; arrastar
// vai direto ao ponto (filme local e YouTube).
const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
let progressDuration = 0;
function renderProgress(position, duration) {
  progressDuration = duration || 0;
  const box = $('#progressBox');
  const show = playback.mode === 'item' && progressDuration > 0;
  box.classList.toggle('hidden', !show);
  if (!show) return;
  const bar = $('#progress');
  bar.max = Math.floor(progressDuration);
  if (document.activeElement !== bar) bar.value = Math.floor(position || 0);
  $('#progressTime').textContent = `${fmtTime(position)} / ${fmtTime(progressDuration)}`;
}
$('#progress').addEventListener('change', (e) => {
  window.adorador.command({ type: 'seek-to', seconds: Number(e.target.value) });
});
window.adorador.onProgress((p) => renderProgress(p.position, p.duration));
$('#muteBtn').onclick = () => window.adorador.command({ type: 'mute' });
$('#fadeInBtn').onclick = () => window.adorador.command({ type: 'fade-in-toggle' });
$('#fadeOutBtn').onclick = () => window.adorador.command({ type: 'fade-out' });

// Relê as pastas-fonte de uma aba (no máximo a cada 10s por aba) para
// refletir arquivo adicionado/apagado na pasta do PC.
const folderRefreshAt = {};
async function refreshTabFolders(tab, force = false) {
  const folders = (tab.groups || []).filter((g) => g.kind === 'folder' && g.folderPath);
  if (!folders.length) return;
  const now = Date.now();
  if (!force && now - (folderRefreshAt[tab.id] || 0) < 10000) return;
  folderRefreshAt[tab.id] = now;
  let changed = false;
  for (let i = 0; i < tab.groups.length; i++) {
    const g = tab.groups[i];
    if (g.kind !== 'folder' || !g.folderPath) continue;
    try {
      const fresh = await window.adorador.rescanFolder(g);
      if (fresh && JSON.stringify(fresh) !== JSON.stringify(g)) {
        tab.groups[i] = fresh;
        changed = true;
      }
    } catch { /* pasta fora do ar: mantém como estava */ }
  }
  if (changed) { await save(); render(); }
}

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
      // Vídeos entram DENTRO do álbum novo (sub-álbum, se um álbum está aberto).
      const host = activeGroup() ? { groups: activeGroup().groups } : tab;
      ({ added } = window.AdoradorGroups.importPlaylistAsGroup(host, groupName, videos, uid, url));
      if (!activeGroup()) activeGroupId = null;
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
  g.groups = [];
  (activeGroup() ? activeGroup().groups : activeTab().groups).push(g);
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
        ((result.localFiles || result.folderAlbums)
          ? ` Atenção: ${result.localFiles || 0} arquivo(s) e ${result.folderAlbums || 0} álbum(ns) de pasta deste PC não foram no arquivo de configuração (são locais).`
          : ''));
    }
  } catch (e) { status('❌ ' + e.message); }
};
// Importação seletiva: checkbox por aba/álbum e, em duplicado,
// manter o meu / importar como cópia / substituir.
function askImportSelection(config) {
  return new Promise((resolve) => {
    const plan = window.AdoradorImport.planImport(library, config);
    const list = $('#importList');
    list.innerHTML = '';
    const dupSelect = () => {
      const sel = document.createElement('select');
      sel.innerHTML = '<option value="keep">Já existe: manter o meu</option>' +
        '<option value="copy">Importar como cópia (versão diferente)</option>' +
        '<option value="replace">Substituir o meu pelo do arquivo</option>';
      return sel;
    };
    const rows = plan.map((tabPlan) => {
      const box = document.createElement('div');
      box.className = 'importTab';
      const head = document.createElement('label');
      const tabCheck = document.createElement('input');
      tabCheck.type = 'checkbox'; tabCheck.checked = true;
      head.append(tabCheck, document.createTextNode(' Aba: ' + tabPlan.name));
      box.appendChild(head);
      let tabAction = null;
      if (tabPlan.duplicate) {
        const warn = document.createElement('span');
        warn.className = 'dupWarn';
        warn.textContent = ` ⚠️ Já existe uma aba "${tabPlan.name}"`;
        box.appendChild(warn);
        tabAction = dupSelect();
        box.appendChild(tabAction);
      }
      const groupRows = tabPlan.groups.map((g) => {
        const row = document.createElement('div');
        row.className = 'importGroup';
        const label = document.createElement('label');
        const check = document.createElement('input');
        check.type = 'checkbox'; check.checked = true;
        label.append(check, document.createTextNode(' 💿 ' + g.name));
        row.appendChild(label);
        let action = null;
        if (g.duplicate) {
          const warn = document.createElement('span');
          warn.className = 'dupWarn';
          warn.textContent = `⚠️ Já existe "${g.name}"`;
          row.appendChild(warn);
          action = dupSelect();
          row.appendChild(action);
        }
        box.appendChild(row);
        return { groupIndex: g.groupIndex, check, action };
      });
      list.appendChild(box);
      return { tabIndex: tabPlan.tabIndex, tabCheck, tabAction, groupRows };
    });
    $('#importScreens').checked = false;
    $('#importTheme').checked = false;
    $('#importDialog').classList.remove('hidden');
    const done = (value) => {
      $('#importOk').onclick = null;
      $('#importCancel').onclick = null;
      $('#importDialog').classList.add('hidden');
      resolve(value);
    };
    $('#importCancel').onclick = () => done(null);
    $('#importOk').onclick = () => done({
      selections: rows.map((r) => ({
        tabIndex: r.tabIndex,
        include: r.tabCheck.checked,
        action: r.tabAction ? r.tabAction.value : 'keep',
        groups: r.groupRows.map((g) => ({
          groupIndex: g.groupIndex,
          include: g.check.checked,
          action: g.action ? g.action.value : 'keep',
        })),
      })),
      screens: $('#importScreens').checked,
      theme: $('#importTheme').checked,
    });
  });
}
$('#importConfig').onclick = async () => {
  try {
    const config = await window.adorador.importConfig();
    if (!config) return;
    const choice = await askImportSelection(config);
    if (!choice) return;
    library = window.AdoradorImport.applyImport(library, config, choice.selections, uid);
    if (choice.screens && Array.isArray(config.screens) && config.screens.length) {
      library.screens = config.screens;
    }
    if (!Array.isArray(library.screens) || !library.screens.length) {
      library.screens = [{ id: 'welcome', name: 'Boas-vindas', title: 'Adorador', text: 'Sejam bem-vindos à casa do Senhor', media: null }];
    }
    $('#sortMode').value = sortMode();
    activeTabId = library.tabs[0].id;
    activeGroupId = null;
    await save();
    if (choice.theme && config.theme) {
      library.theme = config.theme;
      await window.adorador.command({ type: 'theme', theme: config.theme });
    }
    render();
    status('✅ Importação concluída do jeito que você selecionou. Suas abas que não foram substituídas continuam aqui.');
  } catch (e) { status('❌ ' + e.message); }
};
// Atualizar álbum: reimporta a playlist de origem somando só os vídeos
// novos (sem duplicar). Álbum antigo sem link guardado pede o link uma vez.
async function updateAlbum(tab, group) {
  if (group.kind === 'folder' && group.folderPath) {
    status(`Relendo a pasta "${group.name}"…`);
    try {
      const fresh = await window.adorador.rescanFolder(group);
      if (!fresh) return;
      const before = groupCount(group);
      Object.assign(group, fresh);
      await save(); render();
      const after = groupCount(group);
      status(`✅ Pasta "${group.name}" atualizada: ${after} arquivo(s)` +
        (after !== before ? ` (antes eram ${before}).` : ', nada mudou.'));
    } catch (e) { status('❌ ' + e.message); }
    return;
  }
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

// Pasta do PC como álbum (subpastas viram sub-álbuns, sem copiar nada).
$('#addFolder').onclick = async () => {
  try {
    const group = await window.adorador.pickFolder();
    if (!group) return;
    const host = activeGroup() ? activeGroup().groups : activeTab().groups;
    if (host.some((g) => g.folderPath === group.folderPath)) {
      return status(`A pasta "${group.name}" já está aqui como álbum.`);
    }
    host.push(group);
    await save(); render();
    status(`🗂️ Pasta "${group.name}" virou álbum com ${groupCount(group)} arquivo(s). ` +
      'Adicione/apague arquivos na pasta e atualize pelo ⋯ do álbum ou reabrindo a aba.');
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
  // Fora do modo edição, aceita a biblioteca nova inteira (ex.: pasta-
  // fonte relida pelo processo principal para o celular).
  if (!editMode && Array.isArray(lib.tabs) && JSON.stringify(lib) !== JSON.stringify(library)) {
    library = lib;
    $('#sortMode').value = sortMode();
    render();
    return;
  }
  library.settings = {
    ...(library.settings || {}),
    sortMode: lib.settings.sortMode,
    streamingBrowser: lib.settings.streamingBrowser,
    serviceOpenMode: lib.settings.serviceOpenMode,
    useMode: lib.settings.useMode,
    showWelcomeOnStart: lib.settings.showWelcomeOnStart,
  };
  if (lib.theme) library.theme = lib.theme;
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

'use strict';
const $ = (s) => document.querySelector(s);
let library = null;
let activeTabId = null;
let activeGroupId = null; // null = raiz da aba (cartões de álbuns + itens soltos)
let editMode = false;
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

// Diálogo próprio de texto. O Electron NÃO implementa window.prompt()
// (ele devolve null sem mostrar nada) — era por isso que "Nova aba" e o
// nome do álbum em "Importar como álbum" não funcionavam.
function askText(title, initial = '', { multiline = false } = {}) {
  return new Promise((resolve) => {
    const dlg = $('#askDialog');
    const input = multiline ? $('#askText') : $('#askInput');
    $('#askTitle').textContent = title;
    $('#askInput').classList.toggle('hidden', multiline);
    $('#askText').classList.toggle('hidden', !multiline);
    input.value = initial || '';
    const done = (value) => {
      $('#askOk').onclick = null;
      $('#askCancel').onclick = null;
      dlg.onkeydown = null;
      dlg.onclose = null;
      if (dlg.open) dlg.close();
      resolve(value);
    };
    $('#askOk').onclick = () => done(input.value);
    $('#askCancel').onclick = () => done(null);
    dlg.onkeydown = (e) => {
      if (e.key === 'Enter' && !multiline) { e.preventDefault(); done(input.value); }
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
    };
    dlg.onclose = () => resolve(null);
    dlg.showModal();
    input.focus();
    input.select();
  });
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
const allEntries = () => library.tabs.flatMap(tabEntries);

function itemElement(entry, { showOrigin = false, reorder = false } = {}) {
  const { item, index, tabId, groupId, list } = entry;
  const el = document.createElement('div');
  const onAir = playback.mode === 'item' && playback.tabId === tabId &&
    (playback.groupId || null) === (groupId || null) && playback.index === index;
  el.className = 'item' + (onAir ? ' onair' : '');
  el.innerHTML = `
    ${item.thumbnail ? `<img src="${item.thumbnail}" alt="">` : '<div style="width:96px;text-align:center;font-size:28px">📖</div>'}
    <div class="t"><b></b><small>${item.type === 'text' ? 'Texto' : (item.duration || 'Vídeo do YouTube')}</small></div>
    ${showOrigin ? '<span class="origin"></span>' : ''}
    ${onAir ? '<span class="badge">NO AR</span>' : ''}
    ${reorder && editMode ? '<button data-a="up" title="Subir">↑</button><button data-a="down" title="Descer">↓</button><button data-a="del" title="Remover">🗑</button>' : ''}
    <button data-a="play" class="primary">▶ Projetar</button>`;
  el.querySelector('b').textContent = item.title;
  if (showOrigin) el.querySelector('.origin').textContent = entry.origin;
  el.querySelector('[data-a=play]').onclick = () =>
    window.adorador.command({ type: 'project', tabId, groupId, index });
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
    label.textContent = `${tab.name} (${tabCount(tab)})`;
    el.appendChild(label);
    if (editMode) {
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
  $('#editHint').textContent = group
    ? `Importar/adicionar agora entra dentro do álbum "${group.name}".`
    : 'Importar playlist entra como itens soltos nesta aba; "Importar como álbum" cria um cartão (ex.: Adoradores 1) com as músicas dentro.';

  const box = $('#content');
  box.innerHTML = '';
  const globalQ = $('#globalSearch').value.trim().toLowerCase();
  const q = $('#search').value.trim().toLowerCase();

  if (globalQ) {
    const h = document.createElement('h3');
    h.textContent = '🔎 Resultados em todas as abas';
    box.appendChild(h);
    renderItems(box, filterEntries(allEntries(), globalQ), { showOrigin: true });
  } else if (group) {
    const entries = group.items.map((item, index) => ({
      item, index, tabId: tab.id, groupId: group.id, origin: `${tab.name} › ${group.name}`, list: group.items,
    }));
    renderItems(box, filterEntries(entries, q), { reorder: !q });
  } else if (q) {
    // Busca dentro da aba alcança itens soltos e álbuns, mostrando a origem.
    renderItems(box, filterEntries(tabEntries(tab), q), { showOrigin: true });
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
          <b></b><small>${g.items.length} item(ns) — toque para abrir</small>
          ${editMode ? '<div class="tools"><button data-a="rename">✎ Renomear</button><button data-a="del">✕ Excluir</button></div>' : ''}`;
        card.querySelector('b').textContent = g.name;
        card.onclick = () => { activeGroupId = g.id; render(); };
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
      renderItems(box, entries, { reorder: true });
    }
  }

  if (typeof playback.volume === 'number' && document.activeElement !== $('#volume')) {
    $('#volume').value = playback.volume;
  }
  $('#muteBtn').textContent = playback.muted ? '🔇 Mudo' : '🔊 Som';
  $('#muteBtn').title = playback.muted ? 'Restaurar o som' : 'Silenciar';
  $('#nowPlaying').textContent =
    playback.mode === 'item' && playback.item ? `▶ ${playback.item.title}` :
    playback.mode === 'black' ? '⬛ Tela preta' : 'Tela de boas-vindas';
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
  renderYoutubeStatus(await window.adorador.youtubeStatus());
  window.adorador.onYoutubeStatus(renderYoutubeStatus);
  activeTabId = library.tabs[0].id;
  playback = await window.adorador.getPlayback();
  render();
  const info = await window.adorador.remoteInfo();
  if (info && info.qr) { $('#qr').src = info.qr; $('#remoteUrl').textContent = info.url; }
  else $('#remoteUrl').textContent = 'Controle pelo celular indisponível: ' + ((info && info.error) || 'erro desconhecido');
}

$('#search').addEventListener('input', render);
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
  let groupName = null;
  if (asGroup) {
    groupName = await askText('Nome do álbum (ex.: Provai e Vede):');
    if (!groupName || !groupName.trim()) return;
    groupName = groupName.trim();
  }
  status('Importando playlist…');
  try {
    const { videos, complete } = await window.adorador.importPlaylist(url);
    const tab = activeTab();
    let added;
    let where;
    if (asGroup) {
      // Vídeos entram DENTRO do álbum novo; a raiz da aba mostra o cartão.
      ({ added } = window.AdoradorGroups.importPlaylistAsGroup(tab, groupName, videos, uid));
      activeGroupId = null;
      where = `no álbum "${groupName}"`;
    } else {
      added = window.AdoradorGroups.addVideos(targetList(), videos, uid);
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
    const file = await window.adorador.exportConfig();
    if (file) status('✅ Abas exportadas para ' + file + '. Mande esse arquivo para a outra igreja.');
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
    activeTabId = library.tabs[0].id;
    activeGroupId = null;
    await save(); render();
    status('✅ Configuração importada: suas abas agora são as do arquivo.');
  } catch (e) { status('❌ ' + e.message); }
};
init();

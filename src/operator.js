'use strict';
const $ = (s) => document.querySelector(s);
let library = null;
let activeTabId = null;
let playback = { mode: 'welcome', item: null, tabId: null, index: -1 };

const uid = () => Math.random().toString(36).slice(2, 10);
const activeTab = () => library.tabs.find((t) => t.id === activeTabId) || library.tabs[0];
const status = (msg) => { $('#status').textContent = msg; };

async function save() { library = await window.adorador.saveLibrary(library); }

function render() {
  document.body.classList.toggle('light', library.theme === 'light');
  $('#themeBtn').textContent = library.theme === 'light' ? '🌙 Escuro' : '☀️ Claro';
  const tabs = $('#tabs');
  tabs.innerHTML = '';
  for (const tab of library.tabs) {
    const el = document.createElement('div');
    el.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = `${tab.name} (${tab.items.length})`;
    el.appendChild(label);
    const rename = document.createElement('button');
    rename.textContent = '✎';
    rename.title = `Renomear a aba "${tab.name}"`;
    rename.onclick = async (e) => {
      e.stopPropagation();
      const name = prompt('Nome da aba:', tab.name);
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
      if (!confirm(`Excluir a aba "${tab.name}" e seus ${tab.items.length} itens?\n\nDica: exporte suas abas antes se quiser guardar uma cópia.`)) return;
      library.tabs = library.tabs.filter((t) => t.id !== tab.id);
      if (activeTabId === tab.id) activeTabId = library.tabs[0].id;
      await save(); render();
      status(`Aba "${tab.name}" excluída.`);
    };
    el.appendChild(del);
    el.title = 'Clique para abrir · ✎ renomeia · ✕ exclui';
    el.onclick = () => { activeTabId = tab.id; render(); };
    tabs.appendChild(el);
  }
  const add = document.createElement('button');
  add.textContent = '+ Nova aba';
  add.onclick = async () => {
    const name = prompt('Nome da nova aba (ex.: Jovens):');
    if (!name || !name.trim()) return;
    const tab = { id: uid(), name: name.trim(), items: [] };
    library.tabs.push(tab); activeTabId = tab.id;
    await save(); render();
  };
  tabs.appendChild(add);

  const q = $('#search').value.trim().toLowerCase();
  const tab = activeTab();
  const box = $('#items');
  box.innerHTML = '';
  let shown = tab.items.map((item, index) => ({ item, index }));
  if (/^\d+$/.test(q)) {
    // Busca por número do hino: 001 é o hino 1. Exato primeiro, depois os
    // que começam com o número digitado, em ordem numérica crescente
    // (digitar 1 -> 1, 10, 11, ..., 100, 111; não 100 antes do 1).
    const wanted = String(parseInt(q, 10));
    const hymnNumber = (title) => {
      const m = String(title).match(/\d+/);
      return m ? parseInt(m[0], 10) : null;
    };
    shown = shown
      .map((e) => ({ ...e, num: hymnNumber(e.item.title) }))
      .filter((e) => e.num !== null && String(e.num).startsWith(wanted))
      .sort((a, b) => (b.num === Number(wanted)) - (a.num === Number(wanted)) || a.num - b.num);
  } else if (q) {
    shown = shown.filter(({ item }) => item.title.toLowerCase().includes(q));
  }
  shown = shown.slice(0, 200);
  if (!shown.length) box.innerHTML = '<p class="muted">Nenhum item aqui ainda. Importe uma playlist ou adicione um vídeo.</p>';
  for (const { item, index } of shown) {
    const el = document.createElement('div');
    const onAir = playback.tabId === tab.id && playback.index === index && playback.mode === 'item';
    el.className = 'item' + (onAir ? ' onair' : '');
    el.innerHTML = `
      ${item.thumbnail ? `<img src="${item.thumbnail}" alt="">` : '<div style="width:96px;text-align:center;font-size:28px">📖</div>'}
      <div class="t"><b></b><small>${item.type === 'text' ? 'Texto' : (item.duration || 'Vídeo do YouTube')}</small></div>
      ${onAir ? '<span class="badge">NO AR</span>' : ''}
      <button data-a="up" title="Subir">↑</button>
      <button data-a="down" title="Descer">↓</button>
      <button data-a="del" title="Remover">🗑</button>
      <button data-a="play" class="primary">▶ Projetar</button>`;
    el.querySelector('b').textContent = item.title;
    el.querySelector('[data-a=play]').onclick = () => window.adorador.command({ type: 'project', tabId: tab.id, index });
    el.querySelector('[data-a=del]').onclick = async () => { tab.items.splice(index, 1); await save(); render(); };
    el.querySelector('[data-a=up]').onclick = async () => {
      if (index === 0) return;
      [tab.items[index - 1], tab.items[index]] = [tab.items[index], tab.items[index - 1]];
      await save(); render();
    };
    el.querySelector('[data-a=down]').onclick = async () => {
      if (index >= tab.items.length - 1) return;
      [tab.items[index + 1], tab.items[index]] = [tab.items[index], tab.items[index + 1]];
      await save(); render();
    };
    box.appendChild(el);
  }
  if (tab.items.length > shown.length && !q) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = `Mostrando ${shown.length} de ${tab.items.length}. Use a busca para achar os demais pelo nome ou número.`;
    box.appendChild(p);
  }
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

$('#importPlaylist').onclick = async () => {
  const url = $('#playlistUrl').value.trim();
  if (!url) return status('Cole primeiro o link da playlist.');
  status('Importando playlist…');
  try {
    const { videos, complete } = await window.adorador.importPlaylist(url);
    const tab = activeTab();
    const known = new Set(tab.items.filter((i) => i.videoId).map((i) => i.videoId));
    let added = 0;
    for (const v of videos) {
      if (known.has(v.videoId)) continue;
      tab.items.push({ id: uid(), type: 'video', ...v });
      added++;
    }
    await save(); render();
    status(complete
      ? `✅ Playlist importada: ${videos.length} vídeos (${added} novos nesta aba).`
      : `⚠️ Importei ${videos.length} vídeos, mas o YouTube cortou a continuação. Tente importar de novo para completar.`);
  } catch (e) { status('❌ ' + e.message); }
};
window.adorador.onImportProgress((n) => status(`Importando playlist… ${n} vídeos até agora`));

$('#importVideo').onclick = async () => {
  const url = $('#videoUrl').value.trim();
  if (!url) return status('Cole primeiro o link do vídeo.');
  try {
    const v = await window.adorador.importVideo(url);
    activeTab().items.push({ id: uid(), type: 'video', ...v });
    $('#videoUrl').value = '';
    await save(); render(); status('✅ Vídeo adicionado.');
  } catch (e) { status('❌ ' + e.message); }
};

$('#addText').onclick = async () => {
  const title = prompt('Título (ex.: Provai e Vede):');
  if (!title) return;
  const text = prompt('Texto que aparece na projeção (versículo/aviso):');
  if (!text) return;
  activeTab().items.push({ id: uid(), type: 'text', title, text });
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
    const total = config.tabs.reduce((n, t) => n + t.items.length, 0);
    if (!confirm(
      `Importar ${config.tabs.length} aba(s) com ${total} item(ns)?\n\n` +
      'Isso SUBSTITUI suas abas atuais pelas do arquivo. ' +
      'Se quiser guardar as suas, cancele e exporte antes.')) return;
    library = config;
    activeTabId = library.tabs[0].id;
    await save(); render();
    status('✅ Configuração importada: suas abas agora são as do arquivo.');
  } catch (e) { status('❌ ' + e.message); }
};
init();

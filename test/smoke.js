'use strict';
const assert = require('assert');
const yt = require('../src/lib/youtube');
const { startRemoteServer, pickAddress } = require('../src/lib/remote-server');
const groups = require('../src/lib/groups');
const bible = require('../src/lib/bible');

// "Importar como álbum": vídeos dentro do grupo, não soltos na aba.
{
  let n = 0;
  const uid = () => 'id' + (++n);
  const tab = { id: 't', name: 'Sábado', items: [{ id: 'x', type: 'video', videoId: 'solto1', title: 'Solto' }], groups: [] };
  const videos = [
    { videoId: 'aaa111', title: 'Provai 1', thumbnail: 'https://i.ytimg.com/vi/aaa111/mqdefault.jpg' },
    { videoId: 'bbb222', title: 'Provai 2', thumbnail: '' },
    { videoId: 'aaa111', title: 'Duplicado', thumbnail: '' },
  ];
  const { group, added } = groups.importPlaylistAsGroup(tab, 'Provai e Vede', videos, uid);
  assert.strictEqual(tab.groups.length, 1, 'álbum criado na aba');
  assert.strictEqual(group.name, 'Provai e Vede');
  assert.strictEqual(added, 2, 'sem duplicar');
  assert.strictEqual(group.items.length, 2, 'vídeos dentro do álbum');
  assert.strictEqual(tab.items.length, 1, 'itens soltos da aba intactos');
  assert.ok(group.cover.includes('aaa111'), 'capa do álbum é a do primeiro vídeo');
}
// Atualizar álbum: sourceUrl guardado e reimportação soma só os novos.
{
  let n = 100;
  const uid = () => 'u' + (++n);
  const tab = { id: 't', name: 'Sábado', items: [], groups: [] };
  const url = 'https://www.youtube.com/playlist?list=PLprovai';
  const { group } = groups.importPlaylistAsGroup(tab, 'Provai e Vede', [{ videoId: 'v1', title: '1' }], uid, url);
  assert.strictEqual(group.sourceUrl, url, 'álbum guarda a playlist de origem');
  const added = groups.addVideos(group.items, [{ videoId: 'v1', title: '1' }, { videoId: 'v2', title: '2' }], uid);
  assert.strictEqual(added, 1, 'atualizar soma só o vídeo novo');
  assert.strictEqual(group.items.length, 2);
}
// Bíblia: 66 livros, só traduções de domínio público.
assert.strictEqual(bible.BOOKS.length, 66, '66 livros');
assert.ok(bible.TRANSLATIONS.every((t) => /domínio público/i.test(t.license)), 'só traduções livres');
assert.strictEqual(bible.bookByCode('JHN').name, 'João');
assert.strictEqual(bible.bookByCode('PSA').chapters, 150);

assert.strictEqual(yt.playlistIdFromUrl('https://www.youtube.com/playlist?list=PLabc123456789'), 'PLabc123456789');
assert.strictEqual(yt.videoIdFromUrl('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.strictEqual(yt.videoIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx'), 'dQw4w9WgXcQ');
// QR Code prefere IP da rede local; Tailscale (100.64/10) é último recurso.
assert.strictEqual(pickAddress(['100.74.88.75', '192.168.0.62']), '192.168.0.62');
assert.strictEqual(pickAddress(['100.74.88.75', '10.0.0.5']), '10.0.0.5');
assert.strictEqual(pickAddress(['100.74.88.75']), '100.74.88.75');

(async () => {
  let lastCommand = null;
  const { server, url } = await startRemoteServer({
    getState: () => ({ playback: { mode: 'welcome' }, tab: { id: 't1', name: 'Sábado', items: [{ title: 'Hino 1', type: 'video' }] }, tabs: [{ id: 't1', name: 'Louvor Jovem', items: [], groups: [{ id: 'g1', name: 'Adoradores 1', cover: '', items: [{ title: 'Música', type: 'video' }] }] }] }),
    onCommand: (cmd) => { lastCommand = cmd; },
  }, 0);
  // Porta 0 = porta livre escolhida pelo sistema; monta a URL local de teste.
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const page = await (await fetch(base + '/')).text();
  assert.ok(page.includes('Adorador'), 'página do controle responde');
  const proj = await (await fetch(base + '/projection')).text();
  assert.ok(proj.includes('Carregando o hino'), 'projeção servida por http local, com tela de carregando');
  assert.ok(!proj.includes('iframe_api'), 'projeção não depende mais do script iframe_api');
  const projJs = await (await fetch(base + '/projection.js')).text();
  assert.ok(projJs.includes('youtube.com/embed/'), 'vídeo entra por iframe direto do YouTube');
  assert.ok(projJs.includes('fallbackWatch'), 'projeção tem plano B (página do vídeo)');
  const remote = await (await fetch(base + '/remote.js')).text();
  assert.ok(remote.includes('/api/state'), 'script do controle responde');
  const state = await (await fetch(base + '/api/state')).json();
  assert.strictEqual(state.tab.name, 'Sábado');
  assert.strictEqual(state.tabs[0].groups[0].name, 'Adoradores 1', 'estado do celular traz álbuns');
  const opHtml = await (await fetch(base + '/projection')).text(); // só para garantir servidor de pé
  assert.ok(opHtml.length > 0);
  const fs = require('fs');
  const operatorHtml = fs.readFileSync('src/operator.html', 'utf8');
  const operatorJs = fs.readFileSync('src/operator.js', 'utf8');
  assert.ok(operatorHtml.includes('globalSearch'), 'busca global no topo');
  assert.ok(operatorHtml.includes('settingsBtn'), 'botão de configurações/modo edição');
  assert.ok(operatorJs.includes('editMode'), 'edição escondida no uso normal');
  assert.ok(operatorJs.includes('importAsGroup'), 'importar playlist como álbum');
  assert.ok(remote.includes('navGroupId'), 'celular navega álbuns');
  assert.ok(!operatorJs.includes('= prompt('), 'sem window.prompt (Electron não suporta)');
  assert.ok(operatorJs.includes('askText'), 'diálogo próprio de texto');
  assert.ok(operatorHtml.includes('askDialog'), 'diálogo de nome na tela do operador');
  assert.ok(operatorHtml.includes('muteBtn'), 'botão de mudo no operador');
  assert.ok(operatorJs.includes("$('#globalSearch').value = ''"), 'trocar de aba limpa a busca global');
  assert.ok(projJs.includes('desiredVolume') && projJs.includes('unMute'), 'projeção aplica volume definido ao começar');
  const mainJs = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(mainJs.includes("case 'mute'"), 'comando de mudo no processo principal');
  assert.ok(mainJs.includes('applyFallbackVolume'), 'volume vale no plano B');
  const remoteHtml = fs.readFileSync('src/remote.html', 'utf8');
  assert.ok(remoteHtml.includes('muteBtn'), 'botão de mudo no celular');
  assert.ok(remoteHtml.includes('id="volume"'), 'slider de volume no celular');
  assert.ok(remote.includes('queue-add'), 'celular enfileira itens');
  assert.ok(!remote.includes("box.innerHTML = '<p class=\"muted\">Nada encontrado.</p>'"),
    'celular não apaga cartões de álbuns quando não há itens soltos');
  assert.ok(operatorJs.includes('queue-add') && operatorJs.includes('askPlayChoice'), 'fila no operador');
  assert.ok(operatorJs.includes('updateAlbum') && operatorJs.includes('clearLoose'), 'atualizar/limpar álbum e aba');
  assert.ok(operatorHtml.includes('bibleTranslation'), 'seletor de tradução da Bíblia');
  assert.ok(mainJs.includes("case 'queue-add'") && mainJs.includes('playNext'), 'fila no processo principal');
  assert.ok(mainJs.includes('bible:book'), 'download/cache dos livros da Bíblia');
  const r = await fetch(base + '/api/command', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'next' }),
  });
  assert.ok(r.ok);
  assert.deepStrictEqual(lastCommand, { type: 'next' });
  server.close();
  console.log('smoke ok — url LAN seria', url);
})().catch((e) => { console.error(e); process.exit(1); });

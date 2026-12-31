'use strict';
const assert = require('assert');
const yt = require('../src/lib/youtube');
const { startRemoteServer, pickAddress } = require('../src/lib/remote-server');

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
  const r = await fetch(base + '/api/command', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'next' }),
  });
  assert.ok(r.ok);
  assert.deepStrictEqual(lastCommand, { type: 'next' });
  server.close();
  console.log('smoke ok — url LAN seria', url);
})().catch((e) => { console.error(e); process.exit(1); });

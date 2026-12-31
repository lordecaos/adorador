'use strict';
const assert = require('assert');
const yt = require('../src/lib/youtube');
const { startRemoteServer, pickAddress } = require('../src/lib/remote-server');
const groups = require('../src/lib/groups');
const bible = require('../src/lib/bible');
const playbackLib = require('../src/lib/playback');
const sortLib = require('../src/lib/sort');
const folderLib = require('../src/lib/folder');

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


// Fila (bugs da v0.5.0): Graça tocando + Maior que tudo na fila + álbum
// enfileirado depois. Fim da Graça toca Maior que tudo, depois o álbum;
// aviso de fim repetido/atrasado não consome a fila; pular consome um só.
{
  const lists = {
    'sabado|': [{ title: 'Graça', videoId: 'g1' }, { title: 'Maior que tudo', videoId: 'm1' }],
    'sabado|album': [{ title: 'Provai 1', videoId: 'p1' }, { title: 'Provai 2', videoId: 'p2' }],
  };
  const listFor = (tabId, groupId) => lists[tabId + '|' + (groupId || '')] || null;
  const st = playbackLib.createState();
  assert.ok(playbackLib.project(st, { tabId: 'sabado', groupId: null, index: 0 }, listFor));
  assert.strictEqual(st.item.title, 'Graça');
  playbackLib.enqueue(st, [{ tabId: 'sabado', groupId: null, index: 1 }], listFor);
  // Enfileirar um segundo álbum SOMA à fila, não apaga nem dá erro.
  playbackLib.enqueue(st, [
    { tabId: 'sabado', groupId: 'album', index: 0 },
    { tabId: 'sabado', groupId: 'album', index: 1 },
  ], listFor);
  assert.strictEqual(st.queue.length, 3, 'fila soma item + álbum inteiro');
  const gracaSeq = st.playSeq;
  assert.ok(playbackLib.ended(st, gracaSeq, listFor), 'fim da Graça avança');
  assert.strictEqual(st.item.title, 'Maior que tudo', 'próximo da fila entra sozinho');
  assert.strictEqual(st.queue.length, 2, 'álbum continua na fila');
  // Aviso repetido do mesmo vídeo e aviso atrasado: ignorados.
  assert.strictEqual(playbackLib.ended(st, gracaSeq, listFor), false, 'fim repetido ignorado');
  assert.strictEqual(st.item.title, 'Maior que tudo');
  assert.strictEqual(st.queue.length, 2, 'fila intacta após aviso repetido');
  // Pular consome exatamente um item.
  assert.ok(playbackLib.next(st, listFor));
  assert.strictEqual(st.item.title, 'Provai 1');
  assert.strictEqual(st.queue.length, 1, 'pular consumiu um só');
  assert.ok(playbackLib.ended(st, st.playSeq, listFor));
  assert.strictEqual(st.item.title, 'Provai 2');
  assert.strictEqual(st.queue.length, 0);
  assert.ok(playbackLib.ended(st, st.playSeq, listFor));
  assert.strictEqual(st.playing, false, 'acabou tudo: para no fim');
}
// Organização da lista: numérica, alfabética, playlist e automático.
{
  const entries = [
    { item: { title: 'Novo Hinário Adventista - Hino 297' } },
    { item: { title: 'Novo Hinário Adventista - Hino 001' } },
    { item: { title: 'Novo Hinário Adventista - Hino 287' } },
  ];
  const titles = (list) => list.map((e) => e.item.title);
  assert.deepStrictEqual(titles(sortLib.sortEntries(entries, 'numeric')).map((t) => t.slice(-3)),
    ['001', '287', '297'], 'ordem numérica pelo número do hino');
  assert.deepStrictEqual(titles(sortLib.sortEntries(entries, 'auto')).map((t) => t.slice(-3)),
    ['001', '287', '297'], 'automático: maioria com número = numérica');
  assert.strictEqual(sortLib.sortEntries(entries, 'playlist')[0].item.title, entries[0].item.title,
    'ordem da playlist mantém como veio');
  const alpha = sortLib.sortEntries(
    [{ item: { title: 'Zaqueu' } }, { item: { title: 'Águas' } }], 'alpha');
  assert.strictEqual(alpha[0].item.title, 'Águas', 'alfabética');
  assert.strictEqual(sortLib.effectiveMode([{ item: { title: 'Graça' } }], 'auto'), 'playlist',
    'automático sem números = ordem da playlist');
}
// Nome da playlist sugerido ao importar como álbum.
assert.strictEqual(
  yt.extractPlaylistTitle({ a: { playlistHeaderRenderer: { title: { simpleText: 'Adoradores 1' } } } }, ''),
  'Adoradores 1');
assert.strictEqual(
  yt.extractPlaylistTitle(null, '<meta property="og:title" content="Provai e Vede 2027 - YouTube">'),
  'Provai e Vede 2027');

// Organização por data (Provai e Vede: nome + data no fim do título).
{
  const entries = [
    { item: { title: 'Provai e Vede 2027 - 27 de maio' } },
    { item: { title: 'Provai e Vede 2027 - 3 de janeiro' } },
    { item: { title: 'Provai e Vede - 10/04/2027' } },
    { item: { title: 'Sem data nenhuma' } },
  ];
  const ordered = sortLib.sortEntries(entries, 'date').map((e) => e.item.title);
  assert.deepStrictEqual(ordered, [
    'Provai e Vede 2027 - 3 de janeiro',
    'Provai e Vede - 10/04/2027',
    'Provai e Vede 2027 - 27 de maio',
    'Sem data nenhuma',
  ], 'ordem por data extraída do título, sem data no fim');
  assert.strictEqual(sortLib.effectiveMode(entries.slice(0, 3), 'auto'), 'date',
    'automático: maioria com data = por data (antes do número do ano)');
  assert.strictEqual(sortLib.titleDate('Novo Hinário - Hino 297'), null, 'hino não vira data');
}
// Reordenar a fila (arrastar no PC / setas no celular).
{
  const lists = { 't|': [{ title: 'A' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] };
  const listFor = (tabId, groupId) => lists[tabId + '|' + (groupId || '')] || null;
  const st = playbackLib.createState();
  playbackLib.enqueue(st, [0, 1, 2, 3].map((index) => ({ tabId: 't', groupId: null, index })), listFor);
  assert.ok(playbackLib.moveInQueue(st, 3, 0, listFor), 'arrastar o último para a frente');
  assert.deepStrictEqual(st.queue.map((e) => e.item.title), ['D', 'A', 'B', 'C']);
  assert.strictEqual(st.next.title, 'D', 'próximo acompanha a nova ordem');
  assert.ok(playbackLib.moveInQueue(st, 0, 1, listFor), 'seta para baixo no celular');
  assert.deepStrictEqual(st.queue.map((e) => e.item.title), ['A', 'D', 'B', 'C']);
  assert.strictEqual(playbackLib.moveInQueue(st, 9, 0, listFor), false, 'índice inválido não quebra');
  assert.strictEqual(st.queue.length, 4, 'ninguém some ao reordenar');
}

// Pasta do PC como fonte: subpastas viram sub-álbuns, ids estáveis,
// atualizar reflete o disco preservando nome/resume/posições.
{
  const fsx = require('fs');
  const osx = require('os');
  const pathx = require('path');
  const root = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'adorador-filmes-'));
  fsx.mkdirSync(pathx.join(root, 'Avatar'));
  fsx.mkdirSync(pathx.join(root, 'Vazia'));
  fsx.writeFileSync(pathx.join(root, 'Avatar', 'avatar.mp4'), 'x');
  fsx.writeFileSync(pathx.join(root, 'musica.mp3'), 'x');
  fsx.writeFileSync(pathx.join(root, 'leiame.txt'), 'x');
  const scanned = folderLib.scanFolder(root);
  assert.strictEqual(scanned.kind, 'folder');
  assert.strictEqual(scanned.items.length, 1, 'só mídia entra (txt fora)');
  assert.strictEqual(scanned.items[0].kind, 'audio');
  assert.strictEqual(scanned.groups.length, 1, 'subpasta com mídia vira sub-álbum; vazia não');
  assert.strictEqual(scanned.groups[0].name, 'Avatar');
  assert.strictEqual(folderLib.countItems(scanned), 2);
  assert.strictEqual(folderLib.findGroup([scanned], scanned.groups[0].id).name, 'Avatar',
    'acha sub-álbum em qualquer nível');
  // Usuário renomeou, ligou resume e parou o filme na metade.
  scanned.name = 'Meus Filmes';
  scanned.groups[0].resume = true;
  const filmId = scanned.groups[0].items[0].id;
  scanned.groups[0].positions = { [filmId]: { t: 1800, d: 3600 } };
  // Disco muda: filme novo entra, música sai.
  fsx.writeFileSync(pathx.join(root, 'Avatar', 'avatar2.mp4'), 'x');
  fsx.unlinkSync(pathx.join(root, 'musica.mp3'));
  const fresh = folderLib.refreshFolderGroup(scanned, folderLib.scanFolder(root));
  assert.strictEqual(fresh.name, 'Meus Filmes', 'atualizar preserva o nome do usuário');
  assert.strictEqual(fresh.items.length, 0, 'arquivo apagado some da lista');
  assert.strictEqual(fresh.groups[0].items.length, 2, 'arquivo novo aparece');
  assert.strictEqual(fresh.groups[0].resume, true, 'resume preservado');
  assert.strictEqual(fresh.groups[0].positions[filmId].t, 1800,
    'posição guardada sobrevive (id estável pelo caminho)');
  assert.strictEqual(fresh.groups[0].items.find((i) => i.title === 'avatar').id, filmId,
    'mesmo arquivo, mesmo id entre leituras');
}

assert.strictEqual(yt.playlistIdFromUrl('https://www.youtube.com/playlist?list=PLabc123456789'), 'PLabc123456789');
assert.strictEqual(yt.videoIdFromUrl('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.strictEqual(yt.videoIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx'), 'dQw4w9WgXcQ');
// QR Code prefere IP da rede local; Tailscale (100.64/10) é último recurso.
assert.strictEqual(pickAddress(['100.74.88.75', '192.168.0.62']), '192.168.0.62');
assert.strictEqual(pickAddress(['100.74.88.75', '10.0.0.5']), '10.0.0.5');
assert.strictEqual(pickAddress(['100.74.88.75']), '100.74.88.75');

(async () => {
  let lastCommand = null;
  const fs0 = require('fs');
  const os0 = require('os');
  const path0 = require('path');
  const mediaDir = fs0.mkdtempSync(path0.join(os0.tmpdir(), 'adorador-telas-'));
  fs0.writeFileSync(path0.join(mediaDir, 'fundo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs0.mkdirSync(path0.join(mediaDir, 'pasta-filmes'), { recursive: true });
  fs0.writeFileSync(path0.join(mediaDir, 'pasta-filmes', 'avatar.mp4'), Buffer.alloc(500, 3));
  const { server, url } = await startRemoteServer({
    mediaDir,
    filesDir: path0.join(mediaDir, 'arquivos'),
    folderRoots: () => [path0.join(mediaDir, 'pasta-filmes')],
    serviceScreen: async () => Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    getState: () => ({ playback: { mode: 'welcome' }, sortMode: 'numeric', screens: [{ id: 'welcome', name: 'Boas-vindas' }], tab: { id: 't1', name: 'Sábado', items: [{ title: 'Hino 1', type: 'video' }] }, tabs: [{ id: 't1', name: 'Louvor Jovem', items: [], groups: [{ id: 'g1', name: 'Adoradores 1', cover: '', items: [{ title: 'Música', type: 'video' }] }] }] }),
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
  assert.strictEqual(state.sortMode, 'numeric', 'estado do celular traz a organização');
  assert.strictEqual(state.screens[0].name, 'Boas-vindas', 'estado do celular traz as telas');
  fs0.mkdirSync(path0.join(mediaDir, 'arquivos'), { recursive: true });
  fs0.writeFileSync(path0.join(mediaDir, 'arquivos', 'filme.mp4'), Buffer.alloc(1000, 7));
  const media = await fetch(base + '/media/fundo.png');
  assert.ok(media.ok && (media.headers.get('content-type') || '').includes('image/png'),
    'mídia da tela de espera servida');
  const localRange = await fetch(base + '/arquivos/filme.mp4', { headers: { range: 'bytes=100-199' } });
  assert.strictEqual(localRange.status, 206, 'arquivo local aceita Range (avançar no filme)');
  assert.strictEqual((await localRange.arrayBuffer()).byteLength, 100, 'Range devolve só o trecho pedido');
  const folderFile = await fetch(base + '/pasta/' +
    Buffer.from(path0.join(mediaDir, 'pasta-filmes', 'avatar.mp4')).toString('base64url'),
    { headers: { range: 'bytes=0-99' } });
  assert.strictEqual(folderFile.status, 206, 'arquivo da pasta-fonte servido com Range');
  const outsideFolder = await fetch(base + '/pasta/' +
    Buffer.from(path0.join(mediaDir, 'fundo.png')).toString('base64url'));
  assert.strictEqual(outsideFolder.status, 404, 'fora da pasta escolhida não serve (não lê o PC inteiro)');
  const mirror = await fetch(base + '/api/service-screen');
  assert.ok(mirror.ok && (mirror.headers.get('content-type') || '').includes('image/jpeg'),
    'espelho da tela do serviço responde foto');
  const traversal = await fetch(base + '/media/..%2Fmain.js');
  assert.strictEqual(traversal.status, 404, 'mídia não sai da pasta das telas');
  const sortJs = await (await fetch(base + '/lib/sort.js')).text();
  assert.ok(sortJs.includes('sortEntries'), 'ordenação servida para o celular');
  const opHtml = await (await fetch(base + '/projection')).text(); // só para garantir servidor de pé
  assert.ok(opHtml.length > 0);
  const fs = require('fs');
  // No Windows o checkout vem com CRLF; normaliza para as verificações de
  // texto (inclusive as de várias linhas) valerem igual nos dois sistemas.
  const readSrc = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const operatorHtml = readSrc('src/operator.html');
  const operatorJs = readSrc('src/operator.js');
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
  const mainJs = readSrc('src/main.js');
  assert.ok(mainJs.includes("case 'mute'"), 'comando de mudo no processo principal');
  assert.ok(mainJs.includes('applyFallbackVolume'), 'volume vale no plano B');
  const remoteHtml = readSrc('src/remote.html');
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
  assert.ok(mainJs.includes('ensureBibleTab'), 'Bíblia vira a primeira aba');
  assert.ok(mainJs.includes("tab('Hinário'), tab('Sábado'), tab('Domingo'), tab('Quarta'), tab('Louvor Jovem')"),
    'abas padrão na ordem pedida');
  assert.ok(mainJs.includes("case 'ended'"), 'fim do vídeo com sequência no processo principal');
  assert.ok(mainJs.includes('screen:pick-media'), 'escolher imagem/vídeo de fundo da tela');
  assert.ok(projJs.includes('reportEnded') && projJs.includes('infoDelivery'),
    'projeção detecta o fim nos dois eventos do YouTube');
  assert.ok(projJs.includes('welcomeImg') && projJs.includes('welcomeVideo'),
    'projeção desenha fundo da tela de espera');
  assert.ok(operatorHtml.includes('sortMode'), 'seletor de organização perto da busca');
  assert.ok(operatorHtml.includes('biblePanel') && operatorHtml.includes('screensPanel'),
    'Bíblia em aba e painel de telas no operador');
  assert.ok(operatorJs.includes('renderScreens') && operatorJs.includes('pickScreenMedia'),
    'gerência de telas no operador');
  assert.ok(operatorJs.includes('title ||'), 'nome da playlist sugerido ao importar álbum');
  assert.ok(remote.includes('screenChips') || remoteHtml.includes('screenChips'),
    'telas de espera no celular');
  // v0.7.0: celular igual ao PC, fila recolhível, abas arrastáveis,
  // arquivo local, serviços, YouTube interno e organização por data.
  assert.ok(remote.includes('askPlayChoice') && remoteHtml.includes('choiceDialog'),
    'celular pergunta tocar agora/em seguida');
  assert.ok(remoteHtml.includes('queueToggle') && operatorHtml.includes('queueToggle'),
    'fila recolhível no celular e no PC');
  assert.ok(remote.includes('queue-move') && operatorJs.includes('queue-move'),
    'reordenar a fila no celular (setas) e no PC (arrastar)');
  assert.ok(operatorJs.includes('el.draggable = true') && operatorJs.includes("tab.kind !== 'bible'"),
    'arrastar abas, Bíblia fixa na frente');
  assert.ok(mainJs.includes('file:pick-items') && operatorJs.includes('pickLocalFiles'),
    'adicionar arquivo local do PC');
  assert.ok(projJs.includes('applyLocalItem') && projJs.includes('localVideo'),
    'projeção toca arquivo local com fim avisando a fila');
  assert.ok(mainJs.includes('localFiles') && operatorJs.includes('não foram no arquivo'),
    'exportar avisa que arquivo local não viaja');
  assert.ok(operatorJs.includes('KNOWN_SERVICES') && operatorJs.includes('Widevine'),
    'adicionar serviço com aviso honesto do Widevine');
  assert.ok(mainJs.includes('openService') && mainJs.includes('SERVICE_PARTITION'),
    'serviço abre na TV em sessão persistente própria');
  assert.ok(remote.includes('service-open') && remoteHtml.includes('data-key'),
    'celular abre serviço e usa setas/OK como controle');
  assert.ok(mainJs.includes('openYoutubeBrowse') && operatorJs.includes('browseAddPlaylist'),
    'YouTube dentro do programa manda vídeo/playlist para aba/álbum');
  assert.ok(remoteHtml.includes('value="date"') && operatorHtml.includes('value="date"'),
    'organização por data no celular e no PC');
  assert.ok(mainJs.includes("case 'queue-move'") && mainJs.includes("'sort-mode'"),
    'comandos de reordenar fila e organização no processo principal');
  // v0.8.0: pasta-fonte, serviço pausa o atual, espelho com toque,
  // HBO Max, barra de progresso e continuar de onde parei.
  assert.ok(mainJs.includes('folder:pick') && mainJs.includes('folder:rescan'),
    'escolher/atualizar pasta do PC como álbum');
  assert.ok(mainJs.includes('refreshFolderGroups'), 'pasta-fonte relida para o celular');
  assert.ok(operatorJs.includes('addFolder') && operatorHtml.includes('addFolder'),
    'botão de pasta como álbum no operador');
  assert.ok(operatorJs.includes('refreshTabFolders'), 'atualiza a pasta ao abrir a aba');
  assert.ok(mainJs.includes('saveCurrentPosition();\n  if (projectionFallback)'),
    'abrir serviço pausa o que estava tocando atrás');
  assert.ok(projJs.includes("p.mode === 'service'") && projJs.includes('localVideo'),
    'projeção pausa arquivo local quando o serviço abre');
  assert.ok(mainJs.includes('serviceScreen') && mainJs.includes('serviceTap') && mainJs.includes('serviceScroll'),
    'espelho do serviço com toque e rolagem no processo principal');
  assert.ok(remote.includes('service-tap') && remote.includes('service-scroll') && remoteHtml.includes('serviceMirror'),
    'celular toca/rola no espelho da TV');
  assert.ok(operatorJs.includes('HBO Max') && operatorJs.includes('play.max.com'),
    'HBO Max nas opções prontas de serviço');
  assert.ok(remoteHtml.includes('id="progress"') && operatorHtml.includes('id="progress"'),
    'barra de progresso no celular e no operador');
  assert.ok(mainJs.includes("type === 'progress'") && mainJs.includes("case 'seek-to'"),
    'posição/duração e ir ao ponto no processo principal');
  assert.ok(projJs.includes('reportProgress') && projJs.includes('onSeekTo'),
    'projeção avisa posição e aceita ir ao ponto');
  assert.ok(mainJs.includes('resumeStartAt') && operatorJs.includes('Continuar de onde parei'),
    'continuar de onde parei por álbum');
  assert.ok(projJs.includes('startAt'), 'projeção retoma do ponto guardado');
  assert.ok(mainJs.includes('folderAlbums'), 'exportar avisa que álbum de pasta não viaja');
  // v0.8.0: atualização automática pela release do GitHub.
  const updater = require('../src/lib/updater');
  assert.ok(updater.compareVersions('0.8.0', '0.7.9') > 0, 'updater: 0.8.0 > 0.7.9');
  assert.ok(updater.compareVersions('v0.8.0', '0.8.0') === 0, 'updater: v0.8.0 = 0.8.0');
  const fakeRelease = {
    tag_name: 'v0.9.0', name: 'v0.9.0', draft: false, prerelease: false,
    assets: [
      { name: 'latest.yml', browser_download_url: 'https://example.com/latest.yml', size: 10 },
      { name: 'Adorador Setup 0.9.0.exe', browser_download_url: 'https://example.com/setup.exe', size: 123 },
    ],
  };
  assert.strictEqual(updater.newerRelease('0.8.0', fakeRelease).assetName,
    'Adorador Setup 0.9.0.exe', 'updater escolhe o instalador .exe da release');
  assert.strictEqual(updater.newerRelease('0.9.0', fakeRelease), null,
    'updater não oferece a mesma versão');
  assert.strictEqual(updater.newerRelease('0.8.0', { ...fakeRelease, prerelease: true }), null,
    'updater ignora pré-lançamento');
  assert.ok(mainJs.includes('checkForUpdates') && mainJs.includes('update:download')
    && mainJs.includes('update:install'), 'updater no processo principal');
  assert.ok(operatorHtml.includes('updateCheck') && operatorHtml.includes('Executar assim mesmo'),
    'painel de atualizações com aviso honesto do Windows');
  assert.ok(operatorJs.includes('renderUpdateStatus') && operatorJs.includes('checkUpdates'),
    'operador mostra/baixa/instala atualização');
  server.close();
  console.log('smoke ok — url LAN seria', url);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';
const assert = require('assert');
const yt = require('../src/lib/youtube');
const { startRemoteServer, pickAddress } = require('../src/lib/remote-server');
const groups = require('../src/lib/groups');
const bible = require('../src/lib/bible');
const playbackLib = require('../src/lib/playback');
const sortLib = require('../src/lib/sort');
const folderLib = require('../src/lib/folder');
const themesLib = require('../src/lib/themes');
const importLib = require('../src/lib/import-config');
const browserLib = require('../src/lib/browser');
const backupLib = require('../src/lib/backup');
const shortcutsLib = require('../src/lib/shortcuts');
const iconsLib = require('../src/lib/icons');
const preflightLib = require('../src/lib/preflight');
const fadeLib = require('../src/lib/fade');
const searchLib = require('../src/lib/search');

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

// REGRESSÃO v0.8.0: filme A tocando, troca para a música B ("tocar
// agora"), B termina com a fila vazia -> para nas boas-vindas e o
// filme A NÃO volta. E com próximo na fila, avança normalmente.
{
  const lists = {
    'filmes|album': [{ title: 'Filme A' }, { title: 'Filme A2' }],
    'sabado|': [{ title: 'Música B' }, { title: 'Música C' }],
  };
  const listFor = (tabId, groupId) => lists[tabId + '|' + (groupId || '')] || null;
  const st = playbackLib.createState();
  // Filme tocando com o resto do álbum na fila (como "tocar álbum inteiro").
  assert.ok(playbackLib.project(st, { tabId: 'filmes', groupId: 'album', index: 0 }, listFor, { replace: true }));
  playbackLib.enqueue(st, [{ tabId: 'filmes', groupId: 'album', index: 1 }], listFor);
  assert.strictEqual(st.queue.length, 1);
  // Troca para a música B tocando agora: encerra o filme e a fila dele.
  assert.ok(playbackLib.project(st, { tabId: 'sabado', groupId: null, index: 0 }, listFor, { replace: true }));
  assert.strictEqual(st.item.title, 'Música B');
  assert.strictEqual(st.queue.length, 0, 'tocar agora limpa a fila do item anterior');
  assert.strictEqual(st.next, null, 'sem fila, não promete próximo da lista');
  // B termina, fila vazia: boas-vindas, parado, A não retoma e nem a
  // próxima da lista (Música C) entra sozinha.
  assert.ok(playbackLib.ended(st, st.playSeq, listFor));
  assert.strictEqual(st.mode, 'welcome', 'fim da fila vai para as boas-vindas');
  assert.strictEqual(st.playing, false);
  assert.strictEqual(st.item, null, 'filme anterior não ressuscita');
  // Com próximo na fila, o fim avança normalmente.
  const st2 = playbackLib.createState();
  playbackLib.project(st2, { tabId: 'sabado', groupId: null, index: 0 }, listFor, { replace: true });
  playbackLib.enqueue(st2, [{ tabId: 'sabado', groupId: null, index: 1 }], listFor);
  assert.strictEqual(st2.next.title, 'Música C');
  assert.ok(playbackLib.ended(st2, st2.playSeq, listFor));
  assert.strictEqual(st2.item.title, 'Música C', 'fila com próximo avança');
  assert.strictEqual(st2.playing, true);
  assert.ok(playbackLib.ended(st2, st2.playSeq, listFor));
  assert.strictEqual(st2.mode, 'welcome', 'depois do último da fila, boas-vindas');
}
// Temas v0.10.0: mantidos os da v0.9.0, cada um clara/escura, mais os
// fiéis às imagens aprovadas (opção 2 e 5), também clara/escura.
assert.deepStrictEqual(themesLib.THEMES.map((t) => t.id),
  ['moderna-escura', 'moderna-clara', 'minimalista', 'minimalista-escura',
   'imagem-moderna-escura', 'imagem-moderna-clara',
   'imagem-minimalista-clara', 'imagem-minimalista-escura']);
assert.strictEqual(themesLib.normalizeTheme('dark'), 'moderna-escura');
assert.strictEqual(themesLib.normalizeTheme('light'), 'moderna-clara');
assert.strictEqual(themesLib.normalizeTheme('minimalista'), 'minimalista');
assert.strictEqual(themesLib.normalizeTheme('lixo'), 'moderna-escura');
// Navegador do streaming: detecção pelos caminhos padrão, escolha e
// argumentos de tela cheia no monitor da projeção.
{
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' };
  const installed = new Set([
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Users\\x\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ]);
  const found = browserLib.detectBrowsers(env, (exe) => installed.has(exe));
  assert.deepStrictEqual(found.map((b) => b.id), ['edge', 'brave'], 'detecta Edge e Brave, sem Chrome');
  assert.strictEqual(browserLib.chooseBrowser('auto', found).id, 'edge', 'automático = primeiro detectado');
  assert.strictEqual(browserLib.chooseBrowser('brave', found).id, 'brave');
  assert.strictEqual(browserLib.chooseBrowser('chrome', found).id, 'edge', 'escolhido ausente cai para o detectado');
  assert.strictEqual(browserLib.chooseBrowser('system', found), null, 'padrão do sistema = shell.openExternal');
  const args = browserLib.browserArgs('https://www.primevideo.com/', { x: 1920, y: 0, width: 1920, height: 1080 });
  assert.ok(args.includes('--kiosk'), 'tela cheia kiosk');
  assert.ok(args.includes('--window-position=1920,0'), 'posiciona no monitor da projeção');
  assert.strictEqual(args[args.length - 1], 'https://www.primevideo.com/');
  assert.ok(browserLib.browserArgs('https://play.max.com/', null).includes('--start-fullscreen'));
}
// Backup automático: cópia datada, mantém as últimas N, não apaga o resto.
{
  const fsx = require('fs');
  const osx = require('os');
  const pathx = require('path');
  const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'adorador-backup-'));
  const data = pathx.join(dir, 'adorador.json');
  const backups = pathx.join(dir, 'backups');
  assert.strictEqual(backupLib.backupLibrary(data, backups), null, 'sem biblioteca ainda, sem backup');
  fsx.writeFileSync(data, '{"tabs":[]}');
  fsx.mkdirSync(backups);
  fsx.writeFileSync(pathx.join(backups, 'leiame-do-usuario.txt'), 'não apagar');
  for (let day = 1; day <= 12; day++) {
    backupLib.backupLibrary(data, backups, { keep: 10, now: new Date(2027, 0, day, 10, 0, 0) });
  }
  const names = fsx.readdirSync(backups).sort();
  assert.strictEqual(names.filter((n) => backupLib.BACKUP_PATTERN.test(n)).length, 10,
    'mantém as 10 cópias mais recentes');
  assert.ok(names.includes('leiame-do-usuario.txt'), 'arquivo do usuário não é apagado');
  assert.ok(names.includes('adorador-20270112-100000.json'), 'cópia mais nova fica');
  assert.strictEqual(fsx.readFileSync(data, 'utf8'), '{"tabs":[]}', 'original intacto');
}
// Atalhos do operador: espaço/setas/boas-vindas/preta, sem atrapalhar digitação.
{
  const body = { tagName: 'BODY' };
  assert.deepStrictEqual(shortcutsLib.shortcutForEvent({ key: ' ', target: body }), { type: 'toggle' });
  assert.deepStrictEqual(shortcutsLib.shortcutForEvent({ key: 'ArrowRight', target: body }), { type: 'seek', seconds: 10 });
  assert.deepStrictEqual(shortcutsLib.shortcutForEvent({ key: 'ArrowLeft', shiftKey: true, target: body }), { type: 'prev' });
  assert.deepStrictEqual(shortcutsLib.shortcutForEvent({ key: 'b', target: body }), { type: 'welcome' });
  assert.deepStrictEqual(shortcutsLib.shortcutForEvent({ key: 'p', target: body }), { type: 'black' });
  assert.strictEqual(shortcutsLib.shortcutForEvent({ key: ' ', target: { tagName: 'INPUT' } }), null,
    'digitando na busca, espaço não pausa');
  assert.strictEqual(shortcutsLib.shortcutForEvent({ key: 'b', ctrlKey: true, target: body }), null);
  assert.ok(shortcutsLib.HELP.includes('Espaço'), 'ajuda dos atalhos documentada');
}

(async () => {
  let lastCommand = null;
  const remoteAccesses = [];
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
    onRemoteAccess: (info) => { remoteAccesses.push(info); },
    getState: () => ({ playback: { mode: 'welcome', projectionOpen: true }, theme: 'minimalista', projectionOpen: true, browsers: [{ id: 'edge', name: 'Microsoft Edge' }], streamingBrowser: 'auto', serviceOpenMode: 'browser', update: { state: 'none', current: '0.9.0', message: 'Você já está na versão mais nova (v0.9.0).' }, sortMode: 'numeric', screens: [{ id: 'welcome', name: 'Boas-vindas' }], tab: { id: 't1', name: 'Sábado', items: [{ title: 'Hino 1', type: 'video' }] }, tabs: [{ id: 't1', name: 'Louvor Jovem', items: [], groups: [{ id: 'g1', name: 'Adoradores 1', cover: '', items: [{ title: 'Música', type: 'video' }] }] }] }),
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
  assert.strictEqual(state.theme, 'minimalista', 'estado do celular traz o tema');
  assert.strictEqual(state.projectionOpen, true, 'estado do celular traz a projeção aberta');
  assert.strictEqual(state.browsers[0].id, 'edge', 'estado do celular traz navegadores detectados');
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
  // v0.9.0: temas, fechar projeção, boas-vindas no fim, navegador do
  // streaming, resume visível, backup e atalhos — sem perder recursos.
  const themesCss = readSrc('src/themes.css');
  for (const id of themesLib.THEMES.map((t) => t.id)) {
    assert.ok(themesCss.includes(`body[data-theme="${id}"]`), 'tema no CSS compartilhado: ' + id);
    assert.ok(operatorHtml.includes(`data-theme-choice="${id}"`), 'tema no PC: ' + id);
    assert.ok(remoteHtml.includes(`data-theme-choice="${id}"`), 'tema no celular: ' + id);
  }
  assert.ok(operatorHtml.includes('themes.css') && remoteHtml.includes('/themes.css'),
    'operador e celular compartilham as variáveis dos temas');
  assert.ok(operatorHtml.includes('id="sidebar"') && operatorHtml.includes('id="playerBar"'),
    'PC com menu lateral de abas e barra de reprodução inferior');
  assert.ok(remoteHtml.includes('id="bottomNav"') && remoteHtml.includes('Início')
    && remoteHtml.includes('Buscar') && remoteHtml.includes('Fila') && remoteHtml.includes('Controle'),
    'celular com navegação inferior Início/Buscar/Fila/Controle');
  assert.ok(remoteHtml.indexOf('id="search"') < remoteHtml.indexOf('id="content"'),
    'busca completa/global no topo do celular');
  assert.ok(remoteHtml.includes('id="projectionCloseBtn"') && remote.includes('projection-toggle'),
    'botão no celular para fechar/abrir a projeção');
  assert.ok(operatorHtml.includes('id="projectionCloseBtn"'), 'fechar projeção também no PC');
  for (const label of ['Fechar projeção', 'Tela de boas-vindas', 'Tela preta', 'Serviços de streaming', 'Temas', 'Configurações', 'Atualizações']) {
    assert.ok(remoteHtml.includes(label), 'menu Controle do celular: ' + label);
  }
  assert.ok(operatorHtml.includes('id="resumeToggle"') && operatorJs.includes("$('#resumeToggle').onchange"),
    'interruptor Continuar de onde parei dentro do álbum aberto (PC)');
  assert.ok(remote.includes('album-resume') && remote.includes('resumeToggle'),
    'interruptor Continuar de onde parei dentro do álbum aberto (celular)');
  assert.ok(mainJs.includes("type === 'album-resume'"), 'resume pelo celular no processo principal');
  assert.ok(operatorJs.includes('askServiceChoice') && operatorJs.includes('Abrir no navegador (recomendado p/ Prime/HBO)')
    && operatorJs.includes('Abrir dentro do programa'), 'escolha navegador/embutido no PC');
  assert.ok(remote.includes('askServiceChoice') && remote.includes("mode: choice === 'now' ? 'browser' : 'embedded'"),
    'escolha navegador/embutido no celular');
  assert.ok(mainJs.includes('openServiceInBrowser') && mainJs.includes('detectedBrowsers')
    && mainJs.includes('shell.openExternal(service.url)'), 'streaming no navegador detectado ou padrão do sistema');
  assert.ok(operatorHtml.includes('id="streamingBrowser"') && remoteHtml.includes('id="streamingBrowser"'),
    'escolha do navegador em Configurações (PC e celular)');
  assert.ok(mainJs.includes("type === 'projection-close'") && mainJs.includes('closeProjection'),
    'fechar projeção no processo principal');
  assert.ok(mainJs.includes("if (playback.mode === 'welcome') return projectScreen();"),
    'fim da fila vai para as boas-vindas com a imagem escolhida');
  assert.ok(projJs.includes('stopPrevious'), 'projeção encerra o item anterior de vez');
  assert.ok(mainJs.includes('backupLibrary') && mainJs.includes("'backups'"),
    'backup automático da biblioteca ao abrir');
  assert.ok(operatorJs.includes('AdoradorShortcuts.shortcutForEvent')
    && operatorHtml.includes('shortcutHelp'), 'atalhos de teclado documentados no operador');
  assert.ok(mainJs.includes("type === 'theme'"), 'tema salvo e refletido PC/celular');
  // v0.10.0: abas expansíveis, banner de atualização acionável,
  // firewall no instalador e ajuda do ponto de acesso do PC.
  assert.ok(operatorHtml.includes('details class="section"') && remoteHtml.includes('details class="section"'),
    'seções expansíveis no PC e no celular');
  assert.ok(operatorJs.includes('expandedTabIds') && operatorJs.includes('tabAlbums'),
    'aba expansível abre os álbuns no menu lateral (PC)');
  assert.ok(remote.includes('expandedTabIds') && remote.includes('tabAlbums'),
    'aba expansível abre os álbuns no celular');
  assert.ok(operatorHtml.includes('id="updateBanner"') && operatorHtml.includes('id="updateBannerDownload"')
    && operatorJs.includes("$('#updateBannerDownload').onclick"),
    'banner de atualização acionável no topo');
  assert.ok(operatorHtml.includes('Ponto de acesso móvel') && operatorHtml.includes('isolamento'),
    'ajuda celular não alcança PC: hotspot do PC e isolamento de rede');
  const pkg = JSON.parse(readSrc('package.json'));
  assert.strictEqual(pkg.version, '0.12.0');
  assert.strictEqual(pkg.build.nsis.include, 'build/installer.nsh');
  const installerNsh = readSrc('build/installer.nsh');
  assert.ok(installerNsh.includes('localport=4780') && installerNsh.includes('customInstall'),
    'instalador libera firewall porta 4780 automaticamente');
  // Importação seletiva com duplicado (Adoradores 4).
  {
    let n = 0; const uid2 = () => 'id' + (++n);
    const current = { tabs: [{ id: 't1', name: 'Sábado', items: [], groups: [
      { id: 'g1', name: 'Adoradores 4', items: [{ id: 'i1', title: 'Minha' }], groups: [] }] }] };
    const imported = { tabs: [{ id: 'x', name: 'Sábado', items: [], groups: [
      { id: 'y', name: 'Adoradores 4', items: [{ id: 'i2', title: 'Deles' }], groups: [] },
      { id: 'z', name: 'Novo Álbum', items: [], groups: [] }] },
      { id: 'w', name: 'Domingo', items: [], groups: [] }] };
    const plan = importLib.planImport(current, imported);
    assert.strictEqual(plan[0].duplicate, true);
    assert.strictEqual(plan[0].groups[0].duplicate, true);
    assert.strictEqual(plan[0].groups[1].duplicate, false);
    const sel = (action, includeDomingo = true) => ([
      { tabIndex: 0, include: true, action: 'keep', groups: [
        { groupIndex: 0, include: true, action }, { groupIndex: 1, include: true, action: 'keep' }] },
      { tabIndex: 1, include: includeDomingo, action: 'keep', groups: [] }]);
    const kept = importLib.applyImport(current, imported, sel('keep'), uid2);
    assert.strictEqual(kept.tabs[0].groups.find((g) => g.name === 'Adoradores 4').items[0].title, 'Minha',
      'duplicado manter o meu');
    assert.ok(kept.tabs[0].groups.some((g) => g.name === 'Novo Álbum'), 'álbum novo entra');
    assert.ok(kept.tabs.some((t) => t.name === 'Domingo'), 'aba marcada entra');
    const copied = importLib.applyImport(current, imported, sel('copy', false), uid2);
    assert.ok(copied.tabs[0].groups.some((g) => g.name === 'Adoradores 4 (cópia)'), 'duplicado como cópia');
    assert.ok(!copied.tabs.some((t) => t.name === 'Domingo'), 'aba desmarcada não entra');
    const replaced = importLib.applyImport(current, imported, sel('replace'), uid2);
    assert.strictEqual(replaced.tabs[0].groups.find((g) => g.name === 'Adoradores 4').items[0].title, 'Deles',
      'duplicado substituir');
    assert.ok(operatorHtml.includes('id="importDialog"') && operatorJs.includes('askImportSelection'),
      'tela de seleção da importação com checkbox por aba/álbum');
  }

  // ---- v0.11.0 ----
  // 1. Atualização: spawn com erro (EACCES) cai para shell.openPath;
  // só fecha o app se o instalador realmente abriu; falha total vira
  // mensagem amigável com o caminho manual, nunca o erro cru.
  {
    const { EventEmitter } = require('events');
    const fakeChild = (event) => () => {
      const child = new EventEmitter();
      child.unref = () => {};
      setImmediate(() => child.emit(event, Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })));
      return child;
    };
    const file = 'C:\\Users\\x\\AppData\\Roaming\\adorador\\atualizacoes\\Adorador Setup 0.11.0.exe';
    // spawn falha, openPath abre ('' = sucesso): fecha o app.
    let quits = 0;
    let result = await updater.launchInstaller({
      file, spawnFn: fakeChild('error'),
      openPathFn: async () => '', quitFn: () => { quits++; }, timeoutMs: 50,
    });
    assert.strictEqual(result.ok, true, 'openPath salva quando o spawn falha');
    assert.strictEqual(result.via, 'openPath');
    assert.strictEqual(quits, 1, 'fecha só porque o instalador abriu');
    // spawn abre direto: nem chama o plano B.
    quits = 0;
    let openPathCalls = 0;
    result = await updater.launchInstaller({
      file, spawnFn: fakeChild('spawn'),
      openPathFn: async () => { openPathCalls++; return ''; },
      quitFn: () => { quits++; }, timeoutMs: 50,
    });
    assert.strictEqual(result.via, 'spawn');
    assert.strictEqual(openPathCalls, 0, 'spawn ok não precisa de plano B');
    assert.strictEqual(quits, 1);
    // Os dois falham: NÃO fecha, mensagem amigável com caminho manual.
    quits = 0;
    result = await updater.launchInstaller({
      file, spawnFn: fakeChild('error'),
      openPathFn: async () => 'Failed to open path',
      quitFn: () => { quits++; }, timeoutMs: 50,
    });
    assert.strictEqual(result.ok, false, 'falha total não finge sucesso');
    assert.strictEqual(quits, 0, 'instalador não abriu: o app NÃO fecha');
    assert.ok(result.message.includes(file), 'mensagem traz o caminho manual do instalador');
    assert.ok(!/EACCES|spawn/i.test(result.message), 'nunca mostra o erro cru');
    assert.ok(result.message.includes('Executar assim mesmo'), 'orienta o passo do Windows');
    // spawn lançando na hora + openPath lançando: mesmo desfecho amigável.
    result = await updater.launchInstaller({
      file,
      spawnFn: () => { throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }); },
      openPathFn: async () => { throw new Error('nope'); },
      quitFn: () => { quits++; }, timeoutMs: 50,
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(quits, 0);
    assert.ok(mainJs.includes('launchInstaller') && mainJs.includes('shell.openPath'),
      'installUpdate usa spawn tratado + shell.openPath');
    assert.ok(mainJs.includes("file: updateFile, path: updateFile"),
      'updateState expõe file/path do instalador');
    assert.ok(operatorHtml.includes('id="updateFilePath"') && operatorHtml.includes('id="updateOpenFolder"'),
      'UI de atualização mostra o caminho e abre a pasta do instalador');
  }
  // 2. Ícones por tema: forma/cor mudam por família, tom clara/escura.
  {
    const themeIds = themesLib.THEMES.map((t) => t.id);
    for (const name of ['play', 'pause', 'next', 'prev', 'volume', 'mute', 'search',
      'queue', 'control', 'themes', 'settings', 'projection', 'close', 'welcome', 'black']) {
      const variants = themeIds.map((t) => iconsLib.icon(name, t));
      assert.strictEqual(new Set(variants).size, 8,
        'ícone ' + name + ' tem variante distinta em cada tema');
      assert.ok(variants.every((v) => v.startsWith('<svg')), 'ícone ' + name + ' é SVG inline');
    }
    assert.strictEqual(iconsLib.iconFamily('moderna-clara'), 'moderna');
    assert.strictEqual(iconsLib.iconFamily('minimalista-escura'), 'minimalista');
    assert.strictEqual(iconsLib.iconFamily('imagem-moderna-escura'), 'imagem-moderna');
    assert.strictEqual(iconsLib.iconFamily('imagem-minimalista-clara'), 'imagem-minimalista');
    assert.strictEqual(iconsLib.iconTone('moderna-clara'), 'clara');
    assert.strictEqual(iconsLib.iconTone('moderna-escura'), 'escura');
    assert.ok(iconsLib.icon('play', 'imagem-moderna-escura').includes('ic-badge'),
      'imagem-moderna: ícone dentro do círculo colorido');
    assert.ok(iconsLib.icon('play', 'imagem-minimalista-clara').includes('ic-frame'),
      'imagem-minimalista: ícone dentro do quadrado reto');
    assert.ok(iconsLib.icon('play', 'minimalista').includes('fill="none"'),
      'minimalista: só contorno');
    assert.ok(iconsLib.icon('play', 'moderna-escura').includes('fill="currentColor"'),
      'moderna: forma cheia');
    // applyIcons preenche [data-icon] e marca a família no body.
    const slots = [{ dataset: { icon: 'play' }, innerHTML: '' },
      { dataset: { icon: 'search' }, innerHTML: '' }];
    const fakeDoc = { body: { dataset: {} }, querySelectorAll: () => slots };
    assert.strictEqual(iconsLib.applyIcons(fakeDoc, 'imagem-minimalista-escura'),
      'imagem-minimalista');
    assert.strictEqual(fakeDoc.body.dataset.iconFamily, 'imagem-minimalista');
    assert.ok(slots[0].innerHTML.includes('ic-play'), 'applyIcons desenha o ícone no slot');
    const iconsServed = await (await fetch(base + '/lib/icons.js')).text();
    assert.ok(iconsServed.includes('AdoradorIcons'), 'ícones servidos para o celular');
    assert.ok(themesCss.includes('.ic-fam-moderna') && themesCss.includes('.ic-fam-minimalista')
      && themesCss.includes('.ic-fam-imagem-moderna') && themesCss.includes('.ic-fam-imagem-minimalista'),
      'cor dos ícones por família no CSS compartilhado');
    assert.ok(operatorHtml.includes('lib/icons.js') && remoteHtml.includes('/lib/icons.js'),
      'operador e celular carregam o sistema de ícones');
    assert.ok(operatorJs.includes('applyIcons') && remote.includes('applyIcons'),
      'trocar de tema redesenha os ícones no PC e no celular');
    for (const icon of ['play', 'prev', 'next', 'volume', 'search', 'queue',
      'control', 'themes', 'settings', 'projection', 'welcome', 'black']) {
      assert.ok(operatorHtml.includes(`data-icon="${icon}"`) || operatorJs.includes(`'${icon}'`),
        'ícone principal no PC: ' + icon);
      assert.ok(remoteHtml.includes(`data-icon="${icon}"`) || remote.includes(`'${icon}'`),
        'ícone principal no celular: ' + icon);
    }
  }
  // 3. Celular: barra de controles fixa sempre visível.
  {
    const fixed = remoteHtml.slice(remoteHtml.indexOf('id="fixedControls"'),
      remoteHtml.indexOf('id="bottomNav"'));
    for (const piece of ['data-cmd="prev"', 'data-cmd="toggle"', 'id="fixedToggle"',
      'data-cmd="next"', 'data-cmd="mute"', 'id="muteBtn"', 'id="volume"', 'id="volumeVal"']) {
      assert.ok(fixed.includes(piece), 'barra fixa do celular: ' + piece);
    }
    assert.ok(remoteHtml.includes('#fixedControls{position:fixed'),
      'barra de controles é fixa');
    assert.ok(/padding:16px 16px 2\d\dpx/.test(remoteHtml),
      'padding-bottom reserva espaço: a barra não cobre o conteúdo');
    assert.ok(remote.includes("querySelector('#fixedToggle')"),
      'botão fixo mostra Tocar/Pausar conforme o estado');
  }
  // 4. Celular: busca com resultados logo abaixo do campo.
  {
    assert.ok(remoteHtml.includes('id="searchResults"') && remoteHtml.includes('id="searchClear"'),
      'painel de resultados + limpar na busca do celular');
    assert.ok(remoteHtml.indexOf('id="search"') < remoteHtml.indexOf('id="searchResults"')
      && remoteHtml.indexOf('id="searchResults"') < remoteHtml.indexOf('id="nowCard"'),
      'resultados ficam logo abaixo do campo, antes do resto da tela');
    assert.ok(remote.includes("querySelector('#searchResults')")
      && remote.includes('addItems(found, true, resultsBox)'),
      'resultados renderizam no painel imediato, sem rolar');
    assert.ok(remote.includes("e.key === 'Escape'") && remote.includes('clearSearch'),
      'limpar/Esc fecha os resultados');
    assert.ok(remote.includes('clearSearch();\n      return;') || remote.includes('clearSearch()'),
      'tocar num resultado fecha a busca');
  }
  // 5. Modo Culto x Pessoal persistido e sincronizado.
  {
    assert.strictEqual(preflightLib.normalizeUseMode('pessoal'), 'pessoal');
    assert.strictEqual(preflightLib.normalizeUseMode('lixo'), 'culto',
      'padrão seguro: culto');
    assert.deepStrictEqual(preflightLib.normalizeUseSettings({}),
      { useMode: 'culto', showWelcomeOnStart: true });
    assert.strictEqual(preflightLib.shouldShowWelcome({ showWelcomeOnStart: false }), false);
    assert.ok(mainJs.includes("type === 'use-mode'") && mainJs.includes("type === 'welcome-pref'"),
      'comandos de modo de uso/boas-vindas no processo principal');
    assert.ok(mainJs.includes('useMode: preflightLib.normalizeUseMode'),
      'estado do celular traz o modo de uso (sincronizado)');
    assert.ok(operatorHtml.includes('name="useMode"') && operatorHtml.includes('value="pessoal"'),
      'Modo Culto/Pessoal nas Configurações do PC');
    assert.ok(remoteHtml.includes('id="useModeRemote"') && remote.includes("'use-mode'"),
      'Modo Culto/Pessoal também no celular');
  }
  // 6+7. Boas-vindas ao abrir (QR, atualização) + teste pré-culto.
  {
    for (const id of ['welcomeOverlay', 'welcomeQr', 'welcomeRemoteUrl', 'welcomeUpdate',
      'welcomeShowToggle', 'welcomeStartBtn', 'welcomeCloseBtn', 'runPreflightBtn',
      'testProjectionBtn', 'testSoundBtn', 'testScreenYes', 'testScreenNo',
      'soundYes', 'soundNo', 'preflightList']) {
      assert.ok(operatorHtml.includes(`id="${id}"`), 'boas-vindas/pré-culto: ' + id);
    }
    assert.ok(operatorJs.includes('shouldShowWelcome(library.settings)) openWelcome()'),
      'boas-vindas abre ao iniciar quando configurado');
    assert.ok(mainJs.includes("type === 'preflight-test-screen'") && mainJs.includes("mode: 'test'"),
      'tela de teste projetada pelo processo principal');
    const projHtml2 = readSrc('src/projection.html');
    assert.ok(projHtml2.includes('id="testScreen"') && projHtml2.includes('TESTE DE PROJEÇÃO'),
      'tela de teste identificável na projeção (sem YouTube)');
    assert.ok(projJs.includes("p.mode === 'test'"), 'projeção desenha a tela de teste');
    assert.ok(mainJs.includes('onRemoteAccess') && mainJs.includes('lastPhoneAccess'),
      'último acesso do celular registrado no processo principal');
    assert.ok(mainJs.includes('preflight:run') && mainJs.includes('generate_204'),
      'teste de internet/YouTube leve com prazo');
    // Acesso local (127.0.0.1, os fetches deste smoke) NÃO conta como
    // celular conectado.
    assert.strictEqual(remoteAccesses.length, 0,
      'acesso do próprio PC não conta como celular');
    // Lógica pura do checklist: passa/falha/pendente/aviso por item.
    const now = Date.now();
    const okResults = preflightLib.evaluatePreflight({
      displays: { count: 2, projectionOpen: true },
      testScreen: { shown: true, confirmed: true },
      sound: { played: true, confirmed: true },
      phone: { lastSeenAt: now - 1000, now },
      internet: { checked: true, ok: true },
      update: { state: 'none', current: '0.11.0' },
    });
    assert.ok(okResults.every((r) => r.status === 'pass'),
      'checklist todo ok quando está tudo certo: ' +
      okResults.map((r) => r.id + '=' + r.status).join(','));
    assert.strictEqual(preflightLib.preflightSummary(okResults).ready, true);
    const badResults = preflightLib.evaluatePreflight({
      displays: { count: 1, projectionOpen: false },
      testScreen: { shown: true, confirmed: false },
      sound: { played: true, confirmed: false },
      phone: { lastSeenAt: 0, now },
      internet: { checked: true, ok: false },
      update: { state: 'available', version: '0.12.0', current: '0.11.0' },
    });
    const byId = Object.fromEntries(badResults.map((r) => [r.id, r]));
    assert.strictEqual(byId.monitor.status, 'fail');
    assert.ok(byId.monitor.hint.includes('Win+P'), 'orientação PT-BR do monitor');
    assert.strictEqual(byId['test-screen'].status, 'fail');
    assert.strictEqual(byId.sound.status, 'fail');
    assert.strictEqual(byId.phone.status, 'pending');
    assert.ok(byId.phone.hint.includes('QR Code'), 'orientação do celular');
    assert.strictEqual(byId.internet.status, 'fail');
    assert.strictEqual(byId.update.status, 'warn',
      'atualização disponível é aviso, não falha');
    assert.strictEqual(preflightLib.preflightSummary(badResults).ready, false);
    assert.ok(preflightLib.preflightSummary(badResults).text.includes('nada aqui trava'),
      'falha no teste não trava o uso');
    const pending = preflightLib.evaluatePreflight({});
    assert.ok(pending.every((r) => r.status === 'pending'),
      'sem rodar nada, tudo pendente (não finge que passou)');
    assert.strictEqual(preflightLib.phoneConnected(now - 30000, now), false,
      'celular que sumiu há 30s não conta como conectado');
    assert.strictEqual(preflightLib.phoneConnected(now - 3000, now), true);
  }

  // ---- v0.12.0 ----
  // 1. MP3/áudio: extensões na pasta e no seletor, tela de apresentação.
  {
    assert.ok(folderLib.AUDIO_EXTS.includes('.mp3') && folderLib.AUDIO_EXTS.includes('.opus'),
      'pasta reconhece MP3 e Opus como áudio');
    assert.ok(mainJs.includes("'mp3'") && mainJs.includes("'opus'"),
      'seletor de arquivos aceita MP3/Opus');
    const projHtml = readSrc('src/projection.html');
    assert.ok(projHtml.includes('id="localAudio"') && projHtml.includes('Tocando agora')
      && projHtml.includes('id="eq"'), 'MP3 projeta tela de apresentação do Adorador');
    assert.ok(projJs.includes("p.item.kind === 'audio'"), 'projeção trata item de áudio');
  }
  // 2. Fade in/out: rampa suave, comandos e botões PC + celular.
  {
    assert.strictEqual(fadeLib.fadeVolume(0, 80, 0), 0, 'fade in começa do zero');
    assert.strictEqual(fadeLib.fadeVolume(0, 80, 1), 80, 'fade in chega no alvo');
    assert.strictEqual(fadeLib.fadeVolume(80, 0, 1), 0, 'fade out zera');
    const mid = fadeLib.fadeVolume(0, 100, 0.5);
    assert.ok(mid > 30 && mid < 70, 'meio da rampa é meio do caminho');
    assert.ok(fadeLib.fadeVolume(0, 100, 0.25) < fadeLib.fadeVolume(0, 100, 0.75),
      'rampa é crescente');
    assert.ok(mainJs.includes("'fade-in-toggle'") && mainJs.includes("'fade-out'")
      && mainJs.includes('fadeOutAndPause') && mainJs.includes('effectiveVolume'),
      'comandos de fade no processo principal');
    assert.ok(operatorHtml.includes('id="fadeInBtn"') && operatorHtml.includes('id="fadeOutBtn"'),
      'botões de entrada/saída suave no PC');
    assert.ok(remoteHtml.includes('id="fadeInBtn"') && remoteHtml.includes('id="fadeOutBtn"'),
      'botões de entrada/saída suave no celular');
    assert.ok(projJs.includes('effectiveVolume'), 'projeção obedece o volume da rampa');
  }
  // 3. Atualizador em Documentos\Adorador, abre a pasta se falhar,
  // apaga instalador já instalado (não o de versão futura).
  {
    const path = require('path');
    assert.strictEqual(updater.installerDir('C:\\Users\\x\\Documents', path.win32.join),
      'C:\\Users\\x\\Documents\\Adorador', 'instalador baixa em Documentos\\Adorador');
    assert.ok(mainJs.includes("app.getPath('documents')") && mainJs.includes('cleanupInstallers'),
      'main baixa em Documentos e limpa instaladores antigos ao abrir');
    assert.strictEqual(updater.shouldCleanInstaller('Adorador.Setup.0.11.0.exe', '0.12.0'), true,
      'instalador já instalado é apagado');
    assert.strictEqual(updater.shouldCleanInstaller('Adorador.Setup.0.12.0.exe', '0.12.0'), true,
      'instalador da versão atual é apagado');
    assert.strictEqual(updater.shouldCleanInstaller('Adorador.Setup.0.13.0.exe', '0.12.0'), false,
      'instalador de versão futura NÃO é apagado');
    assert.strictEqual(updater.shouldCleanInstaller('outro.exe', '0.12.0'), false,
      'exe sem versão no nome fica');
    const { EventEmitter } = require('events');
    let folderOpened = '';
    const result = await updater.launchInstaller({
      file: 'C:\\Users\\x\\Documents\\Adorador\\Adorador.Setup.0.12.0.exe',
      spawnFn: () => {
        const c = new EventEmitter(); c.unref = () => {};
        setImmediate(() => c.emit('error', Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })));
        return c;
      },
      openPathFn: async () => 'Failed to open path',
      openFolderFn: async (f) => { folderOpened = f; },
      quitFn: () => { throw new Error('não pode fechar'); },
      timeoutMs: 50,
    });
    assert.strictEqual(result.ok, false);
    assert.ok(folderOpened.endsWith('Adorador.Setup.0.12.0.exe'),
      'falhou abrir o instalador: abre a pasta dele');
    assert.ok(result.message.includes('Documentos'), 'mensagem aponta a pasta fácil');
  }
  // 4. ESC fecha a projeção (operador, projeção e processo principal).
  {
    assert.deepStrictEqual(
      shortcutsLib.shortcutForEvent({ key: 'Escape', target: { tagName: 'BODY' } }),
      { type: 'projection-close' }, 'ESC no operador fecha a projeção');
    assert.strictEqual(
      shortcutsLib.shortcutForEvent({ key: 'Escape', target: { tagName: 'INPUT' } }), null,
      'ESC digitando não fecha nada');
    assert.ok(shortcutsLib.HELP.includes('ESC'), 'ajuda documenta o ESC');
    assert.ok(mainJs.includes('before-input-event') && mainJs.includes("'Escape'"),
      'ESC com foco na projeção também fecha');
    assert.ok(projJs.includes("'Escape'"), 'página de projeção escuta ESC');
  }
  // 5. Celular: abrir/fechar projeção na barra fixa de controles.
  {
    const fixed = remoteHtml.slice(remoteHtml.indexOf('id="fixedControls"'),
      remoteHtml.indexOf('id="bottomNav"'));
    assert.ok(fixed.includes('id="fixedProjectionBtn"'),
      'botão de projeção dentro da barra fixa do celular');
    assert.ok(remote.includes("querySelector('#fixedProjectionBtn')"),
      'botão fixo de projeção ligado no remote.js');
  }
  // 6. Busca do celular prioriza a pasta/aba atual.
  {
    const entries = [
      { item: { title: 'Graça' }, tabId: 'dom', groupId: null, origin: 'Domingo' },
      { item: { title: 'Graça excelsa' }, tabId: 'sab', groupId: 'provai', origin: 'Sábado › Provai' },
      { item: { title: 'Graça maior' }, tabId: 'sab', groupId: null, origin: 'Sábado' },
      { item: { title: 'Outra' }, tabId: 'sab', groupId: 'provai', origin: 'Sábado › Provai' },
    ];
    const found = searchLib.rankEntries(entries, 'graça', { tabId: 'sab', groupId: 'provai' });
    assert.deepStrictEqual(found.map((e) => e.item.title),
      ['Graça excelsa', 'Graça maior', 'Graça'],
      'pasta atual primeiro, aba atual depois, outras por último (sem sumir)');
    const numeric = searchLib.rankEntries([
      { item: { title: '001 - Santo' }, tabId: 'dom', groupId: null, origin: 'Domingo' },
      { item: { title: '100 - Louvor' }, tabId: 'sab', groupId: null, origin: 'Sábado' },
    ], '1', { tabId: 'sab', groupId: null });
    assert.strictEqual(numeric[0].item.title, '100 - Louvor',
      'número: pasta atual também vem primeiro');
    assert.ok(remote.includes('AdoradorSearch.rankEntries'),
      'busca do celular usa a priorização da pasta atual');
    const searchServed = await (await fetch(base + '/lib/search.js')).text();
    assert.ok(searchServed.includes('rankEntries'), 'lib de busca servida para o celular');
  }

  const themesServed = await (await fetch(base + '/themes.css')).text();
  assert.ok(themesServed.includes('minimalista'), 'temas servidos para o celular');
  server.close();
  console.log('smoke ok — url LAN seria', url);
})().catch((e) => { console.error(e); process.exit(1); });

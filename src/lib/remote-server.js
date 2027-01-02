'use strict';
/**
 * Servidor local (rede da igreja) do controle pelo celular.
 * Sem dependências: http nativo. A página móvel fica em src/remote.html.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Prioridade do IP que vai no QR Code: rede local da igreja primeiro.
// IP 100.64.0.0/10 é do Tailscale (CGNAT) — o celular na LAN, sem
// Tailscale, não alcança esse endereço e a página fica preta/carregando.
function addressScore(ip) {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  const m = ip.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return 2;
  const c = ip.match(/^100\.(\d+)\./);
  if (c && Number(c[1]) >= 64 && Number(c[1]) <= 127) return 9; // Tailscale: último recurso
  if (ip.startsWith('169.254.')) return 8; // link-local, sem rede de verdade
  return 5;
}

function pickAddress(addresses) {
  const list = (addresses || []).filter(Boolean);
  if (!list.length) return '127.0.0.1';
  return list.slice().sort((a, b) => addressScore(a) - addressScore(b))[0];
}

function lanAddress() {
  const found = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) found.push(n.address);
    }
  }
  return pickAddress(found);
}

const MEDIA_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.oga': 'audio/ogg', '.opus': 'audio/ogg',
};

/**
 * @param {object} hooks
 * @param {() => object} hooks.getState  estado atual (aba, itens, tocando)
 * @param {(cmd: object) => void} hooks.onCommand  comando vindo do celular
 * @param {string} [hooks.mediaDir]  pasta das mídias das telas de espera
 *   (imagem/vídeo escolhidos pelo usuário), servida em /media/<arquivo>
 * @param {string} [hooks.filesDir]  pasta dos arquivos locais do PC
 *   (música/filme adicionados a uma aba), servida em /arquivos/<arquivo>
 * @param {() => string[]} [hooks.folderRoots]  pastas escolhidas como
 *   fonte; arquivos delas são servidos em /pasta/<caminho codificado>,
 *   mas SÓ se estiverem dentro de uma dessas pastas (nada de ler o PC
 *   inteiro pela rede).
 * @param {() => Promise<Buffer|null>} [hooks.serviceScreen]  foto atual
 *   da janela do serviço de streaming (espelho no celular).
 * @param {(info: {at:number, ip:string, kind:string}) => void} [hooks.onRemoteAccess]
 *   avisado quando um aparelho da rede (não o próprio PC) acessa o
 *   controle — é o "celular conectado" do teste pré-culto.
 */
function startRemoteServer(hooks, port = 4780) {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    // Celular conectado (teste pré-culto): acesso vindo da rede local
    // à página do controle, ao estado ou a um comando. O próprio PC
    // (127.0.0.1, ex.: a janela de projeção) não conta como celular.
    const remoteIp = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    const isLoopback = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '';
    if (!isLoopback && hooks.onRemoteAccess &&
        ['/', '/index.html', '/api/state', '/api/command'].includes(url.pathname)) {
      try {
        hooks.onRemoteAccess({ at: Date.now(), ip: remoteIp, kind: url.pathname });
      } catch { /* registro é só diagnóstico; nunca derruba o controle */ }
    }
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    // A projeção também é servida por http://127.0.0.1: o YouTube recusa
    // embed a partir de file:// (origem nula) e o vídeo fica preto.
    const files = {
      '/': ['remote.html', 'text/html; charset=utf-8'],
      '/index.html': ['remote.html', 'text/html; charset=utf-8'],
      '/remote.js': ['remote.js', 'text/javascript; charset=utf-8'],
      '/lib/sort.js': ['lib/sort.js', 'text/javascript; charset=utf-8'],
      '/lib/search.js': ['lib/search.js', 'text/javascript; charset=utf-8'],
      '/lib/themes.js': ['lib/themes.js', 'text/javascript; charset=utf-8'],
      '/lib/icons.js': ['lib/icons.js', 'text/javascript; charset=utf-8'],
      '/themes.css': ['themes.css', 'text/css; charset=utf-8'],
      '/projection': ['projection.html', 'text/html; charset=utf-8'],
      '/projection.js': ['projection.js', 'text/javascript; charset=utf-8'],
    };
    // Mídia das telas de espera e arquivos locais do PC, copiados para a
    // pasta do programa. Só nome de arquivo simples, sem sair da pasta.
    // Com suporte a Range: filme grande não carrega inteiro na memória e
    // dá para avançar/voltar na projeção.
    const serveFile = (file) => {
      const type = MEDIA_TYPES[path.extname(file).toLowerCase()];
      if (!type) return send(404, 'text/plain', 'não encontrado');
      let stat;
      try { stat = fs.statSync(file); } catch { return send(404, 'text/plain', 'não encontrado'); }
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (range && (range[1] || range[2])) {
        let start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
        let end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) {
          res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
          return res.end();
        }
        res.writeHead(206, {
          'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${stat.size}`,
          'content-length': end - start + 1,
        });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, {
        'content-type': type, 'cache-control': 'no-store',
        'accept-ranges': 'bytes', 'content-length': stat.size,
      });
      return fs.createReadStream(file).pipe(res);
    };
    const serveLocal = (dir, prefix) => {
      const name = decodeURIComponent(url.pathname.slice(prefix.length));
      if (name !== path.basename(name)) return send(404, 'text/plain', 'não encontrado');
      return serveFile(path.join(dir, name));
    };
    if (url.pathname.startsWith('/media/') && hooks.mediaDir) return serveLocal(hooks.mediaDir, '/media/');
    if (url.pathname.startsWith('/arquivos/') && hooks.filesDir) return serveLocal(hooks.filesDir, '/arquivos/');
    // Arquivo de uma pasta-fonte: o caminho vai codificado na URL, mas só
    // é servido se estiver dentro de uma pasta que o usuário escolheu.
    if (url.pathname.startsWith('/pasta/') && hooks.folderRoots) {
      let file = '';
      try { file = Buffer.from(url.pathname.slice('/pasta/'.length), 'base64url').toString('utf8'); } catch { /* inválido */ }
      const roots = hooks.folderRoots() || [];
      const inside = roots.some((root) => {
        const rel = path.relative(path.resolve(root), path.resolve(file));
        return rel && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
      });
      if (!file || !inside) return send(404, 'text/plain', 'não encontrado');
      return serveFile(file);
    }
    // Espelho da tela do serviço de streaming para o celular escolher o
    // filme tocando na foto (as setas só rolavam a página do Prime).
    if (url.pathname === '/api/service-screen' && hooks.serviceScreen) {
      return hooks.serviceScreen().then((buf) => {
        if (!buf) return send(404, 'text/plain', 'sem serviço aberto');
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'no-store' });
        res.end(buf);
      }).catch(() => send(500, 'text/plain', 'erro ao capturar a tela'));
    }
    if (files[url.pathname]) {
      try { return send(200, files[url.pathname][1], read(files[url.pathname][0])); }
      catch (e) { return send(500, 'text/plain; charset=utf-8', 'erro ao ler arquivo: ' + e.message); }
    }
    if (url.pathname === '/api/state') return send(200, 'application/json', JSON.stringify(hooks.getState()));
    if (url.pathname === '/api/command' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
      req.on('end', () => {
        try { hooks.onCommand(JSON.parse(body || '{}')); send(200, 'application/json', '{"ok":true}'); }
        catch { send(400, 'application/json', '{"ok":false}'); }
      });
      return;
    }
    send(404, 'text/plain', 'não encontrado');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      const ip = lanAddress();
      resolve({ server, port, ip, url: `http://${ip}:${port}/` });
    });
  });
}

module.exports = { startRemoteServer, lanAddress, pickAddress };

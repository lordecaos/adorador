'use strict';
/**
 * Servidor local (rede da igreja) do controle pelo celular.
 * Sem dependências: http nativo. A página móvel fica em src/remote.html.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

function lanAddress() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return '127.0.0.1';
}

/**
 * @param {object} hooks
 * @param {() => object} hooks.getState  estado atual (aba, itens, tocando)
 * @param {(cmd: object) => void} hooks.onCommand  comando vindo do celular
 */
function startRemoteServer(hooks, port = 4780) {
  const page = () => fs.readFileSync(path.join(__dirname, '..', 'remote.html'), 'utf8');
  const script = () => fs.readFileSync(path.join(__dirname, '..', 'remote.js'), 'utf8');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (url.pathname === '/' || url.pathname === '/index.html') return send(200, 'text/html; charset=utf-8', page());
    if (url.pathname === '/remote.js') return send(200, 'text/javascript; charset=utf-8', script());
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

module.exports = { startRemoteServer, lanAddress };

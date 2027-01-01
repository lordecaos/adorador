'use strict';
/**
 * Streaming "plano B" (v0.9.0): abrir o serviço (Prime Video, HBO Max…)
 * no navegador de verdade do PC — Chrome, Edge ou Brave, que têm o
 * Widevine licenciado — em vez do player embutido do programa, que os
 * serviços recusam. NÃO contorna DRM nenhum: quem toca o vídeo é o
 * navegador do usuário, com a conta dele.
 *
 * Lógica pura (detectar/argumentos/escolha) para testar fora do
 * Electron; quem abre o processo é o processo principal.
 */

// Caminhos padrão de instalação no Windows. A ordem é a preferência do
// modo automático: Chrome, depois Edge (vem no Windows), depois Brave.
function candidatePaths(env) {
  const e = env || {};
  const pf = e.ProgramFiles || 'C:\\Program Files';
  const pf86 = e['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = e.LOCALAPPDATA || '';
  const join = (...parts) => parts.filter(Boolean).join('\\');
  return [
    {
      id: 'chrome', name: 'Google Chrome',
      paths: [
        join(pf, 'Google\\Chrome\\Application\\chrome.exe'),
        join(pf86, 'Google\\Chrome\\Application\\chrome.exe'),
        local && join(local, 'Google\\Chrome\\Application\\chrome.exe'),
      ].filter(Boolean),
    },
    {
      id: 'edge', name: 'Microsoft Edge',
      paths: [
        join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'),
        join(pf, 'Microsoft\\Edge\\Application\\msedge.exe'),
      ],
    },
    {
      id: 'brave', name: 'Brave',
      paths: [
        join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
        join(pf86, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
        local && join(local, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      ].filter(Boolean),
    },
  ];
}

// exists(caminho) -> bool. Devolve só os navegadores encontrados,
// na ordem de preferência, com o primeiro caminho que existe.
function detectBrowsers(env, exists) {
  const found = [];
  for (const browser of candidatePaths(env)) {
    const exe = browser.paths.find((p) => {
      try { return !!exists(p); } catch { return false; }
    });
    if (exe) found.push({ id: browser.id, name: browser.name, exe });
  }
  return found;
}

// Escolha do usuário: 'auto' (primeiro detectado), 'chrome'/'edge'/
// 'brave' ou 'system' (navegador padrão do Windows, via shell).
// Se o escolhido não estiver instalado, cai para o primeiro detectado;
// sem nenhum detectado, devolve null e quem chama usa o padrão do sistema.
function chooseBrowser(choice, detected) {
  const list = detected || [];
  if (choice === 'system') return null;
  const wanted = list.find((b) => b.id === choice);
  if (wanted) return wanted;
  return list[0] || null;
}

// Argumentos para abrir em tela cheia no monitor da projeção.
// Chrome/Edge/Brave são todos Chromium: --kiosk esconde a barra do
// navegador e ocupa a tela; --window-position/--window-size miram o
// monitor certo. Sem as medidas do monitor, --start-fullscreen.
// HONESTIDADE: se o navegador já estiver aberto, ele pode só abrir uma
// aba na janela existente e ignorar o kiosk — aí a tela cheia é pelo
// botão do próprio serviço/navegador (F11).
function browserArgs(url, displayBounds) {
  const args = ['--no-first-run', '--disable-session-crashed-bubble'];
  if (displayBounds && displayBounds.width > 0 && displayBounds.height > 0) {
    args.push('--kiosk');
    args.push(`--window-position=${Math.round(displayBounds.x || 0)},${Math.round(displayBounds.y || 0)}`);
    args.push(`--window-size=${Math.round(displayBounds.width)},${Math.round(displayBounds.height)}`);
  } else {
    args.push('--start-fullscreen');
  }
  args.push(url);
  return args;
}

module.exports = { candidatePaths, detectBrowsers, chooseBrowser, browserArgs };

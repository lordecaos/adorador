'use strict';
/**
 * Atualização automática do Adorador.
 *
 * Por que não electron-updater? Ele precisa do arquivo latest.yml anexado
 * à release, e o workflow do GitHub Actions deste projeto publica só o
 * instalador .exe (dist/*.exe) — e a integração não edita o workflow.
 * Então o programa lê a release mais recente pela API pública do GitHub,
 * compara a versão, baixa o instalador .exe da release e roda o
 * instalador por cima (abas/dados ficam na pasta do usuário e não se
 * perdem). Sem assinatura digital paga, o Windows pode pedir
 * "Mais informações → Executar assim mesmo" também na atualização.
 */
const REPO = 'lordecaos/adorador';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

/** "v0.8.0" / "0.8" -> [0,8,0]; inválido -> null. */
function parseVersion(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
}

/** >0 se a>b, <0 se a<b, 0 se iguais (versão inválida conta como menor). */
function compareVersions(a, b) {
  const pa = parseVersion(a) || [0, 0, 0];
  const pb = parseVersion(b) || [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * Da resposta da API de releases, tira versão e instalador .exe.
 * Prefere o asset com "Setup" no nome (instalador NSIS do electron-builder).
 */
function parseRelease(json) {
  if (!json || json.draft || json.prerelease) return null;
  const version = String(json.tag_name || '').replace(/^v/i, '');
  if (!parseVersion(version)) return null;
  const assets = Array.isArray(json.assets) ? json.assets : [];
  const exes = assets.filter((a) => /\.exe$/i.test(a.name || '') && a.browser_download_url);
  const asset = exes.find((a) => /setup/i.test(a.name)) || exes[0] || null;
  if (!asset) return null;
  return {
    version,
    name: json.name || `v${version}`,
    notes: String(json.body || ''),
    url: json.html_url || `https://github.com/${REPO}/releases`,
    assetName: asset.name,
    assetUrl: asset.browser_download_url,
    assetSize: Number(asset.size) || 0,
  };
}

/** Há versão mais nova que a atual? Devolve a release ou null. */
function newerRelease(currentVersion, json) {
  const rel = parseRelease(json);
  if (!rel) return null;
  return compareVersions(rel.version, currentVersion) > 0 ? rel : null;
}

/**
 * Mensagem amigável quando nem spawn nem shell.openPath abrem o
 * instalador. Nunca devolve o erro cru (o "spawn EACCES" da v0.10.0
 * assustava e não dizia o que fazer): explica e dá o caminho manual.
 */
function friendlyInstallError(file) {
  return 'O Windows não deixou o Adorador abrir o instalador sozinho. ' +
    'Nada se perdeu: abra o instalador manualmente neste caminho: ' + file +
    ' — se o Windows pedir, toque em "Mais informações" e depois em ' +
    '"Executar assim mesmo". Suas abas ficam salvas.';
}

/**
 * Abre o instalador baixado e só fecha o programa se ele realmente
 * abriu. Dependências injetáveis para testar fora do Electron:
 *  - spawnFn(file) -> child (EventEmitter com 'error'/'spawn', unref())
 *  - openPathFn(file) -> Promise<string> ('' = sucesso, como o
 *    shell.openPath do Electron; texto = motivo da falha)
 *  - quitFn() fecha o programa (só chamado em sucesso)
 *  - timeoutMs: se o spawn não der erro nem confirmar nesse tempo,
 *    considera que abriu (processo destacado sem erro = rodando).
 * Devolve { ok, via: 'spawn'|'openPath'|null, file, message }.
 */
async function launchInstaller({ file, spawnFn, openPathFn, quitFn, timeoutMs = 2500 }) {
  const tryOpenPath = async () => {
    try {
      const result = await openPathFn(file);
      return result === '' || result == null; // openPath: '' é sucesso
    } catch {
      return false;
    }
  };

  let openedVia = null;
  try {
    const child = spawnFn(file);
    openedVia = await new Promise((resolve) => {
      let settled = false;
      const done = (value) => { if (!settled) { settled = true; resolve(value); } };
      const timer = setTimeout(() => done('spawn'), timeoutMs);
      if (timer.unref) timer.unref();
      child.once('error', () => { clearTimeout(timer); done(null); });
      child.once('spawn', () => { clearTimeout(timer); done('spawn'); });
      if (child.unref) child.unref();
    });
  } catch {
    openedVia = null; // spawn lançou na hora: cai para o plano B
  }

  if (!openedVia && await tryOpenPath()) openedVia = 'openPath';

  if (!openedVia) {
    return { ok: false, via: null, file, message: friendlyInstallError(file) };
  }
  if (quitFn) quitFn();
  return {
    ok: true, via: openedVia, file,
    message: 'Instalador aberto. O Adorador vai fechar para a atualização ' +
      'entrar; suas abas ficam salvas. Se o Windows pedir, toque em ' +
      '"Mais informações" e depois em "Executar assim mesmo".',
  };
}

module.exports = {
  REPO, LATEST_URL, parseVersion, compareVersions, parseRelease, newerRelease,
  friendlyInstallError, launchInstaller,
};

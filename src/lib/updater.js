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

module.exports = { REPO, LATEST_URL, parseVersion, compareVersions, parseRelease, newerRelease };

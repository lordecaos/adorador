'use strict';
/**
 * Importação de playlists públicas do YouTube sem chave de API.
 * Lê a página da playlist (ytInitialData) e segue os tokens de
 * continuação do Innertube até o fim — playlists de ~600 hinos
 * não param nos primeiros 100.
 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function playlistIdFromUrl(input) {
  const s = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{10,}$/.test(s) && !s.includes('.')) return s;
  try {
    const u = new URL(s);
    const list = u.searchParams.get('list');
    if (list) return list;
  } catch { /* não é URL */ }
  const m = s.match(/[?&]list=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}

function videoIdFromUrl(input) {
  const s = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) return u.pathname.slice(1, 12) || null;
    const v = u.searchParams.get('v');
    if (v) return v;
    const m = u.pathname.match(/\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
  } catch { /* não é URL */ }
  return null;
}

function thumb(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

function textOf(node) {
  if (!node) return '';
  if (typeof node.simpleText === 'string') return node.simpleText;
  if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || '').join('');
  return '';
}

/** Extrai vídeos e token de continuação de qualquer árvore ytInitialData/resposta. */
function collect(node, videos, seen) {
  let continuation = null;
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (n.playlistVideoRenderer && n.playlistVideoRenderer.videoId) {
      const r = n.playlistVideoRenderer;
      if (!seen.has(r.videoId)) {
        seen.add(r.videoId);
        videos.push({
          videoId: r.videoId,
          title: textOf(r.title) || r.videoId,
          duration: textOf(r.lengthText) || '',
          thumbnail: thumb(r.videoId),
        });
      }
    }
    if (n.lockupViewModel && n.lockupViewModel.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
      // Formato novo das páginas de playlist (2025+).
      const r = n.lockupViewModel;
      const videoId = r.contentId;
      if (videoId && !seen.has(videoId)) {
        seen.add(videoId);
        const meta = r.metadata && r.metadata.lockupMetadataViewModel;
        let duration = '';
        try {
          const badges = r.contentImage.thumbnailViewModel.overlays[0]
            .thumbnailBottomOverlayViewModel.badges;
          duration = badges[0].thumbnailBadgeViewModel.text || '';
        } catch { /* sem duração */ }
        videos.push({
          videoId,
          title: (meta && meta.title && meta.title.content) || videoId,
          duration,
          thumbnail: thumb(videoId),
        });
      }
    }
    if (n.continuationItemRenderer) {
      const ep = n.continuationItemRenderer.continuationEndpoint;
      const token = ep && ep.continuationCommand && ep.continuationCommand.token;
      if (token && !continuation) continuation = token;
    }
    if (n.continuationItemViewModel) {
      const cmd = n.continuationItemViewModel.continuationCommand;
      const token = cmd && cmd.innertubeCommand && cmd.innertubeCommand.continuationCommand
        && cmd.innertubeCommand.continuationCommand.token;
      if (token && !continuation) continuation = token;
    }
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(node);
  return continuation;
}

function extractInitialData(html) {
  const marker = 'var ytInitialData = ';
  const i = html.indexOf(marker);
  if (i < 0) throw new Error('Não achei os dados da playlist na página do YouTube.');
  const start = i + marker.length;
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return JSON.parse(html.slice(start, j + 1)); }
  }
  throw new Error('Dados da playlist vieram incompletos.');
}

/** Título da playlist (para sugerir o nome do álbum ao importar). */
function extractPlaylistTitle(data, html) {
  const walk = (n) => {
    if (!n || typeof n !== 'object') return '';
    for (const key of ['playlistHeaderRenderer', 'playlistMetadataRenderer']) {
      const t = n[key] && textOf(n[key].title);
      if (t) return t;
    }
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) { for (const x of v) { const t = walk(x); if (t) return t; } }
      else if (v && typeof v === 'object') { const t = walk(v); if (t) return t; }
    }
    return '';
  };
  const fromData = data ? walk(data) : '';
  if (fromData) return fromData;
  const m = String(html || '').match(/<meta property="og:title" content="([^"]+)"/);
  if (m) {
    return m[1]
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s*-\s*YouTube\s*$/, '').trim();
  }
  return '';
}

async function fetchPlaylist(input, onProgress) {
  const id = playlistIdFromUrl(input);
  if (!id) throw new Error('Link de playlist não reconhecido. Cole o link completo da playlist do YouTube.');
  const pageUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(id)}&hl=pt-BR`;
  const res = await fetch(pageUrl, { headers: { 'user-agent': UA, 'accept-language': 'pt-BR,pt;q=0.9' } });
  if (!res.ok) throw new Error(`YouTube respondeu ${res.status} ao abrir a playlist.`);
  const html = await res.text();
  const apiKey = (html.match(/"INNERTUBE_API_KEY":"([^"]+)"/) || [])[1];
  const clientVersion = (html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/) || [])[1] || '2.20241201.00.00';
  const videos = [], seen = new Set();
  const initialData = extractInitialData(html);
  const title = extractPlaylistTitle(initialData, html);
  let continuation = collect(initialData, videos, seen);
  if (onProgress) onProgress(videos.length);
  let guard = 0;
  while (continuation && apiKey && guard++ < 100) {
    let r = null;
    for (let attempt = 0; attempt < 3 && !r; attempt++) {
      try {
        r = await fetch(`https://www.youtube.com/youtubei/v1/browse?key=${apiKey}&prettyPrint=false`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'user-agent': UA },
          body: JSON.stringify({
            context: { client: { clientName: 'WEB', clientVersion, hl: 'pt-BR', gl: 'BR' } },
            continuation,
          }),
        });
      } catch { r = null; } // rede instável: tenta de novo
    }
    if (!r || !r.ok) break; // devolve o que já veio, sem fingir que veio tudo
    const data = await r.json();
    const before = videos.length;
    continuation = collect(data, videos, seen);
    if (onProgress) onProgress(videos.length);
    if (videos.length === before) break;
  }
  if (!videos.length) {
    throw new Error('Nenhum vídeo encontrado. Confira se a playlist é pública e o link está certo.');
  }
  return { playlistId: id, title, videos, complete: !continuation };
}

async function fetchVideoTitle(videoId) {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}&format=json`, { headers: { 'user-agent': UA } });
    if (r.ok) { const j = await r.json(); if (j.title) return j.title; }
  } catch { /* usa o id como título */ }
  return videoId;
}

module.exports = { playlistIdFromUrl, videoIdFromUrl, thumb, fetchPlaylist, fetchVideoTitle, collect, extractInitialData, extractPlaylistTitle };

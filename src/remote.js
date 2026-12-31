'use strict';
const send = (cmd) => fetch('/api/command', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmd),
}).then(refresh).catch(() => {});

document.querySelectorAll('[data-cmd]').forEach((b) => { b.onclick = () => send({ type: b.dataset.cmd }); });
document.querySelectorAll('[data-seek]').forEach((b) => {
  b.onclick = () => send({ type: 'seek', seconds: Number(b.dataset.seek) });
});

async function refresh() {
  try {
    const s = await (await fetch('/api/state')).json();
    const p = s.playback || {};
    document.querySelector('#now').textContent =
      p.mode === 'item' && p.item ? '▶ ' + p.item.title :
      p.mode === 'black' ? '⬛ Tela preta' : 'Tela de boas-vindas';
    document.querySelector('#tabName').textContent = s.tab ? 'Aba: ' + s.tab.name : '';
    const box = document.querySelector('#items');
    box.innerHTML = '';
    const q = document.querySelector('#search').value.trim().toLowerCase();
    let entries = (s.tab ? s.tab.items : []).map((item, index) => ({ item, index }));
    if (/^\d+$/.test(q)) {
      const wanted = String(parseInt(q, 10));
      entries = entries
        .map((e) => { const m = String(e.item.title).match(/\d+/); return { ...e, num: m ? parseInt(m[0], 10) : null }; })
        .filter((e) => e.num !== null && String(e.num).startsWith(wanted))
        .sort((a, b) => (b.num === Number(wanted)) - (a.num === Number(wanted)) || a.num - b.num);
    } else if (q) {
      entries = entries.filter((e) => e.item.title.toLowerCase().includes(q));
    }
    entries.slice(0, 200).forEach(({ item, index }) => {
      const b = document.createElement('button');
      b.className = 'item' + (p.index === index && p.mode === 'item' ? ' onair' : '');
      b.textContent = (item.type === 'text' ? '📖 ' : '🎵 ') + item.title;
      b.onclick = () => send({ type: 'project', tabId: s.tab.id, index });
      box.appendChild(b);
    });
  } catch {
    document.querySelector('#now').textContent = 'Sem conexão com o PC. Confira o Wi-Fi.';
  }
}
document.querySelector('#search').addEventListener('input', refresh);
refresh();
setInterval(refresh, 3000);

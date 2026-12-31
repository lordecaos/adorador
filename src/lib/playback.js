'use strict';
/**
 * Estado de reprodução + fila — lógica pura, sem Electron, para testar
 * fora do programa (test/smoke.js simula o culto do Lucas).
 *
 * Bugs da v0.5.0 que isto corrige:
 *  - o fim do vídeo nem sempre avançava a fila (a projeção só escutava
 *    um dos eventos do YouTube; ver projection.js);
 *  - "pular pro próximo" apagava a fila inteira e enfileirar um segundo
 *    álbum "dava erro": eventos de "terminou" repetidos ou atrasados
 *    (do vídeo anterior) chegavam depois do pulo e consumiam a fila em
 *    cascata, um item atrás do outro, até esvaziar.
 * Correção: cada item projetado ganha um número de sequência (playSeq).
 * O aviso de "terminou" só vale para a sequência atual e uma única vez;
 * aviso atrasado/duplicado é ignorado. Pular consome exatamente um item.
 */

function createState() {
  return {
    mode: 'welcome', item: null, next: null, tabId: null, groupId: null,
    index: -1, playing: false, volume: 100, muted: false, queue: [],
    bible: null, screen: null, service: null, playSeq: 0, endedSeq: -1,
    position: 0, duration: 0, startAt: 0, // barra de progresso / retomar
  };
}

// Lista atual: itens soltos da aba ou itens de um álbum dela.
// listFor(tabId, groupId) é fornecido pelo processo principal.
function refreshNext(state, listFor) {
  const list = listFor(state.tabId, state.groupId);
  const queued = state.queue && state.queue[0];
  state.next = queued ? queued.item : ((list && list[state.index + 1]) || null);
  return state.next;
}

function project(state, ref, listFor) {
  if (!ref) return false;
  const list = listFor(ref.tabId, ref.groupId || null);
  const item = (list && list[ref.index]) || ref.item;
  if (!item) return false;
  state.mode = 'item';
  state.bible = null;
  state.screen = null;
  state.service = null;
  state.tabId = ref.tabId;
  state.groupId = ref.groupId || null;
  state.index = ref.index;
  state.item = item;
  state.playing = true;
  state.position = 0;
  state.duration = 0;
  state.startAt = 0; // quem chama preenche se o álbum retoma de onde parou
  state.playSeq += 1; // novo item no ar: avisos de fim antigos não valem
  refreshNext(state, listFor);
  return true;
}

// Entrada da fila guarda cópia do item: editar a biblioteca no meio do
// culto não quebra o que já está enfileirado.
function queueEntry(ref, listFor) {
  const list = listFor(ref.tabId, ref.groupId || null);
  if (!list || !list[ref.index]) return null;
  return { tabId: ref.tabId, groupId: ref.groupId || null, index: ref.index, item: list[ref.index] };
}

// Enfileirar SOMA à fila (segundo álbum entra depois do primeiro).
function enqueue(state, refs, listFor) {
  const entries = (refs || []).map((r) => queueEntry(r, listFor)).filter(Boolean);
  if (!entries.length) return 0;
  state.queue = [...(state.queue || []), ...entries];
  refreshNext(state, listFor);
  return entries.length;
}

// Próximo: a fila manda; sem fila, segue a lista atual (álbum/aba).
// Consome exatamente UM item da fila.
function next(state, listFor) {
  if (state.queue && state.queue.length) {
    const head = state.queue[0];
    state.queue = state.queue.slice(1);
    return project(state, head, listFor);
  }
  return project(state, { tabId: state.tabId, groupId: state.groupId, index: state.index + 1 }, listFor);
}

// Aviso de "o vídeo terminou" vindo da projeção. Só avança se for do
// item que está no ar agora (seq) e ainda não tiver sido tratado.
function ended(state, seq, listFor) {
  if (state.mode !== 'item') return false;
  if (typeof seq === 'number' && seq !== state.playSeq) return false; // atrasado
  if (state.endedSeq === state.playSeq) return false; // duplicado
  state.endedSeq = state.playSeq;
  if (!next(state, listFor)) state.playing = false; // acabou tudo: para no fim
  return true;
}

function removeFromQueue(state, queueIndex, listFor) {
  state.queue = (state.queue || []).filter((_, i) => i !== queueIndex);
  refreshNext(state, listFor);
}

// Reordenar a fila arrastando (PC) ou com setas (celular): move o item
// de `from` para `to`, sem perder nem duplicar ninguém.
function moveInQueue(state, from, to, listFor) {
  const queue = state.queue || [];
  if (from < 0 || from >= queue.length) return false;
  const target = Math.max(0, Math.min(queue.length - 1, to));
  if (target === from) return false;
  const next = queue.slice();
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  state.queue = next;
  refreshNext(state, listFor);
  return true;
}

function clearQueue(state, listFor) {
  state.queue = [];
  refreshNext(state, listFor);
}

module.exports = { createState, project, enqueue, next, ended, removeFromQueue, clearQueue, moveInQueue, refreshNext };

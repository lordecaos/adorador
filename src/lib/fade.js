'use strict';
/**
 * Entrada/saída suaves de volume (fade in/out) — lógica pura.
 * O processo principal roda o relógio; aqui só a conta de cada passo:
 * volume efetivo interpolado entre início e alvo, com curva suave
 * (ease) para não dar tranco no começo nem no fim.
 */
const FADE_MS = 4000; // "devagarzinho": 4 segundos de rampa

const clampVolume = (v) => Math.min(100, Math.max(0, Number(v) || 0));

// progress 0..1 -> volume efetivo (inteiro 0..100)
function fadeVolume(from, to, progress) {
  const p = Math.min(1, Math.max(0, Number(progress) || 0));
  const eased = p * p * (3 - 2 * p); // smoothstep
  return Math.round(clampVolume(from) + (clampVolume(to) - clampVolume(from)) * eased);
}

const isFadeDone = (startedAt, now, durationMs = FADE_MS) =>
  now - startedAt >= durationMs;

const api = { FADE_MS, clampVolume, fadeVolume, isFadeDone };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.AdoradorFade = api;

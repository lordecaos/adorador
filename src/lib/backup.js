'use strict';
/**
 * Backup automático da biblioteca (v0.9.0): ao abrir, copia o arquivo
 * de dados (abas, álbuns, ajustes) para userData/backups com data/hora
 * no nome, mantendo só as cópias mais recentes DESTE programa.
 * Nunca apaga arquivo que não seja um backup nosso (padrão
 * adorador-AAAAMMDD-HHMMSS.json) e nunca mexe no arquivo original.
 */
const fs = require('fs');
const path = require('path');

const BACKUP_PATTERN = /^adorador-\d{8}-\d{6}\.json$/;

function stamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}` +
    `-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/**
 * @param {string} dataFile arquivo da biblioteca (adorador.json)
 * @param {string} backupsDir pasta userData/backups
 * @param {object} [opts] { now: Date, keep: quantas cópias manter }
 * @returns {string|null} caminho da cópia criada, ou null se ainda não
 *   havia biblioteca para copiar (primeira abertura).
 */
function backupLibrary(dataFile, backupsDir, opts = {}) {
  const keep = Math.max(1, Number(opts.keep) || 10);
  if (!fs.existsSync(dataFile)) return null;
  fs.mkdirSync(backupsDir, { recursive: true });
  const dest = path.join(backupsDir, `adorador-${stamp(opts.now || new Date())}.json`);
  // Abrir duas vezes no mesmo segundo não sobrescreve a cópia anterior
  // com uma igual: se já existe, mantém a que está lá.
  if (!fs.existsSync(dest)) fs.copyFileSync(dataFile, dest);
  const ours = fs.readdirSync(backupsDir)
    .filter((name) => BACKUP_PATTERN.test(name))
    .sort(); // nome datado: ordem alfabética = ordem cronológica
  for (const name of ours.slice(0, Math.max(0, ours.length - keep))) {
    try { fs.unlinkSync(path.join(backupsDir, name)); } catch { /* já saiu */ }
  }
  return dest;
}

module.exports = { backupLibrary, BACKUP_PATTERN };

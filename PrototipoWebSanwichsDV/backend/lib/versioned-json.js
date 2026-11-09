import { readFileSync, statSync } from 'node:fs';

// Reutiliza el JSON leído mientras el archivo siga igual y lo carga otra vez cuando cambia.
const files = new Map();
export function readVersionedJSON(file) {
  const stat = statSync(file, { bigint: true });
  const version = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
  const previous = files.get(file);
  if (previous?.version === version) return previous.value;
  const value = JSON.parse(readFileSync(file, 'utf8'));
  files.set(file, { version, value });
  return value;
}

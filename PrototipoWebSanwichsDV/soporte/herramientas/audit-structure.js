// Revisa los archivos y sus referencias para detectar problemas en la organización del proyecto.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'cheerio';
import { frontendFiles } from '../../backend/frontend.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const failures = [], counts = { javascript: 0, imports: 0, frontendResources: 0, documentLinks: 0, jsonExamples: 0 };
const relative = file => path.relative(root, file).replaceAll('\\', '/');
const exists = async file => { try { return (await fs.stat(file)).isFile(); } catch { return false; } };
async function walk(directory) {
  const result = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) result.push(...await walk(file));
    else if (item.isFile()) result.push(file);
  }
  return result;
}
const runtime = [...await walk(path.join(root, 'backend')), ...await walk(path.join(root, 'scripts')), ...await walk(path.join(root, 'frontend'))];
const support = await walk(path.join(root, 'soporte'));
for (const file of [...runtime, ...support].filter(file => file.endsWith('.js'))) {
  counts.javascript++;
  const text = await fs.readFile(file, 'utf8');
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(['"])(\.[^'"\n]+)\1/g)) {
    const target = path.resolve(path.dirname(file), match[2]); counts.imports++;
    if (!await exists(target)) failures.push(`${relative(file)}: import no encontrado ${match[2]}`);
    if (runtime.includes(file) && relative(target).startsWith('soporte/')) failures.push(`${relative(file)}: dependencia de soporte en ejecución`);
    if (relative(file).startsWith('frontend/') && !relative(target).startsWith('frontend/')) failures.push(`${relative(file)}: dependencia privada en el navegador`);
  }
}
async function resource(url, from) {
  if (!url || /^(?:[a-z]+:|#|\/\/)/i.test(url)) return;
  const pathname = decodeURIComponent(new URL(url, 'http://localhost/').pathname);
  let file;
  if (pathname.startsWith('/imagenes/')) file = path.join(root, 'frontend', pathname);
  else {
    const known = frontendFiles[pathname.slice(1)] || Object.values(frontendFiles).find(file => '/' + file === pathname);
    if (known) file = path.join(root, 'frontend', known);
  }
  counts.frontendResources++;
  if (!file || !await exists(file)) failures.push(`${relative(from)}: recurso no encontrado ${url}`);
}
for (const file of runtime.filter(file => file.endsWith('.html'))) {
  const html = load(await fs.readFile(file, 'utf8'));
  for (const node of html('[src],link[href],a[href]').toArray()) {
    const attribute = html(node).attr('src') !== undefined ? 'src' : 'href';
    await resource(html(node).attr(attribute), file);
  }
}
for (const file of [...support.filter(file => file.endsWith('.md')), path.join(root, 'README.md')]) {
  const content = await fs.readFile(file, 'utf8');
  for (const match of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    if (/^(?:[a-z]+:|#|\/)/i.test(match[1])) continue;
    const target = decodeURIComponent(match[1].split('#')[0]).replace(/^<|>$/g, ''); if (!target) continue;
    counts.documentLinks++;
    if (!await exists(path.resolve(path.dirname(file), target))) failures.push(`${relative(file)}: enlace no encontrado ${target}`);
  }
  for (const match of content.matchAll(/```json\s*\n([\s\S]*?)```/g)) {
    try { JSON.parse(match[1]); counts.jsonExamples++; } catch { failures.push(`${relative(file)}: ejemplo JSON inválido`); }
  }
}
for (const [url, file] of Object.entries(frontendFiles)) if (!await exists(path.join(root, 'frontend', file))) failures.push(`Falta frontend ${url}: ${file}`);
for (const name of await fs.readdir(root)) if (/\.(html|css|js)$/.test(name)) failures.push(`Archivo de interfaz fuera de frontend: ${name}`);
if (failures.length) { console.error(JSON.stringify({ ok: false, ...counts, failures }, null, 2)); process.exitCode = 1; }
else console.log(JSON.stringify({ ok: true, ...counts, runtimeDependsOnSupport: false }));

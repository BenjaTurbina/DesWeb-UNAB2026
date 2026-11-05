import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { root } from '../config.js';
import { systems } from './registry.js';

export async function startCluster(options = {}) {
  const env = { ...process.env, ...options.env }, base = Number(env.SYSTEM_PORT_BASE || 3100), port = Number(env.PORT || 3000);
  const instanceId = randomUUID(), children = new Map(), states = new Map(), streams = [];
  const manifestPath = options.manifestPath || path.join(root, '.local', `systems-runtime-${port}.json`);
  await fs.mkdir(path.join(root, '.local'), { recursive: true });
  const secretFile = path.join(root, '.local', 'systems-secrets.json');
  try { await fs.access(secretFile); }
  catch { await fs.writeFile(secretFile, JSON.stringify(Object.fromEntries(['entry', ...Object.keys(systems)].map(name => [name, randomBytes(32).toString('hex')]))), { mode: 0o600, flag: 'wx' }); }
  for (const candidate of [port, ...Array.from({ length: 7 }, (_, index) => base + index + 1)]) await new Promise((resolve, reject) => {
    const probe = net.createServer(); probe.once('error', reject); probe.listen(candidate, '127.0.0.1', () => probe.close(resolve));
  });
  let stopping = false;
  async function writeManifest() { await fs.writeFile(manifestPath, JSON.stringify({ instanceId, supervisorPid: process.pid, publicUrl: env.APP_ORIGIN || `http://127.0.0.1:${port}`, database: env.MONGODB_DATABASE || 'sandwichdv', systems: [...states.values()] }, null, 2)); }
  async function launch(name) {
    const child = fork(options.processFile || path.join(root, 'backend', 'systems', 'process.js'), [name], { cwd: root, env, windowsHide: true, stdio: ['ignore','pipe','pipe','ipc'] });
    children.set(name, child);
    for (const [label, source] of [['stdout', child.stdout],['stderr', child.stderr]]) { const stream = createWriteStream(path.join(root, '.local', `system-${port}-${name}.${label}.log`), { flags: 'a' }); streams.push(stream); source.pipe(stream); }
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`El sistema ${name} no inició dentro del plazo. Revisa su log local.`)), 20000);
      child.on('message', message => {
        if (message.type === 'ready') { clearTimeout(timeout); states.set(name, message); resolve(); }
        if (message.type === 'failed') { clearTimeout(timeout); reject(new Error(`No se pudo iniciar ${name}: ${message.code}.`)); }
      });
      child.once('exit', () => { clearTimeout(timeout); reject(new Error(`El sistema ${name} se detuvo durante el inicio.`)); });
    });
    child.once('exit', () => { if (!stopping) { states.set(name, { ...states.get(name), state: 'stopped' }); writeManifest().catch(() => {}); } });
  }
  async function stop() {
    if (stopping) return; stopping = true;
    for (const name of ['entry', ...Object.keys(systems), 'storage']) {
      const child = children.get(name); if (!child || child.exitCode !== null || child.signalCode) continue;
      await new Promise(resolve => {
        const timeout = setTimeout(() => { child.kill(); resolve(); }, 5000);
        child.once('exit', () => { clearTimeout(timeout); resolve(); });
        if (child.connected) child.send('shutdown'); else { clearTimeout(timeout); child.kill(); resolve(); }
      });
    }
    for (const stream of streams) stream.end();
    await fs.unlink(manifestPath).catch(() => {});
  }
  try { for (const name of ['storage', ...Object.keys(systems), 'entry']) await launch(name); await writeManifest(); }
  catch (error) { await stop(); throw error; }
  async function stopSystem(name) {
    if (!Object.hasOwn(systems, name)) throw new Error('Solo se reinician sistemas de negocio propios.');
    const child = children.get(name);
    if (child?.exitCode === null && child.connected) await new Promise(resolve => { child.once('exit', resolve); child.send('shutdown'); });
  }
  return { stop, stopSystem, states, manifestPath, instanceId, async restart(name) {
    await stopSystem(name);
    await launch(name); await writeManifest();
  } };
}

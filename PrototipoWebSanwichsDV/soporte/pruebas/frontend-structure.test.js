// Comprueba que las páginas y sus recursos funcionen con la organización actual de carpetas.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { root } from '../../backend/config.js';
import { frontendFiles, installFrontend } from '../../backend/frontend.js';

test('La interfaz separada mantiene URL, assets, imágenes y retornos con query', async () => {
  const app = express(); installFrontend(app);
  for (const [url, file] of Object.entries(frontendFiles)) {
    const response = await request(app).get('/' + url).expect(200);
    assert.match(response.headers['content-type'], file.endsWith('.html') ? /text\/html/ : file.endsWith('.js') ? /javascript/ : /text\/css/);
    if (file.endsWith('.html')) await request(app).get('/' + file + '?account=cards&card=added').expect(302).expect('Location', '/' + url + '?account=cards&card=added');
    else await request(app).get('/' + file).expect(200);
  }
  await request(app).get('/imagenes/Temples%20Empresa/logo.jpg').expect(200).expect('Content-Type', /image\/jpeg/);
  for (const url of ['/soporte/documentacion/contratos/README.md', '/backend/config.js', '/.env', '/package.json', '/frontend/compartido/api.js', '/imagenes/../.env', '/imagenes/']) await request(app).get(url).expect(404);
});

test('El servidor y la interfaz arrancan en una copia sin soporte ni archivos de la raíz anterior', async () => {
  const directory = await fs.mkdtemp(path.join(root, '.local', 'runtime-structure-test-'));
  // La copia temporal contiene exclusivamente lo necesario para ejecutar el sistema.
  assert.equal(path.dirname(directory), path.join(root, '.local'));
  try {
    for (const name of ['backend', 'frontend', 'scripts']) await fs.cp(path.join(root, name), path.join(directory, name), { recursive: true });
    await fs.copyFile(path.join(root, 'package.json'), path.join(directory, 'package.json'));
    const code = `
      import {createApp} from ${JSON.stringify(pathToFileURL(path.join(directory, 'backend/app.js')).href)};
      const app=createApp({db:{collection(){throw Error('Esta prueba no consulta MongoDB');}},client:{},rateLimits:false});
      const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
      try {
        const origin='http://127.0.0.1:'+server.address().port;
        for(const url of ['/Pedir.html','/checkout.html','/admin.html','/caja.html','/compartido/api.js','/imagenes/Temples%20Empresa/logo.jpg']) {
          const response=await fetch(origin+url);if(response.status!==200)throw Error(url+': '+response.status);await response.arrayBuffer();
        }
      } finally {await new Promise(resolve=>server.close(resolve));}
      console.log('runtime-without-support-ok');
    `;
    const result = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { cwd: directory, timeout: 30000, windowsHide: true });
    assert.match(result.stdout, /runtime-without-support-ok/);
    await assert.rejects(fs.access(path.join(directory, 'soporte')));
  } finally {
    const target = path.resolve(directory), parent = path.resolve(root, '.local');
    assert.equal(path.dirname(target), parent);
    assert.match(path.basename(target), /^runtime-structure-test-/);
    await fs.rm(target, { recursive: true, force: true });
  }
});

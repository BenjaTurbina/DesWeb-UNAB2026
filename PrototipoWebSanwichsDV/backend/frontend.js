import express from 'express';
import path from 'node:path';
import { root } from './config.js';

// Indica qué archivos de la interfaz se pueden solicitar desde el navegador.
export const frontendFiles = Object.freeze({
  'Pedir.html': 'publico/Pedir.html',
  'nosotros.html': 'publico/nosotros.html',
  'sucursales.html': 'publico/sucursales.html',
  'styles.css': 'publico/styles.css',
  'nosotros.css': 'publico/nosotros.css',
  'acciones_pedir.js': 'publico/acciones_pedir.js',
  'catalogo_loading.js': 'publico/catalogo_loading.js',
  'checkout.html': 'cliente/checkout.html',
  'checkout.css': 'cliente/checkout.css',
  'checkout.js': 'cliente/checkout.js',
  'checkout_integracion.js': 'cliente/checkout_integracion.js',
  'carrito_checkout.js': 'cliente/carrito_checkout.js',
  'admin.html': 'administracion/admin.html',
  'admin.js': 'administracion/admin.js',
  'caja.html': 'caja/caja.html',
  'caja.css': 'caja/caja.css',
  'caja.js': 'caja/caja.js',
  'admin.css': 'compartido/admin.css',
  'api.js': 'compartido/api.js',
  'auth_pedir.js': 'compartido/auth_pedir.js',
  'ubicacion.js': 'compartido/ubicacion.js',
  'cuenta.js': 'compartido/cuenta.js',
  'cuenta_confirmacion.js': 'compartido/cuenta_confirmacion.js',
  'boleta.js': 'compartido/boleta.js',
  'integracion_backend.js': 'compartido/integracion_backend.js'
});

export function installFrontend(app) {
  const directory = path.join(root, 'frontend');
  app.get('/', (_req, res) => res.redirect('/Pedir.html'));
  for (const [url, file] of Object.entries(frontendFiles)) {
    app.get('/' + url, (_req, res) => res.sendFile(file, { root: directory }));
    if (file.endsWith('.html')) {
      // Redirige a la dirección principal de la página y mantiene los parámetros de la URL.
      app.get('/' + file, (req, res) => res.redirect(302, '/' + url + req.url.slice(req.path.length)));
    } else {
      app.get('/' + file, (_req, res) => res.sendFile(file, { root: directory }));
    }
  }
  app.use('/imagenes', express.static(path.join(directory, 'imagenes'), { dotfiles: 'deny', index: false }));
}

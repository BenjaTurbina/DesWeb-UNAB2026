import fs from 'node:fs/promises';
import path from 'node:path';
import { root } from '../backend/config.js';
import { createTransport } from '../backend/systems/transport.js';

const args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
if (!['--product-id','--branch-id','--available'].every(flag => args.includes(flag))) throw new Error('Uso: npm run stock:set -- --product-id ID --branch-id ID --available UNIDADES');
const keys = JSON.parse(await fs.readFile(path.join(root, '.local/systems-secrets.json'), 'utf8'));
const transport = createTransport({ actor: 'entry', keys, urls: { inventory: `http://127.0.0.1:${Number(process.env.SYSTEM_PORT_BASE || 3100) + 2}` } });
const level = await transport.rpc('inventory', '/internal/stock-config', { productId: value('--product-id'), branchId: value('--branch-id'), quantity: Number(value('--available')) });
console.log(JSON.stringify({ productId: level.productId.toHexString(), branchId: level.branchId.toHexString(), available: level.quantity, reserved: level.reserved }));

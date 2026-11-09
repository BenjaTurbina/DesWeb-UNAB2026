import { createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BSON } from 'mongodb';
import { root,config } from '../config.js';
import { ensure } from '../lib/errors.js';

export class DataProtector {
  #keys;
  constructor(keys,database) {
    ensure(keys?.keys?.[keys.current] && Object.values(keys.keys).every(value=>typeof value==='string' && /^[a-f\d]{64}$/i.test(value)) && /^[a-f\d]{64}$/i.test(keys.lookupKey || ''),503,'DATA_KEY_UNAVAILABLE','No se puede abrir la protección de datos.');
    this.#keys=keys;this.database=database;
  }
  // Carga la clave privada del almacenamiento o la crea al preparar la instalación local.
  static async local(database) {
    ensure(!process.env.SANDWICH_SYSTEM_NAME || process.env.SANDWICH_SYSTEM_NAME==='storage',403,'DATA_KEY_ACCESS_DENIED','El cifrado de persistencia pertenece al proceso de almacenamiento.');
    ensure(!config.production || process.env.DATA_ENCRYPTION_KEY_FILE,503,'DATA_KEY_CONFIGURATION_REQUIRED','Configura la referencia privada de cifrado antes de iniciar producción.');
    const file=process.env.DATA_ENCRYPTION_KEY_FILE || path.join(root,'.local','data-encryption.json');await fs.mkdir(path.dirname(file),{recursive:true});
    try {await fs.access(file);} catch {
      ensure(!process.env.DATA_ENCRYPTION_KEY_FILE,503,'DATA_KEY_UNAVAILABLE','No se encuentra la referencia privada de cifrado configurada.');
      const current=randomUUID(),data={version:1,current,keys:{[current]:randomBytes(32).toString('hex')},lookupKey:randomBytes(32).toString('hex')};
      try {await fs.writeFile(file,JSON.stringify(data),{mode:0o600,flag:'wx'});} catch(error) {if(error.code!=='EEXIST') throw error;}
    }
    return new DataProtector(JSON.parse(await fs.readFile(file,'utf8')),database);
  }
  isEncrypted(value) {return Boolean(value && typeof value==='object' && value._protected===1);}
  aad(collection,recordId,field) {return Buffer.from(`${this.database}\0${collection}\0${recordId}\0${field}`);}
  encrypt(value,collection,recordId,field) {
    if(value===undefined || value===null || this.isEncrypted(value)) return value;
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(this.#keys.keys[this.#keys.current],'hex'),iv);
    cipher.setAAD(this.aad(collection,recordId,field));
    const data=Buffer.concat([cipher.update(BSON.serialize({value})),cipher.final()]);
    return {_protected:1,kid:this.#keys.current,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:data.toString('base64')};
  }
  decrypt(value,collection,recordId,field) {
    if(!this.isEncrypted(value)) return value;
    try {
      const key=this.#keys.keys[value.kid];if(!key) throw new Error('Key unavailable');
      const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),Buffer.from(value.iv,'base64'));
      decipher.setAAD(this.aad(collection,recordId,field));decipher.setAuthTag(Buffer.from(value.tag,'base64'));
      return BSON.deserialize(Buffer.concat([decipher.update(Buffer.from(value.data,'base64')),decipher.final()])).value;
    } catch {ensure(false,503,'PROTECTED_DATA_INVALID','No se pudo comprobar la integridad del dato protegido.');}
  }
  // Genera una referencia de búsqueda para encontrar correos o RUN sin dejarlos en texto plano.
  lookup(value,collection,field) {
    const normalized=field==='run'?String(value).replace(/[.\s-]/g,'').toUpperCase():String(value).trim().toLowerCase();
    return createHmac('sha256',Buffer.from(this.#keys.lookupKey,'hex')).update(this.aad(collection,'lookup',field)).update(normalized).digest('hex');
  }
}

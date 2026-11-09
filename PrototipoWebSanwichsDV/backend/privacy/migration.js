import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { root } from '../config.js';
import { sensitiveFields } from './policy.js';
import { privacyCodec,getPath } from './database.js';

// La copia previa también está cifrada. Ningún respaldo de datos personales se escribe en texto plano.
export async function migratePersonalData(raw,client,protector) {
  const changed={};
  for(const [collection,fields] of Object.entries(sensitiveFields)) {
    const codec=privacyCodec(collection,protector),cursor=raw.collection(collection).find({});let batch=[];
    async function migrateBatch() {
      if(!batch.length) return;
      const backupId=randomUUID(),directory=path.join(root,'.local','privacy-migrations');await fs.mkdir(directory,{recursive:true});
      const backup={backupId,database:raw.databaseName,collection,count:batch.length,createdAt:new Date(),encrypted:protector.encrypt({documents:batch},'migration',backupId,'backup')};
      await fs.writeFile(path.join(directory,backupId+'.json'),JSON.stringify(backup),{mode:0o600,flag:'wx'});
      const session=client.startSession();
      try {await session.withTransaction(async()=>{
        for(const original of batch) {
          const current=await raw.collection(collection).findOne({_id:original._id},{session});
          if(current) await raw.collection(collection).replaceOne({_id:current._id},codec.encode(current),{session});
        }
      });} finally {await session.endSession();}
      changed[collection]=(changed[collection] || 0)+batch.length;batch=[];
    }
    for await(const record of cursor) {
      if(fields.some(field=>{const value=getPath(record,field);return value!=null && !protector.isEncrypted(value);})) batch.push(record);
      if(batch.length>=100) await migrateBatch();
    }
    await migrateBatch();
  }
  return changed;
}

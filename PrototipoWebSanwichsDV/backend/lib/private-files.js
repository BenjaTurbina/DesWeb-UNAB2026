// Coordina la escritura de archivos privados cuando varios procesos pueden utilizarlos.
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Escribe primero un archivo temporal y reemplaza el anterior cuando termina el guardado.
export async function atomicPrivateJSON(file,value) {
  const temporary=`${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary,JSON.stringify(value),{mode:0o600,flag:'wx'});
  try {
    for(let attempt=0;;attempt++) {
      try {await fs.rename(temporary,file);return;}
      catch(error) {
        if(!['EPERM','EACCES','EBUSY'].includes(error.code) || attempt>=12) throw error;
        await new Promise(resolve=>setTimeout(resolve,30*(attempt+1)));
      }
    }
  } finally {await fs.unlink(temporary).catch(error=>{if(error.code!=='ENOENT') throw error;});}
}
// Espera el turno de escritura y libera el archivo al terminar la tarea.
export async function withPrivateLock(file,work) {
  const lockFile=file+'.lock';let lock;
  for(let attempt=0;!lock;attempt++) {
    try {lock=await fs.open(lockFile,'wx',0o600);await lock.writeFile(JSON.stringify({pid:process.pid}));}
    catch(error) {
      if(error.code!=='EEXIST' || attempt>=400) throw error;
      try {
        const owner=JSON.parse(await fs.readFile(lockFile,'utf8'));
        if(Number.isInteger(owner.pid)) try {process.kill(owner.pid,0);} catch(error) {if(error.code==='ESRCH') await fs.unlink(lockFile);}
      } catch {}
      await new Promise(resolve=>setTimeout(resolve,25));
    }
  }
  try {return await work();}
  finally {await lock.close();await fs.unlink(lockFile);}
}

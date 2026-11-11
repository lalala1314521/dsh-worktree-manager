/** Bounded, content-free audit records shared by cooperating Windows processes. */
import {mkdir,open,stat,readdir,rename,unlink,realpath} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {withMutex} from './locks.js';

const fields=['operationId','phase','operation','id','sessionId','callerIdentified','worktreePath','commonDirectory','head','outcome','errorType','errorCode','gitAttempted','gitSucceeded','gitExitCode','durationMs'];
export class AuditLog {
  constructor(file,{maxBytes=1024*1024,maxArchives=5}={}){this.file=file;this.maxBytes=Math.max(256,maxBytes);this.maxArchives=Math.max(1,maxArchives);}
  async append(record){
    await mkdir(path.dirname(this.file),{recursive:true});
    const physical=path.join(await realpath(path.dirname(this.file)),path.basename(this.file));
    return withMutex('audit:'+physical,async()=>{
      const safe={version:1,at:new Date().toISOString()};for(const key of fields)if(record[key]!==undefined)safe[key]=record[key];
      const line=Buffer.from(JSON.stringify(safe)+'\n');if(line.length>16384)throw new Error('audit record exceeds bounded metadata size');
      const info=await stat(this.file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
      if(info?.size){
        const old=await open(this.file,'r');try{const tail=Buffer.alloc(1);await old.read(tail,0,1,info.size-1);if(tail[0]!==10)throw new Error('audit tail is incomplete; preserve and repair before writing');}finally{await old.close();}
        if(info.size+line.length>this.maxBytes)await rename(this.file,this.file+'.'+Date.now()+'-'+randomUUID()+'.jsonl');
      }
      const handle=await open(this.file,'a');try{await handle.writeFile(line);await handle.sync();}finally{await handle.close();}
      // Retire only old audit archives after the new record is durable.
      const prefix=path.basename(this.file)+'.';
      const archives=(await readdir(path.dirname(this.file))).filter(name=>name.startsWith(prefix)&&/^\d+-[a-f0-9-]+\.jsonl$/.test(name.slice(prefix.length))).sort().reverse();
      let rotationWarning=null;
      for(const name of archives.slice(this.maxArchives))try{await unlink(path.join(path.dirname(this.file),name));}catch(error){rotationWarning=error.code??error.name;}
      return {ok:true,rotationWarning};
    });
  }
}

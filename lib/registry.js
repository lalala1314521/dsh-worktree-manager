/** Versioned Registry transactions serialized across processes by a kernel mutex. */
import { mkdir, readFile, open, unlink, realpath, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { withMutex } from './locks.js';

function lookup(entries,id){
  if(entries.has(id))return entries.get(id);
  const matches=[...entries.values()].filter(entry=>entry.idMigration?.canonicalId===id||entry.legacyIds?.includes(id));
  if(matches.length>1)throw new Error('ambiguous historical Worktree id; use an identity-derived id');
  return matches[0];
}

export class Registry {
  constructor(file) {this.file=file;this.entries=new Map();this.queue=Promise.resolve();this.loaded=false;this.revision=0;}
  load() {
    if(this.loaded)return Promise.resolve(this);
    if(!this.loading)this.loading=this.refresh().catch(error=>{this.loading=null;throw error;});
    return this.loading;
  }
  async readDisk() {
    let parsed;
    try{parsed=JSON.parse(await readFile(this.file,'utf8'));}
    catch(error){
      if(error.code==='ENOENT'&&(!this.loaded||this.absent)){
        const parent=await stat(path.dirname(this.file)).catch(cause=>{if(cause.code==='ENOENT')return null;throw cause;});
        if(!parent||parent.isDirectory())return {revision:0,entries:new Map(),missing:true};
      }
      throw new Error('Registry load failed; existing data preserved: '+error.message,{cause:error});
    }
    if(!Array.isArray(parsed?.entries)||(parsed.version!=null&&parsed.version!==1)||(parsed.revision!=null&&(!Number.isSafeInteger(parsed.revision)||parsed.revision<0)))throw new Error('invalid Registry structure/version; automatic reset refused');
    if((parsed.revision??0)<this.revision)throw new Error('Registry revision moved backwards; overwrite refused');
    const entries=new Map();
    for(const entry of parsed.entries){
      if(typeof entry?.id!=='string'||typeof entry.worktreePath!=='string'||entries.has(entry.id))throw new Error('invalid/duplicate Registry entry; overwrite refused');
      entries.set(entry.id,entry);
    }
    return {revision:parsed.revision??0,entries};
  }
  async refresh(){
    const run=async()=>{const state=await this.readDisk();this.entries=state.entries;this.revision=state.revision;this.absent=state.missing===true;this.loaded=true;return this;};
    const next=this.queue.then(run,run);this.queue=next.catch(()=>{});return next;
  }
  ready(){if(!this.loaded)throw new Error('Registry not initialized; await load()');}
  list(){this.ready();return [...this.entries.values()];}
  get(id){this.ready();return lookup(this.entries,id);}
  find(fn){return this.list().find(fn);}
  async lockIdentity(){
    await mkdir(path.dirname(this.file),{recursive:true});
    const name=path.join(await realpath(path.dirname(this.file)),path.basename(this.file));
    return process.platform==='win32'?name.toLowerCase():name;
  }
  async mutate(mutation){
    await this.load();
    const run=async()=>withMutex('registry:'+await this.lockIdentity(),async(lease)=>{
      const state=await this.readDisk(),entries=structuredClone(state.entries);
      const draft={entries,get:id=>lookup(entries,id),list:()=>[...entries.values()],find:fn=>[...entries.values()].find(fn)};
      const result=mutation(draft);if(result?.then)throw new Error('Registry mutations must be synchronous');
      for(const [id,entry]of entries)if(JSON.stringify(entry)!==JSON.stringify(state.entries.get(id)))entry.recordVersion=(state.entries.get(id)?.recordVersion??0)+1;
      const revision=state.revision+1;await mkdir(path.dirname(this.file),{recursive:true});
      const temporary=this.file+'.'+randomUUID()+'.tmp';let handle;
      try{
        handle=await open(temporary,'wx');await handle.writeFile(JSON.stringify({version:1,revision,updatedAt:new Date().toISOString(),entries:[...entries.values()]},null,2),'utf8');
        await handle.sync();await handle.close();handle=null;await lease.replaceFile(temporary,this.file);
      }catch(error){await handle?.close().catch(()=>{});await unlink(temporary).catch(()=>{});throw error;}
      this.entries=structuredClone(entries);this.revision=revision;this.absent=false;this.loaded=true;return result;
    });
    const next=this.queue.then(run,run);this.queue=next.catch(()=>{});return next;
  }
  async put(entry){return this.mutate(data=>{
    const old=data.get(entry.id);if(old&&old.worktreePath!==entry.worktreePath)throw new Error('Registry id collision: '+entry.id);
    if(old&&old.id!==entry.id)throw new Error('Worktree id is immutable; use the existing id mapping');
    const physical=value=>{const name=path.resolve(value.gitIdentity?.worktreePath??value.worktreePath);return process.platform==='win32'?name.toLowerCase():name;};
    const duplicate=data.find(value=>value.id!==entry.id&&physical(value)===physical(entry));
    if(duplicate)throw new Error('physical worktree already registered as '+duplicate.id);
    if(old&&entry.recordVersion==null)return old;
    if(old&&entry.recordVersion!=null&&old.recordVersion!==entry.recordVersion)throw new Error('Registry record version conflict');
    const next={...entry};data.entries.set(entry.id,next);return next;
  });}
  async patch(id,changes,expectedVersion){return this.mutate(data=>{
    const current=data.get(id);if(!current)throw new Error('unknown worktree: '+id);
    if(changes.id!=null&&changes.id!==current.id)throw new Error('Worktree id is immutable; use an explicit id mapping');
    if(expectedVersion!=null&&current.recordVersion!==expectedVersion)throw new Error('Registry record version conflict');
    const next={...current,...changes};data.entries.set(current.id,next);return next;
  });}
  async remove(id){return this.mutate(data=>data.entries.delete(data.get(id)?.id));}
}

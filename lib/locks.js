/** Kernel-owned Windows locks; never steal a lock based on files, PID or age. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
const queues = new Map();
const program = `$ErrorActionPreference='Stop'; $m=[Threading.Mutex]::new($false,$env:DSH_WT_MUTEX); $owned=$false; try { try {$owned=$m.WaitOne()} catch [Threading.AbandonedMutexException] {$owned=$true}; [Console]::Out.WriteLine('READY'); [Console]::Out.Flush(); while (($line=[Console]::In.ReadLine()) -ne $null) { if (-not $line.StartsWith('COMMIT:')) {throw 'invalid lock protocol'}; $spec=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring(7))) | ConvertFrom-Json); if ([IO.File]::Exists($spec.target)) {[IO.File]::Replace([string]$spec.temporary,[string]$spec.target,[System.Management.Automation.Language.NullString]::Value)} else {[IO.File]::Move($spec.temporary,$spec.target)}; [Console]::Out.WriteLine('COMMITTED'); [Console]::Out.Flush() } } finally {if($owned){$m.ReleaseMutex()}; $m.Dispose()}`;

async function acquire(key, signal) {
  signal?.throwIfAborted();
  if (process.platform !== 'win32') throw new Error('verified cross-process mutex backend is Windows-only; mutation refused');
  const name = 'Global\\DSH-Worktree-' + createHash('sha256').update(key.toLowerCase()).digest('hex');
  const child = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoLogo','-NoProfile','-NonInteractive','-Command',program], {
    windowsHide:true, stdio:['pipe','pipe','pipe'], env:{...process.env,DSH_WT_MUTEX:name},
  });
  let stderr = ''; child.stderr.on('data', b => { stderr = (stderr + b).slice(-4000); });
  child.stdin.on('error',()=>{});
  const closed = new Promise(resolve => { child.once('close',resolve); child.once('error',resolve); });
  try {
    await new Promise((resolve,reject) => {
      let output='';
      const abort=()=>{child.kill();reject(signal.reason ?? new Error('lock cancelled'));};
      const timer=setTimeout(()=>{child.kill();reject(new Error('mutex wait timed out; no lock was stolen'));},120000);
      const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);};
      child.once('error',reject);child.once('close',()=>reject(new Error('mutex helper failed: '+stderr)));
      child.stdout.on('data',b=>{output+=b;if(output.includes('READY')){cleanup();resolve();}});
      signal?.addEventListener('abort',abort,{once:true});closed.then(cleanup);if(signal?.aborted)abort();
    });
  } catch(error) {child.kill();await closed;throw error;}
  const release=async()=>{const lost=child.exitCode!==null||child.signalCode!==null;child.stdin.end();await closed;if(lost||child.exitCode!==0)throw new Error('mutex helper ownership was lost; operation requires verification: '+stderr);};
  release.replaceFile=(temporary,target)=>new Promise((resolve,reject)=>{
    let output='';
    const cleanup=()=>{clearTimeout(timer);child.stdout.removeListener('data',data);child.removeListener('close',failed);};
    const failed=()=>{cleanup();reject(new Error('Registry commit helper failed: '+stderr));};
    const data=chunk=>{output+=chunk;if(output.includes('COMMITTED')){cleanup();resolve();}};
    const timer=setTimeout(()=>{child.kill();failed();},120000);
    child.stdout.on('data',data);child.once('close',failed);
    child.stdin.write('COMMIT:'+Buffer.from(JSON.stringify({temporary,target})).toString('base64')+'\n',error=>{if(error)failed();});
  });
  return release;
}

export async function withMutex(key, operation, signal) {
  const previous=queues.get(key)??Promise.resolve();let finish;
  const gate=new Promise(resolve=>{finish=resolve;});const queued=previous.catch(()=>{}).then(()=>gate);queues.set(key,queued);
  let release;
  try {
    await new Promise((resolve,reject)=>{
      const abort=()=>reject(signal.reason??new Error('lock cancelled'));
      signal?.addEventListener('abort',abort,{once:true});
      previous.catch(()=>{}).then(resolve).finally(()=>signal?.removeEventListener('abort',abort));
      if(signal?.aborted)abort();
    });
    release=await acquire(key,signal);signal?.throwIfAborted();return await operation({replaceFile:release.replaceFile});
  } finally {try{if(release)await release();}finally{finish();if(queues.get(key)===queued)queues.delete(key);}}
}

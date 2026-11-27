const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const hash = content => createHash('sha256').update(content).digest('hex');
// File tools are exposed only for full access; command isolation is selected by Main.
function createFullAccessTools({root, signal, onWrite, sandbox}) {
  function target(value) {
    if (signal.aborted) throw Error('执行已停止。');
    if (typeof value !== 'string' || value.includes('\0')) throw Error('文件路径无效。');
    return path.resolve(root, value);
  }
  function read(file) {
    const name=target(file),stat=fs.statSync(name);
    if(!stat.isFile()||stat.size>262144)throw Error('仅支持256KB以内的UTF-8文本文件。');
    const bytes=fs.readFileSync(name),content=bytes.toString('utf8');
    if(bytes.includes(0)||!Buffer.from(content,'utf8').equals(bytes))throw Error('仅支持UTF-8文本文件。');
    return {file,content,hash:hash(bytes)};
  }
  return {
    read,
    list(directory){const name=target(directory),entries=fs.readdirSync(name,{withFileTypes:true});return {items:entries.slice(0,500).map(item=>({name:item.name,path:path.join(name,item.name),directory:item.isDirectory()})),truncated:entries.length>500};},
    mkdir(directory){fs.mkdirSync(target(directory));return {created:directory};},
    write({path:file,content,expectedHash}){
      if(typeof content!=='string'||Buffer.byteLength(content,'utf8')>262144||content.includes('\0'))throw Error('文件内容无效或超过256KB。');
      const name=target(file);
      if(expectedHash!==null&&read(file).hash!==expectedHash)throw Error('文件已变化，请重新读取后修订。');
      fs.writeFileSync(name,content,{encoding:'utf8',flag:expectedHash===null?'wx':'w'});
      onWrite(file);return read(file);
    },
    async command({command,cwd}){
      if(typeof command!=='string'||!command.trim()||command.length>16000||command.includes('\0'))throw Error('命令无效或过长。');
      const directory=fs.realpathSync(target(cwd||'.'));
      if(sandbox){const relative=path.relative(fs.realpathSync(root),directory);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('命令目录必须位于工作区内。');}
      return new Promise((resolve,reject)=>{
        const env={...process.env};let child;
        if(sandbox){fs.mkdirSync(sandbox.home,{recursive:true});fs.mkdirSync(sandbox.temporary,{recursive:true});Object.assign(env,{HOME:sandbox.home,TMPDIR:sandbox.temporary,TEMP:sandbox.temporary,TMP:sandbox.temporary,PYTHONDONTWRITEBYTECODE:'1'});const wrapped=require('./factoryNativeSandbox.cjs').nativeSandboxCommand({home:sandbox.home,temporary:sandbox.temporary,workspace:root,writable:true,executable:'/bin/sh',args:['-c',command]});child=spawn(wrapped.command,wrapped.args,{cwd:directory,env,detached:process.platform!=='win32',windowsHide:true,stdio:['ignore','pipe','pipe']});}
        else child=spawn(command,{cwd:directory,shell:true,detached:process.platform!=='win32',windowsHide:true,stdio:['ignore','pipe','pipe']});
        child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
        let output='',truncated=false,timedOut=false,force;
        const kill=signalName=>{try{if(process.platform==='win32'){const killer=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});killer.on('error',()=>child.kill());}else process.kill(-child.pid,signalName);}catch{/* already exited */}};
        const stop=()=>{kill('SIGTERM');force ||= setTimeout(()=>kill('SIGKILL'),3000);force.unref();};
        const timer=setTimeout(()=>{timedOut=true;stop();},120000);timer.unref();
        signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
        const append=chunk=>{const text=chunk.toString('utf8');if(output.length+text.length>12000)truncated=true;output=(output+text).slice(-12000);};
        child.stdout.on('data',append);child.stderr.on('data',append);
        const cleanup=()=>{clearTimeout(timer);clearTimeout(force);signal.removeEventListener('abort',stop);};
        child.once('error',error=>{cleanup();reject(error);});
        child.once('close',code=>{cleanup();resolve({command,cwd:directory,exitCode:code,status:!signal.aborted&&!timedOut&&code===0?'passed':'failed',output,truncated,error:signal.aborted?'执行已停止。':timedOut?'命令超过120秒，已停止。':undefined});});
      });
    },
  };
}
module.exports={createFullAccessTools};

// Native smoke test: node scripts/verify-factory-office.cjs /path/to/verified.docx [word|wps]
// Without an input, exercise the two platform adapters with inert local process doubles.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const processes = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

async function smoke(root,input,selected) {
  const {availableEngines,renderPdf} = require('../electron/services/factoryOffice.cjs');
  const before = await fs.readFile(input);
  const engines = (await availableEngines()).filter(engine=>!selected || engine===selected);
  assert.ok(engines.length,'本机未检测到指定的文档引擎。');
  for (const engine of engines) {
    const output = path.join(root,engine+'.pdf');
    const result = await renderPdf({engine,input,output});
    assert.equal(result.engine,engine);
    assert.ok(result.version);
    assert.equal((await fs.readFile(output)).subarray(0,5).toString(), '%PDF-');
    assert.deepEqual(await fs.readFile(input),before);
    console.log(result);
  }
}

async function offline(root) {
  const platform = Object.getOwnPropertyDescriptor(process,'platform');
  const original = {access:fs.access,home:os.homedir,temp:os.tmpdir,spawn:processes.spawn};
  const input = path.join(root,"源 文档 '$;.docx");
  const output = path.join(root,'终稿.pdf');
  const pdf = '%PDF-1.7\nOFFLINE';
  const errors = [];
  let response = 'ok', controller, calls = 0;
  await fs.mkdir(path.join(root,'Downloads'));
  await fs.writeFile(input,'original');
  try {
    os.homedir = os.tmpdir = () => root;
    fs.access = async function(file,mode) {
      if (file.startsWith('/Applications/')) return;
      return original.access(file,mode);
    };
    processes.spawn = function(command,args,{env}) {
      calls++;
      const child = Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),kill(){child.emit('close',1);}});
      async function handle() {
        assert.ok(!args.join(' ').includes(input));
        let source,target,message;
        if (command.endsWith('powershell.exe')) {
          assert.ok(args.includes('-NonInteractive') && args.includes('-Command'));
          assert.ok(args.at(-1).includes('ExportAsFixedFormat'));
          if (env.FACTORY_OFFICE_ENGINE==='detect') return 'word\r\nwps';
          source=env.FACTORY_OFFICE_DOCX;
          target=env.FACTORY_OFFICE_PDF;
          message='{"version":"16.0","pages":5}';
        } else if (command==='/usr/bin/plutil') return '12.1.30324';
        else if (command==='/usr/bin/osascript') {
          [source,target] = args.slice(-2);
          message='16.118.1\t5';
        } else {
          assert.ok(command.endsWith('/wpscli'));
          assert.equal(args[0],'word2pdf');
          source=args[1];
          target=args[3];
          message='{}';
        }
        assert.notEqual(source,input);
        assert.notEqual(target,output);
        assert.equal(await fs.readFile(source,'utf8'),'original');
        await fs.writeFile(target,response==='bad'?'bad':pdf);
        if (response==='cancel') controller.abort();
        return message;
      }
      setImmediate(()=>handle().then(message=>{
        child.stdout.end(message);
        child.emit('close',response==='denied' && command.endsWith('/wpscli')?101:0);
      }).catch(error=>{errors.push(error);child.emit('close',1);}));
      return child;
    };
    const {availableEngines, renderPdf} = require('../electron/services/factoryOffice.cjs');
    for (const value of ['win32','darwin']) {
      Object.defineProperty(process,'platform',{...platform,value});
      assert.deepEqual(await availableEngines(),['word','wps']);
      for (const engine of ['word','wps']) {
        const render = () => renderPdf({engine,input,output,signal:controller.signal});
        controller = new AbortController();
        response='ok';
        const info=await render();
        assert.equal(info.engine,engine);
        assert.ok(info.version);
        assert.equal(await fs.readFile(output,'utf8'),pdf);
        const opened=calls;
        await assert.rejects(render(),/已存在/);
        assert.equal(calls,opened);
        await fs.unlink(output);
        response='bad';
        await assert.rejects(render(),/有效的 PDF/);
        if (value==='darwin' && engine==='wps') {
          response='denied';
          await assert.rejects(render(),/会员/);
        }
        response='cancel';
        await assert.rejects(render(),{name:'AbortError'});
        await assert.rejects(render(),{name:'AbortError'});
        assert.equal(await fs.readFile(input,'utf8'),'original');
        await assert.rejects(fs.stat(output),{code:'ENOENT'});
      }
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(await fs.readdir(path.join(root,'Downloads','OpenBidKit-Word-PDF')),[]);
    assert.deepEqual(await fs.readdir(path.join(root,'Downloads')),['OpenBidKit-Word-PDF']);
    assert.equal((await fs.readdir(root)).length,2);
    console.log('Word 和 WPS 适配层离线验证通过，覆盖平台选择、中文路径、权限、取消、无效 PDF、原件和临时副本清理。');
  } finally {
    Object.defineProperty(process,'platform',platform);
    os.homedir=original.home;
    os.tmpdir=original.temp;
    processes.spawn=original.spawn;
    fs.access=original.access;
  }
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'Office 复核-'));
  try {
    if (process.argv[2]) await smoke(root,path.resolve(process.argv[2]),process.argv[3]);
    else await offline(root);
  } finally { await fs.rm(root,{recursive:true,force:true}); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });

// Work on copies. Publish only after a complete, stable native render of the full set.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const runner = require('./factoryFormalRunner.cjs');
const office = require('./factoryOffice.cjs');
const { sha } = require('./factoryFormalBaseline.cjs');
const { writePageReport } = require('./factoryFormalPages.cjs');

const codes = ['SRS','SDD','UTP','UTD','UTR','ITP','ITD','ITR','STP','STD','STN','STR'];
const title = engine => engine === 'wps' ? 'WPS' : 'Word';
const reportName = '逐页复核.html';
const finalName = id => '复核终稿-' + id;

async function verifyFile(file, hash) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || !hash || sha(await fs.readFile(file)) !== hash)
    throw Error(path.basename(file) + ' 已改变，请重新生成。');
}
async function verifySources(directory, state) {
  if (state.files?.length !== codes.length || state.issues?.length) throw Error('原件未通过整套审计，请先生成文档。');
  for (const dir of [directory,path.dirname(directory),path.dirname(path.dirname(directory))]) {
    if (!(await fs.lstat(dir)).isDirectory()) throw Error('原件目录已发生变化，请重新生成文档。');
  }
  for (const code of codes) {
    const item = state.files.find(f => f.code === code);
    if (!item?.name || /[\\/:]/.test(item.name) || !item.name.endsWith('.docx')) throw Error('原件清单不完整。');
    await verifyFile(path.join(directory, item.name), state.checksums?.[code]);
  }
}

async function reviewFile({file, state, engine, directory, work, stage, python, signal, progress, index}) {
  const code = file.code;
  const dir = path.join(work, code);
  await fs.mkdir(dir);
  const original = path.join(dir, 'original.docx');
  await fs.copyFile(path.join(directory, file.name), original);
  await verifyFile(original, state.checksums[code]);
  const run = async (...args) => JSON.parse(await runner.runPython(python, work, ['factory_finalize.py', ...args], signal));
  const step = (action, part) => progress(title(engine) + ' · ' + (index+1) + '/12 · ' + code + ' · ' + action,
    Math.min(99, Math.floor(100*(index+part)/codes.length)));
  let input = path.join(dir, '0.docx');
  step('调整版式', 0);
  const {changes} = await run('prepare',original,input,code,engine);
  const passes = [];
  for (let round=1; round<=4; round++) {
    const pdf = path.join(dir, round+'.pdf');
    const next = path.join(dir, round+'.docx');
    step(round===1 ? '重新分页' : '重新打开并核对', round/6);
    const hash = sha(await fs.readFile(input));
    const info = await office.renderPdf({engine,input,output:pdf,signal}).catch(error=>{
      error.officeFailure = true;
      throw error;
    });
    signal.throwIfAborted();
    await verifyFile(input, hash);
    step('逐页检查正文、图表和目录', (round+.5)/6);
    const result = await run('check',original,input,pdf,next,path.join(stage,'缩略图'),code,String(round));
    if (!Number.isInteger(result.pages) || result.pages<1 || (info.pages && info.pages!==result.pages))
      throw Error('Office 与 PDF 页数不一致。');
    const pdfHash = sha(await fs.readFile(pdf));
    passes.push({engine,version:info.version,pages:result.pages,hash,pdfHash,changes:result.changes||[]});
    if (result.changes?.length) {
      changes.push(...result.changes);
      input=next;
      continue;
    }
    if (result.issues?.length) throw Error(result.issues.slice(0,4).join('；'));
    if (round<2 || !result.tocMatches || !result.cacheMatches || !result.headings?.length ||
        result.tocChecked!==result.headings.length || result.pageChecks?.length!==result.pages ||
        result.pageChecks.some((p,i)=>p.physicalPage!==i+1 || p.issues.length)) throw Error('目录、正文或页码复核未通过。');
    await fs.rename(input,path.join(stage,file.name));
    await fs.rename(pdf,path.join(stage,'PDF',file.name.replace(/\.docx$/,'.pdf')));
    return {...result,code,name:file.name,sourceHash:state.checksums[code],hash,pdfHash,changes,passes};
  }
  throw Error('多次更新后目录页码仍有变化，请核对字体和排版设置。');
}

// Word/WPS are desktop applications. Serialise review jobs even across different tasks.
let queue = Promise.resolve();
async function reviewSuite({state, directory, work, requested, progress, signal}) {
  let release;
  const previous = queue;
  const lock = new Promise(resolve=>{release=resolve;});
  queue = previous.then(()=>lock);
  const controller = new AbortController();
  try {
    progress('等待本机文档引擎',0);
    signal.throwIfAborted();
    await Promise.race([previous, new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true,signal:controller.signal}))]);
    signal.throwIfAborted();
    const engines = (await office.availableEngines()).filter(name=>requested==='auto'||requested===name);
    if (!engines.length) throw Error('未检测到可用的'+(requested==='auto'?' Word 或 WPS':title(requested))+'。请安装桌面版并完成首次启动后重试。');
    await verifySources(directory,state);
    const python = await runner.runtime(work,signal,true);
    const errors = [];
    for (const engine of engines) {
      signal.throwIfAborted();
      const cwd = path.join(work, engine);
      const stage = path.join(cwd, 'publish');
      await fs.mkdir(path.join(stage,'PDF'),{recursive:true,mode:0o700});
      for (const file of ['factory_pages.py','factory_finalize.py','factory_formal_layout.py'])
        await fs.copyFile(path.join(__dirname,file),path.join(cwd,file));
      const files=[];
      state.review.engine=engine;
      try {
        for (const [index,file] of state.files.entries()) {
          files.push(await reviewFile({file,state,engine,directory,work:cwd,stage,python,signal,progress,index}));
        }
      } catch (error) {
        signal.throwIfAborted();
        const name=state.files[files.length].code;
        errors.push(title(engine)+' · '+name+' · '+error.message);
        console.warn('[factory-office]',{engine,code:name,completed:files.length,reason:error.code||'REVIEW_FAILED'});
        if (error.officeFailure && engines.at(-1)!==engine) continue;
        throw Error(errors.join('；'));
      }
      await verifySources(directory,state);
      const id = randomUUID();
      const pages = files.reduce((n,f)=>n+f.pages,0);
      const repairs = files.reduce((n,f)=>n+f.changes.filter(change=>!change.startsWith('按实际分页')).length,0);
      const report = {engine,pages,repairs,files,runId:state.runId,createdAt:new Date().toISOString()};
      const hashes = await writePageReport(stage,report,reportName);
      signal.throwIfAborted();
      await fs.rename(stage,path.join(directory,finalName(id)));
      state.final = {id,hashes,pageCounts:Object.fromEntries(files.map(file=>[file.code,file.pages]))};
      state.review = {status:'passed',requested,engine,pages,repairs};
      return;
    }
  } finally {
    controller.abort();
    release();
  }
}

async function finalTarget(directory, state, code) {
  const {id,hashes} = state.final || {};
  if (state.review?.status!=='passed' || !/^[a-f0-9-]{36}$/.test(id) || !hashes)
    throw Error('当前批次没有复核通过的终稿。');
  const folder = path.join(directory,finalName(id));
  if (!(await fs.lstat(folder)).isDirectory()) throw Error('终稿目录已变化。');
  const file = state.files.find(f=>f.code===code);
  if (code==='pages' || code==='final') {
    if (!(await fs.lstat(path.join(folder,'PDF'))).isDirectory() || !hashes[reportName] || !hashes['复核记录.json'] ||
        state.files.length!==codes.length || state.files.some(item=>!hashes[item.name] || !hashes['PDF/'+item.name.slice(0,-5)+'.pdf']))
      throw Error('终稿清单不完整，请重新复核。');
    for (const [name,hash] of Object.entries(hashes)) {
      if (!/^(?:PDF\/)?[^\\/:]+\.(docx|html|pdf|json)$/.test(name)) throw Error('终稿清单无效。');
      await verifyFile(path.join(folder,name),hash);
    }
    return code==='pages' ? path.join(folder,reportName) : folder;
  }
  if (!file || /[\\/:]/.test(file.name) || !file.name.endsWith('.docx')) throw Error('请选择终稿中的 Word 文件。');
  const target = path.join(folder,file.name);
  await verifyFile(target,hashes[file.name]);
  return target;
}

module.exports={reviewSuite,finalTarget,verifySources};

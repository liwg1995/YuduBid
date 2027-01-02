const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { factorySourceFingerprint } = require('./factorySourceFingerprint.cjs');
const { assertTested } = require('./factoryStageEvidence.cjs');
const { browserPlan, runBrowserCheck } = require('./factoryBrowserCheck.cjs');

function criteria(input = []) {
  if (!Array.isArray(input) || input.length > 20 || input.some(text=>typeof text!=='string'||!text.trim()||text.length>240)) throw Error('最多 20 条验收条件，每条 1 至 240 字。');
  return [...new Set(input.map(text=>text.trim()))].map((text,index)=>({ id:'AC-'+(index+1), text, history:[] }));
}
function acceptanceBrief(value) {
  if (!value.criteria?.length) return '';
  return '\n已约定的验收条件（按编号逐项实现并验证）：\n'+value.criteria.map(c=>c.id+' '+c.text).join('\n');
}
function assertAcceptance(value, hash, reviewId) {
  const pending = (value.criteria||[]).filter(item=>{
    const last = item.history.at(-1);
    return !last?.passed || last.sourceHash!==hash || last.reviewId!==reviewId;
  });
  if (pending.length) throw Error('以下条件尚未在本轮当前源码通过验收：'+pending.map(item=>item.id).join('、')+'。');
}

function createAcceptance({ app, read, save, projects, ordered, reviewToken, active, previews, browser = runBrowserCheck }) {
  const checking = new Set();
  const directory = path.join(app.getPath('userData'),'workspace','factory-acceptance');
  function assertIdle(id) {
    if (checking.has(id)) throw Error('本任务正在核对验收证据，请稍后再试。');
  }
  function shot(id, key) {
    if (![id,key].every(value=>typeof value==='string' && /^[a-f\d-]{36}$/i.test(value))) throw Error('截图标识无效。');
    return path.join(directory,id,key+'.jpg');
  }
  // 恢复任务使用新的任务 ID，截图仍与原回执绑定。缺失旧图时保留文字记录。
  function restoreScreenshots(originalId, copy) {
    for (const item of copy.criteria||[]) for (const record of item.history) {
      if (!record.screenshot) continue;
      try {
        const source = shot(originalId,record.id);
        if (!fs.lstatSync(source).isFile()) throw Error('截图文件无效。');
        const target = shot(copy.id,record.id);
        fs.mkdirSync(path.dirname(target),{recursive:true});
        fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
      } catch (error) {
        delete record.screenshot;
        console.warn('[factory-acceptance] 检查点截图不可用',error.code);
      }
    }
  }
  function checkReview(task, expected) {
    if (!task.projectId || task.status!=='waiting' || ordered(task.workflow)[task.cursor]?.id!=='accept' ||
      reviewToken(task)!==expected || active.has(task.id)) throw Error('请在当前交付复核阶段操作，刷新后重试。');
  }
  async function perform(input) {
    const { id, action, caseId, expectedReviewId } = input;
    const task = read(id);
    const cases = task.criteria || [];
    const item = cases.find(c=>c.id===caseId);
    if (action==='screenshot') {
      const entry = item?.history.find(h=>h.id===input.receiptId && h.screenshot);
      if(!entry) throw Error('无可查看的截图。');
      return { image:'data:image/jpeg;base64,'+fs.readFileSync(shot(id,entry.id)).toString('base64') };
    }
    if (action==='append') {
      if (active.has(id) || task.parentRequirementId || !['ready','waiting'].includes(task.status) ||
        !task.workflow.nodes.some(n=>n.id==='implement') || !task.workflow.nodes.some(n=>n.id==='accept' && n.type==='approval') ||
        (task.status==='waiting' && reviewToken(task)!==expectedReviewId)) throw Error('请在待启动或复核阶段添加条件。');
      const all = criteria([...cases.map(c=>c.text),input.text]);
      if(all.length===cases.length)throw Error('此验收条件已存在。');
      task.criteria = [...cases,all.at(-1)];
      save(task);
      return { criteria:task.criteria };
    }
    if (!cases.length || !task.projectId) throw Error('暂无可验证的条件。');
    const project = projects.get(task.projectId);
    const source = projects.workspaceSourceRoot(project);
    if (action==='inspect') return { criteria:cases, sourceHash:await factorySourceFingerprint(source) };
    if (!item || !['manual','browser'].includes(action)) throw Error('验收操作无效。');
    checkReview(task,expectedReviewId);
    const before = await factorySourceFingerprint(source);
    if (!input.expectedHash || input.expectedHash!==before) throw Error('源码已变化，请重新核对版本后再验证。');
    // 预览或编辑器可能已经改变源码，此时先回到独立评审和测试。
    assertTested(task,before);
    const receipt = { id:randomUUID(), method:action, reviewId:expectedReviewId, sourceHash:before, at:new Date().toISOString() };
    let image;
    if (action==='browser') {
      const plan = browserPlan(input.plan);
      const current = previews?.state({id:task.projectId});
      if (!previews?.hasProject(task.projectId) || current.status!=='ready'||!['static','application'].includes(current.mode)||current.sourceHash!==before) {
        throw Error('请在“应用预览”中准备当前源码的托管预览。外部地址不参与自动验证。');
      }
      const result = await browser(current,plan);
      const latest = previews.state({id:task.projectId});
      if(latest.status!=='ready'||latest.createdAt!==current.createdAt||latest.url!==current.url)throw Error('验证期间预览已停止或发生变化，请重新验证。');
      receipt.plan = { route:plan.route, actions:plan.actions, expected:plan.expected };
      receipt.actual = result.actual;
      receipt.passed = result.passed;
      image = result.image;
    } else {
      if (typeof input.actual!=='string' || !input.actual.trim() || input.actual.length>1000 || typeof input.passed!=='boolean') throw Error('请填写实测结果，最多 1000 字。');
      receipt.actual = input.actual.trim();
      receipt.passed = input.passed;
    }
    if (before!==await factorySourceFingerprint(source)) throw Error('验证过程中源码发生变化，未采用本轮结果。');
    const next = read(id);
    checkReview(next,expectedReviewId);
    const record = next.criteria?.find(c=>c.id===caseId);
    if (!record || record.text!==item.text) throw Error('验收条件已变化，请刷新。');
    if (image?.length && image.length<=1024*1024) {
      fs.mkdirSync(path.join(directory,id),{recursive:true});
      fs.writeFileSync(shot(id,receipt.id),image,{flag:'wx',mode:0o600});
      receipt.screenshot=true;
    }
    record.history.push(receipt);
    const removed = record.history.splice(0,Math.max(0,record.history.length-5));
    save(next);
    for(const old of removed) if(old.screenshot) {
      try { fs.rmSync(shot(id,old.id),{force:true}); } catch(error) { console.warn('[factory-acceptance] 截图清理失败',error.code); }
    }
    return { criteria:next.criteria, sourceHash:before };
  }
  async function exclusive(id,work) {
    assertIdle(id);
    checking.add(id);
    try { return await work(); } finally { checking.delete(id); }
  }
  function run(input) {
    if (['inspect','screenshot'].includes(input.action)) return perform(input);
    return exclusive(input.id,()=>perform(input));
  }
  return { run, exclusive, restoreScreenshots, busy: id => checking.has(id) };
}
module.exports={ createAcceptance, criteria, acceptanceBrief, assertAcceptance };

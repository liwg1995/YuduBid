const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const now = () => new Date().toISOString();
function createFactoryCodingDelivery({ read, save, activeDeliveries, startCoding, startScript, waitRun, stopRun, rootOf, ignored, packageInfo, captureModel }) {
  async function fingerprint(project) {
    const root = rootOf(project); const digest = createHash('sha256'); let count = 0; let bytes = 0;
    async function visit(relative) {
      const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (ignored.has(entry.name) || entry.name.startsWith('.env.') || /\.(pem|key|p12|pfx)$/i.test(entry.name)) continue;
        const file = path.join(relative, entry.name);
        if (entry.isSymbolicLink()) throw Error('交付核对暂不支持符号链接：' + file);
        if (entry.isDirectory()) { await visit(file); continue; }
        if (!entry.isFile()) throw Error('交付核对不支持特殊文件：' + file);
        const stat = await fs.stat(path.join(root, file));
        bytes += stat.size;
        if (++count > 5000 || bytes > 64 * 1024 * 1024) throw Error('源码核对超过 5000 文件或 64 MB，请缩小项目范围。');
        const content = await fs.readFile(path.join(root, file));
        digest.update(JSON.stringify([file, content.length])); digest.update(content);
      }
    }
    await visit(''); return digest.digest('hex');
  }
  function update(id, change) { const project = read(id); change(project.delivery); save(project); return project.delivery; }
  function check(id, deliveryId) {
    const project = read(id);
    if (project.delivery?.id !== deliveryId || project.delivery.status !== 'running') throw Error('本次开发流程已结束或发生变化。');
    return project;
  }
  async function step(id, deliveryId, stage, launch) {
    check(id, deliveryId); update(id, (delivery) => { delivery.stage = stage; });
    const runId = launch();
    update(id, (delivery) => { delivery.runIds.push(runId); });
    const run = await waitRun(id, runId);
    check(id, deliveryId);
    if (run.status === 'stopped') throw Error('流程执行已停止。');
    return run;
  }
  async function execute(id, deliveryId) {
    let feedback = '';
    try {
      while (true) {
        let project = check(id, deliveryId); let delivery = project.delivery;
        update(id, (value) => { value.attempt += 1; });
        project = read(id); delivery = project.delivery;
        const request = delivery.request + (delivery.note ? '\n人工返工意见：\n' + delivery.note : '') + (feedback ? '\n上次检查未通过，请按证据修复：\n' + feedback : '');
        const code = await step(id, deliveryId, 'coding', () => startCoding({ id, request, executor: delivery.executor, codingModelSelection: delivery.codingModelSelection, model: delivery.model, deliveryId }));
        if (code.status !== 'passed') throw Error(code.diagnostic?.message || code.error || '编码执行失败，请查看本次日志。');
        const beforeReview = await fingerprint(read(id));
        const review = await step(id, deliveryId, 'review', () => startCoding({ id, executor: delivery.executor, codingModelSelection: delivery.codingModelSelection, model: delivery.model, deliveryId, review: true, request: '你是独立代码评审者，仅可读取当前项目，不要修改文件或执行会写入文件的命令。对照以下开发要求审查代码，给出具体文件及问题依据。不要把开发者说明当作测试证据。最后仅输出JSON：{"decision":"approve或changes或blocked","issues":["带文件位置和依据的问题"]}。没有发现阻塞问题才approve。\n开发要求：\n' + delivery.request }));
        if (review.status !== 'passed') throw Error(review.diagnostic?.message || review.error || '代码评审执行失败。');
        if (beforeReview !== await fingerprint(read(id))) throw Error('评审期间源码发生变化，请核对后重新执行。');
        let result;
        try { result = JSON.parse(review.result); } catch { throw Error('评审未返回有效的结构化结论，请查看日志。'); }
        if (!['approve', 'changes', 'blocked'].includes(result.decision) || !Array.isArray(result.issues) || result.issues.some((item) => typeof item !== 'string') || (result.decision === 'approve' && result.issues.length)) throw Error('评审结论格式或问题列表无效，不能继续验收。');
        update(id, (value) => { value.reviewDecision = result.decision; });
        if (result.decision === 'blocked') throw Error('评审存在待解决阻塞：' + result.issues.join('\n'));
        if (result.decision === 'changes') feedback = '独立评审要求修改：\n' + result.issues.join('\n');
        else {
          project = read(id);
          const beforeTest = await fingerprint(project);
          const test = await step(id, deliveryId, 'test', () => startScript({ id, script: delivery.script, packageHash: delivery.packageHash, deliveryId }));
          const afterTest = await fingerprint(read(id));
          if (beforeTest !== afterTest) throw Error('测试期间源码发生变化，本次结果不能作为验收依据，请核对后重试。');
          if (test.status === 'passed') {
            check(id, deliveryId);
            update(id, (value) => { value.status = 'waiting'; value.stage = 'accept'; value.sourceHash = afterTest; });
            return;
          }
          feedback = '项目脚本失败，退出码 ' + test.exitCode + '\n' + (test.error || '') + '\n' + test.output.slice(-12000);
        }
        delivery = read(id).delivery;
        if (delivery.attempt >= delivery.maxAttempts) throw Error('已达到本轮自动返工上限，请查看评审与测试记录。\n' + feedback);
      }
    } catch (error) {
      const project = read(id);
      if (project.delivery?.id === deliveryId && project.delivery.status === 'running') update(id, (value) => { value.status = 'failed'; value.error = error.message || String(error); value.finishedAt = now(); });
    } finally { activeDeliveries.delete(deliveryId); }
  }
  function start({ id, request, model, executor, script, packageHash }) {
    const project = read(id);
    if (['running', 'waiting'].includes(project.delivery?.status) || project.runs.some((run) => ['running', 'stopping'].includes(run.status))) throw Error('请先结束当前项目执行或验收流程。');
    if (typeof request !== 'string' || !request.trim() || request.length > 12000) throw Error('请填写12000字以内的开发要求。');
    if (model && (typeof model !== 'string' || !/^[a-z\d][a-z\d._:/-]{0,119}$/i.test(model))) throw Error('模型标识格式无效。');
    // 脚本必须在开始前经同一份package快照校验，执行前还会再次检查。
    const info = packageInfo(project);
    if (!info.scripts.some((item) => item.name === script) || info.packageHash !== packageHash) throw Error('项目脚本已变化，请刷新并确认。');
    const delivery = { id: randomUUID(), request: request.trim(), executor, codingModelSelection: (!executor || executor === 'model') ? captureModel() : undefined, model: model || undefined, script, packageHash, status: 'running', stage: 'coding', attempt: 0, maxAttempts: 2, runIds: [], createdAt: now() };
    if (project.delivery) (project.deliveryHistory ||= []).push(project.delivery);
    project.delivery = delivery; activeDeliveries.add(delivery.id); save(project); void execute(id, delivery.id); return delivery.id;
  }
  function stop({ id, deliveryId }) {
    const project = read(id); const delivery = project.delivery;
    if (delivery?.id !== deliveryId || !['running', 'waiting'].includes(delivery.status)) throw Error('该开发流程已结束。');
    for (const run of project.runs.filter((item) => item.deliveryId === deliveryId && ['running', 'stopping'].includes(item.status))) stopRun({ id, runId: run.id });
    update(id, (value) => { value.status = 'stopped'; value.finishedAt = now(); });
  }
  async function review({ id, deliveryId, decision, note = '' }) {
    const project = read(id); const delivery = project.delivery;
    if (delivery?.id !== deliveryId || !['waiting', 'failed'].includes(delivery.status) || activeDeliveries.has(deliveryId)) throw Error('当前流程不在可验收或返工状态。');
    if (typeof note !== 'string' || note.length > 4000) throw Error('意见不能超过4000字。');
    if (decision === 'approve') {
      if (delivery.status !== 'waiting' || delivery.sourceHash !== await fingerprint(project)) throw Error('源码已变化或检查尚未通过，不能验收，请返工后重新检查。');
      const latest = read(id);
      if (latest.delivery.id !== deliveryId || latest.delivery.status !== 'waiting') throw Error('验收状态已变化，请刷新。');
      latest.delivery.status = 'completed'; latest.delivery.finishedAt = now(); latest.delivery.note = note; save(latest);
    } else if (decision === 'return') {
      if (!note.trim()) throw Error('请填写具体返工意见。');
      update(id, (value) => { value.status = 'running'; value.note = note.trim(); value.maxAttempts = value.attempt + 2; delete value.error; delete value.sourceHash; delete value.finishedAt; });
      activeDeliveries.add(deliveryId); void execute(id, deliveryId);
    } else throw Error('验收操作无效。');
  }
  return { start, stop, review };
}
module.exports = { createFactoryCodingDelivery };

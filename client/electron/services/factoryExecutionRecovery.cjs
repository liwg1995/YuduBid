const { posix } = require('node:path');
const questions = require('./factoryQuestions.cjs');
const { executionPolicy, allowsRoutineRecovery } = require('./factoryExecutionPolicy.cjs');
const { factoryModelBlocked } = require('../utils/factoryExecutionError.cjs');
const decisionReasons = new Set(['missing_information', 'scope_change', 'external_impact']);
const clean = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const missingRunner = receipt => /(?:command not found|(?:node|npm|npx|python3?): not found|不是内部或外部命令)/i.test(receipt?.output || '');
function verificationDetail(receipt) {
  const lines = String(receipt?.output || '').split(/\r?\n/);
  const first = lines.find(line => /^\s*●|error TS\d+|AssertionError|^Error:/.test(line)) || lines.find(line => /^FAIL\b/.test(line));
  return clean(receipt?.script || receipt?.command || '项目检查', 90) + (first ? '；' + clean(first, 150) : '');
}

function blockedRecovery(wait, policy, automaticRoutine) {
  const recovery=wait.question.recovery;
  if(recovery.userQuestion||policy.routineDecisionMode==='ask')return wait;
  if(!allowsRoutineRecovery(policy,automaticRoutine)&&!recovery.autoContinue)return wait;
  let reason='自动排障后，这一步仍未完成。已保留文件和进度，可从当前阶段继续。';
  if(recovery.failureKind==='connection')reason=recovery.reason+'。连接恢复后可继续，已保留进度。';
  else if(recovery.failureKind==='output_limit')reason='模型多次没能完整返回结果。已保留进度，可从当前阶段继续。';
  else if(recovery.diagnosticCode==='FACTORY_TOOL_PROTOCOL'&&recovery.reason)reason=recovery.reason;
  else if(recovery.diagnosticCode==='FACTORY_EDIT_BLOCKED')reason='文件修改未保存：'+(recovery.focusFile||'目标文件')+'。连续局部替换未匹配，已停止重复尝试；已有文件和进度已保留。';
  else if(recovery.diagnosticCode==='FACTORY_RUNNER_MISSING')reason='运行环境异常：命令找不到所需运行器。已保留文件和进度，请查看失败命令。';
  else if(recovery.pathRecovery)reason='工作区中的文件位置仍未核实。已保留进度，可从当前阶段继续。';
  else if(wait.validation?.issues?.length){
    const issue=clean(wait.validation.issues[0],320);
    reason='本阶段的自动检查仍未通过。'+(issue?issue.replace(/[。！？]$/,'')+'。':'')+'已保留改动和进度，可从当前阶段继续。';
  }
  else if(/未取得.*进展|未保存有效产物|重复查阅|反复分片读取/.test(recovery.reason||''))reason='执行停滞：本轮未取得新的有效进展。'+(isVerificationFailure(recovery.evidence?.lastFailure)?'上次检查未通过：'+verificationDetail(recovery.evidence.lastFailure)+'。':'')+'已保留文件和进度。';
  else if(isVerificationFailure(recovery.evidence?.lastFailure))reason='检查未通过：'+verificationDetail(recovery.evidence.lastFailure)+'。已保留文件和进度。';
  const error=Error(reason);
  error.code='FACTORY_ROUTINE_BLOCKED';
  error.recovery=focusVerificationRecovery({...recovery,failureKind:recovery.failureKind||'stalled',autoContinue:false});
  if(wait.validation)error.validation=wait.validation;
  return error;
}

function legacyRoutinePause(question) {
  const recovery=question?.recovery;
  return !recovery?.userQuestion&&(recovery?.failureKind==='connection'||
    ['stalled','output_limit'].includes(recovery?.failureKind)&&
    /^(?:连续两次自动调整均未取得有效进展|自动恢复已达到重试上限)/.test(recovery.reason||''));
}

function readLoopPlan({ path, count }, policy, automaticRoutine) {
  return { reason: '同一个文件反复分片读取，未推进本批产物。', analysis: `最近的停滞窗口内，文件「${path}」被成功读取 ${count} 次。`,
    steps: [`集中核对 ${path} 的相关代码。需要后续内容时使用工具返回的 nextOffset，避免在已读片段里逐次挪动偏移。`,
      '得出结论后立即核验当前最小未完成项，或保存一处必要的局部改动。完成一项再继续下一项。'],
    impact: '复用已有文件和检查点，保留本批验收条件与操作权限。', focusFile: path,
    modelGenerated: false, routineDecisionsDelegated: policy.routineDecisionsDelegated, autoContinue: allowsRoutineRecovery(policy, automaticRoutine),
    failureKind: 'stalled', diagnosticCode: 'FACTORY_READ_LOOP' };
}
function missingPathDetails({ action, path, cwd, code, output }, list) {
  if (!list) return undefined;
  const relative = value => typeof value === 'string' && value.length <= 512 &&
    !/^[\/\\]|[:\\\x00-\x1f]/.test(value) && !value.split('/').includes('..');
  if (action === 'command' && !relative(cwd || '.')) return undefined;
  const paths = new Set();
  if (['ENOENT', 'ENOTDIR'].includes(code) && ['read', 'write', 'list', 'mkdir'].includes(action) && relative(path)) {
    paths.add(posix.normalize(path));
  }
  if (action === 'command' && typeof output === 'string') {
    for (const line of output.split(/\r?\n/)) {
      const match = /^(?:ls|sed|cat|stat|grep|rg): (?:cannot (?:access|read|stat) )?(.+): (?:No such file or directory|Not a directory)$/.exec(line.trim());
      const file = match?.[1].replace(/^(['"])(.*)\1$/, '$2');
      if (relative(file)) paths.add(posix.join(cwd || '.', file));
    }
  }
  const locations = [];
  const listings = new Map();
  for (const file of [...paths].slice(0, 4)) {
    let directory = posix.dirname(file);
    for (let level = 0; level < 10; level++) {
      let listing = listings.get(directory);
      if (!listings.has(directory)) {
        try { listing = list(directory); }
        catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) break; }
        listings.set(directory, listing);
      }
      if (Array.isArray(listing?.items)) {
        const stems = new Set(posix.relative(directory, file).split('/').map(part => part.split('.')[0].toLowerCase()));
        const matches = listing.items.filter(item => stems.has(item.name.split('.')[0].toLowerCase()));
        const candidates = (matches.length ? matches : listing.items.slice(0, 8))
          .slice(0, 8).map(item => posix.join(directory, item.name));
        locations.push({ path: file, directory, candidates });
        break;
      }
      if (directory === '.') break;
      directory = posix.dirname(directory);
    }
  }
  if (!locations.length) return undefined;
  return { locations, instruction: '用 list/read 核对实际目录、候选文件和已有引用，优先复用现有实现。确认当前任务确实需要新文件且项目中没有时，用 write 提交完整内容和 expectedHash:null，缺失父目录会自动创建。路径探查失败属于常规排障，直接继续，避免原样重跑探查命令。' };
}

function failureExcerpt(output) {
  if(typeof output!=='string'||!output.trim())return undefined;
  const lines=output.trim().split(/\r?\n/);
  const evidence=lines.flatMap((line,index)=>{
    const text=line.replace(/\x1b\[[0-9;]*m/g,'').trim();
    if(!/^(?:●|FAIL\b|Expected:|Received:|Error:|AssertionError|[\w./-]+\(\d+,\d+\): error TS|Test Suites:|Tests:)/i.test(text))return [];
    return [(text+' '+(text.startsWith('●')?lines.slice(index+1,index+4).map(item=>item.trim()).find(Boolean)||'':'')).trim().slice(0,280)];
  });
  if(evidence.length)return [...new Set(evidence)].slice(0,16).join('\n').slice(0,2100);
  return output.length>2100?output.slice(0,1050)+'\n…\n'+output.slice(-1000):output.trim();
}

function failureReceipt(event) {
  if (!event || event.success !== false || event.deferredCheck || !['command','run','write','read','list','mkdir'].includes(event.action)) return undefined;
  return {action:event.action,path:event.path,script:event.script,command:clean(event.command,450)||undefined,exitCode:event.exitCode,
    sourceHashBefore:event.sourceHashBefore,sourceHashAfter:event.sourceHashAfter,
    output:clean(event.failureOutput||event.error||event.output,2100)||undefined,pathRecovery:event.pathRecovery};
}
function isVerificationFailure(receipt) {
  if (receipt?.action === 'run') return true;
  return receipt?.action === 'command' && /(?:^|[\s;&|])(?:npm|pnpm|yarn|bun)\s+(?:(?:run|exec|dlx)\s+)?(?:[\w-]+:)*(?:test|build|lint|typecheck|check)(?=[:\s;&|]|$)|(?:^|[\s;&|/])(?:jest|vitest|pytest|tsc)(?=[\s;&|]|$)/i.test(receipt.command || '');
}

function preferFailure(previous, next) {
  if (!next) return previous;
  const priority = receipt => isVerificationFailure(receipt) ? 2 : ['command', 'run'].includes(receipt?.action) ? 1 : 0;
  return previous && priority(previous) > priority(next) ? previous : next;
}

function updateFailure(previous, event) {
  if (previous && event?.success === true && event.action === previous.action &&
      ((event.action === 'run' && event.script && event.script === previous.script) ||
       (event.action === 'command' && clean(event.command, 450) === previous.command) ||
       (event.path && event.path === previous.path && previous.pathRecovery))) {
    return undefined;
  }
  return preferFailure(previous, failureReceipt(event));
}

function focusVerificationRecovery(proposal) {
  const failure = proposal.evidence?.lastFailure;
  if (!isVerificationFailure(failure) || proposal.failureKind!=='stalled' ||
    ['FACTORY_REPEATED_TEST_FAILURE','FACTORY_MISSING_PATH','FACTORY_DELIVERY_INCOMPLETE','FACTORY_TOOL_PROTOCOL','FACTORY_READ_LOOP','FACTORY_EDIT_BLOCKED','FACTORY_RUNNER_MISSING'].includes(proposal.diagnosticCode)) return proposal;
  return {
    ...proposal,
    diagnosticCode: 'FACTORY_FOCUSED_VERIFICATION',
    steps: [
      '从保留的失败输出提取一个失败用例、断言或构建位置，只处理这一个失败点。源码未变时沿用已有输出。',
      '核对失败位置是否属于本批验收范围。处理相关的实现偏差，保留其他失败的原始回执。已有结论和反复读过的文件范围不再盘点。',
      '若旧输出不足以定位，选择一项已有项目检查获取明确回执。保留完整退出码及失败摘要，避免把互相无关的搜索和检查拼在同一条命令。',
    ],
  };
}
function stalledEvidence(events, previousFailure) {
  const reads=new Map();
  for(const event of events){
    if(!event.success)continue;
    const paths=event.action==='read'?[event.path]:event.action==='read_many'?event.readPaths||[]:[];
    for(const path of paths)if(path)reads.set(path,(reads.get(path)||0)+1);
  }
  return {
    repeatedReads:[...reads].filter(([,count])=>count>=2).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([path,count])=>({path,count})),
    lastFailure:events.reduce(updateFailure, previousFailure),
  };
}
async function proposeRecovery({ aiService, request, error, events = [], previousFailure, signal, questionAnswers = [], automaticRoutine = false, review = false }) {
  if (signal?.aborted) throw error;
  const reason = clean(error.message || String(error), 1200);
  const policy = executionPolicy(questionAnswers);
  const allowRoutine = allowsRoutineRecovery(policy, automaticRoutine);
  const evidence=stalledEvidence(events,previousFailure);
  const recentCommandFailure=events.findLast(event=>event.phase==='completed'&&event.success===false&&['command','run'].includes(event.action));
  const runnerFailure=failureReceipt(recentCommandFailure);
  const recoverStall = allowRoutine && error.code === 'FACTORY_STALLED';
  const connection=require('../utils/modelConnectionError.cjs').modelConnectionIssue(error);
  let proposal;
  if(error.code==='FACTORY_OUTPUT_TRUNCATED'){
    proposal={reason:'缩小单次操作后，模型输出仍达到 Token 上限。',analysis:'本次截断的响应没有执行。上次成功写入的文件、核验回执和当前批次的检查点可继续使用。',steps:['从当前批次继续，只处理一处剩余改动。读取已有文件后，分段追加报告或保存局部修改。','若分段续接仍被截断，再核对当前模型配置的输出上限与服务商允许的上限。'],impact:'续接沿用当前范围和权限；批次完成后仍进入原有的成果核对。',modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:allowRoutine,failureKind:'output_limit',diagnosticCode:error.code};
    console.info('[factory-recovery-output-limit]',{code:error.code});
  }else if(error.code==='FACTORY_EDIT_BLOCKED'){
    proposal={reason,analysis:'局部替换没有成功写入，已有源码保持原样。',steps:['核对失败位置的当前原文和 hash，使用唯一上下文重新提交局部修改。'],
      impact:'已保留当前批次和原验收要求。',focusFile:error.editRecovery?.path,diagnosticCode:error.code,
      failureKind:'stalled',modelGenerated:false,autoContinue:false,routineDecisionsDelegated:policy.routineDecisionsDelegated};
  }else if(runnerFailure&&missingRunner(runnerFailure)){
    proposal={reason:'命令找不到所需运行器，执行环境尚未就绪。',analysis:'失败发生在运行器启动阶段，不代表项目测试断言失败。',
      steps:['优先用项目脚本工具执行已有检查，核对所需运行器是否安装及其 PATH。'],impact:'保持当前文件和验收条件，不把环境失败标为测试通过。',
      evidence:{...evidence,lastFailure:runnerFailure},failureKind:'stalled',diagnosticCode:'FACTORY_RUNNER_MISSING',
      modelGenerated:false,autoContinue:allowRoutine,routineDecisionsDelegated:policy.routineDecisionsDelegated};
  }else if(error.code==='FACTORY_DELIVERY_INCOMPLETE'){
    proposal={reason:'本阶段的自动检查仍未通过。',analysis:'已有产物和核验记录已保存。',steps:(error.validation?.issues||[]).slice(0,5),
      impact:'只处理本阶段缺项，保留原验收条件。',modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,
      autoContinue:allowRoutine,failureKind:'stalled',diagnosticCode:error.code,evidence};
  }else if(error.code==='FACTORY_TOOL_PROTOCOL'&&review){
    // 只读评审已要求模型纠正过两次。重启整轮会丢失本轮的格式反馈并重复读取源码。
    proposal={
      reason:'独立评审未返回有效的结构化结论，无法继续验收。请检查评审模型的输出格式后重试。',
      analysis:'模型多次返回无效的工具请求或评审结论。',
      steps:['重新核对代码，返回包含结论和问题列表的完整评审结果。'],
      impact:'本次评审未通过，不能作为验收依据。',
      modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,
      autoContinue:false,failureKind:'stalled',diagnosticCode:error.code,
    };
  }else if(error.code==='FACTORY_TOOL_PROTOCOL'){
    proposal={reason,analysis:'格式不完整的响应未执行。',steps:['从检查点续接。每轮返回一个完整工具对象；只执行一个小操作，完整填写工具参数和完成说明。'],impact:'只有新收到并通过校验的操作才会执行。',modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:allowRoutine,failureKind:'stalled',diagnosticCode:error.code};
  }else if(error.failedTest){
    proposal={
      reason:'同一组测试反复失败，需调整核验方式。',
      analysis:'检查的失败用例仍然相同。已保留命令回执、修改过的文件和检查点。',
      steps:['先核对最近一次失败的断言和实际输出。','修复直接相关的实现后，仅重新运行受影响的用例，再继续当前批次。'],
      impact:'继续执行时沿用当前模块和验收条件。',
      modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:allowRoutine,
      failureKind:'stalled',diagnosticCode:'FACTORY_REPEATED_TEST_FAILURE',evidence,
    };
    console.info('[factory-recovery-repeated-test]',{code:proposal.diagnosticCode});
  }else if(recoverStall&&evidence.lastFailure?.pathRecovery&&!isVerificationFailure(evidence.lastFailure)){
    const pathRecovery=evidence.lastFailure.pathRecovery;
    proposal={reason:'项目路径探查未找到目标。',analysis:'已检查最近存在的父目录，定位实际文件或按任务补齐缺项。',
      steps:[pathRecovery.instruction],impact:'保持原任务范围和权限。',pathRecovery,
      failureKind:'stalled',diagnosticCode:'FACTORY_MISSING_PATH',evidence,
      routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:true,modelGenerated:false};
  }else if(recoverStall&&isVerificationFailure(evidence.lastFailure)){
    proposal=focusVerificationRecovery({
      reason,analysis:'已有失败检查回执，当前批次可先核对具体失败位置。',impact:'保持现有源码、权限和验收要求。',
      failureKind:'stalled',evidence,routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:true,modelGenerated:false,
    });
    console.info('[factory-recovery-focused-test]',{script:evidence.lastFailure.script,exitCode:evidence.lastFailure.exitCode});
  }else if(error.readLoop){
    proposal=readLoopPlan(error.readLoop,policy,automaticRoutine);
    console.info('[factory-recovery-read-loop]',{count:error.readLoop.count,delegate:policy.routineDecisionsDelegated});
  }else if(connection){
    proposal={reason:connection.title,analysis:connection.analysis,steps:['检查当前网络、代理和模型服务地址；无需补充业务要求。','连接恢复后，点击“重试连接并继续”，从保留的进度继续本任务。'],impact:'已保存文件、模块计划及操作权限保留。重试会再次请求原模型，不会自动更换模型或重复执行已完成的命令。',modelGenerated:false,routineDecisionsDelegated:policy.routineDecisionsDelegated,autoContinue:false,failureKind:'connection',diagnosticCode:connection.code};
    console.info('[factory-recovery-connection]',{code:connection.code,category:connection.category});
  }else if (factoryModelBlocked(error)) {
    throw error;
  }else try {
    const raw = await aiService.chat({ messages: [
      { role: 'system', content: '你是执行问题诊断助手。根据真实执行记录、已确认用户要求和当前授权提出恢复方案。原任务范围内的可逆常规修复应建议直接继续，不把每个工具错误都交给用户。已确认或已委托模型决定的技术栈、规则和阈值不得再次列为未决事项。仅缺少用户才能提供的信息、变更任务范围或产生外部影响时才建议询问用户。优先采用已有代码和已确认方案，并给出具体推荐。不运行工具，不声称已修复，不降低验收标准，不建议绕过权限或安全检查。不要输出内部推理。仅输出JSON：{"analysis":"简要原因与不确定之处","steps":["具体处理步骤"],"impact":"预计修改哪些文件、是否需要网络/依赖或用户补充，风险与限制","decision":"continue或ask_user","decisionReason":"routine或missing_information或scope_change或external_impact","userQuestion":"仅在需要用户时写明具体待决定的问题"}。建议保留已有文件，从当前阶段继续。最多5步。' },
      { role: 'user', content: JSON.stringify({ task: clean(request, 4000), reason, executionPolicy: policy, evidence, recentOperations: events.slice(-12).map(item => ({ action: item.action, path: item.path, script: item.script, command: clean(item.command, 500) || undefined, exitCode: item.exitCode, success: item.success, error: clean(item.error, 600), output: !item.success || item.action === 'strategy-change' ? clean(item.failureOutput || item.output, 900) : undefined })) }) },
    ], response_format: { type: 'json_object' }, temperature: 0.2, signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(45000)]), progressLabel: '正在分析执行问题并拟定建议', logTitle: '软件工厂 · 执行问题处理建议' });
    if (signal?.aborted) throw error;
    const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    const analysis = clean(parsed.analysis, 1200), steps = Array.isArray(parsed.steps) ? parsed.steps.map(item => clean(item, 400)).filter(Boolean).slice(0, 5) : [];
    const impact = clean(parsed.impact, 800);
    if (!analysis || !steps.length || !impact) throw Error('建议格式不完整');
    const candidate=parsed.decision==='ask_user'&&decisionReasons.has(parsed.decisionReason)?clean(parsed.userQuestion,400):'';
    const routine=parsed.decisionReason==='routine'||Boolean(allowRoutine&&candidate&&questions.routineQuestion({decisionReason:parsed.decisionReason,questions:[{question:candidate}]}));
    const userQuestion=routine?'':candidate;
    if(recoverStall&&!userQuestion&&!routine)throw Error('停滞诊断没有给出有效的待确认问题');
    proposal={reason,analysis,steps,impact,userQuestion:userQuestion||undefined,modelGenerated:true,routineDecisionsDelegated:policy.routineDecisionsDelegated,
      autoContinue:!userQuestion&&routine&&(allowRoutine||parsed.decision==='continue'&&policy.routineDecisionMode!=='ask')};
  } catch {
    if (signal?.aborted) throw error;
    const stalled=allowRoutine;
    proposal = { reason, analysis: stalled?'上一轮操作没有推进当前任务。':'本次未能从模型取得有效处理建议，尚未确认具体解决办法。', steps: stalled?[evidence.lastFailure?'先处理最后一条失败回执里的具体错误。当前源码未变时，沿用已有失败输出；定位后只运行受影响的检查。':'只对照本批验收条件保存缺少的产物或明确记录阻塞。优先利用已有读取结果，收束反复盘点。']:['可以直接重试当前任务；也可先暂停并查看执行记录。'], impact: '已有文件和进度保留，续接仍使用原任务权限。', modelGenerated: false, routineDecisionsDelegated: policy.routineDecisionsDelegated, autoContinue: stalled };
  }
  if(error.code==='FACTORY_STALLED'&&!proposal.userQuestion){
    proposal.failureKind='stalled';
    if(evidence.lastFailure||evidence.repeatedReads.length)proposal.evidence=evidence;
  }
  const wait = questions.required([{ id: 'recovery', question: proposal.userQuestion || '是否按处理建议继续当前任务？' }]);
  wait.message = '等待你判定执行问题处理建议';
  if (error.validation) wait.validation = error.validation;
  wait.question.kind = 'recovery'; wait.question.recovery = proposal;
  return wait;
}
module.exports = { missingPathDetails, proposeRecovery, blockedRecovery, legacyRoutinePause, readLoopPlan, decisionReasons, failureExcerpt, failureReceipt, updateFailure, focusVerificationRecovery, isVerificationFailure };

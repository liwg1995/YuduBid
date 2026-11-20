const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { app, dialog } = require('electron');
const AdmZip = require('adm-zip');
const { createConfigStore } = require('../electron/services/configStore.cjs');
const { createAiService } = require('../electron/services/aiService.cjs');
const { createFactoryService } = require('../electron/services/factoryService.cjs');
const { createExportService } = require('../electron/services/exportService.cjs');
app.setName(require('../package.json').name);
const root = process.env.FACTORY_LIVE_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), '软件工程真实验收-'));
if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('软件工程真实验收-')) throw new Error('真实验收仅允许使用独立临时目录。');
app.on('window-all-closed', () => {});
app.setPath('userData', root);
const requirementsMode = process.env.FACTORY_LIVE_TEMPLATE === 'requirements-spec';
const documentLabel = requirementsMode ? '需求规格说明书' : '软件设计说明';
const sourceConfig = process.env.FACTORY_LIVE_CONFIG;
if (sourceConfig && fs.existsSync(sourceConfig) && fs.existsSync(path.join(root, 'user_config.json')) && fs.realpathSync(sourceConfig) === fs.realpathSync(path.join(root, 'user_config.json'))) throw new Error('配置来源不能与验收副本位于同一位置。');
const report = { mode: '真实模型验收', status: 'running', phase: '启动配置检查', startedAt: new Date().toISOString(), stages: [], checks: {}, outputDirectory: root };
let hardStop;
let credential = '';
function diagnostic(error) {
  let value=error instanceof Error ? error.message : String(error);
  if (credential) value=value.split(credential).join('[凭据已隐藏]');
  return value.replace(/https?:\/\/[^\s"'<>]+/g,'[服务地址已隐藏]').replace(/Bearer\s+[a-zA-Z0-9._-]+/gi,'Bearer [已隐藏]').slice(0,1200);
}
app.whenReady().then(async () => {
  try {
    if (!sourceConfig || !fs.existsSync(sourceConfig)) throw new Error('请通过 FACTORY_LIVE_CONFIG 指定现有模型配置文件；此命令会产生真实模型调用。');
    fs.copyFileSync(sourceConfig, path.join(root, 'user_config.json'));
    report.phase='读取本机配置副本';
    const configStore = createConfigStore(app);
    const config = configStore.load();
    if (!config.model_name || (!config.api_key && config.text_model_provider !== 'ollama')) throw new Error('文本模型未配置完整。');
    credential = config.api_key || '';
    report.phase='模型配置检查';
    report.model = config.model_name;
    report.provider = config.text_model_provider;
    console.log('开始真实模型验收 · ' + config.model_name);
    const ai = createAiService({ app, configStore });
    const service = createFactoryService({
      app, aiService: { chat: async (request) => {
        report.phase=request.progressLabel;
        const started = Date.now();
        console.log('正在生成 · ' + request.progressLabel);
        const result = await ai.chat({ ...request, output_token_limit: 8192, timeout_ms: 120000, max_request_attempts: 1 });
        report.stages.push({ label: request.progressLabel, chars: result.length, durationMs: Date.now() - started });
        console.log('已完成 · ' + request.progressLabel + ' · ' + result.length + ' 字符');
        return result;
      } }, exportService: createExportService(),
    });
    const id = service.create({ title: '库存服务' + documentLabel + '验收样例', templateId: requirementsMode ? 'requirements-spec' : 'software-design', brief: requirementsMode
      ? '这是虚构的库存需求原始资料：REQ-001 普通用户只能查询库存；REQ-002 管理员可以调整库存；REQ-003 扣减请求携带requestId，同一请求重试不得重复扣减，相同ID但参数不一致必须明确报错；REQ-004 库存不足时明确失败，并发扣减不出现负库存。请编制正式需求规格，沿用这些需求编号，列出来源、角色权限、正常与异常行为、验收条件和需求追踪表。未指定的失败请求是否可重试、性能指标、外部系统协议标为待确认。不要给出数据库或框架选型，不编造测试结果。'
      : '这是虚构的小型库存服务，仅包含库存查询和库存扣减。管理员可调整库存，普通用户只能查询。扣减请求必须带 requestId：同一个 requestId 重试不能重复扣减；库存不足必须明确失败；并发扣减不能出现负库存。请用中文生成简明软件设计说明，正文约 800～1200 字，包含模块、数据表、接口示例、事务策略、权限与异常处理。未知性能指标列为待确认，不编造测试结果。' });
    report.templateId=requirementsMode?'requirements-spec':'software-design';
    report.taskId = id;
    async function waitForReview() {
      const deadline = Date.now() + 240000;
      while (Date.now() < deadline) {
        const task = service.get(id);
        if (task.status === 'failed') throw new Error('模型处理失败：' + task.error);
        if (task.status === 'waiting' || task.status === 'completed') return task;
        await delay(500);
      }
      throw new Error('真实调用等待超时，请查看独立验收目录。');
    }
    hardStop = setTimeout(() => { report.status='timeout'; finish(1); }, 600000);
    service.start(id);
    let task = await waitForReview();
    assert.equal(task.template.stages[task.cursor].id, 'outline-review');
    assert(task.outputs[task.current.outline]?.trim());
    report.checks.outlineGate = true;
    fs.writeFileSync(path.join(root,documentLabel+'提纲.md'),task.outputs[task.current.outline],'utf-8');
    service.review({ id, reviewId: task.reviewId, decision:'approve', note:'自动化脚本仅确认流程与内容非空，不代替人工内容验收。' });
    task = await waitForReview();
    assert.equal(task.template.stages[task.cursor].id, 'final-review');
    const body = task.outputs[task.current.draft];
    const review = task.outputs[task.current.check];
    fs.writeFileSync(path.join(root,'首轮'+documentLabel+'.md'),body,'utf-8');
    fs.writeFileSync(path.join(root,'首轮模型评审意见.md'),review,'utf-8');
    report.checks.nonEmptyBody = body.trim().length >= 300;
    report.checks.nonEmptyReview = Boolean(review?.trim());
    report.checks.scopeTerms = ['库存','requestId','权限','接口'].every(term=>body.includes(term));
    assert(report.checks.nonEmptyBody && report.checks.nonEmptyReview && report.checks.scopeTerms, '生成内容未达到基础检查要求。');
    const firstDraft = task.current.draft;
    service.review({ id, reviewId:task.reviewId, decision:'return', target:'draft', note: requirementsMode ? '请逐条对照原始四条需求和本轮评审修订：保留REQ-001至REQ-004编号，补充每条需求的原始来源、角色、前置条件、异常分支与可判定验收条件；列出角色权限矩阵和来源到验收的追踪表；未指定的失败重试语义与性能指标维持待确认，不以设计假设替代需求。附修订对照表。' : '请逐项核对评审意见并修订：补全库存查询 GET 接口的参数、鉴权和返回结构；明确库存变更与幂等结果状态在同一事务中提交，写清回滚后记录是否保留；补充相同 requestId 但不同参数、已失败及处理中的重复请求语义；校验扣减数量为正整数；数据表必须列出流程所用 SKU、参数指纹和重放结果字段；明确唯一索引并发插入冲突后的读取/等待分支；用状态表区分不可重试业务失败与可重试技术失败，独立审计日志不得占用幂等标识；先校验参数再判断状态。附修订对照表并列出未解决项。原需求未明确的业务选择标为待确认。不要把静态验收场景写为已执行测试。' });
    task = await waitForReview();
    assert.equal(task.template.stages[task.cursor].id,'final-review');
    assert.notEqual(task.current.draft, firstDraft);
    const revised = task.outputs[task.current.draft];
    const revisedReview = task.outputs[task.current.check];
    fs.writeFileSync(path.join(root,'返工后'+documentLabel+'.md'),revised,'utf-8');
    fs.writeFileSync(path.join(root,'返工后模型评审意见.md'),revisedReview,'utf-8');
    report.checks.reworkGeneratedNewVersion = true;
    if (requirementsMode) {
      report.checks.requirementIds = ['REQ-001','REQ-002','REQ-003','REQ-004'].every(id=>revised.includes(id));
      report.checks.requirementEvidence = /来源/.test(revised) && /验收/.test(revised) && /待确认/.test(revised);
      assert(report.checks.requirementIds && report.checks.requirementEvidence,'需求规格未覆盖编号、来源、验收和待确认内容。');
    } else {
      report.checks.queryInterface = /GET/i.test(revised) && /查询/.test(revised);
      report.checks.transactionDetails = /事务/.test(revised) && /回滚/.test(revised);
      report.checks.positiveQuantity = /正整数|大于\s*0|大于零|quantity\s*>\s*0/.test(revised);
      assert(report.checks.queryInterface && report.checks.transactionDetails && report.checks.positiveQuantity,'返工内容未覆盖指定修订项。');
    }
    const structure = task.documentQualities?.[task.current.draft];
    if (structure) {
      report.documentQuality = structure;
      report.checks.documentStructure = structure.passed;
      assert(structure.passed, '当前正文未满足项目文档规范的基础章节检查。');
    }
    report.contentQuality = '仅完成基础覆盖检查，模型评审意见和正文仍需人工复核，流程通过不代表文档无缺陷。';
    service.review({ id, reviewId:task.reviewId,decision:'approve',note:'流程验收样例：基础内容检查通过，生成质量待人工复核。' });
    assert.equal(service.get(id).status,'completed');
    if (requirementsMode) {
      const accepted=service.get(id).acceptedRequirements;
      const derived=service.create({title:'基于验收规格的设计任务',brief:'沿用REQ-001至REQ-004，需求变更单列待确认。',templateId:'software-design',source:accepted});
      const material=service.get(derived).materials[0];
      assert.equal(material.source.outputId,accepted.outputId);
      assert.equal(service.getMaterial({taskId:derived,ref:material.ref}).content,revised);
      report.checks.designSnapshot=true; report.derivedDesignTaskId=derived;
    }
    report.phase='实际 Word 导出';
    const wordPath=path.join(root,documentLabel+'.docx');
    dialog.showSaveDialog=async()=>({canceled:false,filePath:wordPath});
    assert.equal(await service.exportWord(id),true);
    const word=new AdmZip(wordPath);
    const xml=word.readAsText('word/document.xml');
    assert(xml.includes('库存') && xml.includes('requestId'));
    report.checks.wordBody=true;
    report.checks.exportHistory=service.get(id).exports.length===1;
    report.status='pipeline-passed-content-review-required';
    console.log('真实模型与实际 Word 验收通过 · 仍需人工复核内容质量');
    finish(0);
  } catch (error) {
    report.status='failed';
    report.error=diagnostic(error);
    report.errorType=error.name;
    console.error('失败阶段：' + report.phase);
    console.error('真实验收未通过 · ' + diagnostic(error));
    finish(1);
  }
});
function finish(code) {
  clearTimeout(hardStop);
  report.finishedAt=new Date().toISOString();
  fs.rmSync(path.join(root,'user_config.json'),{force:true});
  fs.writeFileSync(path.join(root,'验收结果.json'),JSON.stringify(report,null,2),'utf-8');
  console.log('验收产物目录：' + root);
  app.exit(code);
}

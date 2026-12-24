// 在临时工作区运行：electron scripts/verify-visio-figures.cjs
const { reviewed } = require('./figure-review-fixture.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app } = require('electron');
const { setTimeout: delay } = require('node:timers/promises');
const { auditFigures } = require('../electron/services/bidFigureAudit.cjs');
const AdmZip = require('adm-zip');
const { buildDocxResult, resolveAssetImagePath } = require('../electron/services/exportService.cjs');
const { drawVisio, layoutVisio } = require('../electron/services/visioFigure.cjs');
const { cloneDefaultBidExportTemplate } = require('../electron/services/bidTemplateFormat.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Visio配图-'));
app.setPath('userData', root);

const architecture = {
  type: 'architecture', title: '智慧园区总体架构', bands: ['标准规范体系', '安全保障体系'],
  rows: [
    { label: '应用层', items: ['运营驾驶舱', '能耗分析', '设备预警', '工单调度'] },
    { label: '数据层', items: ['时序数据库', '设备台账', '告警记录', '工单档案'] },
    { label: '接入层', items: ['边缘网关', '协议适配', '断点续传', '数据校验'] },
    { label: '感知层', items: ['智能电表', '环境传感器', '水表', '温控设备'] },
  ],
};
const flow = {
  type: 'flow', title: '智慧园区数据采集与流转',
  rows: [['智能电表', '环境传感器'], ['边缘网关'], ['数据中台'], ['能耗分析', '设备预警'], ['运营驾驶舱']].map(items => ({ items })),
};


function sourceFor(draft) {
  if (draft.type !== 'network') return JSON.stringify(draft);
  if (draft.hub) return draft.hub+'上联'+draft.upstream.join('、')+'，下联'+draft.downstream.join('、')+'。';
  return draft.links.map(([a,b])=>a+'直连'+b+'。').join('\n');
}

function verifyVectorPlanning() {
  const { chooseVector, selectSections } = require('../electron/services/contentVectorPolicy.cjs');
  const { visioChoices, visioFigureMessages } = require('../src/shared/prompts/visioFigure.cjs');
  const { figureMessages } = require('../src/shared/prompts/bidFigure.cjs');
  const network = '出口路由器下联防火墙，防火墙连接核心交换机，核心交换机下联接入交换机。';
  const flow = '操作步骤为依次执行注册账号、填写表单、提交申请和接收回执。';
  const er = '设备表以 device_id 为主键，告警表通过外键 device_id 引用设备表，二者为一对多关系。';
  for (const [title, text, kind, format] of [
    ['设计说明', network, 'network','visio'], ['方案优势', network, 'network','visio'],
    ['设计说明', flow, 'flow','svg'], ['系统架构', flow, 'flow','svg'],
    ['设计说明', er, 'er','visio'], ['部署方式','应用服务器部署认证服务，数据服务器部署数据库。','deployment','visio'],
    ['性能对比','服务器甲 300ms、服务器乙 400ms、服务器丙 450ms。','bars','svg'],
    ['实施方案','若审批通过则通知用户，否则退回申请。','bpmn','visio'],
    ['采购清单','设备包括交换机、路由器、防火墙。','cards','svg'],
    ['系统架构','系统具有稳定性、安全性、可扩展性。','cards','svg'],
    ['设计说明','三类用户占比为管理人员10%、运维人员20%、业务人员70%。','share','svg'],
    ['数据流转','传感器将数据发送给网关，网关清洗后写入数据库。','dataflow','visio'],
  ]) {
    const choice = chooseVector(title, text);
    assert(choice.needed, title);
    assert.deepEqual([choice.kind, choice.format], [kind, format], text);
    assert(choice.candidates.length <= 4);
  }
  for (const [title, body] of [
    ['编制依据', network], ['系统架构','遵照要求执行。'], ['工期','计划于第1周召开启动会。'],
    ['方案优势','本项目不包含网络拓扑、路由器、防火墙。'], ['网络拓扑',''],
  ]) assert.equal(chooseVector(title,body).needed, false, body);
  const item = {title:'接入设计'};
  const body = '节点甲上联节点乙，节点乙直连节点丙。';
  const context = { item, parentChapters:[{title:'技术方案'}, {title:'网络拓扑设计'}],
    siblingChapters:[item, {title:'相邻章节', content:'其他章节独有内容'}] };
  const profile = chooseVector(item.title, body, undefined, 'auto', context);
  assert.equal(profile.kind, 'network');
  assert.equal(profile.svgKind, 'mesh');
  assert.notEqual(chooseVector(item.title, body).kind, profile.kind);
  const choices = visioChoices(item.title, body, 'auto', profile.candidates);
  assert.equal(choices[0].type, 'network');
  const messages = visioFigureMessages(item.title, body, choices, {}, profile);
  for (const prompts of [messages, figureMessages(item.title, body, '拓扑图', '', 'mesh', undefined, profile.path)]) {
    assert.match(prompts[1].content, /技术方案 \/ 网络拓扑设计/);
    assert(prompts[1].content.includes(body));
    assert.doesNotMatch(prompts[1].content, /其他章节独有内容|相邻章节/);
  }
  const long = '概况说明。'.repeat(2400) + network + '项目背景。'.repeat(2600) + '尾部验收依据';
  const prompt = visioFigureMessages(item.title, long, choices, {}, profile)[1].content;
  assert(prompt.length < 10180 && prompt.includes('尾部验收依据') && prompt.includes('核心交换机'));
  const oldLength = visioFigureMessages(item.title, body, visioChoices(item.title,body,'auto'))[0].content.length;
  assert(messages[0].content.length < oldLength);
  const rows = [network,network.replace('出口','边界'),er,network].map((text,index) => {
    const profile = chooseVector('设计说明', text);
    return {profile, score:profile.score, eligible:true, index};
  });
  const pick = (limit, patch={}) => selectSections(rows.map(row=>({...row,...patch[row.index]})),limit).map(row=>row.index);
  assert.deepEqual(pick(2),[0,2], '相邻同类图在名额有限时让位给有依据的另一类图');
  assert.deepEqual(pick(4),[0,2,1], '不同链路保留，相同正文只画一次');
  assert.deepEqual(pick(4,{0:{hasFigure:true}}),[1,2]);
  assert.equal(pick(4,{3:{required:true}}).length,4);
  assert.deepEqual(pick(1,{3:{chosen:true,required:true}}),[3]);
  console.log('正文优先、目录消歧、配图上限、去重和长章节取材通过。Visio 示例系统提示字符数',oldLength,'→',messages[0].content.length);
}

// 在临时 SQLite 项目中只替换模型响应，跑实际任务、渲染、单图重试、持久化和导出。
async function verifyGeneration() {
  const { vectorDefaults } = require('../src/shared/utils/figureDocument.mjs');
  const old = { visio:{type:'network', theme:'engineering', color:'#125577', look:'outline', size:12,
    font:'song', showTitle:true, iconSet:'cisco', deviceView:'physical', icons:true, noFill:true, priority:'chapter', detail:'detailed'} };
  const common = vectorDefaults(old);
  assert.equal(old.visio.type, 'network');
  assert.deepEqual(common.visio, {...old.visio, type:'auto', iconSet:'auto', deviceView:'auto'});
  for (const iconSet of ['generic','cisco','a'.repeat(64),'auto:builtin']) {
    const defaults = vectorDefaults({visio:{...old.visio, iconSet}});
    assert.equal(defaults.visio.iconSet,'auto');
    assert.equal(defaults.visio.deviceView,'auto');
  }
  assert.equal(common.figureStyle.look,'academic');
  assert.equal(common.figureStyle.caption,'both');
  const overrides = vectorDefaults({...old, figureTheme:'mono', figureStyle:{look:'depth',caption:'outside'}});
  assert.equal(overrides.visio.look,'solid');
  assert.equal(overrides.visio.color,undefined);
  assert.equal(overrides.visio.showTitle,false);
  const { chooseVector } = require('../electron/services/contentVectorPolicy.cjs');
  const cases = [
    ['网络拓扑设计','核心交换机双上联','visio','svg'],
    ['数据模型','主键和外键关联','visio','svg'],
    ['方案优势','包含部署、体系、架构、步骤','svg','visio'],
    ['开通流程','依次提交、确认和开通','svg','visio'],
    ['办理流程','审核通过后签约，否则退回申请','visio'],
    ['业务说明','平台负责运维服务','visio','visio'],
    ['业务说明','平台负责运维服务','svg','svg'],
    ['实施方案','按照规定的步骤开展服务','svg'],
    ['方案概况','应用层、服务层、数据层、资源层','visio'],
  ];
  for (const [title, body, format, priority] of cases)
    assert.equal(chooseVector(title,body,undefined,priority).format, format, title);
  assert.equal(chooseVector('总体说明','平台提供支持',{diagram:{needed:true,type:'topology'}}).format,'visio');
  const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
  try {
    const store = require('../electron/services/technicalPlanStore.cjs').createTechnicalPlanStore({ app, db: database.db });
    const scope = { workflowKind: 'technical-plan', projectId: 'default' };
    let calls = 0;
    const text = '数据流转从智能电表、环境传感器接入边缘网关，经数据中台、能耗分析和设备预警，最终汇入运营驾驶舱。';
    let smart;
    let failVisio = false, failSvg = false;
    let body = text;
    const aiService = {
      chat: async () => smart ? '知识库通过向量检索支撑智能问答，大模型负责推理服务。' : body,
      collectJsonResponse: async req => {
        if (req.logTitle === 'SVG 配图') {
          if (failSvg) throw Error('模拟 SVG 故障');
          return { title: '采集要点', items: [
            {label:'智能电表',detail:'采集用电数据'}, {label:'环境传感器',detail:'采集环境数据'},
            {label:'边缘网关',detail:'接入数据'}, {label:'数据中台',detail:'汇总数据'},
          ] };
        }
        if (req.logTitle === '配图正文复核') return {issues:[],refs:[]};
        if (req.logTitle !== 'Visio 配图') return req.normalizer ? req.normalizer({}) : {};
        if (++calls === 1 || failVisio) throw Error('模拟故障');
        if (smart) {
          assert(req.messages[1].content.includes('大模型负责推理服务'));
          assert(req.messages[0].content.indexOf('"type":"aiPanorama"') < req.messages[0].content.indexOf('"type":"architecture"'));
          return smart;
        }
        const response = calls > 3 ? require('../src/shared/utils/visioCatalog.mjs').visioType('network').sample : flow;
        req.validator(response);
        return response;
      },
    };
    const service = require('../electron/services/taskService.cjs').createTaskService({ app, technicalPlanStore: store, aiService });
    const settings = { useVisioImages: true, useSvgImages: true, imageQuantity: 100, enableConsistencyAudit: false };
    store.importTenderMarkdown({ fileName: '样本.md', markdown: '# 园区平台' });
    store.updateTechnicalPlan({
      outlineData: { outline: [{ id: '1', title: '实施方案' }, { id: '2', title: '售后服务', content: '售后终稿。' }] },
      contentGenerationOptions: settings,
      globalFacts: [{ id: 'a', title: '交付', content: '分阶段实施' }],
      globalFactsTask: { task_id: 'facts', type: 'global-facts-generation', status: 'success', progress: 100, logs: [] },
    });
    async function settled() {
      for (let n = 0; n < 600 && service.peekActiveTasks().length; n++) await delay(50);
      assert.equal(service.peekActiveTasks().length, 0);
      return store.loadTechnicalPlan();
    }
    async function once(patch = {}, requirement = '') {
      await service.startContentGeneration({ ...scope, targetItemId: '1', regenerate: true,
        generationOptions: { ...settings, ...patch }, requirement });
      return settled();
    }
    await once({ useVisioImages: false, useSvgImages: false });
    await once({ imageQuantity: 0 });
    await once({}, '本节只写文字，不要配图。');
    assert.equal(calls, 0);
    const failed = await once({ useSvgImages: false });
    assert.equal(calls, 1);
    const section = failed.contentGenerationSections['1'];
    assert.match(section.error, /^Visio 配图失败/);
    assert(section.content.includes(text));
    service.retryContentGeneration({ ...scope, mode: 'figure', sourceTaskId: failed.contentGenerationTask.task_id,
      items: [{ id: '1', kind: 'visio', updatedAt: section.updated_at }] });
    const saved = await settled();
    assert.equal(calls, 2);
    assert.equal(saved.contentGenerationTask.stats.images.visio.success, 1);
    const { outline } = saved.outlineData;
    assert.equal(outline[1].content, '售后终稿。');
    assert.match(outline[0].content, /yibiao-illustration:visio/);
    assert.deepEqual((await auditFigures(outline)).issues, []);
    const word = await buildDocxResult({ documentScope: 'bid', exportMode: 'basic', outline });
    assert(new AdmZip(word.buffer).getEntry('word/embeddings/VisioDrawing1.vsdx'));
    const only = await once({ useSvgImages: false, illustrateEverySection: true });
    assert.equal(only.contentGenerationTask.stats.images.visio.success, 1);
    body = '园区网络拓扑采用核心交换机，上联边界防火墙、专线网关，下联接入交换机、无线接入点和视频服务器。';
    // 历史项目锁定的图型不得覆盖正文结构，颜色、字体等风格仍可继承。
    const visio = { type:'er', theme:'software', color:'#752b28', look:'technical', size:12, font:'hei' };
    const custom = await once({ visio });
    const customBody = custom.outlineData.outline;
    assert.match(customBody[0].content, /园区网络拓扑/);
    const exported = await buildDocxResult({ documentScope:'bid', exportMode:'basic', outline:customBody });
    const embedded = new AdmZip(exported.buffer).readFile('word/embeddings/VisioDrawing1.vsdx');
    const xml = new AdmZip(embedded).readAsText('visio/pages/page1.xml');
    assert(xml.includes('#752b28') && xml.includes('SimHei') && xml.includes(String(12/72)));
    await once({useSvgImages:false,visio:{priority:'chapter'},visioChapters:{1:'旧的章节标题'}});
    assert.equal(calls,4);
    await once({useSvgImages:false,visio:{priority:'chapter'},visioChapters:{1:'实施方案'}});
    assert.equal(calls,5);
    await once({useAiImages:true,visio:{priority:'only'}});
    assert.equal(calls,6);
    smart = require('../src/shared/utils/visioCatalog.mjs').visioType('aiPanorama').sample;
    const generated = await once({visio:{type:'auto'}});
    assert.equal(generated.contentGenerationTask.stats.images.visio.success,1);
    assert(generated.contentGenerationTask.logs.some(s => s.includes('智能生成') && s.includes('AI 应用总体架构图')));
    smart = undefined;
    body = text;
    failVisio = true;
    const mixed = await once({ svgMode:'cards' });
    const recovered = mixed.contentGenerationSections['1'];
    assert.equal(recovered.status, 'success', recovered.error);
    assert.equal(recovered.content.match(/yibiao-illustration:/g)?.length, 1);
    assert.match(recovered.content, /yibiao-illustration:svg/);
    assert.equal(mixed.contentGenerationTask.stats.images.visio.failed,1);
    assert.equal(mixed.contentGenerationTask.stats.images.svg.success,1);
    assert(mixed.contentGenerationTask.logs.some(line=>line.includes('改用 SVG')));
    const assigned = await once({ visio:{priority:'chapter'}, visioChapters:{1:'实施方案'} });
    assert.match(assigned.contentGenerationSections['1'].error, /^Visio 配图失败/);
    assert.equal(assigned.contentGenerationTask.stats.images.svg.attempted,0);
    failSvg = true;
    const bothFailed = await once();
    assert.match(bothFailed.contentGenerationSections['1'].error, /^SVG 配图失败/);
    assert(bothFailed.contentGenerationSections['1'].content.includes(text));
    failSvg = false;
    body = '按步骤依次连接智能电表、环境传感器、边缘网关、数据中台。';
    const simple = await once({visio:{type:'network'}, svgMode:'mesh'});
    assert.equal(simple.contentGenerationTask.stats.images.visio.attempted,0);
    assert.equal(simple.contentGenerationTask.stats.images.svg.success,1);
    const readFigure = row => JSON.parse(fs.readFileSync(resolveAssetImagePath(row.content.match(/!\[.*?\]\(([^)]+)\)/)[1]).replace(/\.png$/,'.json'),'utf8'));
    assert.notEqual(readFigure(simple.outlineData.outline[0]).draft.kind, 'mesh');
    // 同一任务中三份配图名额，一份已被旧图占用，其余按内容分别分给两种格式。
    failVisio = false;
    const rows = [
      { id:'11', title:'网络拓扑设计', content:'核心交换机上联边界防火墙、专线网关，下联接入交换机、无线接入点和视频服务器。' },
      { id:'12', title:'核心优势', content:body },
      { id:'13', title:'已配图', content:recovered.content },
      { id:'14', title:'一般说明', content:'按规定执行。' },
    ];
    store.updateTechnicalPlan({
      outlineData: { outline:rows },
      contentGenerationSections:Object.fromEntries(rows.map(row=>[row.id,{status:'success', content:row.content}])),
    });
    await service.startContentGeneration({ ...scope, generationOptions: {
      ...settings, imageQuantity:75, svgMode:'mesh', visio:{type:'er',priority:'auto',icons:true},
      figureTheme:'business', figureStyle:{font:'song',size:9},
      vectorAppearance:{figureTheme:'service', figureStyle:{font:'hei',size:12,look:'technical',color:'#624577',caption:'both'}},
    } });
    const combined = await settled();
    const result = combined.outlineData.outline;
    assert.match(result[0].content,/yibiao-illustration:visio/);
    assert.match(result[1].content,/yibiao-illustration:svg/);
    const graph = readFigure(result[0]), svg = readFigure(result[1]).draft;
    assert.equal(graph.draft.type,'network');
    assert.notEqual(svg.kind, 'mesh');
    assert.equal(graph.style.theme, 'service');
    assert.equal(svg.theme, graph.style.theme);
    for (const [key,expected] of Object.entries({font:'hei',size:12,look:'technical',color:'#624577'})) {
      assert.equal(graph.style[key],expected);
      assert.equal(svg.style[key],expected);
    }
    assert(graph.style.showTitle && graph.style.icons);
    assert.equal(svg.style.caption,'both');
    assert.equal(result[2].content, recovered.content);
    assert.equal(result[3].content, rows[3].content);
    assert.equal(combined.contentGenerationTask.stats.images.total.success,2);
    // 按完整目录跑真实配图队列，100% 仍不能把空泛说明和重复正文变成请求。
    const children = [
      { id:'21', title:'方案优势', content:rows[0].content },
      { id:'22', title:'系统架构', content:body },
      { id:'23', title:'另一处介绍', content:rows[0].content },
      { id:'24', title:'编制依据', content:'参考文件包括技术规范、合同附件、管理制度。' },
      { id:'25', title:'零散描述', content:'按照要求执行。' },
    ];
    const parent = {id:'20', title:'园区接入规划', content:'本章介绍园区接入规划。', children};
    store.updateTechnicalPlan({
      outlineData:{outline:[parent]},
      contentGenerationSections:Object.fromEntries([parent,...children].map(row=>[row.id,{status:'success',content:row.content}])),
    });
    const recorded = [];
    const collect = aiService.collectJsonResponse;
    aiService.collectJsonResponse = async req => {
      recorded.push(req);
      return collect(req);
    };
    await service.startContentGeneration({ ...scope, generationOptions:settings });
    const planned = await settled();
    assert.equal(planned.contentGenerationTask.stats.images.total.success,2);
    assert.deepEqual(recorded.map(r=>r.logTitle).sort(),['SVG 配图','Visio 配图','配图正文复核']);
    for (const req of recorded.filter(r=>r.logTitle!=="配图正文复核")) assert.match(req.messages[1].content,/上级目录.*园区接入规划/);
    const output = planned.outlineData.outline[0].children;
    assert.equal(readFigure(output[0]).draft.type,'network');
    assert.equal(readFigure(output[1]).draft.kind,'flow');
    for (const i of [2,3,4]) assert.equal(output[i].content, children[i].content);
    console.log('完整目录的 5 个小节只发起 2 次绘图请求，无额外模型分类。');
    console.log('智能混合、单一图型、指定章节、Visio 失败转 SVG 和两次失败保留正文通过。');
    console.log('Visio 开关、选图、禁图、失败保留正文、单图重试和导出通过。');
  } finally {
    database.close();
  }
}

async function verifyCatalog() {
  const { visioTypes, matchVisio, visioExample } = require('../src/shared/utils/visioCatalog.mjs');
  const { preview, visioSample } = require('../src/shared/utils/visioLayout.mjs');
  const variations = ['flat','technical','solid','outline'];
  const themes = ['software','engineering','service','business','official','mono'];
  const fonts = ['yahei','hei','song','deng'];
  const outline = [];
  const samples = process.env.VISIO_SAMPLE_DIR;
  assert.equal(visioTypes.length, 26);
  assert.equal(matchVisio('技术方案','知识库接入向量检索，智能问答服务使用大模型推理服务。').type,'aiPanorama');
  assert.equal(matchVisio('部署架构','分为接入区、服务区、数据区，防火墙控制跨域访问。').type,'domainTopology');
  assert.equal(matchVisio('项目介绍','启动阶段、实施阶段和验收阶段分别移交计划书、上线记录、验收报告。').type,'deliveryRoute');
  const { visioChoices } = require('../src/shared/prompts/visioFigure.cjs');
  const mixedText = {...architecture,bands:[],rows:[
    {label:'识别',items:['按txt、word等类型文件判别','匹配转换通道','识别文件']},
    {label:'指标',items:['2786A过程','5000B成熟度','虚IP切换','Excel问答']},
  ]};
  for (const size of [9,10,11]) {
    const lines = layoutVisio(mixedText,{size,icons:true}).nodes.map(n=>n.lines.join('\n')).join('|');
    for (const token of ['word','2786A','5000B','IP','Excel']) assert(lines.includes(token),token+size);
  }
  assert.equal(visioChoices('无标题', '内容', 'auto').length,26);
  assert.deepEqual(visioChoices('流程','数据', 'er').map(v => v.type), ['er']);
  const types = ['architecture','network','deployment','mindmap','flow','dataflow','org','usecase',
    'sequence','er','swimlane','bpmn','gantt','fishbone','venn','prototype', ...visioTypes.filter(v=>v.panorama).map(v=>v.type)];
  for (const [i,type] of types.entries()) {
    const { name, sample } = visioTypes.find(v => v.type === type);
    assert.equal(matchVisio(name)?.type,type);
    const thumbnail=visioSample({type},undefined,'thumbnail');
    assert(!thumbnail.includes('fill="white"') && !/NaN|undefined/.test(thumbnail),type);
    assert.equal(visioSample({type}),preview(layoutVisio(sample)),type);
    for (const size of [9,10,11,12]) {
      const rich=layoutVisio(visioExample(type,'professional'),{type,size});
      assert(rich.nodes.every(n=>n.x>=0 && n.y>=0 && n.x+n.w<=156.01 && n.y+n.h<=rich.height+.01));
      for (const look of variations) {
        const layout = layoutVisio(sample, { type, size, look, theme: themes[i%6] });
        assert(!/undefined|NaN|Infinity/.test(preview(layout)));
        for (const n of layout.nodes) {
          assert(n.x >= 0 && n.y >= 0 && n.x+n.w <= 156.01 && n.y+n.h <= layout.height+.01, name);
          assert(n.ports.every(({fx,fy}) => fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1));
        }
      }
    }
    const settings = { type, showTitle:true, look: variations[i%4], theme: themes[i%6], font: fonts[i%4], size: 11 };
    if (i === 1) settings.color = '#086b72';
    const aiService = { collectJsonResponse: async req => {
      if (req.logTitle === '配图正文复核') return reviewed(sample);
      assert(req.messages[0].content.includes(JSON.stringify(sample)));
      req.validator(sample);
      return sample;
    }};
    const result = await drawVisio({ app, aiService, title: name, content: sourceFor(sample), settings });
    const file = resolveAssetImagePath(result.url);
    if (samples) fs.copyFileSync(file,path.join(samples,type+'.png'));
    outline.push({ id:String(i+1), title:name, content:'<!-- yibiao-illustration:visio -->\n!['+result.title+']('+result.url+')' });
  }
  const result = await buildDocxResult({ documentScope:'bid', project_name:'Visio 配图示例', outline, exportMode:'basic' });
  assert.deepEqual(result.warnings, []);
  const zip = new AdmZip(result.buffer);
  const files = new AdmZip();
  for (const [i,type] of types.entries()) {
    const { sample, name } = visioTypes.find(v => v.type === type);
    const data = zip.readFile('word/embeddings/VisioDrawing'+(i+1)+'.vsdx');
    const page = new AdmZip(data).readAsText('visio/pages/page1.xml');
    const layout = layoutVisio(sample,{showTitle:true});
    const hidden = layoutVisio(sample);
    assert.equal(hidden.title,sample.title);
    assert(!hidden.nodes.some(n=>n.lines.join('')===sample.title),type);
    assert.equal(hidden.nodes.length,layout.nodes.length-1);
    assert.equal(hidden.edges.length,layout.edges.length);
    assert.equal(Math.min(...hidden.nodes.map(n=>n.y)),1);
    assert(hidden.height<layout.height);
    for (const e of hidden.edges) for (const end of [e.start,e.end]) {
      const n=hidden.nodes.find(n=>n.id===end.id);
      assert(Math.abs(n.y+n.h*n.ports[end.index].fy-end.y)<1e-6);
    }
    assert(page.includes(sample.title));
    assert.equal(page.match(/<Connect /g)?.length || 0,layout.edges.length*2);
    assert.equal(page.match(/<Shape /g)?.length,layout.nodes.length+layout.edges.length);
    assert(page.includes(['Microsoft YaHei','SimHei','SimSun','DengXian'][i%4]));
    if (i === 1) assert(page.includes('#086b72'));
    if (samples) files.addFile(String(i+1).padStart(2,'0')+'-'+name+'.vsdx', data);
  }
  if (samples) {
    files.writeZip(path.join(samples,'catalog.zip'));
    fs.writeFileSync(path.join(samples,'catalog.docx'),result.buffer);
    const advanced = outline.filter((_,i) => visioTypes.find(v => v.type === types[i]).panorama)
      .map((row,i) => ({ ...row, id:String(i+1) }));
    const demo = await buildDocxResult({ documentScope:'bid', project_name:'Visio 综合配图示例', outline:advanced, exportMode:'basic' });
    assert.deepEqual(demo.warnings, []);
    fs.writeFileSync(path.join(samples,'advanced.docx'),demo.buffer);
  }
  const example = type => visioTypes.find(v => v.type===type).sample;
  assert(visioChoices('智能问答','大模型通过向量检索支撑知识库智能问答','auto').length<=5);
  for (const type of ['techPanorama','deliveryRoute']) {
    const rows = Array.from({length:type==='deliveryRoute'?7:6},(_,i)=>({
      label:'阶段'+i, items:['统一认证','用户中心','日志采集','消息转发'],owner:'统一管理'
    }));
    assert(layoutVisio({type,title:'密集分组',rows},{size:12}).height<=164);
  }
  const name = '统一身份认证中心';
  const sequence = { type:'sequence', title:'自调用与跨系统交互', actors:[name,'业务应用','数据库','运维平台'],
    messages:[[name,name,'校验登录凭证'],[name,'业务应用','身份认证请求'],['业务应用','数据库','读取记录']] };
  const swim = { type:'swimlane',title:'长角色名称',lanes:sequence.actors,steps:[[name,'受理'],['业务应用','查询'],['数据库','返回']] };
  const chart = {...example('gantt'), milestones:['试运行'],dependencies:[['需求确认','开发集成']]};
  assert.equal(layoutVisio(chart).edges.length,1);
  assert.throws(()=>layoutVisio({...chart,dependencies:[['试运行','开发集成']]}));
  const network = {type:'network', title:'园区双机接入与回传',vertices:[
    {name:'接入区',items:['主网关','备网关']},{name:'服务区',items:['负载均衡','业务集群']},
    {name:'数据区',items:['主库','备库']},{name:'管理区',items:['审计','告警']}],
    links:[['接入区','服务区','业务访问'],['服务区','数据区','读写'],['数据区','管理区','日志'],['服务区','管理区','指标'],['管理区','服务区','下发策略']]};
  assert.throws(()=>layoutVisio({...network,links:[['接入区','数据区','访问']]}));
  const {buildVisio}=require('../electron/services/visioPackage.cjs');
  for (const draft of [sequence,swim,chart,network,...['er','flow','deployment','dataflow','architecture','bpmn'].map(type=>({...network,type}))]) {
    const layout=layoutVisio(draft,{size:12});
    assert(!/undefined|NaN|Infinity/.test(preview(layout)));
    const buffer=buildVisio(layout);
    const xml = new AdmZip(buffer).readAsText('visio/pages/page1.xml');
    assert.equal((xml.match(/<Connect /g)||[]).length,layout.edges.length*2);
    if (draft.vertices) assert.equal((xml.match(/N="DisplayMode" V="1"/g)||[]).length,4);
    if (draft.vertices) assert.equal((xml.match(/Type="Group"/g)||[]).length,4);
    if (samples && [sequence,network,swim,chart].includes(draft)) fs.writeFileSync(path.join(samples,draft.type+'.vsdx'),buffer);
  }
  const stages = {type:'flow',title:'交付过程',rows:['需求确认','环境部署','联调测试','现场验收','资料移交','自定义步骤'].map(name=>({items:[name]}))};
  const marksFor = diagram => diagram.nodes.filter(node=>node.shape.startsWith('icon-')).map(node=>node.shape);
  assert.deepEqual(marksFor(layoutVisio(stages,{icons:false})),[]);
  assert.deepEqual(marksFor(layoutVisio(stages,{icons:true},false,4)),['icon-workflow','icon-audit']);
  assert.deepEqual(marksFor(layoutVisio(stages,{icons:true})),
    ['icon-confirm','icon-deploy','icon-workflow','icon-audit','icon-folder','icon-task']);
  const modules = {type:'architecture',title:'业务能力',rows:[
    {label:'集成',items:['智能助手','统一服务接口','统一数据交互标准']},
    {label:'能力',items:['业务流程编排引擎','训练推理数据管理','推理服务','业务服务']},
  ]};
  assert.deepEqual(marksFor(layoutVisio(modules,{icons:true})),[
    'icon-person','icon-interface','icon-audit','icon-workflow','icon-storage','icon-cpu','icon-app',
  ]);
  assert.equal(marksFor(layoutVisio(modules,{icons:true},false,5)).filter(s=>s==='icon-cpu').length,3);
  const wideRow = {...modules, rows:[{label:'入口',items:['智能助手']}, ...modules.rows]};
  const iconGap = layout => {
    const box = layout.nodes.find(node=>node.lines.join('')==='智能助手');
    const icon = box.children[0];
    return box.x + (box.w + box.leftInset - 4 * box.pt * 25.4 / 72) / 2 - icon.x - icon.w;
  };
  for (const size of [9, 11, 12]) {
    const distance = iconGap(layoutVisio(wideRow,{icons:true,size}));
    assert(distance > 2 && distance < 3, '图标应靠近文字并留出间距');
  }
  assert(iconGap(layoutVisio(wideRow,{icons:true},false,6)) > 20, '旧版布局可复现');
  const crowded = {type:'architecture',title:'窄列',rows:[
    {label:'能力',items:['业务流程编排','统一服务接口','应用管理','发布']},
    {label:'基础',items:['算力服务']},
  ]};
  const compact = layoutVisio(crowded,{icons:true});
  assert.equal(marksFor(compact).length,5);
  const duration = '单节点故障恢复≤5分钟（不含应用启动时间）';
  const constrained = layoutVisio({type:'architecture',title:'恢复验证',rows:[
    {label:'恢复',items:[duration,'集群断电重启小于10分钟','启动≤10秒','切换≤10秒']},
    {label:'前提',items:['资源满足']},
  ]},{icons:true});
  const indicator = constrained.nodes.find(n=>n.lines.join('')===duration);
  assert(indicator.lines.some(line=>line.includes('≤5分钟')));
  assert.equal(compact.nodes.find(n=>n.lines.join('')==='业务流程编排').lines.length,2);
  const retryFlow = {type:'bpmn',title:'审核回路',
    vertices:[{name:'登记'},{name:'审核'},{name:'是否通过',gateway:'exclusive'},{name:'发布'},{name:'退回修改'}],
    links:[['登记','审核','提交审核'],['审核','是否通过','审核结果'],['是否通过','发布','通过'],
      ['是否通过','退回修改','未通过'],['退回修改','登记','重新登记']]};
  const retryLayout=layoutVisio(retryFlow,{icons:true,size:11});
  assert.equal(marksFor(retryLayout).length,4);
  assert(retryLayout.edges.some(edge=>edge.route?.fromStart));
  assert(retryLayout.nodes.filter(node=>node.lines.length).every(node=>node.pt>=9.75));
  const numbered={type:'bpmn',title:'十条流程连线',
    vertices:['申请','核验','分派','任务甲','任务乙','汇总','复核','归档'].map(name=>({name})),
    links:[[0,1],[1,0],[1,2],[2,3],[2,4],[3,5],[4,5],[5,6],[6,4],[6,7]]};
  numbered.vertices[1]={name:'风险核验',gateway:'exclusive'};
  numbered.links=numbered.links.map(([a,b])=>[numbered.vertices[a].name,numbered.vertices[b].name,'处理']);
  for(const size of [9,10,11,12]){
    const full=layoutVisio(numbered,{size,icons:true});
    assert.equal(full.edges.length,10);
    assert(!full.nodes.find(n=>n.lines.join('')==='风险核验').children,'网关符号与图标不能重叠');
    assert.equal(full.nodes.filter(n=>n.lines.length===1 && n.lines[0]==='10').length,2);
    const plain=layoutVisio(example('domainTopology'),{size});
    const withIcons=layoutVisio(example('domainTopology'),{size,icons:true});
    assert.deepEqual(withIcons.edges,plain.edges);
    assert(!plain.nodes.some(n=>n.shape.startsWith('icon-')));
    const marks=withIcons.nodes.filter(n=>n.shape.startsWith('icon-'));
    assert(marks.length>0);
    for(const mark of marks) {
      const box=withIcons.nodes.find(n=>n.children?.includes(mark));
      assert(box && mark.x>=box.x && mark.y>=box.y && mark.x+mark.w<=box.x+box.w && mark.y+mark.h<=box.y+box.h);
    }
    const page=new AdmZip(buildVisio(withIcons)).readAsText('visio/pages/page1.xml');
    assert.equal((page.match(/<Shape /g)||[]).length,withIcons.nodes.length+withIcons.edges.length);
    assert.equal((page.match(/<Connect /g)||[]).length,plain.edges.length*2);
    assert(!/NaN|Infinity|undefined/.test(page+preview(withIcons)));
  }
  const {iconLibrary,readLibrary} = require('../electron/services/visioIconLibrary.cjs');
  const library = readLibrary(app,'cisco');
  assert.equal(Object.keys(library).length,20);
  assert(Object.values(library).every(p=>p.format==='png' && p.data.startsWith('iVBOR')));
  const vendor = {icons:true,iconSet:'cisco'};
  const demo = {type:'network',title:'网络分区',hub:'核心交换机',upstream:['防火墙'],downstream:['路由器甲','路由器乙']};
  const autoIcons = require('../src/shared/utils/figureDocument.mjs').vectorDefaults({visio:{icons:true}}).visio;
  assert.equal(autoIcons.iconSet,'auto');
  const mixedDevices = {...demo,hub:'华为S5735',upstream:['思科防火墙'],downstream:['华为路由器','路由器乙']};
  const automaticBefore = layoutVisio(mixedDevices,autoIcons);
  assert.equal(automaticBefore.nodes.filter(n=>n.image).length,4);
  assert.equal(layoutVisio({...demo,title:'华为设备组网'},autoIcons).nodes.filter(n=>n.image).length,4);
  assert.equal(layoutVisio(mixedDevices,{...autoIcons,iconSet:'auto:builtin'}).nodes.filter(n=>n.image).length,2);
  assert.deepEqual(layoutVisio(mixedDevices,{...autoIcons,iconSet:'auto:v2:'+'e'.repeat(64)}),automaticBefore);
  assert.deepEqual(layoutVisio(flow,autoIcons),layoutVisio(flow,{...autoIcons,iconSet:'generic'}));
  const linked = layoutVisio(demo,vendor);
  assert.equal(linked.nodes.filter(n=>n.image).length,4);
  assert.equal((preview(linked).match(/<image /g)||[]).length,4);
  const file = new AdmZip(buildVisio(linked));
  assert.equal(file.getEntries().filter(e=>e.entryName.startsWith('visio/media/')).length,3);
  const pageXml = file.readAsText('visio/pages/page1.xml');
  assert.equal((pageXml.match(/CompressionType="PNG"/g)||[]).length,4);
  assert.equal((pageXml.match(/<Connect /g)||[]).length,6);
  assert.equal((file.readAsText('visio/pages/_rels/page1.xml.rels').match(/Target="\.\.\/media\//g)||[]).length,3);
  for (const size of [9,10,11,12]) {
    for (const type of ['deployment','network','domainTopology']) {
      for (const detail of ['standard','professional']) {
        const layout = layoutVisio(visioExample(type,detail),{...vendor,size});
        assert(layout.height<=222);
        assert(layout.nodes.some(n=>n.image),type);
        for (const mark of layout.nodes.filter(n=>n.image)) {
          const box=layout.nodes.find(n=>n.children?.includes(mark));
          assert(box && mark.x>=box.x && mark.y>=box.y && mark.x+mark.w<=box.x+box.w && mark.y+mark.h<=box.y+box.h);
          assert(Math.abs(mark.w/mark.h-mark.image.width/mark.image.height)<1e-6);
        }
      }
    }
  }
  const zones=Array.from({length:5},(_,i)=>({name:'区域'+i,hosts:[['服务器','应用服务']]}));
  assert(layoutVisio({type:'deployment',title:'五区部署',zones},vendor).height<=222);
  assert.deepEqual(layoutVisio(demo,{...vendor,icons:false}),layoutVisio(demo,{}));
  assert.deepEqual(layoutVisio(demo,{...vendor,iconSet:'../icons'}),layoutVisio(demo,{icons:true}));
  assert.deepEqual(layoutVisio(flow,vendor),layoutVisio(flow,{icons:true}));
  const imported = new AdmZip();
  imported.addFile('园区/S5735.png',Buffer.from(library.switch.data,'base64'));
  imported.addFile('园区/USG6000.png',Buffer.from(library.firewall.data,'base64'));
  imported.addFile('园区/路由器.svg',Buffer.from('<svg/>'));
  const archiveFile=path.join(root,'本地设备.zip');
  imported.writeZip(archiveFile);
  const open = file=>({showOpenDialog:async()=>({filePaths:[file]})});
  const first=await iconLibrary(app,open(archiveFile),{action:'import'});
  assert.deepEqual(Object.keys(first.icons).sort(),['firewall','switch']);
  const pinned = await drawVisio({app,title:mixedDevices.title,content:sourceFor(mixedDevices),
    settings:{...autoIcons,type:'network'},aiService:{collectJsonResponse:async()=>mixedDevices}});
  assert.equal(pinned.visioStyle.iconSet,'auto:v2:'+first.id);
  const simpleFlow = {type:'flow', title:'运行流程', rows:['提交申请','审核材料','反馈结果'].map(x=>({items:[x]}))};
  const otherView = {type:'architecture',title:'运行角色',
    rows:[{label:'申请人',items:['提交申请']},{label:'管理员',items:['审核材料','反馈结果']}],bands:[]};
  const input = {app, title:'运行流程', content:'申请人提交申请，管理员审核材料并反馈结果。',
    settings:{type:'auto',showTitle:false},profile:{candidates:['flow','architecture']}};
  let flowReviews = 0;
  const oldFigure = await drawVisio({...input,aiService:{collectJsonResponse:async req=>{
    if (req.logTitle !== '配图正文复核') return simpleFlow;
    flowReviews++;
    return reviewed(simpleFlow);
  }}});
  assert.equal(flowReviews,1,'短正文中的隐含箭头也应复核');
  let drafts = 0;
  const newFigure = await drawVisio({...input,outline:[{content:'![原有流程]('+oldFigure.url+')'}],
    aiService:{collectJsonResponse:async req=>req.logTitle==='配图正文复核'?reviewed(simpleFlow):++drafts===1?{...simpleFlow,title:'另一流程标题'}:otherView}});
  assert.equal(drafts,2,'隐藏标题时要按图面识别重复');
  assert.equal(newFigure.visioDraft.type,'architecture');
  const pinnedFile=resolveAssetImagePath(pinned.url);
  const reload=()=>require('../electron/services/visioFigure.cjs').readVisio(pinnedFile,fs.readFileSync(pinnedFile));
  const originalLayout=reload();
  assert.equal(originalLayout.nodes.filter(n=>n.image).length,4);
  const more=path.join(root,'AR6000.png');
  fs.writeFileSync(more,Buffer.from(library.gateway.data,'base64'));
  const second=await iconLibrary(app,open(more),{action:'import',id:first.id});
  assert.equal(second.added,1);
  assert.equal(layoutVisio(mixedDevices,autoIcons).nodes.filter(n=>n.image).length,4);
  assert.notDeepEqual(layoutVisio(mixedDevices,autoIcons),originalLayout);
  assert.deepEqual(reload(),originalLayout);
  assert.deepEqual(layoutVisio(mixedDevices,{...autoIcons,iconSet:'auto:v2:builtin'}),automaticBefore);
  const savedDoc=await buildDocxResult({documentScope:'bid',project_name:'图标版本测试',exportMode:'basic',
    outline:[{id:'1',title:'设备组网',content:require('../src/shared/utils/figureDocument.mjs').figureMarkdown(pinned)}]});
  const savedDrawing=new AdmZip(savedDoc.buffer).readFile('word/embeddings/VisioDrawing1.vsdx');
  const savedPage=new AdmZip(savedDrawing).readAsText('visio/pages/page1.xml');
  assert.equal((savedPage.match(/CompressionType="PNG"/g)||[]).length,4);
  const {automaticIcon}=require('../src/shared/utils/visioIcons.mjs');
  const sources={router:library.switch,'cisco:router':library.router};
  assert.equal(automaticIcon('华为路由器','',sources),library.switch);
  assert.equal(automaticIcon('思科路由器','华为组网',sources),library.router);
  assert.equal(automaticIcon('路由器','华为组网',{'cisco:router':library.router}),undefined);
  console.log('自动匹配、缺图回退、混合设备与保存后锁定图库版本通过。');
  assert.equal((await iconLibrary(app,null,{action:'read',id:'latest'})).id,second.id);
  assert.equal(layoutVisio(demo,{...vendor,iconSet:second.id}).nodes.filter(n=>n.image).length,4);
  assert.equal(layoutVisio(demo,{...vendor,iconSet:first.id}).nodes.filter(n=>n.image).length,2);
  console.log('设备图标、五区部署、本地导入、分组、图片去重和历史版本验证通过。');
  const pageOf=layout=>new AdmZip(buildVisio(layout)).readAsText('visio/pages/page1.xml');
  const er=example('er');
  const wire=layoutVisio(er,{noFill:true,look:'solid'});
  assert(!pageOf(wire).includes(er.title));
  assert(pageOf(layoutVisio(er,{noFill:true,showTitle:true})).includes(er.title));
  assert.equal(wire.nodes.filter(n=>n.children).length,4);
  assert.equal(wire.nodes.filter(n=>n.shape.startsWith('er-many-')).length,4);
  assert.equal(wire.edges.length,4);
  assert(wire.edges.every(e=>!e.arrow));
  assert.equal((pageOf(wire).match(/<Connect /g)||[]).length,8);
  assert(!pageOf(wire).includes('N="FillPattern" V="1"'));
  assert(!/<rect x=[^>]*fill="(?!none)/.test(preview(wire)));
  assert(pageOf(layoutVisio(er)).includes('N="FillPattern" V="1"'));
  assert(wire.nodes.some(n=>n.lines[0]==='VARCHAR(32)'));
  const variant=patch=>{
    const draft=structuredClone(er);
    Object.assign(draft.tables[1].columns[1],patch);
    return layoutVisio(draft);
  };
  for (const bad of [{name:'设备编号'},{name:'alarm_id'},{references:'device.device_name'},
    {key:'PK'},{sqlType:'INT'},{references:'device.foo'},{references:''},{nullable:'true'}])
    assert.throws(()=>variant(bad));
  assert(variant({nullable:true}).nodes.some(n=>n.shape.startsWith('er-optional-')));
  assert(variant({nullable:false}).nodes.some(n=>n.shape.startsWith('er-required-')));
  assert.equal(variant({key:'FK/UK'}).nodes.filter(n=>n.shape.startsWith('er-many-')).length,3);
  const {expansionText}=require('../src/shared/utils/expansionText.mjs');
  assert.equal(expansionText('**work_order.device_id**',true),'work_order.device_id');
  const tiers=visioExample('network','professional');
  const dual=layoutVisio(tiers,vendor);
  assert.equal(dual.edges.length,15);
  assert(dual.edges.every(e=>!e.arrow));
  assert.equal((pageOf(dual).match(/<Connect /g)||[]).length,30);
  assert.throws(()=>layoutVisio({...tiers,links:[...tiers.links,[...tiers.links[0]].reverse()]}));
  assert.throws(()=>layoutVisio({...tiers,links:tiers.links.slice(1)}));
  assert.throws(()=>layoutVisio({...tiers,links:[['未知设备','汇聚交换机甲']]}));
  const ordered=layoutVisio({type:'network',title:'上联',
    tiers:[{items:['出口甲','出口乙']},{items:['甲','乙']}],links:[['出口甲','乙'],['出口乙','甲'],['出口甲','出口乙']]});
  const cx=name=>ordered.nodes.find(n=>n.lines[0]===name).x;
  assert.equal(cx('出口甲'),cx('乙'));
  const large=require('electron').nativeImage.createFromBitmap(Buffer.alloc(640*100*4,255),{width:640,height:100}).toPNG();
  const masters=new AdmZip();
  masters.addFile('Core switch failure.png',large);
  masters.addFile('Core switch.png',Buffer.from(library.switch.data,'base64'));
  masters.addFile('Server front view.png',large);
  masters.addFile('storage front view.png',large);
  masters.addFile('Rear view Router.png',large);
  masters.addFile('server.png',Buffer.from(library.server.data,'base64'));
  const cards=path.join(root,'设备面板.zip');
  masters.writeZip(cards);
  const panels=await iconLibrary(app,open(cards),{action:'import'});
  assert.deepEqual(Object.keys(panels.icons).sort(),['core','panelServer','panelStorage','server']);
  assert.equal(panels.icons.panelServer.width,640);
  assert.equal(panels.icons.core.width,112);
  assert.equal(panels.icons.core.data,first.icons.switch.data);
  const machine=(title,deviceView)=>layoutVisio({type:'deployment',title,zones:[
    {name:'业务区',hosts:[['服务器','业务服务']]},{name:'数据区',hosts:[['存储阵列','文件存储']]}]},
    {icons:true,iconSet:panels.id,deviceView}).nodes.filter(n=>n.image?.width===640);
  assert.equal(machine('机柜','auto').length,2);
  assert(layoutVisio({type:'deployment',title:'机柜部署',zones},autoIcons).nodes.some(n=>n.image?.width===640));
  assert.equal(machine('机柜','logical').length,0);
  assert.equal(machine('服务部署','auto').length,0);
  assert.equal(machine('服务部署','physical').length,2);
  const indexDir=fs.mkdtempSync(path.join(root,'模具-'));
  fs.writeFileSync(path.join(indexDir,'index.txt'),'\uFEFF3\t服务器\tServer\r\n../x\t无效\r\n','utf16le');
  const indexNames=[];
  await require('../electron/services/visioStencil.cjs').readStencilIndex(indexDir,name=>indexNames.push(name));
  assert.deepEqual(indexNames,['服务器 Server']);
  const processChart=visioExample('bpmn','professional');
  const branches=layoutVisio(processChart);
  assert.equal(branches.nodes.filter(n=>n.shape==='ellipse').length,2);
  assert.equal(branches.nodes.filter(n=>n.shape==='diamond').length,3);
  assert.equal(branches.edges.length,processChart.links.length);
  assert(branches.edges.some(e=>e.route.fromStart));
  assert.equal((pageOf(branches).match(/<Connect /g)||[]).length,18);
  assert.throws(()=>layoutVisio({...processChart,links:[...processChart.links,['结束','开始','返回']]}));
  assert(layoutVisio(example('sequence')).edges.some(e=>e.reply));
  assert(layoutVisio(visioExample('dataflow','professional')).nodes.some(n=>n.shape==='store'));
  assert(layoutVisio(example('mindmap')).edges.length>example('mindmap').branches.length);
  assert.equal(layoutVisio(example('mindmap'),{},false,3).edges.length,example('mindmap').branches.length);
  console.log('字段引用、无填充、双核心、物理面板、流程分流与旧图兼容验证通过。');
  const richOutline=[];
  const examples = ['network','er','bpmn','sequence','gantt'];
  for (const type of examples) {
    const draft = visioExample(type,'professional');
    const result = await drawVisio({app, title:draft.title,content:sourceFor(draft),
      settings:{type,detail:'professional',size:11,look:'technical',...(type==='network' && vendor)},
      aiService:{ collectJsonResponse: async req=>{ if (req.logTitle === '配图正文复核') return reviewed(draft); req.validator(draft); return draft; } } });
    richOutline.push({ id:String(richOutline.length+1),title:visioTypes.find(item=>item.type===type).name,
      content:require('../src/shared/utils/figureDocument.mjs').figureMarkdown(result) });
  }
  const richDoc = await buildDocxResult({documentScope:'bid',project_name:'可编辑 Visio 图稿',outline:richOutline,exportMode:'basic'});
  assert.deepEqual(richDoc.warnings,[]);
  const embedded = new AdmZip(richDoc.buffer);
  const bundle = new AdmZip();
  for (const [index,type] of examples.entries()) {
    const bytes=embedded.readFile('word/embeddings/VisioDrawing'+(index+1)+'.vsdx');
    assert(bytes, 'Word 中缺少可编辑对象 '+type);
    if (type==='network') assert(new AdmZip(bytes).readAsText('visio/pages/page1.xml').includes('CompressionType="PNG"'));
    bundle.addFile(type+'.vsdx',bytes);
  }
  if (samples) {
    fs.writeFileSync(path.join(samples,'professional.docx'),richDoc.buffer);
    bundle.writeZip(path.join(samples,'professional.zip'));
  }
  const {figureAction} = require('../electron/services/bidFigure.cjs');
  const {figureBlocks,replaceFigure}=require('../src/shared/utils/figureDocument.mjs');
  const item={...outline[1],content:sourceFor(example('network'))+'\n'+outline[1].content};
  const block=figureBlocks(item.content)[0];
  const ctx={app,store:{loadTechnicalPlan:()=>({outlineData:{outline:[item]}})},
    aiService:{collectJsonResponse:async()=>example('network')},
    dialog:{showSaveDialog:async()=>({filePath:path.join(root,'单图.vsdx')})}};
  const action=(action,extra={})=>figureAction(ctx,{action,nodeId:item.id,url:block.url,expected:item.content,...extra});
  await assert.rejects(action('draft',{url:figureBlocks(outline[0].content)[0].url}),/当前章节/);
  await assert.rejects(action('render',{expected:''}),/正文已变化/);
  const audit = await auditFigures([item],undefined,{width:72,height:160});
  assert(audit.issues.some(issue=>issue.smallVisio && issue.reason.includes('单栏')));
  const transient=await action('draw',{draftOnly:true});
  assert.equal(transient.visioDraft.type,'network');
  assert(!transient.figure);
  assert.equal(transient.visioSourceHash,require('../electron/services/bidFigure.cjs').digest(item.content));
  const applied = await action('render',transient);
  const current = replaceFigure(item.content,block,applied.figure,true);
  assert(!(await auditFigures([{...item,content:current}])).issues.some(x=>x.reason.includes('正文已变更')));
  assert((await auditFigures([{...item,content:current+'\n变更内容'}])).issues.some(x=>x.reason.includes('正文已变更')));
  const edited = {...(await action('draft')).visioDraft,title:'双机部署'};
  const updated = await action('render',{visioDraft:edited});
  assert.equal(updated.figure.title,edited.title);
  await action('export',{visioDraft:edited});
  assert(new AdmZip(path.join(root,'单图.vsdx')).readAsText('visio/pages/page1.xml').includes(edited.title));
  assert.match((await action('preview',{theme:'mono'})).preview,/^data:image/);
  for (const result of [updated,await action('draw'),await action('restyle',{theme:'mono'})]) {
    const content=replaceFigure(item.content,block,result.figure,true);
    assert.match(content,/yibiao-illustration:visio/);
    const doc=await buildDocxResult({documentScope:'bid',project_name:'重绘',outline:[{...item,content}],exportMode:'basic'});
    assert(new AdmZip(doc.buffer).readFile('word/embeddings/VisioDrawing1.vsdx'));
  }
  const template=cloneDefaultBidExportTemplate();
  template.page.two_column=true;
  const resolved=require('../electron/services/exportService.cjs').resolveBidTemplatePayload({
    documentScope:'bid',exportMode:'custom-template',templateId:'qa',singleColumn:true,
  },{ get:()=>({templateId:'qa',config:template}) });
  assert.equal(resolved.exportFormat.page.two_column,false);
  assert.equal(template.page.two_column,true);
  const light = layoutVisio(example('architecture'), { showTitle:true,color:'#ffffff' });
  assert.equal(light.nodes[1].ink,'#000000');
  const mono = layoutVisio(example('architecture'), { color:'#ffe000',theme:'mono' });
  assert(mono.nodes.every(n => [n.fill,n.stroke,n.ink].every(hex =>
    hex.slice(1,3) === hex.slice(3,5) && hex.slice(3,5) === hex.slice(5,7))));
  const graph = example('moduleExchange');
  assert.throws(() => layoutVisio({ ...graph, links:[...graph.links.slice(1), ['未知模块','业务应用','请求']] }));
  assert.throws(() => layoutVisio({ ...graph, links:[graph.links[0],graph.links[0]] }));
  await assert.rejects(drawVisio({ app, title:'技术方案', content:'这里没有对应的模块名称。', aiService:{
    collectJsonResponse:async () => graph,
  }}), /缺少正文依据/);
  const sourceText='业务登记完成后，需调用验证，验证通过可发布。';
  const originalFlow={type:'flow',title:'登记流程',vertices:[{name:'业务登记'},{name:'调用验证'}],
    links:[['业务登记','调用验证','登记完成']]};
  await drawVisio({app, title:'业务登记',content:sourceText,settings:{type:'flow'},draftOnly:true,
    aiService:{collectJsonResponse:async req=>{
      if (req.logTitle==='配图正文复核') return reviewed(originalFlow);
      const madeUp=JSON.parse(JSON.stringify(originalFlow));
      madeUp.vertices[1].name=madeUp.links[0][1]='调用验证并发布';
      assert.throws(()=>req.validator(madeUp),/缺少正文依据.*调用验证并发布/);
      const repair=req.repairMessagesBuilder({invalidContent:JSON.stringify(madeUp),issues:['节点名称不符']});
      assert.deepEqual(repair.slice(0,req.messages.length),req.messages);
      assert(repair[1].content.includes(sourceText) && repair.at(-1).content.includes('节点名称不符'));
      return originalFlow;
    }}});
  const oldFile = resolveAssetImagePath(outline[0].content.match(/\((.+)\)/)[1]);
  const sidecar = oldFile.replace(/\.png$/, '.json');
  const source = JSON.parse(fs.readFileSync(sidecar,'utf8'));
  fs.writeFileSync(sidecar,JSON.stringify({ version:1, draft:source.draft, pngHash:source.pngHash }),'utf8');
  const legacy = require('../electron/services/visioFigure.cjs').readVisio(oldFile, fs.readFileSync(oldFile));
  assert.equal(legacy.nodes[0].fill,'#112d41');
  assert.equal(legacy.pt,11);
  assert.throws(() => layoutVisio(example('org'), { type:'flow' }));
  assert.throws(() => layoutVisio({ ...example('gantt'), tasks:[['A',1,3],['B',6,5]] }));
  assert.throws(() => layoutVisio({ ...example('sequence'), messages:[['未知','客户端','提交'],['A','B','查询']] }));
  assert.throws(() => layoutVisio({ ...example('er'), relations:[['A','关联','B']] }));
  console.log('26 种图型、416 种布局组合、预览、字体配色和 Word 独立对象通过。');
}

// 在任何本地图库导入前，逐个验证设备匹配、图稿落盘和 Word 内嵌对象。
// 可指定 VISIO_APP_ASAR，直接从打包产物加载绘图和导出服务。
async function verifySymbols() {
  const client=process.env.VISIO_APP_ASAR || path.resolve(__dirname,'..');
  const load=file=>require(path.join(client,file));
  const {readLibrary}=load('electron/services/visioIconLibrary.cjs');
  const {layoutVisio,drawVisio}=load('electron/services/visioFigure.cjs');
  const {buildDocxResult,resolveAssetImagePath}=load('electron/services/exportService.cjs');
  const {figureMarkdown,vectorDefaults}=load('src/shared/utils/figureDocument.mjs');
  const {automaticIcon}=load('src/shared/utils/visioIcons.mjs');
  const {preview}=load('src/shared/utils/visioLayout.mjs');
  const {models}=load('electron/assets/device-symbols/models.json');
  assert(!fs.existsSync(path.join(root,'visio-icons')));
  if (process.env.VISIO_APP_ASAR) assert(!fs.existsSync(path.join(client,'electron/assets/cisco')));
  assert(fs.existsSync(path.join(client,'electron/assets/device-symbols/CC0-1.0.txt')));
  const library=readLibrary(app,'auto');
  assert.equal(models.length,48);
  assert.equal(Object.keys(library).length,models.length+22);
  const settings=vectorDefaults({useVisioImages:true,visio:{icons:true}}).visio;
  const examples=[];
  for(const {vendor,model} of models) {
    const picture=library['model:'+model.replaceAll('-','').toUpperCase()];
    assert(picture && picture.data.startsWith('iVBOR'),model);
    assert.equal(automaticIcon(vendor+' '+model,'',library),picture);
    assert.equal(automaticIcon(model.toLowerCase(),'设备',library),picture);
    assert.notEqual(automaticIcon(model+'Z','',library),picture);
  }
  assert.equal(automaticIcon('核心 Catalyst 9300-24P','',library),library['model:C930024P']);
  assert.equal(automaticIcon('华为交换机','S5735-L24P4S-A',library),library['builtin:switch']);
  assert.equal(automaticIcon('未知型号','',library),undefined);
  const group=(i)=>models.slice(i,i+3).map(({model})=>model);
  for(let i=0;i<models.length;i+=6) {
    examples.push({type:'network',title:'设备连线测试',hub:models[i].model,
      upstream:group(i+1),downstream:group(i+4).slice(0,2)});
  }
  const demo=[
    {type:'network',title:'园区网络接入与安全边界',tiers:[
      {items:['AR6140-S','ISR4331']},{items:['USG6585F-B','FG-100F']},
      {items:['CE6881-48S6CQ','C9500-24Y4C']},{items:['S5735-L24P4S-A','EX2300-24T','C9300-24P']}],
      links:[['AR6140-S','USG6585F-B'],['ISR4331','FG-100F'],['USG6585F-B','CE6881-48S6CQ'],
        ['FG-100F','C9500-24Y4C'],['CE6881-48S6CQ','C9500-24Y4C','互联'],
        ['CE6881-48S6CQ','S5735-L24P4S-A'],['CE6881-48S6CQ','EX2300-24T'],
        ['C9500-24Y4C','C9300-24P'],['C9500-24Y4C','EX2300-24T']]},
    {type:'deployment',title:'数据中心机柜部署',zones:[
      {name:'接入区',hosts:[['核心交换机','内网接入'],['防火墙','访问控制'],['负载均衡','流量分发']]},
      {name:'应用区',hosts:[['2288H-V6-24SFF','应用服务'],['UCS-C220-M4','消息队列'],['PowerEdge-R750','检索服务']]},
      {name:'数据区',hosts:[['数据库','数据持久化'],['Dorado-3000-v6','共享存储']]}]},
  ];
  assert(layoutVisio(demo[1],settings).nodes.some(n=>n.lines[0]==='PowerEdge-R750'));
  const outline=[], expected=[];
  for(const draft of [...demo,...examples]) {
    const layout=layoutVisio(draft,settings);
    const images=layout.nodes.filter(n=>n.image);
    assert.equal(images.length, draft.type==='deployment'?8:draft.tiers?9:6,draft.title);
    assert.equal((preview(layout).match(/<image /g)||[]).length,images.length);
    for(const n of images) {
      const box=layout.nodes.find(b=>b.children?.includes(n));
      assert(box && n.x>=box.x && n.y>=box.y && n.x+n.w<=box.x+box.w+.01 && n.y+n.h<=box.y+box.h+.01);
      if (draft.title==='设备连线测试') assert.equal(n.image,automaticIcon(box.lines.join(''),'',library));
    }
    const figure=await drawVisio({app,title:draft.title,content:sourceFor(draft),settings:{...settings,type:draft.type},
      aiService:{collectJsonResponse:async req=>{if (req.logTitle === '配图正文复核') return reviewed(draft); req.validator(draft);return draft;}}});
    assert.equal(figure.visioStyle.iconSet,'auto:v2:builtin');
    assert.equal(fs.existsSync(resolveAssetImagePath(figure.url)),true);
    outline.push({id:String(outline.length+1),title:draft.title,content:figureMarkdown(figure)});
    expected.push(images.map(n=>n.image.data));
  }
  const doc=entries=>buildDocxResult({documentScope:'bid',project_name:'设备图标示例',exportMode:'basic',outline:entries});
  const result=await doc(outline);
  assert.deepEqual(result.warnings,[]);
  const word=new AdmZip(result.buffer);
  for(const [i,images] of expected.entries()) {
    const drawing=new AdmZip(word.readFile('word/embeddings/VisioDrawing'+(i+1)+'.vsdx'));
    assert.equal((drawing.readAsText('visio/pages/page1.xml').match(/CompressionType="PNG"/g)||[]).length,images.length);
    const media=drawing.getEntries().filter(e=>e.entryName.startsWith('visio/media/'));
    assert.deepEqual(new Set(media.map(e=>e.getData().toString('base64'))),new Set(images));
  }
  if (process.env.VISIO_SYMBOL_SAMPLE) fs.writeFileSync(process.env.VISIO_SYMBOL_SAMPLE,(await doc(outline.slice(0,2))).buffer);
  console.log('空白环境验证通过，48 个型号、22 个通用符号及面板、10 个 Word 内嵌 Visio 对象。');
}

async function verifyExpansionVectors() {
  const { normalizeExpansionOptions, augmentExpansion } = require('../electron/services/planExpansionOptions.cjs');
  const item = {id:'section',title:'智慧园区总体架构'};
  const body = '感知层由智能电表、环境传感器、水表、温控设备组成。接入层由边缘网关、协议适配、断点续传、数据校验组成。应用层提供能耗分析、设备预警和运营驾驶舱。';
  const mixed = {useSvgImages:true, useVisioImages:true, maxFiguresPerSection:1};
  async function run(settings, args={}, fail=false) {
    const calls = [], failures = [];
    const aiService = {collectJsonResponse: async request => {
      calls.push(request.logTitle);
      if (request.logTitle === 'Visio 配图') {
        if (fail) throw Error('模拟 Visio 未返回图稿');
        return architecture;
      }
      return {title:'园区接入',items:['智能电表','环境传感器','边缘网关','数据校验'].map(label => ({label,detail:'园区接入'}))};
    }};
    const options = normalizeExpansionOptions(settings);
    const result = await augmentExpansion({app,item,content:body,options,index:0,aiService,stopped:()=>false,
      onFigureFailure:key=>failures.push(key),...args});
    return {calls,failures,...result};
  }
  const checkpoint = {};
  const first = await run(mixed,{checkpoint});
  assert.deepEqual(first.calls,['Visio 配图']);
  assert.match(first.content,/yibiao-illustration:visio/);
  const resumed = await run(mixed,{checkpoint});
  assert.deepEqual(resumed.calls,[]);
  assert.equal(resumed.content,first.content);
  const none = await run({...mixed,imageQuantity:0});
  assert.deepEqual(none.calls,[]);
  for (const settings of [mixed,{useSvgImages:true},{useVisioImages:true}]) {
    assert.deepEqual((await run(settings,{content:'本节不涉及图示。'})).calls,[]);
  }
  assert.deepEqual((await run({useSvgImages:true},{content:'本节不涉及图示。',forceFigure:true})).calls,['SVG 配图']);
  assert.deepEqual((await run(mixed,{content:first.content})).calls,[]);
  const failed = await run({useVisioImages:true},{},true);
  assert.deepEqual(failed.failures,['visio']);
  assert.equal(failed.content,body);
  const retried = await run(mixed,{onlyFigures:failed.failures});
  assert.deepEqual(retried.calls,['Visio 配图']);
  const fallback = await run(mixed,{},true);
  assert.deepEqual(fallback.calls,['Visio 配图','SVG 配图']);
  assert.match(fallback.content,/yibiao-illustration:svg/);
  assert.deepEqual((await run(mixed,{preferSvg:true})).calls,['SVG 配图']);
  const chapter = {...mixed,visio:{priority:'chapter'},visioChapters:{section:'旧标题'}};
  assert.deepEqual((await run(chapter)).calls,['SVG 配图']);
  chapter.visioChapters.section = item.title;
  assert.deepEqual((await run(chapter,{},true)).failures,['visio']);
  console.log('扩写矢量图选择、章节指定、失败回退、重试、配额及断点恢复通过。');
}

async function main() {
  await verifySymbols();
  if (process.env.VISIO_APP_ASAR) return;
  await verifyCatalog();
  verifyVectorPlanning();
  await verifyGeneration();
  await verifyExpansionVectors();
  assert.equal(layoutVisio(architecture,{showTitle:true}).height, 72);
  assert.equal(layoutVisio(flow).edges.length, 7);
  assert.throws(() => layoutVisio({ ...flow, title: '<object/>' }));
  assert.throws(() => layoutVisio({ ...flow, rows: [flow.rows[0], { items: ['a','b','c'] }] }));
  const content = [];
  for (const draft of [architecture, flow]) {
    const aiService = { collectJsonResponse: async req => req.logTitle === '配图正文复核' ? reviewed(draft) : draft };
    const result = await drawVisio({ app, aiService, title: draft.title, content: sourceFor(draft) });
    content.push(`<!-- yibiao-illustration:visio -->\n![${result.title}](${result.url})`);
  }
  const fullTitle = '智慧园区分层架构及跨层保障机制（示例）';
  content[0] = content[0].replace(architecture.title, fullTitle);
  const payload = {
    documentScope: 'bid', project_name: '智慧园区', figureIndex: true,
    outline: [{ id: '1', title: '智慧园区数字运营平台', content: [
      '平台分为感知、接入、数据和应用四层，标准规范与安全保障贯穿各层。', content[0],
      '智能电表和环境传感器通过边缘网关接入数据中台。能耗分析与设备预警结果汇入运营驾驶舱。', content[1],
    ].join('\n\n') }],
  };
  const renamed=await auditFigures([{id:'1',title:'测试',content:content[0].replace(fullTitle,'新图题')}],
    undefined,{width:156,height:222});
  assert(!renamed.issues.some(issue=>issue.reason.includes('图内外标题不一致')));
  const updateFields=/<w:updateFields\b/;
  const plain=await buildDocxResult({documentScope:'bid',project_name:'纯文本',exportMode:'basic',
    outline:[{id:'1',title:'概述',content:'无配图正文'}]});
  assert.match(new AdmZip(plain.buffer).readAsText('word/settings.xml'),updateFields);
  const exportFormat = cloneDefaultBidExportTemplate();
  exportFormat.page.two_column = true;
  for (const exportMode of ['basic', 'word-optimization', 'custom-template']) {
    const result = await buildDocxResult({ ...payload, exportMode, exportFormat, includeToc:true },
      { config: { skill_settings: { skills: { 'word-optimization': { enabled: true } } } } });
    if (exportMode === 'custom-template') {
      assert.equal(result.warnings.length, 2);
      assert(result.warnings.every(message => message.includes('字号') && message.includes('单栏')));
    } else assert.deepEqual(result.warnings, []);
    const zip = new AdmZip(result.buffer);
    const xml = zip.readAsText('word/document.xml');
    assert.doesNotMatch(zip.readAsText('word/settings.xml'),updateFields,'可编辑 Visio 不应触发打开时全局刷新');
    assert.match(xml,/<w:fldChar\b[^>]*w:dirty="true"[^>]*\/><w:instrText[^>]*>TOC /);
    const toc=xml.match(/<w:sdtContent>[\s\S]*?<\/w:sdtContent>/)?.[0];
    assert(toc?.includes('<w:pStyle w:val="TOC1"/>') && !toc.includes('w:val="Heading1"'),
      '缓存的目录段落不能再被 Word 当作正文标题收录');
    const { inspectDocxStructure } = require('../electron/services/wordLayoutAudit.cjs');
    assert(!inspectDocxStructure(result.buffer).issues.some(issue=>issue.code==='detached-figure'));
    if (exportMode !== 'basic') {
      assert(xml.includes(' ' + fullTitle + '</w:t>'), 'Visio 图题不应省去范围或截断为摘要');
    }
    if (exportMode==='word-optimization') {
      const captions=[...xml.matchAll(/<w:fldSimple w:instr="SEQ YDBFigure [^>]+>([\s\S]*?)<\/w:fldSimple>/g)];
      assert.deepEqual(captions.map(m=>m[1].match(/<w:t[^>]*>(\d+)<\/w:t>/)?.[1]),['1','2']);
    }
    assert.equal(xml.match(/ProgID="Visio.Drawing.15"/g)?.length, 2);
    assert.equal(xml.match(/Type="Embed"/g)?.length, 2);
    assert.equal(zip.readAsText('word/_rels/document.xml.rels').match(/relationships\/package"/g)?.length, 2);
    const widths = [...xml.matchAll(/w:dxaOrig="(\d+)"/g)].map(match => Number(match[1]));
    assert.equal(widths.length, 2);
    assert(widths.every(width => exportMode === 'custom-template' ? width < 4500 : width === 8835));
    for (let i = 1; i <= 2; i++) {
      const file = 'word/embeddings/VisioDrawing' + i + '.vsdx';
      const data = zip.readFile(file);
      assert(zip.readAsText('[Content_Types].xml').includes('/' + file));
      const page = new AdmZip(data).readAsText('visio/pages/page1.xml');
      assert.equal(page.match(/<Connect /g)?.length || 0, i === 1 ? 0 : 14);
      assert.equal(page.match(/<Shape /g)?.length, i === 1 ? 22 : 14);
      if (process.env.VISIO_SAMPLE_DIR && exportMode === 'basic') fs.writeFileSync(path.join(process.env.VISIO_SAMPLE_DIR, i + '.vsdx'), data);
    }
    if (process.env.VISIO_SAMPLE_DIR) fs.writeFileSync(path.join(process.env.VISIO_SAMPLE_DIR, exportMode + '.docx'), result.buffer);
  }
  fs.unlinkSync(resolveAssetImagePath(content[0].match(/\((.+)\)/)[1]).replace(/\.png$/, '.json'));
  assert.match((await auditFigures(payload.outline)).issues[0].reason, /Visio 图稿异常/);
  const damaged = await buildDocxResult({ ...payload, exportMode: 'basic' });
  assert(damaged.warnings.some(w => w.includes('Visio 图稿缺失')));
  assert.equal(new AdmZip(damaged.buffer).readAsText('word/document.xml').match(/Type="Embed"/g)?.length, 1);
  assert.doesNotMatch(new AdmZip(damaged.buffer).readAsText('word/settings.xml'),updateFields);
  const fallback=await buildDocxResult({...payload,exportMode:'basic',outline:[{id:'1',title:'静态预览',content:content[0]}]});
  assert.match(new AdmZip(fallback.buffer).readAsText('word/settings.xml'),updateFields);
  console.log('Visio 结构、配图渲染、三种 Word 导出、双栏宽度和源文件缺失验证通过。');
}

app.whenReady().then(main).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  } catch (error) {
    console.error('清理 Visio 临时工作区失败', error);
    process.exitCode = 1;
  }
  app.exit(process.exitCode || 0);
});

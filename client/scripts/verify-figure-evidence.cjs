// 生成与扩写共用的原文核对。以故意不可靠的模型输出测试保存前的拦截。
const assert = require('node:assert/strict');
const { drawingText, physicalLinks, checkParameters, checkSteps, checkSchema } = require('../electron/services/figureEvidence.cjs');
const { chooseVector } = require('../electron/services/contentVectorPolicy.cjs');
const { drawVisio } = require('../electron/services/visioFigure.cjs');
const { compose, draw } = require('../electron/services/bidFigure.cjs');

async function verify() {
  const { checkEvidence, messageWarnings } = require('../electron/services/bidFigureStudio.cjs');
  const { withConditions, checkCycle } = require('../electron/services/figureEvidence.cjs');
  const { balanceLastLine } = require('../electron/services/figureTextLines.cjs');
  assert.deepEqual(balanceLastLine(['统一访问入','口'],()=>true),['统一访','问入口']);
  assert.deepEqual(balanceLastLine(['CPU使用','率'],()=>true),['CPU','使用率']);
  assert.deepEqual(balanceLastLine(['统计需10分','钟'],()=>true),['统计需10分','钟']);
  const { listedGroups } = require('../electron/services/bidFigureLayouts.cjs');
  const stack = {kind:'exploded',items:['业务交互层','业务编排层','能力生成层','环境贯通'].map(label=>({label}))};
  assert.equal(listedGroups(stack,'采用能力生成、业务编排、业务交互三个层次纵向贯通').items.length,3);
  assert.equal(listedGroups(stack,'采用能力生成、业务编排、其他模块三个层次'),stack);
  const pipeline = {kind:'flow',items:['提取','去重','脱敏','附加验收'].map(label=>({label}))};
  assert.equal(listedGroups(pipeline,'按提取、去重、脱敏的流水线组织实施').items.length,3);
  assert.equal(listedGroups(pipeline,'按提取、转换、脱敏的流水线组织实施'),pipeline);
  const correction = {items:[{label:'审核'},{label:'确认',detail:'确认后返回审核'}]};
  assert.throws(()=>checkParameters(correction,'审核、确认组成工作闭环。'),/末项说明/);
  checkParameters(correction,'确认后返回审核。');
  const conflict = '运维管理主题（T2、T3）\n服务治理主题（T4、T5）\nT4 ： 配置 ： 运维管理 ： 操作';
  assert.throws(()=>checkParameters({title:'T4 服务治理'},conflict),/归属不一致/);
  checkParameters({title:'T40 服务治理'},conflict);
  checkParameters({title:'T4 服务治理'},conflict.replace('配置 ： 运维管理','配置 ： 服务治理'));
  const shorthand = '任意数量节点宕机不影响平台稳定性';
  const scoped = withConditions(shorthand, [{content:'满足业务资源前提下，'+shorthand+'。'}]);
  assert.match(scoped,/满足业务资源前提/);
  assert.throws(()=>checkParameters({rows:[{items:[shorthand]}]},shorthand,scoped),/满足业务资源/);
  checkParameters({items:[{label:'满足业务资源前提下',detail:shorthand}]},shorthand,scoped);
  const { reviewFigure, evidenceFor } = require('../electron/services/figureReview.cjs');
  const { figureOutputLimit } = require('../electron/services/figureReview.cjs');
  assert.equal(figureOutputLimit({contextLimits:()=>({outputTokens:8192})}),8192);
  assert.equal(figureOutputLimit({contextLimits:()=>({outputTokens:0})}),24576);
  assert.throws(()=>checkParameters({label:'恢复≤5分'},'节点故障恢复≤5分钟'),/分钟/);
  checkParameters({label:'计5分'},'演示耗时5分钟，计5分');
  checkParameters({label:'有5分组'},'演示耗时5分钟');
  assert.throws(()=>checkParameters({label:'7×24支持'},'质保期内提供7*24小时支持。'),/服务期限/);
  checkParameters({label:'质保期7×24支持'},'质保期内提供7*24小时支持。');
  checkParameters({label:'远程支持'},'质保期内提供7*24小时支持。');
  const selectLayout = require('../electron/services/bidFigureLayouts.cjs').autoLayout;
  const { matchLayout } = require('../electron/services/bidFigureLayouts.cjs');
  assert.equal(matchLayout('现状分析', '多种业务流程并存。'), 'diagram');
  assert.equal(matchLayout('环境数据流向', '验证范围覆盖编排。验证范围覆盖调度。'), 'cards');
  assert.notEqual(matchLayout('运行环境要求实现方案', '归档网络拓扑、连通与性能测试记录。'), 'mesh');
  assert.equal(matchLayout('网络拓扑', '核心与接入设备直连。'), 'mesh');
  assert.equal(matchLayout('实施案例','环节 | 验证方式 | 依据状态\n部署 | 查验记录 | 待补证'), 'diagram');
  assert.equal(matchLayout('软件结构','本模块按四层结构分解。各层遵循接口调用流程。'), 'architecture');
  const permission = '按密级和权限规则从数据管理侧导入独立副本。';
  assert.throws(()=>checkParameters({label:'按密级导入独立副本'},permission),/权限规则/);
  checkParameters({label:'按密级权限导入独立副本'},permission);
  assert.throws(()=>checkParameters({label:'数据管理侧按密级权限导入独立副本'},permission),/导入方向/);
  checkParameters({label:'按密级权限从数据管理侧导入独立副本'},permission);
  checkParameters({label:'数据管理侧按密级权限导入独立副本'},'数据管理侧按密级和权限规则导入独立副本。');
  checkParameters({label:'模板导入导出',detail:'独立副本回收'},permission);
  const loss = 'CPU性能损耗不高于10%';
  assert.throws(()=>checkParameters({label:'CPU≤10%'},loss),/指标名称/);
  checkParameters({label:'CPU性能损耗≤10%'},loss);
  checkParameters({label:'CPU≤10%'},'CPU≤10%');
  assert.throws(()=>checkParameters({label:'时长≤55分钟'},'时长≤5分钟'),/55分钟/);
  const requirements = '容量不少于80个，延迟≤5秒，损耗不高于8%。提供发布流程。';
  assert.equal(selectLayout('建设要求分析',requirements),'diagram');
  assert.equal(selectLayout('发布流程',requirements),'flow');
  const cycle = '沿“采集—分析—处置”闭环执行。';
  const { parallelLayout, labelLines } = require('../electron/services/bidFigureLayouts.cjs');
  const ring = {kind:'cycle',title:'业务闭环流程',items:['采集','分析','处置'].map(label=>({label}))};
  assert.equal(parallelLayout(ring,cycle),ring);
  assert.equal(parallelLayout(ring,'将处置结论反馈至采集环节'),ring);
  const flat = parallelLayout(ring,'问题回到分析环节整改，形成管理闭环。');
  assert.equal(flat.kind,'cards');
  assert.equal(flat.title,'业务');
  assert.equal(flat.items,ring.items);
  assert.notEqual(selectLayout('功能闭环','登录和文档查询，查询返回结果。'),'cycle');
  assert.equal(selectLayout('研制任务理解','质保期限及故障上报时限'),'cards');
  assert.notEqual(selectLayout('安装条件','服务器上架，配置存储卷。'),'rack');
  assert.throws(()=>checkParameters({kind:'rack',items:[{label:'业务数据卷'}]},'上架服务器挂载业务数据卷'),/实体设备/);
  const rows = (...items)=>({type:'flow', rows:items.map(items=>({items}))});
  assert.throws(()=>checkParameters(rows(['开始'],['格式识别','文本提取'],['结束']),'依次完成格式识别、文本提取。'),/并发/);
  assert.throws(()=>checkParameters(rows(['创建','配置','发布'],['登录','查询','退出']),'创建、配置、发布\n登录、查询、退出'),/按列/);
  assert.throws(()=>checkParameters(rows(['阅读'],['翻译']),'翻译作为辅助环节提供。'),/必经出口/);
  checkParameters(rows(['开始'],['文字','语音'],['归并']),'文字、语音并行。');
  assert.deepEqual(labelLines('研制标准2786A、438C、5000B待核对',14).join(''),'研制标准2786A、438C、5000B待核对');
  assert(labelLines('2786A、438C、5000B待核对',14).some(row=>row.includes('5000B')));
  const loop = (...names)=>checkCycle(names.map(label=>({label})),cycle);
  loop('分析','处置','采集');
  assert.throws(()=>loop('处置','分析','采集'),/闭环/);
  assert.throws(()=>loop('采集','分析','处置','依据'),/闭环/);
  const { checkExchangeTable } = require('../electron/services/figureEvidence.cjs');
  const exchangeTable = '交互链路 ： 发起方 ： 承接方 ： 内容\n数据供给 ： 资料库 ： 问答、写作 ： 文档';
  checkExchangeTable({kind:'moduleExchange',items:[{from:'资料库',to:'问答',label:'数据供给'}]},exchangeTable);
  assert.throws(()=>checkExchangeTable({type:'moduleExchange',links:[['资料库','各应用','数据供给']]},exchangeTable),/收发表/);
  assert.throws(()=>checkExchangeTable({type:'moduleExchange',links:[['问答','资料库','数据供给']]},exchangeTable),/收发表/);
  const gate = '问对经标注审核后用于模型微调。';
  assert.throws(()=>checkParameters({items:[{from:'问对',to:'模型训练',label:'提供样本'}]},gate),/审核/);
  checkParameters({links:[['问对','模型训练','审核后提供']]},gate);
  const simple = 'R17 单个节点故障恢复≤5分钟';
  const context = withConditions(simple,[{children:[
    {content:'R17 单个节点故障恢复≤5分钟（不含应用启动时间）。'},
    {content:'R18 单个节点故障恢复≤4分钟（不含重试时间）。'},
    {content:'R17 账号仅当权限有效才可登录。'},
  ]}]);
  assert.match(context,/不含应用启动时间/);
  assert.doesNotMatch(context,/重试|账号/);
  checkParameters({label:'断电重启小于10分钟'}, '断电重启<10分钟');
  assert.throws(()=>checkParameters({label:'断电重启≤10分钟'},'断电重启小于10分钟'),/比较关系/);
  assert.throws(()=>checkParameters({label:'故障恢复5分钟'},simple),/比较关系/);
  assert.throws(()=>checkParameters({label:'故障恢复五分钟'},simple),/阿拉伯数字/);
  const outgoing = [{ from: '业务应用', to: '调度接口', label: '提交请求' }];
  const incoming = [{ from: '调度接口', to: '业务应用', label: '返回结果' }];
  for (const statement of ['业务应用将推理请求提交至调度接口。', '调度接口被业务应用调用。',
    '调度接口从业务应用获取参数。', '调度接口 ← 业务应用',
    drawingText('| 消息 | 承接方 | 发起方 |\n|---|---|---|\n| 请求 | 调度接口 | 业务应用 |')]) {
    assert.deepEqual(checkEvidence('collaboration', outgoing, statement), []);
    assert.throws(() => checkEvidence('collaboration', incoming, statement), /相反/);
  }
  for (const text of ['业务应用和调度接口分别验收。','禁止业务应用调用调度接口。','业务应用\n调用调度接口。']) {
    assert.equal(checkEvidence('collaboration', outgoing, text).length, 1);
  }
  assert.equal(messageWarnings(incoming, '业务应用调用调度接口。').length, 1);
  assert.deepEqual(checkEvidence('collaboration', [...outgoing, ...incoming],
    '业务应用调用调度接口。调度接口将结果返回给业务应用。'), []);
  const evidence = ['业务应用准备订单。','调度接口接收提交请求。'];
  assert(evidenceFor(outgoing[0],[1,2],evidence));
  assert(!evidenceFor(outgoing[0],[1],evidence));
  assert(!evidenceFor(outgoing[0],[1,2,999],evidence));
  assert(!evidenceFor({...outgoing[0],label:'上报请求'},[1,2],evidence));
  const reply = {...outgoing[0],label:'返回结果'};
  assert(!evidenceFor(reply,[1,3],['业务应用返回结果。','其他说明。','调度接口支持限流。']));
  assert(evidenceFor(reply,[1,3],['业务应用向调度接口返回结果。','其他说明。','调度接口支持限流。']));
  const modelEdge = {...outgoing[0],from:'Alpha-X训练框架'};
  const variants = ['Alpha-X训练框架负责训练。','Alpha-X向调度接口提交请求。','Alpha-XL向调度接口提交请求。'];
  assert(evidenceFor(modelEdge,[2],variants));
  assert(!evidenceFor(modelEdge,[3],variants));
  assert(!evidenceFor(modelEdge,[1],variants.slice(1)));
  const review = result => reviewFigure({collectJsonResponse:async req=>{
    assert.equal(req.logTitle,'配图正文复核');
    assert(req.messages[1].content.includes('[2] 调度接口接收提交请求。'));
    req.validator(result);
    return result;
  }},evidence.join(''),{kind:'collaboration',items:outgoing});
  assert.equal((await review({issues:[],refs:[[1,2]]})).evidence.length,1);
  await assert.rejects(review({issues:[],refs:[]}),/逐线/);
  await assert.rejects(review({issues:[],refs:[[3]]}),/逐线/);
  await assert.rejects(review({issues:['返回被画成请求']}),/返回被画成请求/);
  const source = '核心交换机上联边界防火墙，下联办公交换机、视频交换机。办公交换机连接办公终端，视频交换机连接监控终端。办公终端与监控终端禁止直连。';
  const hub = {type:'network', title:'网络接入', hub:'核心交换机', upstream:['边界防火墙'], downstream:['办公交换机','视频交换机']};
  const test = (draft,content=source) => drawVisio({title:draft.title,content,settings:{type:draft.type},draftOnly:true,
    aiService:{collectJsonResponse:async()=>draft}});
  assert.equal((await test(hub)).visioDraft.type,'network');
  let requested = 0;
  const grouped = { type:'architecture', title:'运行管理要点', bands:[],
    rows:[{ label:'监测', items:['日志记录'] },{ label:'备份', items:['每日备份'] }] };
  const retryAuto = type=>drawVisio({ title:'运行管理', content:'运行管理支持日志记录和每日备份。', settings:{ type },
    draftOnly:true, aiService:{collectJsonResponse:async ({messages})=>{
      requested++;
      if (!messages[0].content.includes('并列的技术要点')) throw Error('Visio 图稿结构无效');
      return grouped;
    }} });
  assert.equal((await retryAuto('auto')).visioDraft.type,'architecture');
  assert.equal(requested,2);
  await assert.rejects(retryAuto('flow'),/结构无效/);
  assert.equal(requested,3,'指定图型失败时不能擅自换型');
  for (const patch of [
    {downstream:['虚构服务器']}, {upstream:hub.downstream,downstream:hub.upstream},
    {downstream:['监控终端']}, {title:'千兆接入10Gbps'},
  ]) await assert.rejects(test({...hub,...patch}),/缺少正文依据/);
  await assert.rejects(test(hub,'清单包括核心交换机、边界防火墙、办公交换机和视频交换机。'),/缺少正文依据/);
  const edges = [['边界防火墙','核心交换机'],['核心交换机','办公交换机'],['核心交换机','视频交换机'],
    ['办公交换机','办公终端'],['视频交换机','监控终端']];
  const tiers = {type:'network',title:'接入拓扑',tiers:[hub.upstream,[hub.hub],hub.downstream,['办公终端','监控终端']].map(items=>({items})),links:edges};
  await test(tiers);
  await assert.rejects(test({...tiers,links:[...edges,['办公终端','监控终端']]}),/缺少正文依据/);
  const items = tiers.tiers.flatMap(t=>t.items).map(label=>({label,detail:'接入',links:edges.filter(e=>e[0]===label).map(e=>e[1])}));
  assert((await compose({title:hub.title,items},'mesh','engineering',source)).includes('办公终端'));
  items[4].links.push('监控终端');
  await assert.rejects(compose({title:hub.title,items},'mesh','engineering',source),/拓扑连接缺少正文依据/);
  const links = physicalLinks(['甲','乙','丙','丁'],'甲连接乙，丙连接丁。禁止甲与丁直连。');
  assert(links('甲','乙') && links('丙','丁') && !links('甲','丙') && !links('乙','丙') && !links('甲','丁'));
  assert(!physicalLinks(['SW1','GW1'],'SW10直连GW1')('SW1','GW1'));
  assert.equal(chooseVector('实施方案','SW1上联GW1，SW1下联AP1。').kind,'network');
  assert.equal(chooseVector('网络拓扑','不涉及交换机连接。若审批通过则归档，否则退回。').kind,'bpmn');
  assert.equal(chooseVector('网络拓扑','本章不需要配图。'+source).needed,false);
  assert.equal(chooseVector('设备清单','设备包括交换机、路由器、防火墙。设备间未明确连接。').kind,'cards');
  const raw = '保留 work_order，链路采用 **2 * 10Gbps**。\n~~~mermaid\n'+source+'\n~~~';
  const {extractSource} = require('../src/shared/prompts/bidFigure.cjs');
  const sentence = '核心交换机上联边界防火墙，端口带宽为2×10Gbps。';
  const long = '前'.repeat(596)+sentence+'后'.repeat(12000);
  const selected = extractSource(long,sentence);
  assert(selected.includes(sentence) && selected.includes('\n…\n') && selected.length <= 10000);
  const text = drawingText(raw);
  assert.match(text,/work_order.*2×10Gbps/);
  assert(!text.includes('核心交换机'));
  assert.notEqual(chooseVector('方案',raw).kind,'network');
  checkParameters({label:'2×10Gbps'},text);
  assert.throws(()=>checkParameters({label:'210Gbps'},text),/数值/);
  assert.throws(()=>checkParameters({detail:'99.99%'},'实测可用率为99.9%。'),/数值/);
  const table = drawingText('|节点|数量|\n|---|---|\n|A1|20台|\n|A2|30台|\n|A3|40台|');
  checkParameters({detail:'20台'},table);
  assert(!table.includes('A120台'));
  const bars = {title:'数量',items:[1,2,3].map(i => ({label:'A'+i,detail:((i+1)*10)+'台'}))};
  await compose(bars,'bars','engineering',table);
  bars.items[0].detail='30台';
  await assert.rejects(compose(bars,'bars','engineering',table),/名称和数值/);
  const body = '依次提交申请、形式审查、通知申请人。';
  checkSteps(['提交申请','形式审查','通知申请人'],body);
  assert.throws(()=>checkSteps(['形式审查','提交申请','通知申请人'],body),/顺序/);
  const phases = ['需求确认','环境部署','联调测试','现场验收','资料移交'];
  const delivery = '云平台交付按' + phases.join('、') + '五个阶段顺序执行。';
  checkSteps(phases,delivery);
  for (const wrong of [['总体安排',...phases],phases.slice(1),phases.slice().reverse()]) {
    assert.throws(() => checkSteps(wrong,delivery),/流程步骤/);
    await assert.rejects(test({type:'flow',title:'云平台交付',rows:wrong.map(name=>({items:[name]}))},delivery),/流程步骤/);
  }
  checkSteps(phases.slice(1),delivery,4);
  checkSteps(phases.slice(1),delivery+'实施分为启动、验收两个阶段。');
  const deliveryDraft = {title:'交付流程',items:phases.map(label=>({label,detail:'阶段说明'}))};
  const extra = {label:'总体安排',detail:'交付五个阶段'};
  await assert.rejects(draw({title:'交付流程',content:delivery,kind:'flow',aiService:{
    collectJsonResponse:async()=>({...deliveryDraft,items:[extra,...deliveryDraft.items]}),
  }}),/流程步骤/);
  await assert.rejects(compose({...deliveryDraft,items:[...deliveryDraft.items,{...extra,detail:'超长说明'.repeat(6)}]},'flow','engineering',delivery),/第 6 项说明超过 20 字/);
  const fake = {title:'申请办理',items:['形式审查','提交申请','通知申请人'].map(label=>({label,detail:'步骤'}))};
  await assert.rejects(draw({title:fake.title,content:body,kind:'flow',aiService:{collectJsonResponse:async()=>fake}}),/顺序/);
  await assert.rejects(test({type:'flow',title:fake.title,rows:fake.items.map(({label})=>({items:[label]}))},body),/顺序/);
  const model = [{name:'work_log',columns:[{name:'log_id'}]}];
  checkSchema(model,'CREATE TABLE work_log (log_id BIGINT PRIMARY KEY)');
  assert.throws(()=>checkSchema(model,'CREATE TABLE work_log (order_id BIGINT PRIMARY KEY)'),/字段/);
  await assert.rejects(test({type:'sequence',title:'交互',actors:['客户端','虚构网关'],messages:[
    ['客户端','虚构网关','查询'],['虚构网关','客户端','返回','return']]},'客户端调用数据库，数据库返回结果。'),/参与方/);
  console.log('通过：图型选择、禁图、数值与单位、原文边界、拓扑直连和方向、流程顺序、时序参与方与 ER 标识符。');
}
verify().catch(error=>{console.error(error);process.exitCode=1;});

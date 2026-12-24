const assert = require('node:assert/strict');
const { __test__: { runRejectionItemCheck } } = require('../electron/services/rejectionCheckTask.cjs');
const { packLines } = require('../electron/services/rejectionSparseEvidence.cjs');

const pages = Number(process.env.REJECTION_PAGES || 1200);
const filler = '项目实施团队根据建设目标开展需求分析、配置管理、变更登记、日常维护与用户培训，完成验收和交付。'.repeat(20).slice(0,799);
const page = i => String(i).padStart(6,'0') + filler.slice(6) + '\n';
const serial = Array.from({ length:pages }, (_,i) => page(i)).join('');
const inline = Array.from({ length:pages }, (_,i) => filler.slice(0,390) + '现场编号' + i + filler.slice(398) + '\n').join('');
const distinct = inline.split('\n').map((s,i) => s && s+'版次'+(i%7)).join('\n');
const quote = '★集群虚IP切换时间不大于10秒。';
const response = '我方承诺集群虚IP切换耗时为9000毫秒。';

function unpack(data) {
  const { dictionary, sequence, runs, rows } = JSON.parse(data);
  if (runs) {
    const lines = new Array(rows.length + runs.reduce((sum,run)=>sum+run[2],0));
    for (const [start,step,count,id,prefix] of runs) {
      const [left,right] = Array.isArray(dictionary[id]) ? dictionary[id] : ['',dictionary[id]];
      for (let i=0;i<count;i++) {
        const line = start+i*step;
        assert.equal(lines[line],undefined);
        lines[line] = left + (prefix ? String(Number(prefix)+i).padStart(prefix.length,'0') : '') + right;
      }
    }
    let index = 0;
    for (let i=0;i<lines.length;i++) if (lines[i]===undefined) lines[i]=rows[index++];
    assert.equal(index,rows.length);
    return lines.join('\n');
  }
  return sequence.flatMap(item => {
    if (typeof item === 'string') return item;
    const [id, prefix, count] = item;
    const [left,right] = Array.isArray(dictionary[id]) ? dictionary[id] : ['',dictionary[id]];
    return Array.from({length:count}, (_,i) => left + (prefix ? String(Number(prefix) + i).padStart(prefix.length,'0') : '') + right);
  }).join('\n');
}

function mock({ status = 'met', evidence = response, invalid = false } = {}) {
  const calls = [];
  return { calls, async collectJsonResponse({ logTitle, messages }) {
    const prompt = messages[0].content;
    const req = JSON.parse(prompt.split('【要求】')[1].split(/\n【(?:全文证据|投标原文)/)[0]);
    calls.push({ logTitle, chars:prompt.length, packed:prompt.includes('dictionary') });
    if (logTitle === '缺项复核与评分定稿') {
      assert(!prompt.includes(filler));
      assert(prompt.includes('正文第'));
      return { requirementId:req.id, complianceMatrix:[{requirement:req.quote, status, response:'核对实际数值', evidence}] };
    }
    assert(['检索投标全文证据','重取未匹配的投标证据'].includes(logTitle));
    if (invalid) return { evidence:req.map(row => ({id:row.id,quotes:['文件里不存在的应答']})) };
    return { emptyIds:req.map(row => row.id) };
  } };
}

async function check(bidContent, options = {}, extra = {}) {
  const service = mock(options);
  const data = await runRejectionItemCheck(service,{mode:'special', tenderContent:quote, bidContent,...extra},()=>{});
  return { calls:service.calls, row:data.complianceMatrix.at(-1), data };
}

(async () => {
  for (const raw of [serial, page(17) + page(19) + page(19) + page(20) + '# 标题\n' + response,
    serial + '\n\n' + response + '\r\n' + serial, filler + '\n' + filler + '\n' + page(100)]) {
    assert.equal(unpack(packLines(raw)) === raw, true, '行号、顺序、交界和空行均须可逆');
  }
  assert.equal(packLines(distinct,22000,true),undefined);
  assert.equal(packLines(inline),undefined);
  for (const raw of [inline, ['007','008','011','11','12'].map(n=>filler+'流水号：'+n+'完成').join('\n') + '\n# 说明\n' + serial]) {
    assert.equal(unpack(packLines(raw,22000,true)) === raw,true,'行内编号的前导零、跳号和位宽变化均须可逆');
  }
  const second = await check(inline);
  assert.equal(second.row.status,'missing');
  assert.equal(second.calls.length,1);
  assert(second.calls[0].packed && second.calls[0].chars < 24000);
  const alias = response.replace('虚IP切换耗时','虚拟IP倒换时长');
  const related = await check(inline + alias,{evidence:alias});
  assert.equal(related.row.status,'met');
  assert.equal(related.calls.length,0,'唯一明确的换算应答在本地完成');
  assert.equal((await check(inline + response + '\n' + alias.replace('9000','18000'))).row.status,'unclear');
  const labels = Array.from({length:300}, (_,i) => '服务' + String.fromCharCode(0x4e20+i) + '切换时间');
  const tenderContent = ['|序号|重要性|指标项|指标要求|证明材料要求|', '|---|---|---|---|---|',
    ...labels.map((s,i) => '|' + (i+1) + '|★|' + s + '|' + s + '不大于10秒。|否|')].join('\n');
  const bid = Array.from({length:pages}, (_,i) => page(i) + (i < 299 ? '我方' + labels[i] + '为9秒。\n' : '')).join('');
  const packed = packLines(bid);
  assert(JSON.parse(packed).runs && packed.length < 8000);
  assert.equal(unpack(packed) === bid,true,'交错的模板行和指标必须可无损还原');
  for (const step of [2,3,5]) {
    const raw = Array.from({length:115},(_,i)=>page(i) + ('备注\n').repeat(step-1)).join('') +
      page(115)+page(116)+page(117)+'\n# 文件：说明\n'+page(12)+response;
    assert.equal(unpack(packLines(raw)) === raw,true);
  }
  const result = await check(bid,{}, {mode:'technical',tenderContent});
  assert.equal(result.data.complianceMatrix.length,300);
  assert.equal(result.data.complianceMatrix.filter(row => row.status === 'met').length,299);
  assert.equal(result.calls.length,1);
  assert(result.calls[0].packed && result.calls[0].chars < 24000);
  assert.equal(result.row.status,'missing');
  assert.equal(result.data.findings.length,1);
  assert.equal(result.data.findings[0].severity,'high');
  console.log({pages, calls:result.calls.length, chars:result.calls[0].chars});

  const combined = await check(serial + response + '\n我方承诺服务故障恢复耗时为12000毫秒。',{},
    {tenderContent:quote + '\n★服务故障恢复时间不大于10秒。\n★在线日志留存不少于90天。'});
  assert.deepEqual(combined.data.complianceMatrix.map(x=>x.status),['met','partial','missing']);
  assert.equal(combined.calls.length,1,'只有未定位项需要核验压缩全文');
  assert.equal(combined.data.findings.filter(x=>x.severity==='high').length,2);

  const ignored = await check(serial + response);
  assert.equal(ignored.row.status,'met');
  assert.equal(ignored.calls.length,0);
  const ambiguous = await check(serial + '集群虚IP切换时间不大于10秒。');
  assert.equal(ambiguous.row.status,'unclear','只有要求复述时不能判缺失或满足');
  assert(ignored.row.evidence.includes(response));
  const conflicting = await check('我方集群虚IP切换时间为9秒。\n' + distinct + '我方集群虚IP切换耗时为12000毫秒。');
  assert.equal(conflicting.row.status,'unclear','明确的直接应答也须检查文末同义指标反例');
  const invalid = await check(serial,{invalid:true});
  assert.equal(invalid.row.status,'unclear');
  assert.equal(invalid.calls.length,2);
  assert(invalid.calls.every(call => call.packed && call.chars < 24000),'重取不得回传整本标书');

  const unknown = await check(distinct);
  assert.equal(unknown.row.status,'unclear');
  assert.equal(unknown.calls.length,0);
  assert.match(unknown.row.response,/仅复核此项/);
  assert(!unknown.row.evidence.includes('未检索到可读的提交证据'));
  assert.equal(unknown.data.findings.length,0);
  const full = await check(distinct,{}, {recheckId:unknown.row.id});
  assert(full.calls.length >= 32 && full.calls.every(call => !call.packed),'手动单项复核遍历原文');
  assert.equal(full.row.status,'missing');
  const positive = await check(distinct + response);
  assert.equal(positive.calls.length,0);
  assert.equal(positive.row.status,'met');
  assert(positive.row.evidence.includes(response));
  const low = response.replace('9000','12000');
  const negative = await check(distinct + low,{status:'partial',evidence:low});
  assert.equal(negative.row.status,'partial');
  assert.equal(negative.data.findings[0].severity,'high');
  assert.equal(negative.calls.length,0);
  // 只有小节标题指明是实际响应时仍需模型及引文同时核验。
  const indirect = distinct + '## 技术应答\n' + response.replace('我方承诺','');
  assert.equal((await check(indirect,{evidence:'另一台设备为9秒'})).row.status,'unclear');
  assert.equal((await check(indirect.replace('9000','12000'),{evidence:low.replace('我方承诺','')})).row.status,'unclear','模型结论与数值不一致');
  const normal = await check(indirect,{evidence:response.replace('我方承诺','')});
  assert.equal(normal.calls.length,1);
  assert.equal(normal.row.status,'met');
  for (const [value,status] of [['1.001秒','met'],['1001毫秒','met'],['1.002秒','partial']]) {
    const item=await check('我方承诺集群虚IP切换耗时为'+value+'。',{}, {tenderContent:quote.replace('10秒','1001毫秒')});
    assert.equal(item.row.status,status);
    assert.equal(item.calls.length,0);
  }
  assert.equal((await check('我方承诺集群虚IP切换耗时为1.001秒。',{}, {tenderContent:quote.replace('不大于10秒','小于1001毫秒')})).row.status,'partial');
  for (const content of [response + '\n' + distinct + low, distinct + response + '\n但仅限测试环境。',
    distinct + '## 参考示例\n' + response, distinct + '集群虚IP切换时间不大于10秒。']) {
    assert.equal((await check(content)).row.status,'unclear');
  }
  const proof = await check(distinct,{}, {tenderContent:quote + '\n投标时须提交检测报告。'});
  assert(proof.calls.length >= 32,'证明材料仍需逐段检索');
  console.log('通过：重复行还原、单项节省、末页别名与时间换算、矛盾应答、伪引用、完整复核及证明范围。');
})().catch(error => { console.error(error); process.exitCode=1; });


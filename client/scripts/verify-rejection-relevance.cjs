const assert = require('node:assert/strict');
const { reviewMismatch } = require('../src/shared/utils/rejectionRelevance.mjs');
const { createTaskService } = require('../electron/services/taskService.cjs');
const { createDocumentSignature } = require('../electron/services/rejectionCheckStore.cjs');

const gear = '|序号|货物名称|数量|\n|---|---|---|\n|1|核心交换机|1|\n|2|边界防火墙|1|\n|3|网络审计系统|2|';
const text = Array.from({length:120}, (_,i)=>'园区网络需要检测边缘流量并记录异常访问'+String.fromCharCode(0x4e00+i)+'路由策略日志，支持安全防护。').join('\n');
const unrelated = '# 智能资源管理系统\n' + '支持安全防护。建设知识管理平台和语料整理平台，提供标准的数据审核流程及检索功能。'.repeat(40);
const procurement = '项目编号：NET-2026-01\n项目名称：园区网络安全采购项目\n'+gear+'\n'+text;
assert.match(reviewMismatch(procurement,unrelated),/3 个采购名称/);
assert.match(reviewMismatch(procurement,'项目编号：NET-2026-02\n'+text),/项目编号不一致/);
assert.match(reviewMismatch('项目名称：校园图书馆修缮工程','项目名称：蔬菜配送服务'),/项目名称不同/);
assert.equal(reviewMismatch(procurement,'项目编号：ＮＥＴ—２０２６—０１\n'+text),'');
assert.equal(reviewMismatch(procurement,'项目编号：NET-2026-01\n分包说明'),'');
assert.equal(reviewMismatch(procurement,'投标文件\n'+text.slice(0,500)),'');
assert.equal(reviewMismatch(procurement,unrelated+'\n核心交换机配置明细'),'');
assert.equal(reviewMismatch('应提供证明文件','资料详见附件'),'');
assert.equal(reviewMismatch(procurement,''),'');
assert.equal(reviewMismatch('项目编号：NET-2026-01\n'+text, '项目编号：NET-2026-01\n'+unrelated),'');
assert.match(reviewMismatch(text,unrelated),/片段/);

let calls = 0;
const docs = { tenderDocument:{content:procurement}, bidDocument:{content:unrelated} };
const service = createTaskService({
  aiService:{ collectJsonResponse(){ calls++; } },
  rejectionCheckStore:{ loadRejectionCheck:()=>docs, createDocumentSignature },
});
for (const mode of ['technical','special','full']) {
  assert.throws(()=>service.startRejectionCheck({checkOptions:{mode},runOptions:{rejectionCheck:true}}), /采购名称/);
}
assert.throws(()=>service.startRejectionItemsExtraction({}), /采购名称/);
assert.throws(()=>service.startRejectionCheck({confirmedPair:{bid:'stale',tender:'stale'}}), /文件已变化/);
assert.equal(service.peekActiveTasks().length,0);
assert.equal(calls,0);
console.log('通过：采购清单、项目编号、项目名称、正文相关性、分包、三种模式与解析前拦截、文件变化后确认失效。');

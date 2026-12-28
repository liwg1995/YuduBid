// 运行真实正文生成、扩写和 Word 导出，用内存项目及固定响应验证表格策略。
const assert = require('node:assert/strict');
const Zip = require('adm-zip');
const { runContentGenerationTask } = require('../electron/services/contentGenerationTask.cjs');
const { buildDocxResult } = require('../electron/services/exportService.cjs');

const table = '|工况|温度|通过率|\n|:--|--:|---|\n|低温\\|启动|-20.5 ℃|95%|\n|常温|+20.5 ℃|95%|';
const original = '按约定实施验收，记录原始数据及判定依据。'.repeat(15) + '\n\n' + table;
async function generate(response, { options, chapter, expand, plans, anchor } = {}) {
  const generationOptions = {
    tableRequirement: 'none', enableConsistencyAudit: false, useSvgImages: false, useAiImages: false,
    imageQuantity: 0, contentConcurrency: 1, ...options,
  };
  const item = { id: '1', title: '交付要求', content: original, ...chapter };
  const state = {
    workflowKind: 'technical-plan', contentGenerationOptions: generationOptions,
    outlineData: { outline: [item, { id: '2', title: '其余章节', content: table }] },
    globalFacts: [{ id: 'a', title: '交付', content: '按约定验收交付。' }], globalFactsTask: { status: 'success' },
    contentGenerationTask: { status: 'success' }, contentGenerationPlans: plans,
    contentGenerationSections: { '1': { id: '1', status: 'success', content: original } },
  };
  const requests = [];
  await runContentGenerationTask({
    workspaceStore: { loadTechnicalPlan: () => state, updateTechnicalPlan: patch => Object.assign(state, patch) },
    configStore: { load: () => ({}) },
    aiService: {
      collectJsonResponse: async request => {
        if (request.logTitle.startsWith('正文扩写-')) {
          requests.push(request.messages);
          return request.normalizer({ operation: anchor ? 'replace' : 'insert', anchor: anchor || 'end', content: response });
        }
        return request.normalizer({ table: { needed: true, purpose: '对比' } });
      },
      chat: async request => {
        requests.push(request.messages);
        return typeof response === 'function' ? response(requests.length) : response;
      },
    },
    updateTask: task => task,
    payload: { generationOptions, ...(expand ? { expandOnly: true, targetItemIds: ['1'] } : { targetItemId: '1', regenerate: true }) },
  });
  const [current, other] = state.outlineData.outline;
  const section = state.contentGenerationSections['1'];
  assert.equal(other.content, table);
  assert.equal(current.content, section.content);
  return { ...section, requests, plans: state.contentGenerationPlans, current, logs: state.contentGenerationTask.logs };
}

async function verify() {
  const source = '按以下指标复核。\n\n' + table + '\n\n名称 | 期限\n--- | ---\n安装 | 10 天\n\n保留尾注。';
  const result = await generate(source);
  assert.equal(result.status, 'success', result.error);
  assert.equal(result.requests.length, 1);
  assert.match(JSON.stringify(result.requests), /本节不要输出 Markdown 表格/);
  assert.equal(result.content, '按以下指标复核。\n\n- 工况为低温\\|启动，温度为-20.5 ℃，通过率为95%\n- 工况为常温，温度为+20.5 ℃，通过率为95%\n\n- 名称为安装，期限为10 天\n\n保留尾注。');
  const output = await buildDocxResult({ documentScope: 'bid', exportMode: 'basic', outline: [result.current] });
  const xml = new Zip(output.buffer).readAsText('word/document.xml');
  assert.doesNotMatch(xml, /<w:tbl>/);
  assert.match(xml, /低温\|启动[\s\S]*-20\.5 ℃[\s\S]*95%[\s\S]*\+20\.5 ℃[\s\S]*95%[\s\S]*10 天/);

  const protectedText = '判断条件 |x-y| < 3，A | B 为分支标识。\n\n~~~txt\n' + table + '\n~~~';
  assert.equal((await generate(protectedText)).content, protectedText);
  for (const tableRequirement of [undefined, 'light', 'moderate', 'heavy']) {
    const allowed = await generate(table, { options: { tableRequirement } });
    assert.equal(allowed.content, table);
    if (tableRequirement === 'heavy') {
      const retry = await generate(source, { plans: allowed.plans });
      assert.equal(retry.content, result.content);
      assert.match(JSON.stringify(retry.requests), /本节不要输出 Markdown 表格/);
    }
  }
  for (const section_purpose of ['business', 'pricing']) {
    assert.equal((await generate(table, { chapter: { section_purpose } })).content, table);
  }
  const summary = '概'.repeat(500) + '\n\n' + table;
  const overview = await generate(summary, {
    chapter: { title: '技术概述' }, options: { overviewOverrides: { '1': { words: 500, table: true } } },
  });
  assert.equal(overview.content, summary);

  const retry = await generate(attempt => attempt === 1 ? '![无效图片](missing.png)' : source);
  assert.equal(retry.requests.length, 2);
  assert.equal(retry.content, result.content);
  assert.doesNotMatch(JSON.stringify(retry.requests[1]), /只输出文字、列表和表格/);

  const failed = await generate(table + '\n|缺列|1|');
  assert.equal(failed.status, 'error');
  assert.match(failed.error, /无法逐项转为文字/);
  assert.equal(failed.content, original);

  const addition = await generate(source, { expand: true });
  assert.equal(addition.requests.length, 1);
  assert.equal(addition.content, original + '\n\n' + result.content);
  const replaceTable = await generate('低温工况核对数据。', { expand: true, anchor: '-20.5 ℃' });
  assert.equal(replaceTable.content, original);
  assert.match(replaceTable.logs.join('\n'), /扩写替换位置包含原表/);
  const replaceText = await generate('逐项验收并记录。', { expand: true, anchor: '按约定实施验收' });
  assert.equal(replaceText.content, '逐项验收并记录。\n\n' + table);
  console.log('禁表设置验证通过，覆盖真实正文任务、历史编排、重试、原表保护、扩写和 Word 写入。');
}
verify().catch(error => { console.error(error); process.exitCode = 1; });

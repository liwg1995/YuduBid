// 使用临时中文工作区、真实 SQLite 和 Electron 图形渲染，模型只返回固定的本地测试数据。
const root = require('./bid-test-directory.cjs')(__filename, '可研配图-');
const { app } = require('electron');
app.setPath('userData', root);
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { reviewed } = require('./figure-review-fixture.cjs');
const { getGeneratedImagesDir } = require('../electron/utils/paths.cjs');
const { createFeasibilityReportStoreRouter } = require('../electron/services/feasibilityReportStoreRouter.cjs');
const { createFeasibilityReportTaskService } = require('../electron/services/feasibilityReportTaskService.cjs');
const { figureBlocks } = require('../src/shared/utils/figureDocument.mjs');
const { digest } = require('../electron/services/bidFigure.cjs');

const settings = { useAiImages: false, useTechnicalDiagrams: false, useMermaidImages: false };
const topics = ['环境改善', '产业发展', '人员培训', '生产保障'];
const svg = { title: '建设目标', items: topics.map(label => ({ label, detail: '推进' + label })) };
const visio = { type: 'flow', title: '评审流程', rows: ['受理申请', '方案评审', '资料归档'].map(label => ({ items: [label] })) };
const goals = '项目建设围绕' + topics.join('、') + '。建设目标明确。';
const flow = '首先受理申请，然后方案评审，最后资料归档。';

async function run() {
  const store = createFeasibilityReportStoreRouter({ app });
  const projectId = store.createProject({ projectName: '本地可研验证' }).project.id;
  const read = () => store.loadState({ projectId });
  const chapters = () => read().outlineData.outline;
  const calls = [];
  let nextBody, onFigure, review, providerAttempts, image;
  const aiService = {
    async chat({ messages }) {
      const prompt = messages.at(-1).content;
      if (prompt.includes('待审校正文')) {
        const content = prompt.match(/待审校正文：\n([\s\S]*?)\n\n重点处理/)[1];
        assert(!content.includes('yibiao-asset:'), '审校不得向模型发送本地图片资源地址');
        return review(content);
      }
      return nextBody(prompt);
    },
    async collectJsonResponse(request) {
      calls.push(request.logTitle || '编排');
      if (request.logTitle === '配图正文复核') return reviewed(svg);
      if (request.logTitle === 'SVG 配图' || request.logTitle === 'Visio 配图') {
        const data = onFigure(request.logTitle);
        request.validator?.(data);
        return data;
      }
      return { image: { needed: true, title: '项目场景', prompt: '场景' } };
    },
    getImageModelAvailability: () => ({ available: true }),
    async generateImage() {
      providerAttempts++;
      return image();
    },
  };
  const service = createFeasibilityReportTaskService({ feasibilityReportStore: store, aiService });
  function initialize(titles, options) {
    calls.length = 0;
    nextBody = () => goals;
    review = content => content.replace('目标明确', '目标清晰');
    onFigure = title => title === 'SVG 配图' ? svg : visio;
    providerAttempts = 0;
    image = () => { throw Object.assign(Error('敏感请求内容'), { status: 401, retryable: false }); };
    store.saveOutline({ projectId, outlineData: { outline: titles.map((title, i) => ({ id: 's' + i, title })) } });
    store.saveKeyParameters({ projectId, markdown: '已确认建设目标' });
    store.saveContentGenerationOptions({ projectId, contentGenerationOptions: { ...settings, ...options } });
  }
  async function task(payload = {}, status = 'success', manualReview = false) {
    assert(!service.hasActiveTask(projectId));
    if (manualReview) service.startHumanWriting({ projectId, ...payload });
    else service.startContent({ projectId, ...payload });
    assert(service.hasActiveTask(projectId));
    const until = Date.now() + 45000;
    while (service.hasActiveTask(projectId) && Date.now() < until) await delay(10);
    const state = read();
    const result = manualReview ? state.humanWritingTask : state.contentTask;
    assert.equal(result.status, status, result.logs.join('\n'));
    return result;
  }
  function asset(item, format) {
    const [block] = figureBlocks(item.content);
    assert(block?.block.includes('yibiao-illustration:' + format), read().contentTask.logs.join('\n'));
    const image = path.join(getGeneratedImagesDir(app), path.basename(block.url));
    assert(fs.readFileSync(image).subarray(1, 4).equals(Buffer.from('PNG')));
    const meta = JSON.parse(fs.readFileSync(image.replace(/\.png$/, '.json'), 'utf8'));
    assert.equal(meta.sourceHash, digest(item.content));
    if (format === 'svg') assert(fs.readFileSync(image.replace(/\.png$/, '.svg'), 'utf8').includes('<svg'));
    else assert.equal(meta.draft.type, 'flow');
    return block.block;
  }
  assert.throws(() => service.startContent({ projectId: '../' + projectId }), /项目 ID/);
  initialize(['建设目标'], {});
  await task();
  assert.deepEqual(calls, []);
  initialize(['建设目标', '重复目标', '编制依据'], { useSvgImages: true, autoReview: true });
  let result = await task();
  const first = chapters()[0];
  const block = asset(first, 'svg');
  assert(first.content.includes('目标清晰'));
  assert.equal(first.content_source, 'humanized');
  assert.equal(result.stats.images.svg.success, 1);
  assert.equal(result.stats.images.svg.skipped, 2);
  assert.deepEqual(figureBlocks(chapters()[1].content), []);
  assert(!calls.includes('编排'));
  review = content => content.replace('目标清晰', '目标明确');
  await task({ sectionIds: ['s0'] }, 'success', true);
  assert(chapters()[0].content.includes(block));
  const valid = chapters()[0].content;
  review = content => content.replace(/【保留原图位置\d+】/, '');
  await task({ sectionIds: ['s0'] }, 'error', true);
  assert.equal(chapters()[0].content, valid);

  initialize(['审批步骤', '编制依据'], { useVisioImages: true });
  nextBody = () => flow;
  onFigure = () => { service.pauseContent({ projectId }); return visio; };
  result = await task({}, 'paused');
  assert.equal(result.stats.images.visio.success, 1, result.logs.join('\n'));
  const prior = asset(chapters()[0], 'visio');
  await task();
  assert(chapters()[0].content.includes(prior));
  assert.equal(calls.filter(title => title === 'Visio 配图').length, 1);
  nextBody = () => '![错误图](yibiao-asset://generated-images/other.png)';
  await task({ sectionIds: ['s0'] }, 'error');
  assert(chapters()[0].content.includes(prior));

  initialize(['建设目标', '建设安排'], { useSvgImages: true, useAiImages: true, maxAiImages: 1 });
  let attempts = 0;
  onFigure = () => ++attempts === 1 ? { title: '缺少条目' } : svg;
  result = await task();
  assert.equal(attempts, 2);
  assert.equal(result.stats.images.ai.failed, 1);
  assert.equal(providerAttempts, 1);
  assert(!result.logs.join('').includes('敏感请求内容'));
  asset(chapters()[0], 'svg');

  initialize(['建设场景', '补充场景'], { useAiImages: true, maxAiImages: 1 });
  image = () => {
    if (providerAttempts === 1) throw Object.assign(Error('暂时不能连接'), { status: 503, retryable: true });
    return { asset_url: 'yibiao-asset://generated-images/ai-test.png' };
  };
  result = await task();
  assert.equal(providerAttempts, 2);
  assert.equal(result.stats.images.ai.success, 1);
  assert.equal(calls.filter(title => title === '编排').length, 1);

  initialize(['建设目标'], { useSvgImages: true });
  onFigure = () => ({ title: '缺少条目' });
  result = await task();
  assert.equal(result.stats.images.svg.failed, 1);
  assert.equal(calls.filter(title => title === 'SVG 配图').length, 3);
  assert.equal(chapters()[0].content, goals);
  assert(result.logs.some(line => line.includes('已保留正文')));

  initialize(['协作架构'], { useSvgImages: true, useVisioImages: true });
  nextBody = () => '项目由环境改善、产业发展、人员培训、生产保障模块组成。';
  onFigure = title => {
    if (title === 'Visio 配图') throw Error('图稿校验没有通过');
    return svg;
  };
  result = await task();
  assert.equal(result.stats.images.visio.failed, 1);
  assert.equal(result.stats.images.svg.success, 1, result.logs.join('\n'));
  asset(chapters()[0], 'svg');

  initialize(Array(7).fill('建设目标'), { useSvgImages: true });
  let sequence = 0;
  nextBody = () => '第' + (++sequence) + '项。' + goals;
  result = await task({ sectionIds: ['s0', 's1', 's2', 's3', 's4', 's5'] });
  assert.equal(result.stats.images.svg.success, 6);
  result = await task();
  assert.equal(result.stats.images.svg.skipped, 1);
  assert.equal(calls.filter(title => title === 'SVG 配图').length, 6);
  assert.equal(chapters().filter(item => figureBlocks(item.content).length).length, 6);
  await task({ sectionIds: ['s0'] });
  assert.equal(chapters().filter(item => figureBlocks(item.content).length).length, 6, '重写单节仅释放本节原有名额');
  console.log('可研配图通过真实本地 SVG、Visio、图稿校验重试、按需去重、暂停续写、原图保护及失败保留验证');
}
app.on('window-all-closed', () => {});
app.whenReady().then(run).then(() => app.exit(0), error => { console.error(error); app.exit(1); });

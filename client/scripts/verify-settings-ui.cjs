// 构建后执行 node scripts/verify-settings-ui.cjs。支持 SETTINGS_THEME=modern-dark、SETTINGS_SHOTS=截图目录。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const root = require('./bid-test-directory.cjs')(__filename, '设置桌面-');
const { app, BrowserWindow, ipcMain, session, protocol } = require('electron');
const client = path.resolve(__dirname, '..');
app.setPath('userData', root);
app.setAppPath(client);
protocol.registerSchemesAsPrivileged([{ scheme: 'yibiao-asset', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const shots = process.env.SETTINGS_SHOTS;
const themes = ['modern-dark', 'modern-light', 'classic-classic', 'classic-aurora', 'classic-dark'];
const tabs = {
  general: '通用', appearance: '界面与外观', 'text-model': '文本模型', 'image-model': '生图模型',
  'file-parser': '文件解析', features: '功能管理', skills: '技能管理', usage: '用量统计', about: '关于',
};

function sampleConfig(config) {
  for (const kind of ['text', 'image']) {
    const profiles = config[kind + '_model_profiles'];
    const sources = kind === 'text'
      ? [['日常写作', 'deepseek'], ['长文分析', 'longcat'], ['技术评审', 'agnes-ai-cn']]
      : [['方案配图', 'agnes-ai-cn'], ['本地插画', 'ollama'], ['工作流生图', 'comfyui']];
    sources.push(['星辰', 'custom', 'https://maas-api.cn-huabei-1.xf-yun.com/v1'],
      ['自建接口', 'custom', 'https://api.openai.com.example.invalid/v1']);
    const entries = sources.map(([name, provider, baseUrl], i) => ({
      id: kind + i, name, models: [], config: { ...profiles[provider], provider, ...(baseUrl ? { base_url: baseUrl } : {}),
        status: i === 0 ? 'available' : 'untested',
        tested_at: i === 0 ? new Date(Date.now() - 7200000).toISOString() : '' },
    }));
    config[kind + '_model_presets'] = { active_id: entries[0].id, entries };
  }
  config.text_model_provider = 'deepseek';
  config.image_model = config.image_model_presets.entries[0].config;
  return config;
}

function sampleStorage() {
  const groups = [
    ['legacy', '历史遗留文件', '已无数据库引用的知识库文档和资信图片', [['知识库残留文档', 36], ['资信库残留图片', 8]]],
    ['temporary', '临时、缓存、日志', '可重新产生的页面缓存和开发日志', [['页面缓存', 137], ['开发日志', 39]]],
    ['protected', '保留的数据', '业务资料、配置、数据库、智能体会话和更新文件', [['业务与运行数据', 684]]],
  ].map(([id, label, description, values]) => {
    const items = values.map(([name, size], i) => ({ id: id + i, label: name, description: '', bytes: size * 1024 ** 2 }));
    return { id, label, description, items, bytes: items.reduce((sum, item) => sum + item.bytes, 0) };
  });
  return { groups, totalBytes: groups.reduce((sum, group) => sum + group.bytes, 0), scannedAt: new Date().toISOString() };
}

function samplePreview() {
  const items = ['系统架构.svg', '数据同步流程.svg', '培训计划.docx', '投标方案.docx'].map((name, i) => {
    const bytes = (i + 1) * 512 * 1024;
    return { id: 'sample-' + i, project: '信息化建设项目', bytes, kind: i < 2 ? 'image' : 'temporary',
      reason: i === 3 ? '最近 7 天内修改' : '', files: [{ name, bytes }] };
  });
  return { token: 'preview-only', items };
}

function sampleStats(_event, range) {
  const trend = [18, 32, 25, 44, 29, 37, 58, 41, 64, 46, 48, 75, 52, 62].map((requests, i) => ({
    date: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10), requests,
    prompt_tokens: requests * 1425, completion_tokens: requests * 604, total_tokens: requests * 2029,
    reasoning_tokens: requests * 128,
  }));
  const sum = key => trend.reduce((n, row) => n + row[key], 0);
  const requests = sum('requests');
  const totals = { requests, prompt_tokens: sum('prompt_tokens'), completion_tokens: sum('completion_tokens'),
    total_tokens: sum('total_tokens'), reasoning_tokens: sum('reasoning_tokens'), cache_reported_requests: requests, cached_tokens: requests * 264 };
  const by_model = [['DeepSeek', 'deepseek-v4-flash', requests - 203], ['LongCat', 'LongCat-2.0', 137], ['Agnes', 'agnes-ai', 66]]
    .map(([provider, model, count]) => ({ provider, model, requests: count, total_tokens: count * 2029 }));
  return { version: 1, totals, trend: range === '7d' ? trend.slice(-7) : trend, daily: trend, by_model };
}

async function run() {
  const selected = process.env.SETTINGS_THEME ? [process.env.SETTINGS_THEME] : themes;
  assert(selected.every(theme => themes.includes(theme)), '未知主题，可选 ' + themes.join('、'));
  if (shots) fs.mkdirSync(shots, { recursive: true });
  await app.whenReady();
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => done({ cancel: true }));
  const win = new BrowserWindow({ show: false, width: 1360, height: 860, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), contextIsolation: true, backgroundThrottling: false } });
  const web = win.webContents;
  web.setWindowOpenHandler(() => ({ action: 'deny' }));
  require('../electron/ipc/index.cjs').registerIpcHandlers({ app, mainWindow: win });
  function mock(channel, handler) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }
  mock('app:get-version', () => require(path.join(client, 'package.json')).version);
  mock('app:get-latest-version', () => null);
  mock('app:get-release-history', () => []);
  mock('agent:get-status', () => ({ enabled: false }));
  mock('usage-stats:get-summary', sampleStats);
  mock('storage:get-usage', sampleStorage);
  mock('storage:preview-bid-files', samplePreview);
  const unexpected = [];
  for (const channel of ['app:open-external', 'app:download-release-installer', 'app:install-downloaded-release',
    'storage:trash-bid-files', 'storage:clean', 'usage-stats:clear', 'config:save',
    'config:list-models', 'config:test-text-model', 'config:get-model-info', 'config:get-model-capabilities']) {
    mock(channel, () => { unexpected.push(channel); throw Error('设置预览不应触发 ' + channel); });
  }
  const js = code => web.executeJavaScript(code, true);
  const wait = async condition => {
    for (let i = 0; i < 120; i++) {
      if (await js('Boolean(' + condition + ')')) return;
      await pause(40);
    }
    throw Error('等待超时 ' + condition + '\n' + await js('document.body.innerText.slice(-500)'));
  };
  const html = path.join(client, 'dist/index.html');
  await win.loadFile(html);
  const config = sampleConfig(await js('window.yibiao.config.load()'));
  mock('config:load', () => config);
  const failures = [];
  const click = async expression => {
    await wait(`(${expression}) && !(${expression}).disabled`);
    await js(`(${expression}).click()`);
  };
  const fill = (selector, value) => js(`(() => {
    const input = one('${selector}');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const button = (scope, label) =>
    `Array.from(document.querySelectorAll('${scope} button')).find(el => el.innerText.trim() === '${label}')`;
  const resize = async (width, height) => {
    win.setContentSize(width, height);
    await wait(`innerWidth === ${width} && innerHeight === ${height}`);
  };
  for (const theme of selected) {
    const [appearance, mode] = theme.split('-');
    win.setContentSize(1360, 860);
    await js(`localStorage.setItem('yudubid-modern-welcome-v2','seen');
      localStorage.setItem('yudubid-ui-appearance','${appearance}');
      localStorage.setItem('${appearance === 'modern' ? 'yudubid-modern-theme' : 'yudubid-ui-theme'}','${mode}');
      localStorage.setItem('yibiao-settings-active-tab','general')`);
    await win.loadFile(html, { query: { section: 'settings' } });
    await js(`window.one = s => document.querySelector(s);
      window.byTab = (id, label) => one('.settings-page [data-setting-tab="' + id + '"]') ||
        Array.from(document.querySelectorAll('.modern-settings-index nav button,.settings-tab')).find(b => b.innerText.trim() === label);
      true`);
    await wait("byTab('general','通用') && !byTab('general','通用').disabled");
    assert.equal(await js('document.documentElement.dataset.uiAppearance'), appearance);
    assert.equal(await js('document.documentElement.dataset.uiTheme'), mode);

    const checkUsage = async (days, reduced = false) => {
      await wait(`document.querySelectorAll('.usage-trend-point-group').length === ${days}`);
      const { line, bars, systemReduced } = await js(`(() => {
        const animated = el => {
          const style = getComputedStyle(el);
          return style.animationName !== 'none' && parseFloat(style.animationDuration) > 0;
        };
        const usage = one('.pref-usage');
        // 让每个延迟填充的条形和趋势图都停在终帧，再测实际宽度和截图。
        for (const animation of usage.getAnimations({ subtree: true })) {
          if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
        }
        const bars = [...usage.querySelectorAll('.pref-model-usage')].map(row => {
          const fill = row.querySelector('.pref-share i');
          return {
            model: row.querySelector('strong').textContent,
            color: getComputedStyle(fill).backgroundColor,
            label: getComputedStyle(row.querySelector('b')).color,
            width: fill.getBoundingClientRect().width,
            track: fill.parentElement.getBoundingClientRect().width,
            animated: animated(fill),
          };
        });
        return { line: animated(one('.usage-trend-line')), bars, systemReduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
      })()`);
      const expected = sampleStats(null, days + 'd');
      const motion = !systemReduced && !reduced;
      assert.equal(line, motion, theme + ' 趋势线动效');
      assert.equal(bars.length, expected.by_model.length);
      assert.equal(new Set(bars.map(bar => bar.color)).size, bars.length, theme + ' 各模型用量条须分色');
      for (const bar of bars) {
        const name = theme + ' ' + bar.model;
        const model = expected.by_model.find(item => item.model === bar.model);
        assert(model, name + ' 应显示统计中的模型');
        assert.equal(bar.label, bar.color, name + ' 用量数字与条形应同色');
        assert.equal(bar.animated, motion, name + ' 用量条动效');
        assert(bar.track > 0 && Math.abs(bar.width - bar.track * model.total_tokens / expected.totals.total_tokens) < 1,
          name + ' 条形终态应与实际占比一致');
      }
    };

    const inspect = async name => {
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      await pause(shots ? 210 : 60);
      const invalid = await js(`[...document.querySelectorAll('.settings-page,.pref-tabs,.pref-index,.modern-settings-board,.modern-settings-body,.settings-page-scroll,.settings-model-library,.settings-page-section,[role=dialog],.settings-model-editor-body,.storage-space-body,.bid-storage-list,.modern-settings-heading')]
        .filter(el => el.offsetWidth && el.scrollWidth > el.clientWidth + 2)
        .map(el => [el.className, el.scrollWidth, el.clientWidth])`);
      const outside = await js(`[...document.querySelectorAll('.settings-page,[role=dialog]')]
        .filter(el => {
          const r = el.getBoundingClientRect();
          return r.width <= 0 || r.height <= 0 || r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
        }).map(el => [el.className, el.getBoundingClientRect().toJSON()])`);
      invalid.push(...outside);
      if (invalid.length) failures.push([theme, name, invalid]);
      if (shots) fs.writeFileSync(path.join(shots, theme + '-' + name + '.png'), (await web.capturePage()).toPNG());
    };
    const selectTab = async id => {
      const tab = `byTab('${id}','${tabs[id]}')`;
      await wait(`${tab}?.getClientRects().length`);
      await click(tab);
      await wait(`${tab}.ariaSelected === 'true' && one('.pref-heading h1')?.innerText === '${tabs[id]}' && one('.settings-model-library,.settings-page-section')`);
    };
    for (const id of Object.keys(tabs)) {
      await selectTab(id);
      if (id === 'appearance') await wait(`one('.appearance-choice[aria-checked=true] .appearance-preview.is-${appearance}')`);
      if (id === 'usage') await checkUsage(14);
      await inspect(id);
      if (id === 'general') {
        await click("one('.settings-model-routing input')");
        await click("one('.settings-routing-model input')");
        await wait("one('.settings-routing-model.is-selected')");
        await inspect('routing');
        await click("one('.settings-routing-rules summary')");
        await wait("one('.settings-routing-rules[open]')");
        await js("one('.settings-routing-rules').scrollIntoView({block:'nearest',behavior:'instant'})");
        await inspect('routing-rules');
        await click("one('.settings-routing-model.is-selected input')");
        await click("one('.settings-model-routing input')");
        await wait("!one('.settings-routing-details')");
        await click(button('.settings-page', '管理存储空间'));
        await click("one('.storage-space-group-toggle')");
        await wait("one('.storage-space-items')");
        await inspect('storage');
        await click("one('.storage-space-group .danger-action')");
        await wait("one('.storage-confirm-dialog')");
        await inspect('storage-confirm');
        await click(button('.storage-confirm-dialog', '取消'));
        await wait("!one('.storage-confirm-dialog')");
        await click(button('.storage-space-dialog', '预览方案清理'));
        await click("one('.bid-storage-item input')");
        await wait("one('.bid-storage-item input:checked')");
        await inspect('storage-review');
        await click(button('.bid-storage-dialog', '返回存储空间'));
        await click(button('.storage-space-dialog', '关闭'));
        await wait("!one('.storage-space-dialog')");
      }
      if (id.endsWith('-model')) {
        const kind = id.split('-')[0];
        const symbols = await js(`[...document.querySelectorAll('.settings-model-card .settings-model-symbol')].map(el => {
          const img = el.querySelector('img');
          return {
            symbol: el.dataset.brand || el.querySelector('.settings-model-initial')?.textContent,
            kind: el.dataset.kind, badge: !!el.querySelector('.settings-model-kind svg'),
            local: img ? !!img.naturalWidth && /^(data|file):/.test(img.src) : !el.dataset.brand,
          };
        })`);
        const expected = kind === 'text' ? ['deepseek', 'longcat', 'agnes-ai-cn'] : ['agnes-ai-cn', 'ollama', 'comfyui'];
        expected.push('xfyun', '自');
        assert.deepEqual(symbols, expected.map(symbol => ({ symbol, kind, badge: true, local: true })),
          theme + ' 应显示本地品牌图标、未知域名的首字和对应模型类型角标');
        await fill('.settings-model-search input', id === 'text-model' ? '长文分析' : '本地插画');
        await wait("document.querySelectorAll('.settings-model-card').length === 1");
        await fill('.settings-model-search input', '');
        await wait(`document.querySelectorAll('.settings-model-card').length === ${expected.length}`);
        await click("one('.settings-model-card-actions button')");
        await wait("one('.settings-model-editor')");
        await inspect(id + '-edit');
        assert.equal(await js("one('.settings-model-editor .settings-model-symbol')?.dataset.kind"), kind);
        if (id === 'text-model') {
          await click("one('.settings-model-advanced-toggle')");
          await wait("one('.settings-model-advanced-toggle').ariaExpanded === 'true'");
          await js("one('.settings-model-advanced-header').scrollIntoView({block:'center', behavior:'instant'})");
          await inspect(id + '-advanced');
        }
        if (id === 'image-model') {
          await click("one('.settings-model-editor .settings-notice-link')");
          await wait("one('.pref-help')");
          await inspect('model-notice');
          assert(await js(`(() => {
            const button = one('.pref-help .release-detail-close');
            const { x, y, width, height } = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
          })()`), '模型说明被编辑窗口遮挡');
          await click("one('.pref-help .release-detail-close')");
          await wait("!one('.pref-help')");
        }
        await click("one('.settings-model-editor-close')");
        await wait("!one('.settings-model-editor')");
      }
      if (id === 'file-parser') {
        await click("one('input[name=file-parser][value=mineru-accurate-api]')");
        await wait("one('.settings-page input[type=password]')");
        await inspect('file-parser-mineru');
        await click("one('input[name=file-parser][value=local]')");
        await wait("!one('.settings-page input[type=password]')");
      }
      if (id === 'features') {
        await click("one('.feature-module-row input')");
        await click("one('.pref-filter button:last-child')");
        await wait("document.querySelectorAll('.feature-module-row').length === 1");
        await click("one('.feature-module-row input')");
        await wait("one('.pref-no-results')");
        await click("one('.pref-no-results button')");
      }
      if (id === 'skills') {
        await click("one('.pref-skill summary')");
        await wait("one('.pref-skill details[open]')");
        await inspect('skills-expanded');
        const toggle = "one('.pref-skill input')";
        const save = "one('.modern-settings-save-control button')";
        const checked = await js(toggle + '.checked');
        await wait(`${save}?.disabled`);
        await click(toggle);
        await wait(`${toggle}.checked !== ${checked} && !${save}.disabled`);
        await click("byTab('usage','用量统计')");
        await wait("one('.settings-unsaved-actions')");
        await inspect('unsaved');
        await click(button('.settings-unsaved-actions', '继续编辑'));
        await wait("!one('.settings-unsaved-actions')");
        await click(toggle);
        await wait(`${toggle}.checked === ${checked} && ${save}.disabled`);
      }
      if (id === 'usage') {
        for (const [days, reduced] of [[7, true], [14, false]]) {
          await js(`document.documentElement.dataset.reduceMotion = '${reduced}';
            one('#usage-trend-range').value = '${days}d';
            one('#usage-trend-range').dispatchEvent(new Event('change', { bubbles: true }))`);
          await checkUsage(days, reduced);
        }
        await js("one('.usage-trend-point-group').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
        await wait("one('.usage-trend-tooltip')");
        await inspect('usage-tooltip');
        await click("one('.pref-clear')");
        await wait("one('.app-action-dialog-card .danger-action')");
        await inspect('usage-confirm');
        await click(button('.app-action-dialog-card', '取消'));
        await wait("!one('.app-action-dialog-card')");
      }
      if (id === 'about') {
        const options = '.pref-channel-options';
        assert.deepEqual(await js(`[...one('${options}').querySelectorAll('label')].map(el => [
          el.querySelector('input').value, el.querySelector('.git-platform-icon')?.dataset.platform || 'auto',
        ])`), [['auto', 'auto'], ['gitcode', 'gitcode'], ['github', 'github']]);
        for (const source of ['gitcode', 'github', 'auto']) {
          await click(`one('${options} input[value="${source}"]')`);
          await wait(`one('${options} input:checked')?.value === '${source}'`);
          assert.equal(await js("localStorage.getItem('yibiao-update-source')"), source, '渠道应保存到本地偏好');
        }
      }
    }
    await wait("one('.pref-search input')?.getClientRects().length");
    await fill('.pref-search input', 'MinerU');
    await wait("document.querySelectorAll('[data-setting-tab]').length === 1 && byTab('file-parser','文件解析')");
    await js("one('.pref-search input').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}))");
    await wait("byTab('file-parser','文件解析')?.ariaSelected === 'true' && !one('.pref-search input').value");
    await resize(1040, 720);
    for (const id of Object.keys(tabs)) {
      await selectTab(id);
      if (id === 'usage') await checkUsage(14);
      await inspect(id + '-narrow');
      if (id === 'appearance') {
        assert(await js("one('.appearance-theme-setting').getBoundingClientRect().bottom <= one('.pref-body').getBoundingClientRect().bottom + 1"), theme + ' 主题选择区超出首屏');
      }
    }
    console.log(theme, '设置页面检查完成');
  }
  assert.deepEqual(unexpected, [], '意外保存或访问业务服务');
  if (failures.length) throw Error('设置内容布局异常 ' + JSON.stringify(failures));
}
run().then(() => app.exit(0), error => { console.error(error); app.exit(1); });

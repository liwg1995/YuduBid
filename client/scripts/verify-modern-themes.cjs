/*
 * cd client && node scripts/verify-modern-themes.cjs [light|dark]
 * 在临时目录构建真实的 AppShell + AppRouter，使用空的 Electron 配置和本地数据库。
 * 每个路由保留截图；文本对比度和可疑底色是人工复核线索，渐变与插画需看截图。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');
const client = path.resolve(__dirname, '..');

async function buildAndRun() {
  const mode = process.argv[2] || 'both';
  assert(['both', 'light', 'dark'].includes(mode), '参数可选 light 或 dark');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'qixiang-theme-'));
  console.log('截图和报告', output);
  const { build } = await import('vite');
  // 只替换测试入口，沿用产品的 CSS 顺序、上下文和异步加载方式。跳过更新检查。
  const fixture = `
    import { useEffect, useState } from 'react';
    import AppShell from './components/AppShell';
    import BusinessTaskProgress from './shared/ui/BusinessTaskProgress';
    import AppRouter from './app/AppRouter';
    import { getStoredUiAppearance, UI_APPEARANCE_CHANGE_EVENT } from './shared/uiAppearance';
    export default function ThemeTest() {
      const [route, setRoute] = useState('home');
      const [appearance, setAppearance] = useState(getStoredUiAppearance);
      useEffect(() => {
        const sync = () => setAppearance(getStoredUiAppearance());
        window.addEventListener(UI_APPEARANCE_CHANGE_EVENT, sync);
        return () => window.removeEventListener(UI_APPEARANCE_CHANGE_EVENT, sync);
      }, []);
      window.openThemeRoute = setRoute;
      const [activeSection, tab] = route.split(':');
      if (activeSection === 'settings') localStorage.setItem('yibiao-settings-active-tab', tab || 'general');
      if (activeSection === 'indicators') return <main key={tab} data-sample={tab}
        style={{ display:'grid', gap:12, maxWidth:480, padding:24, background:'var(--yb-surface)' }}>
        <div>{['neutral','accent','selected','success','warning','danger'].map(tone =>
          <span key={tone} className="yb-indicator" data-tone={tone}>状态 12</span>)}</div>
        <div>{['current','done','pending'].map((state, i) =>
          <span key={state} className="yb-step-number" data-state={state}>{i + 1}</span>)}</div>
        {['active','paused','stopped','success','exception'].map(status =>
          <BusinessTaskProgress key={status} label="处理材料" status={status} percent={68} />)}
        <BusinessTaskProgress label="等待模型响应" status="active" />
      </main>;
      const noop = () => {};
      return <AppShell key={route + appearance} appearance={appearance} activeSection={activeSection} developerMode={false}
        moduleReveal={null} onModuleRevealHandled={noop} onSectionChange={setRoute}>
        <AppRouter activeSection={activeSection} developerMode={false} onSectionChange={setRoute}
          onRevealModule={noop} onDeveloperModeChange={noop} onFeatureModuleSettingsChange={noop}/>
      </AppShell>;
    }
  `;
  const dir = path.join(output, 'dist');
  try {
    await build({
      root: client, logLevel: 'error',
      plugins: [{ name: 'theme-test-entry', enforce: 'pre',
        load(id) { if (path.normalize(id) === path.join(client, 'src/App.tsx')) return fixture; } }],
      build: { outDir: dir, reportCompressedSize: false, minify: false },
    });
    const result = spawnSync(require('electron'), [__filename, output, mode], {
      cwd: client, stdio: 'inherit', env: { ...process.env, YIBIAO_USER_DATA_DIR: path.join(output, 'data') },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(path.join(output, 'data'), { recursive: true, force: true });
  }
}

// 只在测试窗口中滚动，逐个检查可操作控件是否能接收鼠标。检查完恢复各滚动区。
function checkControls() {
  const root = Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).at(-1) || document.body;
  const scrolls = new Map();
  let checked = 0;
  const blocked = [];
  const selector = 'button,input:not([type=hidden]),select,textarea,a[href],summary,[role=button],[role=tab],[role=switch]';
  for (const el of root.querySelectorAll(selector)) {
    if (el.closest('[aria-hidden=true], [inert], :disabled, [aria-disabled=true], .ant-table-measure-row') ||
        !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || getComputedStyle(el).pointerEvents === 'none') continue;
    const box = el.getBoundingClientRect();
    if (Math.min(box.width, box.height) < 6) continue;
    checked++;
    const reachable = rect => [0.5, 0.25, 0.75].some(y =>
      el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height * y)));
    if (reachable(box)) continue;
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (!scrolls.has(parent) && (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth)) {
        scrolls.set(parent, { top: parent.scrollTop, left: parent.scrollLeft, behavior: 'instant' });
      }
    }
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    if (!reachable(el.getBoundingClientRect())) blocked.push(el.ariaLabel || el.title || el.innerText.slice(0, 25) || el.className || el.tagName);
  }
  for (const [parent, position] of scrolls) parent.scrollTo(position);
  return { checked, blocked };
}

function inspectPage() {
  // 同一进场动画的不同帧会干扰截图比对。只在隔离窗口中固定动画时间。
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
    else { animation.pause(); animation.currentTime = 0; }
  }
  const dark = document.documentElement.dataset.uiTheme === 'dark';
  // color-mix() 在 Chromium 中常返回 color(srgb ...)，通过 1px 画布统一转成 8 位 sRGB。
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  function color(value) {
    if (!cache.has(value)) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      cache.set(value, [r, g, b, a / 255]);
    }
    return cache.get(value);
  }
  const luminance = rgb => rgb.slice(0, 3).reduce((sum, value, i) => {
    const c = value / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  // 元素的 opacity 作用于文字和底色合成后的整层，单看 color 会漏掉变淡的按钮。
  function over(fg, bg, opacity = 1) {
    const back = bg[3] * (1 - fg[3]);
    const alpha = fg[3] + back;
    if (!alpha) return [0, 0, 0, 0];
    const rgb = fg.slice(0, 3).map((value, i) => (value * fg[3] + bg[i] * back) / alpha);
    return [...rgb, alpha * opacity];
  }
  const candidates = new Map();
  let count = 0;
  const root = Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).at(-1) || document.body;
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (!(node instanceof HTMLElement) || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 3 || rect.height < 3 || rect.bottom < 0 || rect.top > innerHeight || rect.left > innerWidth || rect.right < 0) continue;
    const style = getComputedStyle(node);
    const bg = color(style.backgroundColor);
    const text = node instanceof HTMLSelectElement ? node.selectedOptions[0]?.label || ''
      : Array.from(node.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim();
    const kind = [node.parentElement?.className, node.className || node.tagName].join(' > ');
    if ((bg[3] ?? 1) > 0.8 && rect.height > 50 && rect.width > 105 && !dark && luminance(bg) < 0.12) {
      candidates.set('panel:' + kind, { kind, surface: style.backgroundColor, label: node.textContent.trim().slice(0, 28) });
    }
    if (!text && !node.matches('input,textarea,select')) continue;
    if (node.matches('input:is([type=checkbox],[type=radio],[type=range],[type=file],[type=hidden])')) continue;
    if (node.closest('[aria-hidden=true]') && !node.matches('.yb-step-number')) continue;
    const disabled = !!node.closest(':disabled,[aria-disabled=true]');
    const placeholder = node.matches('input:placeholder-shown,textarea:placeholder-shown');
    const inkStyle = placeholder ? getComputedStyle(node, '::placeholder') : style;
    const ink = placeholder ? inkStyle.color : inkStyle.webkitTextFillColor || style.color;
    let foreground = [...color(ink)];
    if (placeholder) foreground[3] *= Number(inkStyle.opacity);
    let surface = [0, 0, 0, 0];
    for (let n = node; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      // 下拉箭头绘制在右侧留白内，文字区域仍是纯色背景。
      const arrow = n === node && node instanceof HTMLSelectElement && s.backgroundImage.startsWith('url("data:image/svg+xml')
        && s.backgroundRepeat === 'no-repeat' && parseFloat(s.paddingRight) >= parseFloat(s.backgroundSize);
      if (s.backgroundImage !== 'none' && !arrow) { surface = null; break; }
      const rgb = color(s.backgroundColor);
      if (rgb.length < 3) { surface = null; break; }
      foreground = over(foreground, rgb, Number(s.opacity));
      surface = over(surface, rgb, Number(s.opacity));
      if (surface[3] === 1) break;
    }
    if (!surface) continue;
    if (surface[3] < 1) {
      foreground = over(foreground, [255, 255, 255, 1]);
      surface = over(surface, [255, 255, 255, 1]);
    }
    const a = luminance(foreground) + 0.05;
    const b = luminance(surface) + 0.05;
    const ratio = Math.max(a, b) / Math.min(a, b);
    count++;
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    // 禁用文字同样需要读清操作名，按字号使用相同的复查线。
    const threshold = large ? 3 : 4.5;
    if (ratio < threshold) candidates.set('text:' + kind, { kind, ink, disabled, threshold, surface: surface.slice(0, 3).map(Math.round), ratio: +ratio.toFixed(2), label: (text || node.placeholder || '').slice(0, 30) });
  }
  return { count, candidates: Array.from(candidates.values()) };
}

async function runWindow() {
  const { app, BrowserWindow, nativeTheme, session } = require('electron');
  const [output, mode] = process.argv.slice(2);
  app.setPath('userData', process.env.YIBIAO_USER_DATA_DIR);
  app.setAppPath(client);
  await app.whenReady();
  // 只在本轮的临时库填入状态样本，空表无法检出组件库覆写的标签底色。
  assert.equal(app.getPath('userData'), path.join(output, 'data'));
  const database = require('../electron/services/sqliteDatabase.cjs').createSqliteDatabase(app);
  try {
    const library = require('../electron/services/knowledgeBaseStore.cjs').createKnowledgeBaseStore({ app, db: database.db });
    const folder = library.createFolder('示例资料');
    for (const [status, name] of [['success', '技术方案'], ['error', '空白文件'], ['pending', '会议纪要']]) {
      library.createDocument({ id: 'theme-' + status, folder_id: folder.id, status, file_name: name + '.md' });
    }
  } finally {
    database.close();
  }
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, cb) => cb({ cancel: true }));
  const win = new BrowserWindow({
    show: false, width: 1440, height: 900, useContentSize: true,
    webPreferences: { preload: path.join(client, 'electron/preload.cjs'), backgroundThrottling: false, contextIsolation: true },
  });
  win.setMenuBarVisibility(false);
  async function resizeViewport(width, height) {
    win.setContentSize(width, height);
    if (process.platform === 'win32') {
      // 分数缩放时原生窗框和页面的舍入不同。等页面收到 resize，再按实际视口修正。
      await waitFor(`Math.abs(innerWidth - ${width}) <= 5 && Math.abs(innerHeight - ${height}) <= 5`);
      const [actualWidth, actualHeight] = await js('[innerWidth, innerHeight]');
      if (Math.abs(actualWidth - width) > 1 || Math.abs(actualHeight - height) > 1) {
        console.log('校正 Windows 视口', actualWidth, actualHeight, '目标', width, height);
        win.setContentSize(width + (width - actualWidth), height + (height - actualHeight));
      }
    }
    await waitFor(`Math.abs(innerWidth - ${width}) <= 1 && Math.abs(innerHeight - ${height}) <= 1`);
  }
  const { registerIpcHandlers } = require('../electron/ipc/index.cjs');
  registerIpcHandlers({ app, mainWindow: win });
  const errors = [];
  win.webContents.on('console-message', ({ level, message }) => {
    if (level === 'error' && !message.includes('Content Security Policy')) errors.push(message);
  });
  const js = expr => win.webContents.executeJavaScript(expr);
  async function waitFor(expr) {
    for (let i = 0; i < 100; i++) {
      if (await js('Boolean(' + expr + ')')) return;
      await pause(75);
    }
    throw Error('页面加载超时 ' + expr + ' ' + errors.slice(-3));
  }
  await win.loadFile(path.join(output, 'dist/index.html'));
  await waitFor('window.openThemeRoute && document.querySelector(".modern-home")');
  const configuredModules = await js('window.yibiao.config.load().then(config => Object.keys(config.feature_module_settings.modules).sort())');
  const homeModules = await js('[...document.querySelectorAll(".modern-workspace-card")].map(card => card.dataset.space).sort()');
  assert.deepEqual(configuredModules, homeModules, '默认启用的首页模块都应有可保存的功能开关');
  const logo = 'document.querySelector(".modern-rail-brand img")';
  await waitFor(logo + '?.naturalWidth >= 256');
  const nightLogo = await js(logo + '.src');
  const checkLogo = async theme => {
    await waitFor(`${logo}?.naturalWidth >= 256 && ${logo}.src ${theme === 'dark' ? '===' : '!=='} ${JSON.stringify(nightLogo)}`);
  };
  const logoTop = await js('document.querySelector(".modern-rail-brand img").getBoundingClientRect().top');
  const expectedTop = process.platform === 'darwin' ? 36 : 8;
  assert(Math.abs(logoTop - expectedTop) <= 1, '侧栏 Logo 顶距');
  assert.equal(await js('getComputedStyle(document.querySelector(".modern-theme-toggle")).webkitAppRegion'), 'no-drag');
  await js(`(async () => {
    await window.yibiao.softwareCopyright.createCase({ name: '材料归档系统', softwareName: '材料归档系统', version: 'V1.0' });
    await window.yibiao.patentGeneration.createProject({ name: 'EnterpriseSoftwareIntegrationPlatformForIndustrialDataIntelligenceAndEdgeComputing', caseName: '专利预览', topic: '主题验证', applicationType: 'invention' });
    await window.yibiao.credentialLibrary.createCompany({ companyName: '示例企业' });
    await window.yibiao.technicalPlan.createProject({ projectName: '投标方案示例', workflowKind: 'technical-plan' });
  })()`);
  assert.equal(await js('document.documentElement.dataset.uiTheme'), 'dark');
  const themeSettled = '!document.documentElement.dataset.revealingTheme && !document.documentElement.dataset.switchingTheme';
  const switchTheme = async theme => {
    if (await js('document.documentElement.dataset.uiTheme') !== theme) {
      await js('document.querySelector(".modern-theme-toggle").click()');
      await waitFor(`document.documentElement.dataset.uiTheme === '${theme}' && localStorage.getItem("yudubid-modern-theme") === '${theme}'`);
    }
    await waitFor(themeSettled);
  };
  const router = fs.readFileSync(path.join(client, 'src/app/AppRouter.tsx'), 'utf8');
  const routes = [...router.matchAll(/case '([^']+)'/g)].map(match => match[1]);
  const tabs = ['appearance', 'text-model', 'image-model', 'file-parser', 'features', 'skills', 'usage', 'about'];
  routes.push(...tabs.map(tab => 'settings:' + tab));
  const dialogs = {
    'factory-tasks': '新建需求', 'factory-chat': '新建项目', 'factory-templates': '预览模板',
    'technical-plan': '新建项目', 'existing-plan-expansion': '新建项目',
    'feasibility-report': '新建项目', 'project-management': '新建项目', 'knowledge-base': '创建知识库',
    'credential-library': '创建企业', 'grant-projects': '新建项目', 'grant-proposal': '课题档案',
    'patent-projects': '新建项目',
    'rejection-check': '从技术方案读取', settings: '管理存储空间',
  };
  const report = {};
  const hover = async selector => {
    // 下拉层先挂载再定位。等控件中心实际能接收鼠标事件，再读取坐标。
    await waitFor(`(() => {
      const item = document.querySelector('${selector}');
      const rect = item?.getBoundingClientRect();
      return rect?.width && item.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
        && !item.closest('.ant-dropdown')?.getAnimations().some(animation => animation.playState === 'running');
    })()`);
    const point = await js(`(() => {
      const rect = document.querySelector('${selector}').getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    })()`);
    win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    await waitFor(`document.querySelector('${selector}')?.matches(':hover')`);
    return point;
  };
  for (const theme of mode === 'both' ? ['dark', 'light'] : [mode]) {
    await switchTheme(theme);
    const folder = path.join(output, theme);
    fs.mkdirSync(folder);
    const capture = async name => {
      await pause(180);
      const audit = await js('(' + inspectPage.toString() + ')()');
      // 业务表单重置 background 后，原生 select 仍应保留箭头和文字留白。
      const broken = await js(`[...document.querySelectorAll('select:not([multiple], [size], :has(+ svg), .expansion-plan-options select)')]
        .filter(select => {
          const css = getComputedStyle(select);
          return select.checkVisibility() && css.appearance === 'none' &&
            (css.backgroundImage === 'none' || parseFloat(css.paddingRight) < 26);
        }).map(select => select.getAttribute('aria-label') || select.value)`);
      assert.deepEqual(broken, [], name + ' 下拉箭头和留白');
      await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      // 按屏幕原生像素保存，避免 Retina 和 Windows 高 DPI 截图被缩成 CSS 尺寸。
      const [width, height, dpr] = await js('[innerWidth, innerHeight, devicePixelRatio]');
      const image = await win.webContents.capturePage();
      const png = image.toPNG({ scaleFactor: Math.max(...image.getScaleFactors()) });
      const pixelWidth = png.readUInt32BE(16);
      const pixelHeight = png.readUInt32BE(20);
      // innerWidth、innerHeight 为整数，分数倍缩放时舍去的不足一个 CSS 像素也要按 DPR 换算。
      const tolerance = Math.max(1, dpr);
      assert(Math.abs(pixelWidth - width * dpr) <= tolerance && Math.abs(pixelHeight - height * dpr) <= tolerance,
        name + ' 截图应保留设备像素');
      audit.viewport = { width, height, dpr, pixelWidth, pixelHeight };
      fs.writeFileSync(path.join(folder, name.replaceAll(':', '-') + '.png'), png);
      // 下拉菜单和任务浮层开启时，底层触发按钮会被遮挡，改由各自的交互用例验证。
      if (!/^(patent-(filter|menu)|tasks-|navigation-)/.test(name)) {
        audit.controls = await js('(' + checkControls.toString() + ')()');
      }
      console.log(theme, name, '文本', audit.count, '复核', audit.candidates.length);
      report[theme + '/' + name] = audit;
      fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    };
    if (theme === 'light') {
      await js("window.openThemeRoute('home')");
      await capture('toggle-light');
      await switchTheme('dark');
      await capture('toggle-dark');
      await switchTheme('light');
      await win.loadFile(path.join(output, 'dist/index.html'));
      await waitFor('document.querySelector(".modern-home")');
      assert.equal(await js('document.documentElement.dataset.uiTheme'), 'light', '刷新后恢复日间');
    }

    // 最小窗口下要能直接看到首页入口，阶段按钮也不能被相邻面板盖住。
    await resizeViewport(1040, 720);
    await checkLogo(theme);
    await capture('home-compact');
    const ink = await js(`(() => {
      const color = selector => getComputedStyle(document.querySelector(selector)).color;
      const root = getComputedStyle(document.documentElement);
      const toggle = getComputedStyle(document.querySelector('.modern-theme-toggle'));
      return {
        border: toggle.borderTopWidth, fill: toggle.backgroundColor,
        reading: root.getPropertyValue('--day-reading').trim(), label: root.getPropertyValue('--day-label').trim(),
        description: color('.modern-card-copy small'), action: color('.modern-card-shortcuts button'),
        menu: color('.modern-rail button:not(.is-active)'), hint: color('.modern-breadcrumb'),
      };
    })()`);
    assert.equal(ink.border, '0px', '日夜切换不显示外框');
    assert.equal(ink.fill, 'rgba(0, 0, 0, 0)', '日夜切换保留透明点击区');
    if (theme === 'light') {
      assert(ink.reading && ink.label, '日间应加载正文和标签色');
      assert.equal(ink.action, ink.menu, '首页快捷操作与侧栏入口同级');
      assert.equal(new Set([ink.description, ink.action, ink.hint]).size, 3, '正文、入口、辅助文字应分层');
    } else {
      assert(!ink.reading && !ink.label, '夜间不应继承日间文字颜色');
    }
    const compact = await js(`(() => {
      const logo = document.querySelector('.modern-rail-brand img').getBoundingClientRect();
      const rail = document.querySelector('.modern-rail-items');
      const home = document.querySelector('.modern-home');
      const cards = [...home.querySelectorAll('.modern-workspace-card')];
      const shortcuts = [...home.querySelectorAll('.modern-card-shortcuts button')];
      return {
        logoTop: logo.top,
        logoGap: rail.getBoundingClientRect().top - logo.bottom,
        railOverflow: rail.scrollHeight - rail.clientHeight,
        homeOverflow: home.scrollHeight - home.clientHeight,
        cardsFit: cards.length === 9 && cards.every(card =>
          card.querySelector('.modern-card-open') && card.querySelector('.modern-card-shortcuts button') &&
          card.getBoundingClientRect().bottom <= home.getBoundingClientRect().bottom + 1 &&
          [...card.querySelectorAll('small, button')].every(el =>
            el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)),
        shortcuts: shortcuts.map(button => button.dataset.section),
        labelsFit: [...rail.querySelectorAll('button span')].every(label =>
          label.scrollWidth <= label.clientWidth + 1 && label.clientHeight <= parseFloat(getComputedStyle(label).lineHeight) + 1)
      };
    })()`);
    assert(Math.abs(compact.logoTop - expectedTop) <= 1, '小窗口 Logo 顶距');
    assert.equal(compact.logoGap, process.platform === 'darwin' ? 12 : 18, 'Logo 与工作台间距');
    assert(compact.railOverflow <= 1 && compact.labelsFit, '侧栏入口和文字完整可见');
    assert(compact.homeOverflow <= 1, '工作区入口完整可见');
    assert(compact.cardsFit, '首页九个工作空间、说明及快捷操作应完整可见');
    assert.equal(new Set(compact.shortcuts).size, compact.shortcuts.length, '首页快捷入口不应重复');
    await js('document.querySelector(\'.modern-card-shortcuts [data-section="technical-plan"]\').click()');
    await waitFor('document.querySelector(".modern-breadcrumb strong")?.innerText === "方案生成"');
    await js("window.openThemeRoute('home')");
    await waitFor('document.querySelector(".modern-home")');
    await js('document.querySelector(".modern-rail-items button:nth-child(2)").click()');
    await waitFor('document.querySelector(".modern-navigation-dialog")');
    await capture('navigation-compact');
    assert(await js(`Math.abs(document.querySelector('.modern-rail').getBoundingClientRect().right -
      document.querySelector('.modern-navigation-dialog').getBoundingClientRect().left) <= 1`), '导航抽屉与侧栏对齐');
    await js('document.querySelector(".modern-navigation-close").click()');
    await waitFor('!document.querySelector(".modern-navigation-dialog")');
    for (const [id, selector, count] of [
      ['presales-workbench', '.modern-presales-flow nav button', 7],
      ['thesis-data', '.tt-stages button', 3],
    ]) {
      await js(`window.openThemeRoute('${id}')`);
      if (id === 'thesis-data') {
        await waitFor('document.querySelector(".tt-stage")');
        await waitFor('document.querySelectorAll(".modern-compact-navigation button").length === 4');
      }
      await waitFor(`document.querySelector('${selector}')`);
      await capture(id + '-compact');
      const reachable = await js(`[...document.querySelectorAll('${selector}')].filter(button => {
        const box = button.getBoundingClientRect();
        return box.height >= 28 && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }).length`);
      assert.equal(reachable, count, id + ' 的全部阶段可点击');
      if (id === 'thesis-data') {
        assert.equal(await js('document.querySelector(".tt-stage[aria-current]").dataset.panel'), 'data');
        await js('document.querySelector(".modern-navigation-toggle").click()');
        await waitFor('document.querySelectorAll(".modern-navigation-dialog nav button").length === 4');
        await capture('thesis-groups-compact');
        await js('document.querySelector(".modern-navigation-close").click()');
        await waitFor('!document.querySelector(".modern-navigation-dialog")');
      }
    }
    for (const id of ['software-copyright', 'patent-projects']) {
      await js(`window.openThemeRoute('${id}')`);
      await waitFor('document.querySelector(".yb-project-list-table .ant-table-tbody .ant-table-row")');
      await capture(id + '-compact');
      assert(await js(`(() => {
        const body = document.querySelector('.yb-project-list-table :is(.ant-table-content, .ant-table-body)');
        return body && body.scrollWidth <= body.clientWidth + 1;
      })()`), id + ' 的列不应被固定操作区遮住');
    }
    await js("window.openThemeRoute('patent-projects')");
    // 用没有空格的长项目名验证重命名和删除确认框。两个操作均取消。
    for (const [label, name] of [['重命名', 'patent-rename'], ['删除项目', 'patent-delete']]) {
      const more = '[...document.querySelectorAll("button[aria-haspopup=menu]")].find(b => b.ariaLabel?.includes("EnterpriseSoftware"))';
      await waitFor(more);
      await js(more + '.click()');
      const item = `[...document.querySelectorAll('[role=menuitem]')].find(b => b.innerText.trim() === '${label}')`;
      await waitFor(item);
      if (name === 'patent-delete') {
        await capture('patent-menu');
        await hover('.ant-dropdown-menu-item-danger');
        await capture('patent-menu-hover');
      }
      await js(item + '.click()');
      await waitFor('document.querySelector(".patent-project-dialog")');
      await capture(name);
      assert(await js(`(() => {
        const box = document.querySelector('.patent-project-dialog');
        return box.scrollWidth <= box.clientWidth + 1 && box.scrollHeight <= box.clientHeight + 1;
      })()`), label + ' 弹窗不应溢出');
      assert.deepEqual(report[theme + '/' + name].candidates, [], label + ' 弹窗文字应清晰可读');
      await js(`[...document.querySelectorAll('.patent-project-dialog button')].find(b => b.innerText.trim() === '取消').click()`);
      await waitFor('!document.querySelector(".patent-project-dialog")');
    }
    assert.deepEqual(await js(`[...new Set([...document.querySelectorAll('.ant-table-filter-trigger')].map(el => el.textContent.trim()))]`),
      ['筛选专利类型', '筛选专利阶段'], '专利筛选按钮应能按列名区分');
    await js("document.querySelector('.ant-table-filter-trigger').click()");
    await waitFor('document.querySelector(".ant-table-filter-dropdown .ant-checkbox-input")');
    await capture('patent-filter');
    await js("document.querySelector('.ant-table-filter-dropdown .ant-checkbox-input').click()");
    await waitFor('document.querySelector(".ant-table-filter-dropdown-btns .ant-btn-link:not(:disabled)")');
    await hover('.ant-table-filter-dropdown-btns .ant-btn-link');
    await capture('patent-filter-hover');
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
    await js("window.openThemeRoute('settings:appearance')");
    await waitFor('document.querySelector(".modern-theme-options")');
    await capture('appearance-compact');
    assert(await js(`document.querySelector('.modern-theme-options').getBoundingClientRect().bottom <=
      document.querySelector('.modern-settings-body').getBoundingClientRect().bottom`), '首屏应展示整个主题切换区');

    // 通过已有事件通道模拟任务。下次切换路由会重新挂载测试外壳，清空模拟记录。
    const toggleInset = await js('innerWidth - document.querySelector(".modern-theme-toggle").getBoundingClientRect().right');
    // 历史失败记录可能保存了 100%，同时覆盖保留真实中断进度的情况。
    const failureProgress = theme === 'light' ? 100 : 42;
    for (const [id, status] of ['running', 'paused', 'success', 'error'].entries()) {
      const progress = status === 'error' ? failureProgress : 42;
      win.webContents.send('tasks:event', { task: { task_id: 'test-' + id, type: 'content-generation', status, progress } });
    }
    await waitFor('document.querySelector(".task-monitor-trigger")?.textContent.includes("2 项待处理")');
    const clickTopbar = async selector => {
      const point = await hover(selector);
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
    };
    await clickTopbar('.task-monitor-trigger');
    await waitFor('document.querySelectorAll(".task-monitor-item").length === 4');
    await capture('tasks-compact');
    const stateColors = await js(`[...document.querySelectorAll(".task-monitor-state")].map(el => getComputedStyle(el).color)`);
    assert.equal(new Set(stateColors).size, 4, '运行、暂停、完成和失败的任务提示应能区分');
    const failedTask = 'document.querySelector(".task-monitor-state.is-error")?.closest(".task-monitor-item")';
    assert(await js(`Boolean(${failedTask})`), '失败任务应显示失败状态');
    assert.equal(await js(`${failedTask}.querySelector(".task-monitor-progress")?.getAttribute("aria-valuenow") ?? null`),
      failureProgress === 100 ? null : String(failureProgress), '失败任务仅展示真实的中断进度');
    // 验证最小窗口放大到 200% 时的可用空间，避免通用弹窗高度规则裁掉任务面板底部。
    await resizeViewport(520, 360);
    await capture('tasks-narrow');
    for (const name of ['tasks-compact', 'tasks-narrow']) {
      const issues = report[theme + '/' + name].candidates.filter(entry => entry.kind.includes('task-monitor'));
      assert.deepEqual(issues, [], '任务进度、状态及处理提示在浮层中应有足够对比度');
    }
    assert(await js(`(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const toggle = box('.modern-theme-toggle'), tasks = box('.task-monitor-trigger'), panel = box('.task-monitor-panel');
      return Math.abs(innerWidth - toggle.right - ${toggleInset}) <= 1 && tasks.right < toggle.left && toggle.right <= innerWidth
        && panel.top >= Math.max(tasks.bottom, toggle.bottom) && panel.left >= 0 && panel.right <= innerWidth && panel.bottom <= innerHeight;
    })()`), '后台任务入口、展开面板和主题切换按钮不应重叠或越界');
    await clickTopbar('.modern-theme-toggle');
    await waitFor(`!document.querySelector('.task-monitor-panel') && document.documentElement.dataset.uiTheme !== '${theme}'`);
    await waitFor(themeSettled);
    await checkLogo(theme === 'dark' ? 'light' : 'dark');
    assert(await js('document.querySelector(".task-monitor-trigger")?.textContent.includes("1 个任务运行中")'), '切换配色保留任务');
    await switchTheme(theme);
    await checkLogo(theme);
    await resizeViewport(1440, 900);

    for (const id of routes) {
      await js(`window.openThemeRoute('${id}')`);
      await pause(60);
      await waitFor('document.querySelector(".modern-content")?.innerText.trim() && !document.querySelector(".modern-content .section-loading-state")');
      assert.equal(await js('document.documentElement.dataset.uiTheme'), theme, id);
      if (id === 'knowledge-base') {
        await waitFor('document.querySelector(".knowledge-document-table .ant-tag-success") && document.querySelector(".knowledge-document-table .ant-tag-error")');
      }
      await capture(id);
      if (id === 'technical-plan') {
        const more = 'document.querySelector(".yb-project-list-actions button[aria-haspopup=menu]")';
        const rename = '[...document.querySelectorAll(".ant-dropdown-menu-item")].find(item => item.innerText.trim() === "重命名" && item.checkVisibility())';
        await waitFor(more + ' && !' + more + '.disabled');
        await js(more + '.click()');
        await waitFor(rename);
        await js(rename + '.click()');
        await waitFor('document.querySelector(".yp-rename input") && document.querySelector(".yb-project-list-actions button:disabled")');
        await capture('technical-plan-rename');
        assert.deepEqual(report[theme + '/technical-plan-rename'].candidates, [], '重命名时列表操作和搜索提示应清晰');
        await js('document.querySelector(".yp-rename input").select()');
        await win.webContents.insertText(' ');
        await waitFor('document.querySelector(".yp-rename button[type=submit]:disabled")');
        await capture('technical-plan-rename-blank');
        assert.deepEqual(report[theme + '/technical-plan-rename-blank'].candidates, [], '名称为空时保存按钮应禁用且可读');
        await js('document.querySelector(".yp-rename button[type=button]").click()');
        await waitFor(more + ' && !' + more + '.disabled');
      }
      if (id === 'bid-opportunity') {
        const details = 'document.querySelector(".opportunity-overview-primary-actions .secondary-action")';
        const toggle = 'document.querySelector(".opportunity-list-tools button")';
        await waitFor(details + ' || ' + toggle);
        if (await js('Boolean(' + details + ')')) await js(details + '.click()');
        await waitFor(toggle);
        await js(toggle + '.click()');
        await waitFor('document.querySelector(".opportunity-batch-bar button:disabled")');
        await capture('bid-opportunity-batch');
        assert.deepEqual(report[theme + '/bid-opportunity-batch'].candidates, [], '未勾选投标机会时批量操作应清晰');
        await js(toggle + '.click()');
        await waitFor('!document.querySelector(".opportunity-batch-bar")');
      }
      if (id === 'knowledge-base') {
        assert.deepEqual(report[theme + '/' + id].candidates.filter(item => item.kind.includes('ant-tag')), [], '知识库状态标签对比度');
      }
      if (id === 'thesis-writing') {
        const danger = '.tt-menu button.tt-danger';
        await waitFor('document.querySelector(".tt-bar .tt-icon")');
        await js('document.querySelector(".tt-bar .tt-icon").click()');
        await waitFor(`document.querySelector('${danger}')`);
        await capture('thesis-menu');
        await hover(danger);
        await capture('thesis-menu-hover');
        for (const name of ['thesis-menu', 'thesis-menu-hover']) {
          assert.deepEqual(report[theme + '/' + name].candidates, [], '论文导师项目菜单对比度');
        }
        // 仅打开确认弹窗并关闭，不执行清空操作。
        await js(`document.querySelector('${danger}').click()`);
        await waitFor('document.querySelector(".thesis-tutor-clear-card")');
        await capture('thesis-clear-dialog');
        await js('document.querySelector(".thesis-tutor-clear-card .secondary-action").click()');
        await waitFor('!document.querySelector(".thesis-tutor-clear-card")');
      }
      if (id === 'patent-mining') {
        await waitFor('document.querySelector(".pt-case-trigger:not(:disabled)")');
        await js('document.querySelector(".pt-case-trigger").click()');
        await waitFor('document.querySelector(".patent-case-form input")');
        await js('document.querySelector(".pt-contact summary").click()');
        const focused = await js(`[...document.querySelectorAll('.patent-field-label label')].map(label => {
          label.click();
          return label.control === document.activeElement && label.control.matches('input,select') && label.textContent;
        })`);
        assert.deepEqual(focused, ['专利名称', '技术主题', '申请类型', '联系人', '联系电话', '联系邮箱'], '点击专利字段标签应聚焦对应控件');
        await js('document.querySelector(".pt-case .app-dialog-close").click()');
        await waitFor('!document.querySelector(".patent-case-form")');
      }
      if (id === 'thesis-diagnosis') {
        await waitFor('document.querySelector(".tt-actions .secondary-action")');
        await js('document.querySelector(".tt-actions .secondary-action").click()');
      }
      const editor = {
        'official-document-drafting': '.official-document-generate-row',
        'thesis-diagnosis': '.markdown-editor-toolbar',
        'grant-diagnosis': '.ga-brief-actions',
      }[id];
      if (editor) {
        await waitFor(`document.querySelector('${editor}')`);
        await js(`document.querySelector('${editor}').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        await capture(id + '-editor');
      }
      if (id === 'official-document-polish') {
        await waitFor('document.querySelector(".od-bar .od-more:not(:disabled)")');
        await js('document.querySelector(".od-bar .od-more").click()');
        const clear = '[...document.querySelectorAll(".od-menu button")].find(b => b.innerText.trim() === "清空")';
        await waitFor(clear);
        await js(clear + '.click()');
        await waitFor('document.querySelector(".official-document-confirm-dialog")');
        await capture('official-document-confirm');
        // Radix 锁定底层指针事件后，命中测试仍可能通过，需要另查可见层级。
        assert(await js(`(() => {
          const layer = selector => Number(getComputedStyle(document.querySelector(selector)).zIndex);
          return layer('.app-toast-viewport') < layer('.app-action-dialog-overlay')
            && layer('.app-action-dialog-overlay') < layer('.official-document-confirm-dialog');
        })()`), '确认框和操作按钮不能被通知遮挡');
        await js('document.querySelector(".official-document-confirm-dialog .app-action-dialog-actions .secondary-action").click()');
        await waitFor('!document.querySelector(".official-document-confirm-dialog")');
      }
      if (id === 'software-copyright') {
        // 从项目列表进入实际材料页，覆盖分组表单和复核状态，不执行生成或导出。
        const enter = "[...document.querySelectorAll('.yb-project-list-actions button')].find(b => b.textContent === '进入项目')";
        await waitFor(enter);
        await js(enter + '.click()');
        for (const [stage, title, selector] of [
          ['fields', '登记信息', '[data-software-copyright-field="developmentCompletedDate"]'],
          ['result', '复核导出', '.sc-readiness .sc-list-row:last-child'],
        ]) {
          const tab = `document.querySelector('.sc-steps button[aria-label="${title}"]')`;
          await waitFor(tab);
          await js(tab + '.click()');
          const target = `document.querySelector('[data-workflow-section="${stage}"] ${selector}')`;
          await waitFor(target + '?.checkVisibility()');
          assert.equal(await js('document.querySelectorAll(".sc-steps button").length'), 4);
          assert.equal(await js('document.querySelectorAll(".sc-page [data-workflow-section]").length'), 1);
          await js(target + ".scrollIntoView({ block: 'center', behavior: 'instant' })");
          await capture(id + '-' + stage);
        }
      }
      if (id === 'settings:appearance' && theme === 'light') {
        // nativeTheme 仅影响当前测试进程；验证面板选择、系统变化与快捷按钮联动。
        const selectMode = async mode => {
          const radio = `document.querySelector('.modern-theme-options input[value="${mode}"]')`;
          await waitFor(radio);
          await js(radio + '.click()');
          await waitFor(`${radio}.checked && document.documentElement.dataset.uiThemePreference === '${mode}'`);
        };
        await selectMode('system');
        for (const system of ['dark', 'light']) {
          nativeTheme.themeSource = system;
          await waitFor(`document.documentElement.dataset.uiTheme === '${system}'`);
          await checkLogo(system);
        }
        const preview = 'document.querySelector(".appearance-preview.is-modern")';
        const background = `getComputedStyle(${preview}).backgroundColor`;
        const dayColor = await js(background);
        await js('document.querySelector(".appearance-preview.is-classic").click()');
        await waitFor(`${preview}?.dataset.modernPreview === 'system'`);
        assert.equal(await js(background), dayColor, '守矩中保留启象的日间预览');
        if (process.platform !== 'win32') {
          nativeTheme.themeSource = 'dark';
          await waitFor(`${background} !== '${dayColor}'`);
          assert.equal(await js('document.documentElement.dataset.uiTheme'), 'classic');
          nativeTheme.themeSource = 'light';
          await waitFor(`${background} === '${dayColor}'`);
        }
        await js(preview + '.click()');
        await waitFor(`document.querySelector('.modern-theme-options input[value="system"]')?.checked`);
        await selectMode('light');
        await waitFor(themeSettled);
        for (const target of ['dark', 'light']) {
          // 快照捕获后才更新配色，检查新配色首帧和动效结束时的实际值。
          const [first, settled, clickable] = await js(`(async () => {
            const colors = () => [
              getComputedStyle(document.querySelector('.appearance-choice.is-selected')).backgroundColor,
              getComputedStyle(document.querySelector('.appearance-choice.is-selected strong')).color,
            ];
            const button = document.querySelector('.modern-theme-toggle');
            button.click();
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            for (let i = 0; i < 120 && document.documentElement.dataset.uiTheme !== '${target}'; i++) await frame();
            const first = colors();
            await frame();
            const rect = button.getBoundingClientRect();
            const hit = button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
            for (let i = 0; i < 150 && !(${themeSettled}); i++) await frame();
            return [first, colors(), hit];
          })()`);
          assert(clickable, '过渡期间应能再次点击主题按钮');
          assert.deepEqual(first, settled, '切换启象配色时文字和背景同步更新');
          await waitFor(`!document.documentElement.dataset.switchingTheme && document.querySelector('.modern-theme-options input[value="${target}"]').checked`);
        }
        assert.equal(await js('localStorage.getItem("yudubid-ui-theme")'), null);
      }
      if (dialogs[id]) {
        const target = `Array.from(document.querySelectorAll('.modern-content button')).find(b => !b.disabled && b.textContent.trim() === '${dialogs[id]}')`;
        await waitFor(target);
        await js(target + '.click()');
        await waitFor('document.querySelector("[role=dialog]")');
        await capture(id + '-dialog');
      }
    }
  }
  // 独立渲染确定、未知及结束状态，覆盖经典原生和现代组件库两条进度展示路径。
  for (const [appearance, theme] of [['modern','light'], ['modern','dark'], ['classic','classic'], ['classic','aurora'], ['classic','dark']]) {
    if (mode !== 'both' && (appearance !== 'modern' || theme !== mode)) continue;
    const palette = appearance + '-' + theme;
    await js(`localStorage.setItem('yudubid-ui-appearance','${appearance}');
      Object.assign(document.documentElement.dataset, { uiAppearance:'${appearance}', uiTheme:'${theme}' });
      window.openThemeRoute('indicators:${palette}')`);
    await waitFor(`document.querySelector('main[data-sample="${palette}"] progress:not([value])')`);
    const audit = await js('(' + inspectPage.toString() + ')()');
    assert(audit.count >= 20, palette + ' 步骤、标签与任务状态样本不完整');
    assert.deepEqual(audit.candidates, [], palette + ' 流程指标对比度');
    const value = appearance === 'modern' ? '.ant-progress-indicator' : '.yb-business-progress-value';
    assert.equal(await js(`document.querySelector('.is-active ${value}')?.innerText`), '68%', palette);
    report[palette + '/indicators'] = audit;
  }
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('已检查', Object.keys(report).length, '个场景。截图和报告', output);
  const blocked = Object.entries(report).flatMap(([scene, result]) =>
    (result.controls?.blocked || []).map(label => ({ scene, label })));
  assert.deepEqual(blocked, [], '滚动后应可操作所有可见控件');
  assert.deepEqual(errors, []);
}

if (process.versions.electron) {
  runWindow().then(() => require('electron').app.exit(0), error => { console.error(error); require('electron').app.exit(1); });
} else {
  buildAndRun().catch(error => { console.error(error); process.exitCode = 1; });
}

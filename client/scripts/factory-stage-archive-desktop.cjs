module.exports = async ({ evaluate, uiWait, send, assert, fs, path, root, shots }) => {
  const id = await evaluate(`window.yibiao.factory.requirementCreate({
    title:'阶段归档验证',description:'临时桌面验证',workflowId:'personal-full-delivery',sourceMode:'new',executor:'model'
  })`);
  const taskFile = path.join(root, 'workspace', 'factory-requirements', id + '.json');
  const task = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
  const projectId = require('node:crypto').randomUUID();
  const projectFolder = path.join(root, 'workspace', 'factory-code', projectId);
  fs.mkdirSync(path.join(projectFolder, 'source'), { recursive: true });
  const project = { id: projectId, root: fs.realpathSync(projectFolder), name: '测试工作区', requirementPrepared: true, createdAt: new Date().toISOString() };
  const versions = require('../electron/services/factoryAutoVersions.cjs').createFactoryAutoVersions({ app: { getPath: () => root } });
  const before = versions.snapshot(project, '本批开始').commit;
  fs.writeFileSync(path.join(project.root, 'source/confirmed.ts'), 'const saved = "归档内容";', 'utf8');
  const after = versions.snapshot(project, '本批已确认').commit;
  assert(before && after);
  fs.writeFileSync(path.join(project.root, 'source/confirmed.ts'), 'const saved = "后续改动";', 'utf8');
  fs.writeFileSync(path.join(project.root, 'source/legacy.ts'), 'const legacy = "当前文件";', 'utf8');
  project.runs = [
    { id: 'confirmed-run', status: 'passed', versionBefore: before, versionAfter: after },
    { id: 'legacy-run', status: 'passed', writtenFiles: ['source/legacy.ts'] },
    { id: 'unconfirmed-run', status: 'interrupted', writtenFiles: ['source/unconfirmed.ts'] },
  ];
  const projects = path.join(root, 'workspace', 'factory-projects');
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(path.join(projects, projectId + '.json'), JSON.stringify(project), 'utf8');
  task.projectId = projectId;
  task.reviews = [{ decision: 'approve', artifactIds: ['requirements', 'design'] }];
  task.artifacts = [
    { id: 'requirements', nodeId: 'clarify', path: 'requirement.md', content: '# 已确认需求' },
    { id: 'design', nodeId: 'design', path: 'design.md', content: '# 已确认设计' },
  ];
  task.developmentPlan = {
    status: 'review', modules: [{ id: 'version', name: '归档版模块' }, { id: 'legacy', name: '旧记录模块' }, { id: 'unconfirmed', name: '待确认模块' }],
    batches: [
      { id: 'confirmed', runId: 'confirmed-run', status: 'completed', moduleIds: ['version'], report: '# 本批实际报告' },
      { id: 'legacy', runId: 'legacy-run', status: 'completed', moduleIds: ['legacy'] },
      { id: 'unconfirmed', runId: 'unconfirmed-run', status: 'review', moduleIds: ['unconfirmed'] },
    ],
  };
  fs.writeFileSync(taskFile, JSON.stringify(task), 'utf8');

  await evaluate(`[...document.querySelectorAll('.modern-compact-navigation button, .modern-navigation nav button')]
    .find(button => button.getClientRects().length && button.textContent.trim().startsWith('交付档案')).click()`);
  await uiWait('document.querySelector(".factory-archive-stage")?.textContent.includes("阶段归档验证")');
  assert(await evaluate('document.querySelectorAll(".factory-archive-phase").length === 3'));
  assert(await evaluate('document.querySelectorAll(".factory-archive-batch").length === 2 && !document.querySelector(".factory-archive-batch-content")'));
  const open = label => evaluate(`[...document.querySelectorAll('.factory-archive-batch > summary, .factory-archive-file-list button, [role=dialog] button')]
    .find(element => element.textContent.includes(${JSON.stringify(label)})).click()`);
  await open('归档版模块');
  await uiWait('document.querySelector(".factory-archive-batch-content")?.textContent.includes("source/confirmed.ts")');
  await open('source/confirmed.ts');
  await uiWait('document.querySelector("[role=dialog] pre")?.textContent.includes("归档内容")');
  assert(await evaluate('document.querySelector("[role=dialog]").textContent.includes("本批完成时保存")'));
  await open('关闭代码');
  await open('旧记录模块');
  await uiWait('document.querySelector(".factory-archive-stage")?.textContent.includes("历史写入记录")');
  await open('source/legacy.ts');
  await uiWait('document.querySelector("[role=dialog] pre")?.textContent.includes("当前文件")');
  assert(await evaluate('document.querySelector("[role=dialog]").textContent.includes("工作区当前版本")'));
  await open('关闭代码');

  for (const theme of ['classic', 'aurora', 'dark']) for (const width of [1280, 520]) {
    await evaluate(`document.documentElement.dataset.uiTheme=${JSON.stringify(theme)}`);
    await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    assert(await evaluate(`[...document.querySelectorAll('.factory-archive-stage, .factory-archive-phase, .factory-archive-batch-content')]
      .every(element => element.scrollWidth <= element.clientWidth + 1)`));
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, `阶段档案-${theme}-${width}.png`), Buffer.from(shot.data, 'base64'));
  }
  console.log('阶段档案桌面通过：按阶段归类、只列已确认开发批次、按需展开、查看历史版本与旧记录当前版本、三主题宽窄窗口。');
};

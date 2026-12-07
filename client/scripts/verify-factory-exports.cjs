const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const AdmZip = require('adm-zip');
const { createFactoryService } = require('../electron/services/factoryService.cjs');
const { app, dialog: electronDialog } = require('electron');
const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), '导出运行环境-'));
app.setPath('userData', runtimeRoot);
app.whenReady().then(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), '交付包验证-'));
    const proof1 = path.join(root, '库存日志.log');
    const proof2 = path.join(root, '复测截图.png');
    fs.writeFileSync(proof1, 'proof A', 'utf-8');
    fs.writeFileSync(proof2, 'proof B', 'utf-8');
    const designBody = '# 库存模块\nREQ-001 查询库存';
    const requirementsBody = '# 需求规格说明书\nREQ-001 查询库存，来源：原始需求。\n验收：普通用户只能查询，越权调整返回403。';
    const testBody = '# 库存测试\nTC-001 查询库存 → REQ-001';
    const payload = {
        requirements: [{ id: 'REQ-001', title: '查询库存', sourceId: 'material-1', quote: 'REQ-001 查询库存' }],
        designLinks: [],
        cases: [{ id: 'TC-001', title: '查询库存', quote: 'TC-001 查询库存 → REQ-001', requirements: [
                    { id: 'REQ-001', quote: 'TC-001 查询库存 → REQ-001' },
                ] }],
    };
    let selectedEvidence = proof1;
    let outputPath = path.join(root, '第一次移交');
    let cancelled = false;
    let exportKind = 'zip';
    const originalSaveDialog = electronDialog.showSaveDialog;
    const saveDialog = async (options) => {
        assert.equal(options.filters[0].extensions[0], exportKind);
        return cancelled ? { canceled: true } : { canceled: false, filePath: outputPath };
    };
    electronDialog.showSaveDialog = saveDialog;
    const { createExportService } = require('../electron/services/exportService.cjs');
    const deps = {
        app: { getPath: () => root },
        exportService: createExportService(),
        shell: { showItemInFolder: () => { } },
        dialog: {
            showOpenDialog: async () => ({ canceled: false, filePaths: [selectedEvidence] }),
            showOpenBundle: async () => ({ canceled: false, filePaths: [outputPath.endsWith('.zip') ? outputPath : outputPath + '.zip'] }),
            showSaveDialog: saveDialog,
        },
        aiService: {
            chat: async ({ progressLabel }) => progressLabel === '编制需求规格说明' ? requirementsBody : progressLabel === '撰写设计说明' ? designBody : progressLabel === '编制测试方案和用例' ? testBody : '步骤结果',
            collectJsonResponse: async ({ normalizer }) => normalizer(payload),
        },
    };
    const service = createFactoryService(deps);
    function sha(buffer) { return createHash('sha256').update(buffer).digest('hex'); }
    function readBundle(file) {
        const bytes = fs.readFileSync(file);
        const zip = new AdmZip(bytes);
        const manifest = JSON.parse(zip.readAsText('manifest.json'));
        assert.equal(zip.getEntries().length, manifest.files.length + 1);
        for (const item of manifest.files) {
            assert(!path.isAbsolute(item.path) && !item.path.split('/').includes('..'));
            const buffer = zip.readFile(item.path);
            assert.equal(sha(buffer), item.sha256);
            assert.equal(buffer.length, item.bytes);
        }
        assert(zip.readAsText('交付说明.txt').includes('manifest.json'));
        assert(zip.readAsText('需求追踪表.csv').includes('REQ-001'));
        const designZip = new AdmZip(zip.readFile('引用的设计说明.docx'));
        const planZip = new AdmZip(zip.readFile('测试方案.docx'));
        assert(designZip.readAsText('word/document.xml').includes('库存模块'));
        assert(planZip.readAsText('word/document.xml').includes('TC-001'));
        return { bytes, zip, manifest };
    }
    async function wait(id, predicate) {
        for (let i = 0; i < 150; i++) {
            const task = service.get(id);
            if (predicate(task))
                return task;
            await delay(10);
        }
        throw Error('状态超时');
    }
    async function finish(id) {
        service.start(id);
        for (let gate = 0; gate < 2; gate++) {
            const task = await wait(id, item => item.status === 'waiting');
            service.review({ id, reviewId: task.reviewId, decision: 'approve' });
        }
        return wait(id, task => task.status === 'completed');
    }
    try {
        const requirementsId = service.create({title:'库存需求规格说明书',brief:'形成正式需求规格',templateId:'requirements-spec'});
        const requirements = await finish(requirementsId);
        assert.equal(requirements.acceptedRequirements.kind,'requirements');
        exportKind='docx'; outputPath=path.join(root,'需求规格说明书.docx');
        assert(await service.exportWord(requirementsId));
        const requirementsWord = new AdmZip(outputPath).readAsText('word/document.xml');
        assert(requirementsWord.includes('REQ-001') && requirementsWord.includes('需求规格说明书'));
        const derivedDesign = service.create({title:'需求规格派生设计',brief:'沿用需求编号',templateId:'software-design',source:requirements.acceptedRequirements});
        const linkedRequirements=service.get(derivedDesign).materials[0];
        assert.equal(service.getMaterial({taskId:derivedDesign,ref:linkedRequirements.ref}).content,requirementsBody);
        exportKind='zip';
        const designId = service.create({ title: '库存设计说明', brief: '库存查询', templateId: 'software-design' });
        const design = await finish(designId);
        const taskId = service.create({ title: '库存测试方案', brief: '测试库存查询', templateId: 'test-design', source: design.acceptedDesign });
        const approved = await finish(taskId);
        service.startTrace(taskId);
        await wait(taskId, task => task.trace?.status === 'completed');
        const target = { taskId, draftId: approved.current.draft, caseId: 'TC-001' };
        service.execution.saveResult({ ...target, status: 'failed', actual: '首次结果与预期不符', expectedRevision: 0 });
        assert(await service.execution.attachEvidence(target));
        const first = service.reports.create(taskId);
        selectedEvidence = proof2;
        assert(await service.execution.attachEvidence(target));
        service.execution.saveResult({ ...target, status: 'passed', actual: '复测结果正常', expectedRevision: 1 });
        const latest = service.reports.create(taskId);
        const task = service.get(taskId);
        const [initialAttachment, laterAttachment] = task.execution.cases[0].attachments;
        assert.equal(initialAttachment.sha256, sha(fs.readFileSync(proof1)));
        assert.equal(laterAttachment.sha256, sha(fs.readFileSync(proof2)));
        // 通过实际 Word 导出器生成文件，检查取消、失败与锁释放。
        exportKind = 'docx';
        outputPath = path.join(root, '已验收正文.docx');
        cancelled = true;
        assert.equal(await service.exportWord(taskId), false);
        assert.equal(service.get(taskId).exports.length, 0);
        cancelled = false;
        outputPath = path.join(root, '不存在的目录', '正文.docx');
        await assert.rejects(() => service.exportWord(taskId), /ENOENT/);
        assert.equal(service.get(taskId).exports.length, 0);
        outputPath = path.join(root, '已验收正文.docx');
        assert(await service.exportWord(taskId));
        assert.equal(service.get(taskId).exports[0].outputId, approved.current.draft);
        assert(new AdmZip(outputPath).readAsText('word/document.xml').includes('TC-001'));
        outputPath = path.join(root, '首轮执行报告.docx');
        assert(await service.reports.exportWord({ taskId, reportId: first }));
        const reportXml = new AdmZip(outputPath).readAsText('word/document.xml');
        assert(reportXml.includes('首次结果与预期不符'));
        assert(!reportXml.includes('复测结果正常'));
        assert.equal(service.get(taskId).reports[1].exports.length, 1);
        exportKind = 'csv';
        outputPath = path.join(root, '需求追踪');
        assert(await service.reports.exportTrace({ taskId, draftId: approved.current.draft }));
        assert(fs.readFileSync(outputPath + '.csv', 'utf-8').includes(approved.current.draft));
        exportKind = 'zip';
        outputPath = path.join(root, '第一次移交');
        const firstTarget = { taskId, reportId: first };
        cancelled = true;
        assert.equal(await service.reports.exportBundle(firstTarget), false);
        assert.equal(service.get(taskId).reports[1].bundleExports, undefined);
        cancelled = false;
        assert(await service.reports.exportBundle(firstTarget));
        const priorPackage = readBundle(outputPath + '.zip');
        assert.equal(priorPackage.manifest.testPlan.draftId, target.draftId);
        assert.equal(priorPackage.manifest.executionReport.id, first);
        assert.equal(priorPackage.manifest.executionReport.counts.failed, 1);
        assert.deepEqual(priorPackage.manifest.linkedDesigns, [design.acceptedDesign]);
        const priorEvidence = priorPackage.manifest.files.filter(item => item.role === 'evidence');
        assert.deepEqual(priorEvidence.map(item => item.attachmentId), [initialAttachment.id]);
        assert(priorEvidence[0].path.includes('库存日志'));
        assert.equal(priorPackage.zip.readAsText(priorEvidence[0].path), 'proof A');
        const priorReportZip = new AdmZip(priorPackage.zip.readFile('测试执行报告.docx'));
        assert(priorReportZip.readAsText('word/document.xml').includes('首次结果与预期不符'));
        assert(!priorReportZip.readAsText('word/document.xml').includes('复测结果正常'));
        const exportMetadata = createFactoryService(deps).get(taskId).reports[1].bundleExports[0];
        assert.equal(exportMetadata.sha256, sha(priorPackage.bytes));
        assert.equal(exportMetadata.evidenceCount, 1);
        const { createFactoryBundleVerifier } = require('../electron/services/factoryBundleVerifier.cjs');
        const verify = createFactoryBundleVerifier({ dialog: { showOpenDialog: deps.dialog.showOpenBundle } });
        const verified = await verify(exportMetadata.sha256);
        assert.equal(verified.valid, true, JSON.stringify(verified.issues));
        assert.equal(verified.matchedCount, priorPackage.manifest.files.length);
        assert.equal(verified.manifest.reportId, first);
        assert.equal(service.list().find(item => item.id === taskId).bundleExportCount, 1);
        const meta = path.join(root, 'workspace', 'factory', taskId, 'task.json');
        const original = JSON.parse(fs.readFileSync(meta, 'utf-8'));
        const legacy = structuredClone(original);
        delete legacy.reports[1].evidenceIds;
        delete legacy.execution.records['TC-001'].attachments[0].sha256;
        fs.writeFileSync(meta, JSON.stringify(legacy), 'utf-8');
        outputPath = path.join(root, '旧报告交付包.zip');
        assert(await service.reports.exportBundle(firstTarget));
        const legacyPackage = readBundle(outputPath);
        assert.deepEqual(legacyPackage.manifest.files.filter(item => item.role === 'evidence').map(item => item.attachmentId), [initialAttachment.id]);
        const evidencePath = path.join(root, 'workspace', 'factory', taskId, 'execution-evidence', laterAttachment.id + '.png');
        fs.writeFileSync(evidencePath, 'altered', 'utf-8');
        outputPath = path.join(root, '证据异常.zip');
        await assert.rejects(() => service.reports.exportBundle({ taskId, reportId: latest }), /证据校验失败/);
        assert(!fs.existsSync(outputPath));
        assert.equal(service.get(taskId).reports[0].bundleExports, undefined);
        fs.unlinkSync(evidencePath);
        await assert.rejects(() => service.reports.exportBundle({ taskId, reportId: latest }), /证据文件无法读取/);
        assert(!fs.existsSync(outputPath));
        fs.writeFileSync(evidencePath, 'proof B', 'utf-8');
        assert(await service.reports.exportBundle({ taskId, reportId: latest }));
        assert.equal(service.get(taskId).reports[0].bundleExports.length, 1);
        console.log('实际 Word 正文与历史报告、CSV 版本、取消失败重试验证通过。');
        console.log('交付包文档、中文路径、快照证据隔离、旧报告兼容、文件哈希校验、篡改和缺失拦截、取消及归档记录验证通过');
    }
    finally {
        electronDialog.showSaveDialog = originalSaveDialog;
        fs.rmSync(root, { recursive: true, force: true });
    }
}).then(() => {
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
    app.exit(0);
}).catch(error => {
    console.error(error);
    fs.rmSync(runtimeRoot, { recursive: true, force: true });
    app.exit(1);
});

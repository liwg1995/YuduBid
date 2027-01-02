// 仅用于隔离的服务与桌面验收，不读取用户模型配置。
const fs = require('node:fs');
const path = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { getSoftwareCopyrightDir } = require('../electron/utils/paths.cjs');

function createMockAiService(fields, app) {
  let generatedImageIndex = 0;
  return {
    getImageModelAvailability() {
      return { available: true, status: 'available', message: '软著验证生图模型可用' };
    },
    async requestJson() {
      return {
        product_positioning: `${fields.softwareName}是一套面向招投标资料编制与审查场景的桌面应用。`,
        industry: fields.industry,
        target_users: ['投标专员', '项目经理', '企业管理人员'],
        core_value: '帮助用户整理招投标资料、生成文档内容并检查响应完整性。',
        business_features: ['技术方案生成', '商务标资料管理', '知识库检索', '标书查重', '废标项检查', '软著资料生成'],
        operation_flow: ['进入系统', '选择业务功能', '导入或填写资料', '启动生成或检查任务', '查看结果并导出资料'],
        main_functions: fields.mainFunctions,
        technical_characteristics: fields.technicalFeatures,
        manual_modules: [
          {
            title: '技术方案',
            purpose: '用于生成和编辑投标技术方案正文。',
            entry: '左侧导航栏的技术方案菜单',
            visible_elements: ['步骤区域', '正文编辑区', '导出按钮'],
            operation_steps: ['导入招标文件', '生成目录', '生成正文', '检查并导出文档'],
            validation_rules: ['招标文件不能为空', '目录节点需有效'],
            feedback: '页面展示生成进度、正文内容和导出结果。',
            screenshot: '技术方案页面截图预留位',
          },
          {
            title: '软著生成',
            purpose: '用于生成软件著作权申请表、操作手册和代码材料。',
            entry: '左侧导航栏的软件著作/软著生成菜单',
            visible_elements: ['项目来源', '申请字段', '任务进度', '草稿资料', '正式资料'],
            operation_steps: ['选择项目', '补全字段', '生成草稿', '检查并确认草稿', '导出正式资料'],
            validation_rules: ['软件名称不能为空', '草稿需完整'],
            feedback: '页面展示草稿检查结果和正式资料路径。',
            screenshot: '软著生成页面截图预留位',
          },
        ],
      };
    },
    async chat() {
      return [
        `# ${fields.softwareName} 操作手册`,
        '',
        '## 一、相关文档',
        '',
        '| 文档名称 | 说明 |',
        '| --- | --- |',
        '| 总体设计说明 | 说明软件目标、用户对象和总体功能组成。 |',
        '| 详细设计说明 | 说明各功能模块的输入、处理和输出。 |',
        '| 测试用例 | 记录主要功能的测试过程和结果。 |',
        '',
        '## 二、说明',
        '',
        `${fields.softwareName}面向${fields.industry}场景，用户可通过软件完成资料导入、内容生成、材料检查和结果导出等工作。`,
        '',
        '## 三、功能特点',
        '',
        '软件围绕招投标资料处理流程组织功能入口，并在关键步骤展示任务进度和处理结果。',
        '',
        '## 四、系统要求',
        '',
        `运行平台为${fields.runningPlatform}，运行支撑环境为${fields.runtimeSupport}。`,
        '',
        '## 五、技术方案',
        '',
        '用户从左侧导航栏进入技术方案页面，导入招标文件后可生成目录和正文内容。',
        '',
        '【截图预留：技术方案页面截图预留位】',
        '',
        '## 六、软著生成',
        '',
        '用户从软件著作菜单进入软著生成页面，选择项目并补全字段后生成草稿，检查通过后导出正式资料。',
        '',
        '【截图预留：软著生成页面截图预留位】',
        '',
        '## 七、常见问题解答',
        '',
        '如生成结果不完整，用户应检查输入字段和项目源码后重新生成。',
        '',
        '## 八、术语表',
        '',
        '| 术语 | 说明 |',
        '| --- | --- |',
        '| 草稿 | 正式导出前可编辑确认的软著材料。 |',
        '| 正式资料 | 确认草稿后导出的申请表、手册和代码材料。 |',
        '',
      ].join('\n');
    },
    async generateImage() {
      generatedImageIndex += 1;
      const canvas = createCanvas(1024, 1024);
      const context = canvas.getContext('2d');
      context.fillStyle = generatedImageIndex % 2 ? '#eef4ff' : '#f8fafc';
      context.fillRect(0, 0, 1024, 1024);
      context.fillStyle = '#1d4ed8';
      context.font = 'bold 46px sans-serif';
      context.fillText(`AI Illustration ${generatedImageIndex}`, 110, 250);
      context.fillStyle = '#334155';
      context.font = '28px sans-serif';
      context.fillText('Software copyright verification', 110, 320);
      const outputDir = path.join(getSoftwareCopyrightDir(app), 'mock-ai-output');
      fs.mkdirSync(outputDir, { recursive: true });
      const filePath = path.join(outputDir, `generated-${generatedImageIndex}.png`);
      fs.writeFileSync(filePath, canvas.toBuffer('image/png'));
      return { success: true, file_path: filePath, asset_url: '', mime_type: 'image/png' };
    },
  };
}

function createVerifyFields() {
  return {
    softwareName: '禹都AI解决方案助手软件',
    shortName: '禹都AI解决方案助手',
    version: 'V1.0',
    category: '应用软件',
    developmentCompletedDate: '2026-06-08',
    developmentMode: '单独开发',
    softwareDescription: '原创',
    publishStatus: '未发表',
    firstPublishDate: '',
    copyrightOwner: '中国/河南省/企业/禹都科技有限公司/统一社会信用代码91410100MA00000000',
    rightsScope: '全部权利',
    rightsAcquisition: '原始取得',
    developmentHardware: 'Apple Silicon/16GB/512GB',
    runningHardware: '常规办公电脑/8GB内存及以上',
    developmentOs: 'macOS 15',
    developmentTools: 'VS Code、Vite、Electron',
    runningPlatform: 'Windows 10 及以上、macOS 13 及以上',
    runtimeSupport: 'Electron、Chromium、Node.js',
    programmingLanguage: 'TypeScript、JavaScript、CSS',
    sourceLineCount: '',
    developmentPurpose: '提升招投标资料编制效率',
    industry: '招投标与企业办公软件',
    mainFunctions: '招标文件解析、技术方案生成、商务标资料管理、知识库检索、标书查重、废标项检查、软著材料生成。',
    technicalFeatures: '桌面端 Electron 应用，支持 Markdown 编辑、AI 文档生成、Word 导出和本地工作区存储。',
    pageCount: '',
  };
}

module.exports = { createMockAiService, createVerifyFields };

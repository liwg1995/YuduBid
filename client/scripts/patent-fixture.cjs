const fs = require('node:fs');
const path = require('node:path');

function createMockAiService() {
  return {
    async collectJsonResponse(request = {}) {
      if (request.schemaName === 'PatentTechnicalTopic') {
        return { topic: '投标文件风险项智能检查' };
      }
      if (request.schemaName === 'PatentFactSupplements') {
        return {
          suggestions: [{
            fact: '需确认风险分级阈值的确定方式',
            content: '建议补充：建议结合历史风险样本的严重程度与命中概率设置分级阈值，并由发明人确认具体取值。',
            basis: '依据已有风险分级流程推断，具体参数待确认',
            confidence: 'medium',
          }],
        };
      }
      return {
        summary: '已从项目资料中识别出投标文件检查相关创新点。',
        points: [
          {
            title: '一种投标文件风险项自动检查方法及系统',
            technicalBackground: '投标文件编制后需要人工核对硬性条款、废标项和响应完整性。',
            innovation: '通过结构化条款抽取、响应证据匹配和风险项分级形成闭环检查。',
            difference: '区别于普通关键词检索，能够结合条款上下文和投标响应材料生成风险判断。',
            feasibility: '可基于已有文档解析、条款抽取和规则检查模块实现。',
            recommendedClaims: ['方法', '系统'],
            evidence: [{
              filePath: 'docs/technical-design.md',
              lineStart: 1,
              lineEnd: 3,
              excerpt: '系统解析招标文件硬性条款，抽取废标项，匹配投标文件响应证据。',
              evidenceType: 'implementation',
              confidence: 'high',
            }],
            assumptions: [],
            missingFacts: ['需确认风险分级阈值的确定方式'],
            scores: {
              technicality: 88,
              noveltyPotential: 72,
              inventivenessPotential: 74,
              evidenceStrength: 86,
              feasibility: 91,
              protectionValue: 78,
            },
            score: 91,
          },
        ],
      };
    },
    async chat(request = {}) {
      const title = request.logTitle || request.log_title || '';
      if (title.includes('查新')) {
        return [
          '## 查新资料整理',
          '### 一、现有技术条目',
          '- 资料 A：用于核对投标文件条款，公开来源为用户提供资料。',
          '### 二、与本案的区别点',
          '- 本案强调结构化抽取与风险分级闭环。',
          '### 三、可回写至交底书 1.1 的文字',
          '现有方案多依赖人工核对或简单关键词检索。',
          '### 四、风险与待补充',
          '- 需继续核验公开来源。',
        ].join('\n');
      }
      if (title.includes('修订摘要')) {
        return '已补充实施例，并保持主专利点和流程结构一致。';
      }
      if (title.includes('章节扩写')) {
        const prompt = request.messages?.at(-1)?.content || '';
        const heading = prompt.match(/指定二级标题：(## [^\n]+)/)?.[1] || '## 一、章节';
        return [
          heading,
          '### 9.9 （一）章节要点',
          '#### 9.9.9 处理步骤',
          '##### 9.9.9.9 实现方式',
          '###### 9.9.9.9.9 可选方案',
          '1. 第一项执行步骤',
          '2. 第二项执行步骤',
          '本章节基于项目证据详细说明技术实现、处理关系与技术效果。'.repeat(78),
        ].join('\n\n');
      }
      if (title.includes('技术图补充')) {
        return [
          '#### 系统框图',
          '```mermaid',
          'flowchart TD',
          'A[导入文档] --> B[风险检查]',
          '```',
          '#### 执行时序图',
          '```mermaid',
          'sequenceDiagram',
          'participant U as 用户',
          'participant S as 检查服务',
          'U->>S: 提交文档',
          'S-->>U: 返回检查结果',
          '```',
        ].join('\n');
      }
      if (title.includes('质量修订')) {
        return [
          '# 技术交底书',
          '**案件名称**：一种投标文件风险项自动检查方法及系统',
          '**技术联系人**：待填写',
          '**专利类型**：发明',
          '**联系电话**：待填写',
          '**联系邮箱**：待填写',
          '## 一、相关技术背景',
          '现有技术说明。',
          '## 二、针对上述缺点，说明本发明所要解决的技术问题',
          '技术问题说明。',
          '## 三、本发明技术方案的详细阐述',
          '```mermaid\nflowchart LR\nA[导入文档] --> B[风险检查]\n```',
          '## 四、与现有技术相比，本发明具有哪些优点？',
          '技术效果说明。',
          '## 五、本发明的技术关键点和欲保护点是什么？',
          '保护点说明。',
          '## 六、其它（实施例、技术效果、参数示例）',
          '具体实施例说明。',
        ].join('\n');
      }
      if (title.includes('修订')) {
        return [
          '# 技术交底书',
          '**案件名称**：一种投标文件风险项自动检查方法及系统',
          '## 一、相关技术背景',
          '补充修订后的现有技术说明。',
          '## 六、其它（实施例、技术效果、参数示例）',
          '新增实施例：系统导入招标文件和投标文件后生成风险项清单。',
        ].join('\n');
      }
      return [
        '# 技术交底书',
        '**案件名称**：一种投标文件风险项自动检查方法及系统',
        '**技术联系人**：待填写',
        '**专利类型**：发明',
        '## 注意事项',
        '交底书应使代理人能看懂。',
        '## 一、相关技术背景',
        '待补充查新资料。',
        '## 三、本发明技术方案的详细阐述',
        '```mermaid',
        'flowchart LR',
        'A[导入文档] --> B[风险检查]',
        '```',
      ].join('\n');
    },
  };
}

function writeFixtureProject(projectDir) {
  fs.mkdirSync(path.join(projectDir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(projectDir, 'src', 'services'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'docs', 'technical-design.md'), [
    '# 投标文件风险检查设计',
    '系统解析招标文件硬性条款，抽取废标项，匹配投标文件响应证据。',
    '检查结果按风险等级输出，并支持定位原文。',
  ].join('\n'), 'utf-8');
  fs.writeFileSync(path.join(projectDir, 'src', 'services', 'riskCheck.ts'), [
    'export function checkRiskItems(tenderItems, bidEvidence) {',
    '  return tenderItems.map((item) => ({ item, matched: Boolean(bidEvidence[item.id]) }));',
    '}',
  ].join('\n'), 'utf-8');
}

module.exports = { createMockAiService, writeFixtureProject };

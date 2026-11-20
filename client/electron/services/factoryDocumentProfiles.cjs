// 依据公开标准说明与工程指南制定的项目裁剪规范；目录不是标准原文或符合性认证。
const references = {
  requirements: { title: 'ISO/IEC/IEEE 29148:2018', url: 'https://www.iso.org/standard/72089.html' },
  architecture: { title: 'ISO/IEC/IEEE 42010:2022', url: 'https://www.iso.org/standard/74393.html' },
  design: { title: 'NASA Software Engineering Handbook · Software Design Description', url: 'https://swehb.nasa.gov/spaces/SWEHBVD/pages/102695674/5.13+-+SwDD+-+Software+Design+Description' },
  testing: { title: 'ISO/IEC/IEEE 29119-3:2021', url: 'https://www.iso.org/standard/79429.html' },
};
const section = (id, title, aliases = []) => ({ id, title, aliases: [title, ...aliases] });
const control = section('control', '文档控制', ['文档标识与修订记录', '版本与修订', 'Document Control']);
const scope = section('scope', '目的与范围', ['概述与范围', '引言', 'Introduction']);
const terms = section('terms', '术语与参考资料', ['术语与引用', '术语和定义', '术语定义', 'Terms and References']);
const questions = section('questions', '风险与待确认事项', ['待确认事项', '待确认问题', '未决问题', '风险和假设', 'Open Issues']);
const profiles = {
  'requirements-spec': {
    id: 'srs', name: '需求规格说明书规范', version: 1, references: [references.requirements],
    sections: [control, scope, terms,
      section('context', '业务背景与系统边界', ['总体描述', '系统上下文', '业务背景']),
      section('roles', '角色与权限', ['权限矩阵', '用户角色']),
      section('functional', '功能需求', ['功能性需求', 'Functional Requirements']),
      section('interfaces', '外部接口需求', ['接口需求', 'External Interfaces']),
      section('data', '数据需求与业务规则', ['数据要求', '数据需求', '业务规则']),
      section('quality', '质量属性与约束', ['非功能需求', '质量需求', '非功能性需求']),
      section('acceptance', '验收条件与需求追踪', ['验收与追踪', '需求追踪', '验收追踪', 'Traceability']), questions],
    guidance: [
      '文档控制列出文档标识、版本、状态、编制依据和修订记录；编制/审核责任人缺失时标待填写，不虚构签名、审批或日期。',
      '每条需求应独立、明确、可验证，记录稳定编号、来源位置、优先级、角色、前置条件、正常行为、输入输出、异常边界和验收方法。沿用原始编号；缺少编号时采用REQ-001等稳定格式。',
      '记录范围内与范围外内容、系统上下文、角色权限矩阵、外部接口的数据和约束，以及数据生命周期和业务规则。',
      '性能、安全、可靠性、可用性等质量要求使用已提供的可测指标；未知指标、约束或业务规则列入带编号、影响和确认责任的待确认清单。',
      '追踪表连接来源/上层目标、需求编号、验收条件和验证方法，不把技术选型或设计假设写成已确认需求。',
    ],
  },
  'software-design': {
    id: 'sdd', name: '软件设计说明书规范', version: 1, references: [references.architecture, references.design],
    sections: [control, scope, terms,
      section('basis', '设计依据与需求基线', ['需求基线', '设计依据', '需求映射']),
      section('architecture', '架构与设计视图', ['系统架构', '架构设计', '设计视图']),
      section('units', '模块与单元设计', ['模块职责', '组件设计', '详细设计']),
      section('interfaces', '接口设计', ['接口定义', 'Interface Design']),
      section('data', '数据设计', ['数据模型', '数据结构']),
      section('behavior', '行为与异常设计', ['流程与状态', '事务与并发', '关键流程', '事务策略']),
      section('quality', '质量属性与设计决策', ['质量属性', '设计决策', '安全设计']),
      section('verification', '需求追踪与验证设计', ['需求追踪', '验收映射', '验证设计', '需求与设计映射']), questions],
    guidance: [
      '文档控制记录版本、状态、修订和编制依据；引用需求基线的任务、正文版本和需求编号，缺失信息标待确认。',
      '架构说明利益相关者、关注点、视图及其相互关系；按适用范围呈现结构、运行和部署视图，不适用的视图写明原因。',
      '模块/单元记录职责、分配的需求、依赖、处理逻辑、资源与约束；接口记录调用角色、输入输出、校验、错误码、协议与版本。',
      '数据设计列出全部被流程引用的实体、字段、类型、约束与关系；行为设计覆盖状态转换、异常恢复、事务、并发和幂等边界。',
      '设计决策记录候选方案、选择理由和权衡；质量属性落实到设计机制与验证方法，未决技术方案明确为设计假设。',
      '追踪矩阵将需求编号映射至模块、接口、数据/行为设计及验证项；不能静默改变已确认需求或声称尚未执行的测试通过。',
    ],
  },
  'test-design': {
    id: 'test-plan', name: '测试方案与用例规范', version: 1, references: [references.testing],
    sections: [control, scope, terms,
      section('basis', '测试依据与对象', ['测试依据', '测试对象']),
      section('strategy', '测试策略与风险', ['测试策略', '测试方法']),
      section('environment', '测试环境与数据', ['测试环境', '环境与数据']),
      section('criteria', '准入准出与暂停恢复', ['准入准出', '入口和退出', '进入和退出', '暂停与恢复']),
      section('cases', '测试用例', ['测试用例设计', 'Test Cases']),
      section('trace', '需求覆盖与追踪', ['需求覆盖', '需求追踪', '覆盖矩阵']),
      section('results', '执行记录与缺陷管理', ['结果记录', '执行记录', '缺陷管理']), questions],
    guidance: [
      '记录文档标识、版本、状态、测试依据及被测对象版本；明确范围内、范围外、风险、优先级和测试责任，未知信息标待确认。',
      '覆盖正常、边界、异常、权限和状态转换，说明功能及非功能测试方法、环境、依赖、数据准备与清理。',
      '明确进入、退出、暂停和恢复条件。每条用例记录稳定编号（如TC-001）、需求来源、优先级、前置条件、数据、操作步骤和可判定预期结果。',
      '覆盖表映射需求到用例并说明未覆盖原因。执行前实际结果、证据、执行人和日期保持待执行，不预填通过。',
      '规定执行结果、异常/缺陷、复测和证据的记录方式；计划和用例不得冒充已经执行的测试报告。',
    ],
  },
};
function documentProfileFor(origin) {
  return profiles[origin] ? JSON.parse(JSON.stringify(profiles[origin])) : undefined;
}
function profilePrompt(profile, stageId) {
  if (!profile || !['outline', 'draft', 'check'].includes(stageId)) return '';
  const action = stageId === 'check' ? '对照以下项目规范逐项评审正文，缺项指出位置与修订建议，不得将规则检查或自查表视为语义正确性证明。' : stageId === 'outline' ? '提纲应安排以下必备内容，正文编制阶段保留这些一级标题。' : '按以下顺序使用中文Markdown一级/二级标题编写正文；项目不适用项保留章节并说明裁剪理由，不用空标题或占位表格代替内容。';
  return '\n项目文档规范：' + profile.name + ' v' + profile.version + '（参照公开标准说明裁剪，不声明标准符合性认证）。' + action
    + '\n参考依据（用于裁剪参考）：' + profile.references.map((item) => item.title).join('；') + '。在参考资料中说明适用范围，不虚构条款号或符合性结论。'
    + '\n章节：\n' + profile.sections.map((item, index) => (index + 1) + '. ' + item.title).join('\n')
    + '\n编制规则：\n' + profile.guidance.map((item) => '- ' + item).join('\n');
}
function plainMarkdown(text) {
  let fence; const lines = [];
  for (const line of String(text || '').replace(/<!--[\s\S]*?-->/g, (value) => value.replace(/[^\n]/g, '')).split(/\r?\n/)) {
    const match = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length && line.slice(match[0].length).trim() === '') fence = undefined;
      lines.push(''); continue;
    }
    lines.push(fence ? '' : line);
  }
  return lines;
}
function normalize(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[*_`#]/g, '').replace(/\s+/g, '');
}
function inspectDocument(profile, content, outputId) {
  if (!profile) return undefined;
  const lines = plainMarkdown(content); const headings = [];
  lines.forEach((line, index) => {
    const atx = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (atx) headings.push({ text: atx[1], index, level: line.trimStart().match(/^#+/)[0].length });
    else if (index > 0 && /^ {0,3}(?:=+|-+)\s*$/.test(line) && lines[index - 1].trim()) headings.push({ text: lines[index - 1].trim(), index: index - 1, level: line.trim().startsWith('=') ? 1 : 2 });
  });
  const findings = []; const checks = [];
  for (const section of profile.sections) {
    const found = headings.find((heading) => !/^(缺少|缺失|未提供|待补充)/.test(heading.text.replace(/^[\d.、\s]+/, '')) && section.aliases.some((alias) => normalize(heading.text).includes(normalize(alias))));
    let populated = false;
    if (found) {
      const end = headings.find((heading) => heading.index > found.index && heading.level <= found.level)?.index ?? lines.length;
      const body = lines.slice(found.index + 1, end).filter((line) => !/^ {0,3}#{1,6}\s/.test(line)).join('\n').replace(/<!--[^]*?-->/g, '').replace(/[\s|:*_=\-]/g, '');
      populated = body.length >= 4;
    }
    checks.push({ id: section.id, label: section.title, passed: Boolean(found && populated) });
    if (!found || !populated) findings.push({ id: section.id, severity: 'error', message: !found ? '缺少章节：' + section.title : '章节正文不足：' + section.title, suggestion: '补充「' + section.title + '」的适用内容；如不适用，写明原因和影响。' });
  }
  if (!headings.length && /^\s*#{1,6}\s/m.test(String(content || ''))) findings.push({ id: 'hidden-headings', severity: 'error', message: '标题只存在于代码块或注释中，未识别到正式章节。', suggestion: '取消包裹整篇文档的代码围栏或注释，使用正文中的Markdown标题；仅代码示例放在代码块内。' });
  const visible = lines.join('\n');
  const hasRequirements = /\b(?:REQ[-_][A-Z0-9._-]+|N?FR[-_]\d+|R\d{2,})\b/i.test(visible);
  if (!hasRequirements) findings.push({ id: 'requirement-ids', severity: 'warning', message: '未识别到常见需求编号，请核对自定义编号与追踪关系。', suggestion: '沿用来源编号；无来源编号时补充稳定需求编号，并建立追踪表。' });
  if (profile.id === 'test-plan' && !/\b(?:TC|TEST)[-_]\d+\b/i.test(visible)) findings.push({ id: 'case-ids', severity: 'warning', message: '未识别到常见用例编号，请人工核对。', suggestion: '为用例分配稳定编号，并连接需求、步骤和预期结果。' });
  return { ruleVersion: 1, outputId, profileId: profile.id, profileVersion: profile.version, checks, findings, passed: !findings.some((item) => item.severity === 'error'), scope: '仅检查章节结构、非空内容和常见编号，不验证业务正确性或标准符合性。' };
}
module.exports = { documentProfileFor, profilePrompt, inspectDocument, plainMarkdown };

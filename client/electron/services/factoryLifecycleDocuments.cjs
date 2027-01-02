// 技能由用户导入、启停。工作流沿用创建时的版本，不在每次续跑时解析最新版本。
const isLifecycleSkill = skill => /^software-lifecycle-docs$/i.test(skill.name.trim());
// 启用只提供候选。只识别紧邻技能名的选用指令或 @ 引用，避免把按钮、应用等文字误解为指令。
function requestsLifecycle(text) {
  const mentions = text.matchAll(/(?<![\w-])software-lifecycle-docs(?![\w-])/gi);
  let selected = false;
  for (const match of mentions) {
    const prefix = text.slice(0, match.index).split(/[，,。；;！!？?\n]/).at(-1);
    if (/(?:请勿|不要|不用|不想|不需|无需|不再|别|禁止|禁用|停用|取消|移除|不使用|不启用|不选|不调用|do not|don't)\s*[^，,。]{0,18}$/i.test(prefix)) {
      selected = false;
    } else if (/(?:@|(?:使用|选用|调用|采用|指定|改用|加载|遵循|按照|试用|测试|(?<![应启禁停不])用|按|\buse|\bapply)\s*(?:已安装的|本地的?|这个|该)?\s*(?:文档)?(?:技能|skill)?\s*[:：]?\s*[@「“"'‘]?)\s*$/i.test(prefix)) {
      selected = true;
    }
  }
  return selected;
}
const stages = {
  clarify: {
    files: ['analysis_rules'],
    instructions: '编写 SRS 需求规格说明。按软件、模块、子模块描述用例与需求来源，为可验收需求分配稳定的 REQ-01 等编号。逐项说明条件、输入、行为、异常及验收标准。未提供的性能和质量指标标为待确认。',
  },
  design: {
    files: ['analysis_rules', 'traceability_policy'],
    instructions: '编写 SDD 软件设计说明。先读 SRS，给部件、接口和关键方法分配 DES-01 等设计编号。描述架构、数据、方法签名、接口输入输出、异常和部署约束。用映射表逐项列出设计编号与原需求编号，可按两个方向核对覆盖。',
  },
  test_design: {
    files: ['traceability_policy', 'test_policy'],
    instructions: '先读 SRS 和 SDD。区分单元测试计划 UTP（范围、策略、环境、准入退出）、单元测试说明 UTD（方法、数据、步骤、断言）、集成和系统用例。给用例分配 TC-01 等稳定编号，逐项写前置条件、输入、步骤和预期。单元和集成用例直接关联 DES 编号，系统用例直接关联 REQ 编号。说明边界、失败与恢复。未执行的用例标为未执行。',
  },
  test: {
    files: ['traceability_policy', 'test_policy'],
    instructions: '编写测试报告。先读测试设计及用例，沿用 TC 编号。单元和集成结果追踪 SDD 设计项，系统结果追踪 SRS 需求。分开列出预期、实际结果、命令、退出码和证据。分别统计自动测试块与设计用例。按实际断言区分通过、部分覆盖、失败、未执行和阻塞，列出未验证的步骤。静态检查不能证明浏览器交互或部署通过。',
  },
};
function applies(nodeId) {
  return Object.hasOwn(stages, nodeId);
}

function instructions(nodeId) {
  return '\n按 software-lifecycle-docs 的内容和追踪规则统一当前阶段文档。'+stages[nodeId].instructions+
    '沿用已有标识，保持跨文档一致。当前只提交本节点声明的流程文档。正式 Word 编排、截图、审计是独立交付步骤，不能声称已执行。将本次核对或写入的文档和实际采用的规则填入 skillUsage。';
}

function load(skill, nodeId, assets, { standalone = false } = {}) {
  const included = [];
  const sections = [skill.content];
  for (const name of stages[nodeId].files) {
    const file = 'references/'+name+'.md';
    if (!skill.files?.some(item=>item.path===file)) continue;
    const spec = assets.skillFile({id:skill.id,revision:skill.revision,file});
    if (spec.format!=='text'||!spec.content?.trim()) throw Error('文档规范不可读，请检查技能附件 '+file);
    included.push(file);
    sections.push('已载入 '+file+'\n'+spec.content);
  }
  sections.push(standalone ? stages[nodeId].instructions : instructions(nodeId));
  return {content:sections.join('\n\n'), included};
}

// 按当前流程的文档名称检查可直接核实的追踪关系，不替代人工复核或 Word 版式审计。
function traceIssues(file, text, upstream = '') {
  const rule = {
    'requirement.md': ['REQ', null],
    'design.md': ['DES', 'REQ'],
    'test-cases.md': ['TC', 'DES'],
    'unit-test-plan.md': [null, 'DES'],
    'unit-test-description.md': [null, 'DES'],
    'test-report.md': [null, 'TC'],
  }[file];
  if (!rule) return [];
  const [own, parent] = rule;
  const ids = (value, type) => new Set((value.match(/\b(?:REQ|DES|TC)-[\w.-]*\d\b/gi)||[])
    .map(id=>id.toUpperCase()).filter(id=>id.startsWith(type+'-')));
  const issues = [];
  if (own && !ids(text,own).size) issues.push(file+' 缺少可核对的 '+own+' 编号。请为本阶段条目分配稳定编号，如 '+own+'-01。');
  if (parent) {
    const known = ids(upstream,parent);
    if (known.size && ![...ids(text,parent)].some(id=>known.has(id))) {
      issues.push(file+' 未引用前序文档中存在的 '+parent+' 编号。请按原编号逐项追踪，不要重新编号。');
    }
  }
  return issues;
}

function validate(run, read) {
  const skill = run.skillBindings?.find(isLifecycleSkill);
  // 同名自定义技能不一定提供这套编号规则。仅对带追踪规范的标准流程启用。
  if (!skill?.files?.some(file=>file.path==='references/traceability_policy.md')) return [];
  const source = {design:'requirement.md',test_design:'design.md',test:'test-cases.md'}[run.documentStage];
  try {
    const prior = source ? read(source) : '';
    return [run.artifactPath,...(run.extraArtifactPaths||[])].flatMap(file=>traceIssues(file,read(file),prior));
  } catch (error) {
    // 用户模板允许调整或移除前置节点，缺件由既有工作流校验。
    if (error.code==='ENOENT') return [];
    throw error;
  }
}

module.exports = { requestsLifecycle, applies, isLifecycleSkill, instructions, load, traceIssues, validate };

const proposal = {
  id: 'proposal',
  version: 1,
  name: '方案编制与评审',
  instructions: '',
  stages: [
    { id: 'analysis', label: '梳理需求', instruction: '根据任务要求和资料提取交付目标、约束、验收要求与待核实信息。' },
    { id: 'outline', label: '编制提纲', instruction: '根据任务要求、资料和需求分析给出可展开撰写的章节提纲。' },
    { id: 'outline-review', label: '确认提纲', review: true },
    { id: 'draft', label: '撰写正文', instruction: '按已确认的提纲写成完整中文方案，落实要求和验收标准，明确待核实内容。' },
    { id: 'check', label: '独立评审', instruction: '对照任务要求和原始资料审查初稿。列出具体问题、所在章节、依据和修订建议。' },
    { id: 'final-review', label: '验收成稿', review: true },
  ],
};

const softwareDesign = {
  id: 'software-design',
  version: 1,
  name: '软件设计说明与评审',
  description: '从需求和现有设计资料出发，编制可评审、可验证的软件设计说明。',
  instructions: '',
  stages: [
    {
      id: 'analysis',
      label: '分析软件需求',
      instruction: '梳理系统目标、范围、参与角色、已有约束、功能及质量要求。为每条需求分配稳定编号，记录资料名称与可定位的出处，并列出对应验收条件。资料未明确的判断应标为待确认。',
    },
    {
      id: 'outline',
      label: '编制设计提纲',
      instruction: '根据需求分析设计文档结构，覆盖系统边界、模块职责、关键流程、接口和数据、异常处理、质量属性与验证。为每节注明拟覆盖的需求编号及待确认事项。',
    },
    { id: 'outline-review', label: '确认设计提纲', review: true },
    {
      id: 'draft',
      label: '撰写设计说明',
      instruction: '沿用已确认提纲和需求编号，编写软件设计说明。说明组件职责、流程、接口输入输出、状态、数据与异常处理。将需求映射到设计章节和可执行的验收检查。待选技术、未确定接口与未验证指标应明确标记。',
    },
    {
      id: 'check',
      label: '评审设计说明',
      instruction: '以独立评审视角核对原始资料、需求编号、已确认提纲和当前设计说明。检查需求覆盖、接口及数据一致性、异常分支与可验证性。逐项给出严重程度、需求编号、章节、依据及修改建议。区分通过项与待核实项。',
    },
    { id: 'final-review', label: '验收设计说明', review: true },
  ],
};

const testDesign = {
  id: 'test-design',
  version: 1,
  name: '测试方案与用例评审',
  description: '基于需求和设计说明，编制测试范围、需求覆盖关系和可执行的测试用例。',
  instructions: '',
  stages: [
    {
      id: 'analysis',
      label: '梳理测试依据',
      instruction: '识别可验证需求、验收条件、测试对象、依赖、数据约束和待确认项。沿用资料中的需求编号，并标注来源。将缺失的预期行为列为待确认事项。',
    },
    {
      id: 'outline',
      label: '编制测试策划',
      instruction: '确定测试范围、环境、优先级、测试数据及入口和退出条件。列出需求与测试场景的对应关系，覆盖正常流程、边界、异常及状态转换。',
    },
    { id: 'outline-review', label: '确认测试策划', review: true },
    {
      id: 'draft',
      label: '编制测试方案和用例',
      instruction: '按确认的策划编制测试方案和用例。用例包含唯一编号、需求编号或可定位来源、优先级、前置条件、测试数据、步骤和预期结果。附需求覆盖表和未覆盖原因。所有用例属于待执行设计，实际结果留空。',
    },
    {
      id: 'check',
      label: '评审测试方案和用例',
      instruction: '对照需求及设计资料检查覆盖、可复现性、预期结果可判定性和用例编号。逐条给出严重程度、需求或用例编号、证据和修改建议。以静态文档评审为限。',
    },
    { id: 'final-review', label: '验收测试方案', review: true },
  ],
};

const requirementsSpec = {
  id: 'requirements-spec', version: 1,
  name: '需求规格说明与评审',
  description: '将原始需求整理成有编号、可验证、可追踪的需求规格说明，验收后作为软件设计依据。',
  instructions: '需求规格描述系统应当满足的行为和约束；技术实现方案、数据库和框架选型不属于已确认需求，除非原始资料明确规定。沿用已有需求编号，新增编号保持稳定。',
  stages: [
    { id: 'analysis', label: '梳理原始需求', instruction: '从交付要求和资料中识别目标、范围、参与角色、业务规则、外部依赖和约束。为需求保留或分配稳定编号，标注可定位的来源。区分明确事实、冲突和待确认项，不将推测写成已确认需求。' },
    { id: 'outline', label: '编制需求规格提纲', instruction: '按范围与术语、角色权限、功能需求、外部接口需求、数据要求、质量属性、业务规则、验收条件和待确认问题组织需求规格提纲。列出章节与需求编号映射，不省略异常和边界需求。' },
    { id: 'outline-review', label: '确认需求范围与提纲', review: true },
    { id: 'draft', label: '编制需求规格说明', instruction: '编写正式中文需求规格说明书（SRS），沿用确认的提纲及稳定需求编号。每条功能需求写明来源、角色、触发条件、前置条件、正常行为、输入输出、异常分支和可判定的验收条件。覆盖角色权限矩阵、外部接口与数据要求、业务规则、边界及状态转换。质量要求使用资料中已有的可测指标；缺失指标标为待确认，不擅自给出已确认数值。给出需求来源与验收追踪表、冲突和待确认清单。区分用户需求与设计假设，不以技术实现替代需求，不虚构测试结果。' },
    { id: 'check', label: '评审需求规格说明', instruction: '以 priorOutputs.draft 的需求规格正文为评审对象，对照原始要求、资料和已确认范围。核对编号唯一且沿用、来源可定位、需求完整且不矛盾、权限和异常边界明确、验收条件可判定、未知指标未被编造。每条问题引用原文及需求编号，给出严重程度和可操作修订建议。缺乏依据的建议标为待确认，不将设计偏好强加为业务需求。' },
    { id: 'final-review', label: '验收需求规格说明', review: true },
  ],
};

function reviewReturnTargets(stageId) {
  if (stageId === 'outline-review') return ['outline'];
  if (stageId === 'final-review') return ['outline', 'draft'];
  return [];
}

function describeTemplateFlow(template) {
  return {
    ...template,
    stages: template.stages.map((stage) => stage.review ? { ...stage, returnTargets: reviewReturnTargets(stage.id) } : stage),
  };
}

module.exports = {
  builtInTemplates: [softwareDesign, testDesign, proposal, requirementsSpec], softwareDesign, testDesign, requirementsSpec,
  describeTemplateFlow, reviewReturnTargets,
};

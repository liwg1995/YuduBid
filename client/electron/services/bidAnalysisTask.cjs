const { scopedAnalysisTasks } = require('../../src/shared/utils/scoringRules.mjs');
const { businessScoringPrompt } = require('../../src/shared/prompts/bidBook.cjs');
const { bidScope, responseRequirementsPrompt } = require('./bidScopeWorkflow.cjs');
const { suggestOriginalPlanMapping } = require('./originalPlanMapping.cjs');
const { checkDeviation } = require('./bidDeviation.cjs');
const { checkScoringCoverage } = require('./scoringCoverage.cjs');
const { splitUserTextByContextLimit } = require('../utils/userTextSplitter.cjs');

const stableSystemPrompt = `你是专业的招标文件分析助手。请严格基于用户提供的招标文件原文完成提取和总结。

通用要求：
1. 保持信息全面、准确，尽量使用原文内容，不要自行编造。
2. 如果原文没有提及，明确写“没有提及”或“原文未提及”。
3. 只输出最终结果，不输出过程、提示语或客套话。
4. 始终使用简体中文。`;

function jsonTask(title, goals, outputJson) {
  return { fields: Object.keys(JSON.parse(outputJson)), prompt: () => `任务：${title}

目标：${goals}

约束：
1. 输出格式必须为 JSON。
2. 严格按照以下 JSON 格式输出，只修改 value，禁止修改 key 和结构。
3. 原文中没有的字段填充“没有提及”。

JSON 格式：
${outputJson}

仅输出 JSON，不要输出其他内容。` };
}

function buildInvalidBidAndRejectionItemsPrompt() {
  return `任务：提取并分析招标文件中的“无效投标”和“废标项”。

概念边界：
1. “无效投标”指投标人、投标文件、签章密封、递交时间、报价、保证金、资格条件、实质性响应等原因导致投标被认定为无效、否决、不予受理或按无效响应处理的情形。
2. “废标项”指可能导致项目废标、采购失败、重新招标、终止评审、有效投标人不足或实质性响应不足的条款或风险项。
3. 原文使用“否决投标”“投标无效”“不予受理”“无效响应”“重大偏差”“实质性偏离”“废标情形”等同义表达时，也要按上述边界归类。

输出要求：
1. 必须明确区分“无效投标”和“废标项”。
2. “原文中明确提到的”只能提取招标文件原文中明确出现或同义表达的内容，尽量保留原文关键句；如果没有提及，写“- 原文未提及”。
3. “此类标书还可能涉及的”只补充原文未明确提及、但结合本招标文件类型和招投标经验判断非常重要的高风险遗漏项。
4. 不要罗列所有常见可能项，不要输出泛泛的通用清单；每个小节最多输出 3-5 条。
5. 如果没有明显需要补充的关键项，写“- 暂未发现必须补充的高风险项”。
6. 经验补充项每条前缀使用“重点补充：”，并用一句话说明为什么需要关注。
7. 不要使用表格，使用 Markdown 列表。
8. 仅输出下方格式，不要输出解释、过程或额外段落。
9. 不要输出三重引号、代码块标记或其他格式包裹符。

输出格式：
# 原文中明确提到的

## 无效投标
- ...

## 废标项
- ...

# 此类标书还可能涉及的

## 无效投标
- 重点补充：...

## 废标项
- 重点补充：...`;
}

const tasks = [
  {
    id: 'projectOverview', label: '项目概述', required: true, output: 'markdown', description: '提取项目基本信息、背景目的、规模预算、时间安排、实施内容和技术特点。',
    prompt: () => `任务：提取并总结项目概述信息。

请重点关注项目名称、基本信息、背景目的、规模预算、时间安排、实施内容、技术特点和其他关键要求。

工作要求：保持信息全面准确，尽量使用原文内容；只关注与项目实施有关的内容，不提取商务信息；直接返回整理好的项目概述。`,
  },
  {
    id: 'techRequirements', label: '技术评分要求', required: true, output: 'markdown', description: '提取技术评分项、权重分值、评分标准和原文位置。',
    prompt: () => `任务：提取技术评分要求。

只提取明确用于技术评审计分的评分项、分值或权重、评分规则及来源。不要把普通“技术参数”“技术要求”“技术方案”章节当作评分章节，不要提取商务、价格、资质等无关条目。

每一项按以下结构输出：
【评分项名称】：<原文描述，保留专业术语>
【权重/分值】：<具体分值或占比>
【评分标准】：<从招标原文逐字连续摘录完整评分规则，保留所有条件和分值，不要归纳改写>
【数据来源】：<章节、条款、页码或表格位置>

评分依据可以是表格或正文中的明确计分规则；不得根据技术要求推测或编造评分项、分值、权重。若全文未提供技术评分内容，只返回“未提及技术评分项”，不要以技术要求替代。直接返回提取结果。`,
  },
  {
    id: 'responseFileRequirements', label: '响应文件要求', required: false, output: 'markdown', description: '提取响应文件组成、技术文件目录和编制要求。',
    prompt: () => `任务：提取招标文件中的响应文件要求。

重点识别“投标文件组成”“响应文件组成”“技术文件”“技术标文件”“技术方案目录”“投标文件编制要求”“文件格式和章节要求”等内容。

只保留与技术文件、技术标、技术方案直接相关的组成目录和编制要求；不要提取报价文件、商务文件、资格证明、授权委托书、承诺函等非技术文件内容。保留原文顺序、章节名称、附件要求、格式要求和必须响应的重点。若原文没有明确响应文件目录，请明确写“原文未明确技术文件目录”。直接返回整理后的 Markdown。`,
  },
  { id: 'projectInfo', label: '项目信息', required: true, output: 'json', description: '项目名称、编号、类型、预算和地址。', ...jsonTask('提取项目信息', '提取项目名称、项目编号、项目类型、项目预算、项目地址。', `{"project_name":"项目名称","project_number":"项目编号","project_type":"项目类型","project_budget":"项目预算","project_address":"项目地址"}`) },
  { id: 'partAInfo', label: '甲方信息', required: true, output: 'json', description: '招标人公司、地址、联系人和电话。', ...jsonTask('提取甲方信息', '提取公司名称、地址、联系人、联系电话。', `{"company_name":"公司名称","address":"地址","contact_person":"联系人","contact_phone":"联系电话"}`) },
  { id: 'deliveryAndServiceRequirements', label: '交货和服务要求', required: true, output: 'json', description: '实施周期、交付范围、地点、验收、质保、售后、响应、培训和文档要求。', ...jsonTask('提取交货和服务要求', '提取实施周期/工期/交付期限、交付范围、交付/实施地点、验收要求、质保期、售后服务要求、响应时限、培训要求、资料/文档交付要求。', `{"implementation_period":"实施周期/工期/交付期限","delivery_scope":"交付范围","delivery_location":"交付/实施地点","acceptance_requirements":"验收要求","warranty_period":"质保期","after_sales_service":"售后服务要求","response_time":"响应时限","training_requirements":"培训要求","documentation_requirements":"资料/文档交付要求"}`) },
  { id: 'agentInfo', label: '代理机构信息', required: false, output: 'json', description: '代理机构联系方式和账户信息。', ...jsonTask('提取代理机构信息', '提取代理机构名称、地址、联系人、电话、邮箱和银行账户信息。', `{"company_name":"公司名称","address":"地址","contact_person":"联系人","contact_phone":"联系电话","email":"联系邮箱","bank_account_name":"银行账户名称","bank_account_number":"银行账户账号","bank_account_address":"银行账户开户行","bank_account_address_detail":"银行账户开户行地址"}`) },
  { id: 'keyInfo', label: '投标关键节点', required: false, output: 'json', description: '公告、获取文件、递交、截止和开标信息。', ...jsonTask('提取投标关键节点', '提取招标公告发布日期、招标文件获取方式、售价、获取时间、提交地点、截止时间、开标时间、开标地点和其他注意事项。', `{"bid_announcement_time":"招标公告发布日期","bid_file_get_way":"招标文件获取方式","bid_file_price":"招标文件售价","get_bid_file_time":"获取招标文件时间","bid_document_submission_location":"投标文件提交地点","bid_submission_deadline":"投标截止时间","bid_opening_time":"开标时间","bid_opening_address":"开标地点","other_notes":"其他注意事项"}`) },
  { id: 'marginInfo', label: '投标保证金', required: false, output: 'json', description: '保证金金额、方式、截止和退还条件。', ...jsonTask('提取投标保证金信息', '提取投标保证金、缴纳方式、截止日期、退还条件、不予退还情形和其他注意事项。', `{"bidding_deposit":"投标保证金","payment_method":"缴纳方式","due_date":"截止日期","refund_conditions":"退还条件","non_refundable_conditions":"不予退还的情形","other_notes":"其他注意事项"}`) },
  { id: 'qualificationReview', label: '资格性审查', required: false, output: 'markdown', description: '投标人资格条件和资格审查要求。', prompt: () => '任务：提取招标文件中关于投标人资格性审查的信息。整理成方便阅读的 Markdown，不要使用表格；如果原文是表格，请转换为列表。仅输出整理结果。' },
  { id: 'complianceCheck', label: '符合性检查', required: false, output: 'markdown', description: '文件完整性、有效性、规范和偏差处理要求。', prompt: () => '任务：总结招标文件中关于符合性检查的信息，包括文件完整性、文件有效性、文件规范、偏差处理等。整理成 Markdown，不要使用表格。仅输出整理结果。' },
  { id: 'openBid', label: '开标要求', required: false, output: 'json', description: '开标时间地点、参与要求、无效标和流程。', ...jsonTask('提取开标信息', '提取时间地点、参与要求、无效标认定、异议处理、开标流程。', `{"time_place":"时间地点","part_req":"参与要求","invalid_bid":"无效标认定","objection":"异议处理","bid_process":"开标流程"}`) },
  { id: 'evaluationBid', label: '评标要求', required: false, output: 'json', description: '评标委员会、评分构成、方法和原则。', ...jsonTask('提取评标信息', '提取评标委员会组成、职责、评分构成、评标方法类型、评标原则和方法细节、其他评标相关说明。', `{"committee":"评标委员会组成","duties":"评标委员会职责","scoring":"评分构成","method":"评标方法类型","principles":"评标原则和方法细节","others":"其他和评标相关的说明"}`) },
  {
    id: 'businessVolumeRequirements', label: '商务卷编制要求', required: false, output: 'markdown',
    description: '提取商务卷目录、表单及证明材料要求。',
    prompt: () => `从招标文件提取商务卷编制要求，按「商务卷目录」「规定表单」「证明材料与附件」「签署和排版」四部分输出 Markdown 列表。
保留招标文件顺序、表单原名、必填字段、适用条件和原文位置。注明资料来自商务卷、报价卷或资格卷，独立成册的内容不得混入商务卷。
区分明确要求和原文未明确的内容。没有证据时写「原文未明确」。不要生成投标人名称、报价、人员、证书、签章或业绩，不要把技术正文要求归入商务卷。`,
  },
  { id: 'businessScoring', label: '商务评分要求', required: false, output: 'markdown', description: '提取商务评分项、分值、证明材料、扣分规则和原文位置。', prompt: businessScoringPrompt },
  { id: 'discardedBids', label: '无效标与废标项', required: false, output: 'markdown', description: '投标无效、废标相关风险项。', prompt: buildInvalidBidAndRejectionItemsPrompt },
  { id: 'signingProcess', label: '合同授予与签订', required: false, output: 'json', description: '中标公示、合同签订、履约保证金和合同文本。', ...jsonTask('提取合同授予和签订流程', '提取中标公示、合同签订、履约保证金、合同文本等信息。', `{"bid_notice":"中标公示","contract_sign":"合同签订","performance_bond":"履约保证金","contract_text":"合同文本"}`) },
  { id: 'terminationCondition', label: '合同解除和终止', required: false, output: 'json', description: '违约解除、不可抗力、合同终止和争议解决。', ...jsonTask('提取合同解除和终止条件', '提取违约解除、不可抗力、合同终止、争议解决等信息。', `{"breach_termination":"违约解除","force_majeure":"不可抗力","contract_termination":"合同终止","dispute_resolution":"争议解决"}`) },
];

const businessDraftTask = {
  id: 'businessVolumeDraft', label: '商务卷草稿', output: 'markdown',
  prompt: () => `根据已提取的商务卷编制要求起草可编辑的商务卷。按照要求的章节及表单顺序输出 Markdown 正文。
仅根据已知要求拟写可复核的章节和表单草稿。投标人信息、报价、证书、人员、业绩、签署及承诺等缺少依据时保留【待填写】。不得编造或代签。明确必须沿用原表的地方，提示按招标原表复核。不要输出内部分析过程。`,
};

function getBidAnalysisTasks(mode, scope) {
  return scopedAnalysisTasks(tasks, mode, scope);
}

function getBidAnalysisTaskById(taskId) {
  return tasks.find((task) => task.id === taskId);
}

function buildMessages(fileContent, task) {
  return [
    { role: 'system', content: stableSystemPrompt },
    { role: 'user', content: `以下是完整招标文件 Markdown 原文。后续任务必须仅基于这份原文完成：\n\n${fileContent}` },
    { role: 'user', content: task.prompt() },
  ];
}

function parseJsonCandidate(value) {
  const text = String(value || '').trim().replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function mergeSegmentedValues(values) {
  const parsed = values.map((value) => (
    value && typeof value === 'object' && !Array.isArray(value) ? value : parseJsonCandidate(value)
  ));
  if (parsed.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
    const merged = {};
    for (const item of parsed) {
      for (const [key, value] of Object.entries(item)) {
        if (Array.isArray(value)) {
          merged[key] = [...(Array.isArray(merged[key]) ? merged[key] : []), ...value];
        } else if (value && typeof value === 'object') {
          merged[key] = { ...(merged[key] || {}), ...value };
        } else if (value !== undefined && value !== null && String(value).trim() && value !== '没有提及') {
          const previous = String(merged[key] || '').trim();
          merged[key] = previous && previous !== String(value).trim() ? `${previous}\n${value}` : value;
        } else if (merged[key] === undefined) {
          merged[key] = value;
        }
      }
    }
    return JSON.stringify(merged, null, 2);
  }

  return values.map((value, index) => `【原文第 ${index + 1} 段】\n${String(value || '').trim()}`).join('\n\n');
}

async function runSingleBidAnalysisPromptTask({ aiService, fileContent, task }) {
  const segments = splitUserTextByContextLimit(fileContent);
  const results = [];
  const validate = value => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) throw Error('需要非空 JSON 对象');
    const missing = task.fields?.filter(key => !Object.hasOwn(value,key) || value[key] == null || !String(value[key]).trim());
    if (missing?.length) throw Error('缺少招标解析字段：' + missing.join('、'));
  };
  for (const [index, segment] of segments.entries()) {
    const suffix = segments.length > 1 ? `-分段${index + 1}` : '';
    const request = {
      messages: buildMessages(suffix ? `【招标文件分段 ${index + 1}/${segments.length}】\n${segment}` : segment, task),
      temperature: 0.1,
      logTitle: `招标解析-${task.label}${suffix}`,
    };
    if (task.output === 'json') {
      const result = aiService.collectJsonResponse
        ? await aiService.collectJsonResponse({ ...request, schemaName: 'BidAnalysis-' + task.id, validator:validate,
            fail_on_truncated_output:true, progressLabel: request.logTitle, failureMessage: task.label + '返回的结构无效，请重试此项' })
        : parseJsonCandidate(await aiService.chat({ ...request, reject_truncated_output:true, response_format:{type:'json_object'} }));
      validate(result);
      results.push(result);
    } else {
      const result = await aiService.chat({ ...request, reject_truncated_output:true });
      if (!String(result || '').trim()) throw Error(task.label + '返回空内容，请重试此项');
      results.push(result);
    }
  }
  if (results.length === 1 && task.output !== 'json') return results[0];
  return mergeSegmentedValues(results);
}

function runInvalidBidAndRejectionItemsExtraction({ aiService, fileContent }) {
  const task = getBidAnalysisTaskById('discardedBids');
  if (!task) {
    throw new Error('未找到无效投标与废标项解析任务');
  }

  return runSingleBidAnalysisPromptTask({ aiService, fileContent, task });
}

async function runBidAnalysisTask({ aiService, workspaceStore, updateTask, payload, taskControl, previousState }) {
  const plan = workspaceStore.loadTechnicalPlan();
  const expansion = plan?.workflowKind === 'existing-plan-expansion';
  const mode = expansion ? 'key' : payload.mode || 'key';
  const scope = expansion ? 'technical' : bidScope(plan?.contentGenerationOptions);
  const defaultTasks = getBidAnalysisTasks(mode, scope);
  const fileContent = workspaceStore.readTenderMarkdownForGeneration();
  if (!String(fileContent || '').trim()) {
    throw new Error('请先上传招标文件，再开始解析');
  }
  const forceRerun = payload.force_rerun === true || payload.forceRerun === true;
  const requestedTaskIds = Array.isArray(payload.task_ids)
    ? new Set(payload.task_ids.filter((taskId) => typeof taskId === 'string'))
    : null;
  if (expansion && requestedTaskIds && [...requestedTaskIds].some(id => !defaultTasks.some(task => task.id === id))) throw new Error('方案扩写仅解析技术要求相关项目。');
  const mappingOriginal = requestedTaskIds?.has('originalPlanMapping');
  if (mappingOriginal && requestedTaskIds.size !== 1) throw new Error('请单独运行章节映射');
  const mappingState = mappingOriginal ? workspaceStore.loadTechnicalPlan() : null;
  const mappingMarkdown = mappingOriginal ? workspaceStore.readOriginalPlanMarkdown() : '';
  const checkingDeviation = requestedTaskIds?.has('deviationReview');
  const checkingCoverage = checkingDeviation || requestedTaskIds?.has('scoringCoverage');
  const checkName = checkingDeviation ? '偏离检查' : '评分检查';
  if (checkingCoverage && requestedTaskIds.size !== 1) throw new Error('请单独运行'+checkName);
  const draftingBusiness = requestedTaskIds?.has(businessDraftTask.id);
  const requirements = draftingBusiness ? workspaceStore.loadTechnicalPlan()?.bidAnalysisTasks?.businessVolumeRequirements : null;
  if (draftingBusiness && (requestedTaskIds.size !== 1 || requirements?.status !== 'success' || !requirements.content.trim())) {
    throw new Error('请先提取商务卷要求，再单独生成商务卷草稿');
  }
  const selectedTasks = mappingOriginal ? [{ id: 'originalPlanMapping', label: '原方案章节映射' }] : checkingDeviation ? [{ id: 'deviationReview', label: '招标要求偏离检查' }] : checkingCoverage ? [{ id: 'scoringCoverage', label: '评分正文覆盖检查' }] : draftingBusiness ? [businessDraftTask]
    : mode === 'key' && requestedTaskIds?.has('businessVolumeRequirements')
      ? [...defaultTasks, getBidAnalysisTaskById('businessVolumeRequirements')]
      : defaultTasks;
  const scopedTasks = requestedTaskIds
    ? selectedTasks.filter((task) => requestedTaskIds.has(task.id))
    : selectedTasks;
  if (requestedTaskIds && scopedTasks.length === 0) {
    throw new Error('未找到可重新解析的招标文件解析项');
  }
  function doneProgress(nextTasks) {
    if (checkingCoverage) return technicalPlan.bidAnalysisProgress || 0;
    const done = selectedTasks.filter((task) => ['success', 'error'].includes(nextTasks[task.id]?.status)).length;
    return Math.round((done / selectedTasks.length) * 100);
  }

  let reviewProgress = 0;
  let reviewStage = '';
  let emptyReview = false;
  const initialMessage = checkingCoverage ? '正在准备'+selectedTasks[0].label : requestedTaskIds
    ? '开始重新解析选中的招标文件解析项。'
    : forceRerun
      ? '开始重新解析全部招标文件解析项。'
      : '开始解析招标文件。';
  const initialLogs = [initialMessage];
  let initialPartial = { bidAnalysisMode: mode, bidAnalysisTask: updateTask({ status: 'running', progress: 0, logs: initialLogs }) };
  // 重解时仅更新任务中的待核对结果。正文、目录及原来的解析项留到明确应用时再替换。
  const staging = !expansion && forceRerun && !requestedTaskIds;
  const existingReview = payload.reviewTaskId ? previousState?.bidAnalysisTask?.stats?.bidReview : null;
  let draft = staging ? Object.fromEntries(selectedTasks.map(({id,label}) => {
    const completed = existingReview?.items[id];
    return [id, completed?.status === 'success' ? completed : { id, label, status:'idle', content:'' }];
  })) : null;
  function readAnalysis() {
    const plan = workspaceStore.loadTechnicalPlan();
    return staging ? { ...plan, bidAnalysisTasks:draft, bidAnalysisProgress:doneProgress(draft) } : plan;
  }
  function writeAnalysis(partial) {
    if (!staging) return workspaceStore.updateTechnicalPlan(partial);
    draft = partial.bidAnalysisTasks;
    updateTask({ stats: { bidReview:{ mode, scope, items:draft } } });
    return readAnalysis();
  }
  let technicalPlan = workspaceStore.updateTechnicalPlan(initialPartial);
  const currentTasks = draft || technicalPlan.bidAnalysisTasks || {};
  let tasksToRun = !staging && (requestedTaskIds || forceRerun) ? scopedTasks : scopedTasks.filter(task => currentTasks[task.id]?.status !== 'success' || !currentTasks[task.id]?.content?.trim());
  async function runOne(task, taskAiService, signal) {
    signal?.throwIfAborted();
    const runningPrev = readAnalysis() || {};
    const runningTasks = { ...(runningPrev.bidAnalysisTasks || {}), [task.id]: { id: task.id, label: task.label, status: 'running', content: checkingCoverage && runningPrev.bidAnalysisTasks?.[task.id]?.status === 'success' ? '' : runningPrev.bidAnalysisTasks?.[task.id]?.content || '' } };
    technicalPlan = writeAnalysis({ bidAnalysisTasks: runningTasks, bidAnalysisProgress: doneProgress(runningTasks) });
    updateTask({ status: 'running', progress: checkingCoverage ? reviewProgress : technicalPlan.bidAnalysisProgress || 0 }, technicalPlan);

    const content = mappingOriginal ? await suggestOriginalPlanMapping(taskAiService, mappingState, mappingMarkdown, ({ completed, total, title }) => {
      updateTask({ status: 'running', progress: Math.round(completed / total * 95), logs: [`章节映射 ${completed}/${total}：${title}`] }, workspaceStore.loadTechnicalPlan());
    }) : checkingCoverage ? await (checkingDeviation ? checkDeviation : checkScoringCoverage)(taskAiService, runningPrev, ({ completed, total, title, percent }) => {
      reviewProgress = Math.round(percent ?? (completed / total * 95));
      reviewStage = checkingDeviation ? title : `${checkName} ${completed}/${total} · ${title}`;
      updateTask({ status: 'running', progress: reviewProgress, logs: [reviewStage] }, workspaceStore.loadTechnicalPlan());
    }, {
      tender: fileContent,
      basis: workspaceStore.readWritingBasis?.(),
      resume: runningPrev.bidAnalysisTasks?.[task.id]?.status !== 'success',
      checkpoint: saved => {
        signal?.throwIfAborted();
        const current = workspaceStore.loadTechnicalPlan().bidAnalysisTasks;
        workspaceStore.updateTechnicalPlan({bidAnalysisTasks:{...current,[task.id]:{...current[task.id],content:saved}}});
      },
    }) : await runSingleBidAnalysisPromptTask({
      aiService: taskAiService,
      fileContent: draftingBusiness ? requirements.content : fileContent,
      task: scope !== 'technical' && task.id === 'responseFileRequirements' ? { ...task, prompt: () => responseRequirementsPrompt(scope) } : task,
    });

    signal?.throwIfAborted();
    if (checkingDeviation) emptyReview = JSON.parse(content).total === 0;
    if (task.id === 'businessVolumeDraft') workspaceStore.invalidatePreparedBusiness?.();
    const prev = readAnalysis() || {};
    const nextTasks = { ...(prev.bidAnalysisTasks || {}), [task.id]: { id: task.id, label: task.label, status: 'success', content } };
    const partial = { bidAnalysisTasks: nextTasks, bidAnalysisProgress: doneProgress(nextTasks) };
    if (task.id === 'projectOverview') partial.projectOverview = content;
    if (task.id === 'techRequirements') partial.techRequirements = content;
    if (task.id === 'responseFileRequirements') partial.responseFileRequirements = content;
    technicalPlan = writeAnalysis(partial);
    updateTask({ status: 'running', progress: checkingCoverage ? reviewProgress : technicalPlan.bidAnalysisProgress || 0 }, technicalPlan);
  }

  while (tasksToRun.length) {
    const signal = taskControl?.signal;
    const taskAiService = signal ? {
      ...aiService,
      chat: (request) => aiService.chat({ ...request, signal }),
      ...(aiService.collectJsonResponse && {
        collectJsonResponse: (request) => aiService.collectJsonResponse({ ...request, signal }),
      }),
    } : aiService;
    const interrupted = [];
    await Promise.all(tasksToRun.map((task) => runOne(task, taskAiService, signal).catch((error) => {
      if (signal?.aborted) {
        interrupted.push(task);
        return;
      }
      const prev = readAnalysis() || {};
      const nextTasks = { ...(prev.bidAnalysisTasks || {}), [task.id]: { id: task.id, label: task.label, status: 'error', content: prev.bidAnalysisTasks?.[task.id]?.content || '', error: error.message || '解析失败' } };
      technicalPlan = writeAnalysis({ bidAnalysisTasks: nextTasks, bidAnalysisProgress: doneProgress(nextTasks) });
      if (!checkingCoverage) updateTask({ status: 'running', progress: technicalPlan.bidAnalysisProgress || 0, logs: [`${task.label}解析失败：${error.message || '未知错误'}`] }, technicalPlan);
    })));
    if (interrupted.length) {
      const nextTasks = { ...readAnalysis()?.bidAnalysisTasks };
      for (const task of interrupted) {
        nextTasks[task.id] = { id: task.id, label: task.label, status: 'idle', content: nextTasks[task.id]?.content || '' };
      }
      technicalPlan = writeAnalysis({ bidAnalysisTasks: nextTasks, bidAnalysisProgress: doneProgress(nextTasks) });
      updateTask({ status: 'running', progress: checkingCoverage ? reviewProgress : technicalPlan.bidAnalysisProgress || 0 }, technicalPlan);
    }
    await taskControl?.checkpoint?.();
    tasksToRun = interrupted;
  }

  const finalTasks = readAnalysis()?.bidAnalysisTasks || {};
  const failedCount = scopedTasks.filter((task) => finalTasks[task.id]?.status === 'error').length;
  const finalStatus = failedCount ? 'error' : 'success';
  const detail = failedCount && checkingCoverage ? finalTasks[scopedTasks[0].id]?.error : '';
  const finalMessage = staging ? (failedCount ? `${failedCount} 项解析失败，已保留原稿，可仅重试失败项。` : '新解析结果待核对，应用前保留原稿。')
    : emptyReview ? '未提取到可核对的招标要求，未比对正文。请核对招标原文和所选标段。'
    : checkingCoverage ? (failedCount ? checkName+'未完成：'+(detail || '请重试') : checkName+'完成，请核对各项证据。')
    : failedCount ? `${failedCount} 项招标文件解析失败，请查看各项错误后重试。` : '招标文件解析完成。';
  const result = {
    status: finalStatus, progress: checkingCoverage && failedCount ? reviewProgress : 100,
    logs: [reviewStage, finalMessage].filter(Boolean), error: failedCount ? finalMessage : undefined,
    ...(emptyReview && { reviewNotice: finalMessage }),
    ...(staging && {stats:{bidReview:{ mode, scope, items:draft }}}),
  };
  technicalPlan = workspaceStore.updateTechnicalPlan({ bidAnalysisTask: updateTask(result) });
  updateTask(result, technicalPlan);
}

module.exports = {
  buildInvalidBidAndRejectionItemsPrompt,
  getBidAnalysisTaskById,
  getBidAnalysisTasks,
  runInvalidBidAndRejectionItemsExtraction,
  runBidAnalysisTask,
  runSingleBidAnalysisPromptTask,
};

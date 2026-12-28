const { BIDDER_FACT_GROUP_ID, readBidderFacts, bidScope, scopedAi, readGenerationOriginalPlan } = require('./bidScopeWorkflow.cjs');
const { confirmedFacts } = require('./planExpansionOptions.cjs');
const { buildPlanExpansionFactsPrompt } = require('../../src/shared/prompts/planExpansionPrompts.cjs');
function singleLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function normalizeFactId(value, index) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return normalized || `fact_${String(index + 1).padStart(3, '0')}`;
}

function ensureUniqueId(id, used) {
  let nextId = id;
  let suffix = 2;
  while (used.has(nextId)) {
    nextId = `${id}_${suffix}`;
    suffix += 1;
  }
  used.add(nextId);
  return nextId;
}

function valueToMarkdown(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (typeof item === 'string') return `- ${item.trim()}`;
      if (item && typeof item === 'object') {
        const name = singleLine(item.name || item.title || item.fact || item.key || '事实项');
        const detail = singleLine(item.value || item.content || item.detail || item.description || item.requirement || '');
        return `- **${name}**${detail ? `：${detail}` : ''}`;
      }
      return `- ${singleLine(item)}`;
    }).filter(Boolean).join('\n');
  }
  if (typeof value === 'object') {
    return Object.entries(value).map(([key, item]) => `- **${singleLine(key)}**：${singleLine(item)}`).join('\n');
  }
  return singleLine(value);
}

function normalizeGlobalFactsResponse(value) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  const rawGroups = Array.isArray(source)
    ? source
    : Array.isArray(source.groups)
      ? source.groups
      : Array.isArray(source.facts)
        ? source.facts
        : Array.isArray(source.items)
          ? source.items
          : [];
  const used = new Set();
  const groups = rawGroups.map((group, index) => {
    const title = singleLine(group?.title || group?.name || group?.category || group?.label);
    const rawContent = group?.content ?? group?.markdown ?? group?.facts ?? group?.items ?? group?.details ?? group?.description;
    const content = valueToMarkdown(rawContent);
    if (!title || !content) return null;
    const id = ensureUniqueId(normalizeFactId(group?.id || group?.group_id || group?.key || title, index), used);
    return { id, title, content };
  }).filter(Boolean);
  return { groups };
}

function validateGlobalFactsResponse(value) {
  if (!Array.isArray(value?.groups) || !value.groups.length) {
    throw new Error('全局事实结果缺少 groups');
  }
  value.groups.forEach((group, index) => {
    if (!group.id || !group.title || !String(group.content || '').trim()) {
      throw new Error(`全局事实第 ${index + 1} 项缺少 id、title 或 content`);
    }
  });
}

function normalizeGlobalFactsPatchResponse(value) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  const rawPatches = Array.isArray(source)
    ? source
    : Array.isArray(source.patches)
      ? source.patches
      : Array.isArray(source.supplements)
        ? source.supplements
        : Array.isArray(source.additions)
          ? source.additions
          : Array.isArray(source.items)
            ? source.items
            : [];
  const patches = rawPatches.map((patch, index) => {
    const title = singleLine(patch?.title || patch?.group_title || patch?.target_group_title || patch?.name);
    const content = valueToMarkdown(patch?.content ?? patch?.markdown ?? patch?.facts ?? patch?.items ?? patch?.details ?? patch?.description);
    if (!content) return null;
    const rawMode = singleLine(patch?.mode || patch?.operation || 'append').toLowerCase();
    const mode = ['replace', 'prepend'].includes(rawMode) ? rawMode : 'append';
    return {
      target_group_id: singleLine(patch?.target_group_id || patch?.targetGroupId || patch?.group_id || patch?.id),
      new_group_id: singleLine(patch?.new_group_id || patch?.newGroupId || patch?.id || `patch_${index + 1}`),
      title,
      content,
      mode,
    };
  }).filter(Boolean);
  return { patches };
}

function validateGlobalFactsPatchResponse(value) {
  if (!value || !Array.isArray(value.patches)) {
    throw new Error('全局事实补充结果缺少 patches');
  }
  value.patches.forEach((patch, index) => {
    if (!String(patch.content || '').trim()) {
      throw new Error(`全局事实补充第 ${index + 1} 项缺少 content`);
    }
  });
}

function mergeGlobalFactPatches(groups, patches) {
  const used = new Set(groups.map((group) => group.id));
  const nextGroups = groups.map((group) => ({ ...group }));

  for (const patch of patches || []) {
    const targetIndex = nextGroups.findIndex((group) => (
      group.id === patch.target_group_id
      || (patch.title && group.title === patch.title)
    ));

    if (targetIndex >= 0) {
      const current = nextGroups[targetIndex];
      const patchContent = String(patch.content || '').trim();
      const currentContent = String(current.content || '').trim();
      nextGroups[targetIndex] = {
        ...current,
        content: patch.mode === 'replace'
          ? patchContent
          : patch.mode === 'prepend'
            ? `${patchContent}\n\n${currentContent}`.trim()
            : `${currentContent}\n\n${patchContent}`.trim(),
      };
      continue;
    }

    const title = patch.title || '补充事实变量';
    const id = ensureUniqueId(normalizeFactId(patch.new_group_id || title, nextGroups.length), used);
    nextGroups.push({ id, title, content: String(patch.content || '').trim() });
  }

  return nextGroups;
}

function formatOutlineForPrompt(items, level = 1, lines = []) {
  for (const item of items || []) {
    const id = singleLine(item?.id || 'unknown');
    const title = singleLine(item?.title || '未命名章节');
    const description = singleLine(item?.description || '');
    lines.push(`${'  '.repeat(Math.max(0, level - 1))}- ${id} ${title}${description ? `：${description}` : ''}`);
    if (item?.children?.length) formatOutlineForPrompt(item.children, level + 1, lines);
  }
  return lines.join('\n');
}

function normalizeReferenceDocumentIds(storedPlan) {
  const raw = storedPlan?.referenceKnowledgeDocumentIds || [];
  return Array.isArray(raw) ? [...new Set(raw.map((id) => String(id || '').trim()).filter(Boolean))] : [];
}

function loadKnowledgeItems(knowledgeBaseService, documentIds, log) {
  if (!documentIds.length) {
    log('未选择参考知识库，本次只基于招标文件、Step03 解析结果和目录预设关键信息。', 12);
    return [];
  }
  if (!knowledgeBaseService?.readItems) {
    log('未找到知识库读取服务，本次不使用知识库条目。', 12);
    return [];
  }

  const items = [];
  for (const documentId of documentIds) {
    try {
      const documentItems = knowledgeBaseService.readItems(documentId);
      for (const item of Array.isArray(documentItems) ? documentItems : []) {
        const title = singleLine(item?.title);
        const content = String(item?.content || '').trim();
        if (!title || !content) continue;
        items.push({
          id: `${documentId}::${singleLine(item?.id)}`,
          title,
          resume: singleLine(item?.resume),
          content,
        });
      }
    } catch (error) {
      log(`读取知识库条目失败，已跳过文档 ${documentId}：${error.message || String(error)}`, 12);
    }
  }
  log(items.length ? `已读取 ${items.length} 条知识库完整条目。` : '未读取到可用知识库完整条目。', 14);
  return items;
}

function formatKnowledgeItemsForPrompt(items) {
  if (!items.length) return '未提供知识库条目。';
  return JSON.stringify(items.map((item) => ({
    title: item.title,
    resume: item.resume,
    content: item.content,
  })), null, 2);
}

function formatBidAnalysisFactForPrompt(storedPlan, itemId, label) {
  const item = storedPlan?.bidAnalysisTasks?.[itemId];
  const content = item?.status === 'success' ? String(item.content || '').trim() : '';
  return content ? `## ${label}\n${content}` : '';
}

function formatBidAnalysisFactsForPrompt(storedPlan) {
  return [
    formatBidAnalysisFactForPrompt(storedPlan, 'projectInfo', '项目信息'),
    formatBidAnalysisFactForPrompt(storedPlan, 'partAInfo', '甲方信息'),
    formatBidAnalysisFactForPrompt(storedPlan, 'deliveryAndServiceRequirements', '交货和服务要求'),
  ].filter(Boolean).join('\n\n') || '未提供 Step03 关键解析结果。';
}

function missingFactRule(policy) {
  if (policy === 'placeholder') return '资料未提供明确值时保留变量，值逐字写成【待填写】；不得编造姓名、日期、周期、型号、参数或业绩。';
  if (policy === 'generic') return '资料未提供明确值时保留相关变量，写成不含具体姓名、日期、周期、型号、参数或业绩的笼统承诺；不得编造具体值。';
  return '资料未提供明确值，但该变量对全文一致性重要时，可以按项目语境合理推断并固定具体值。';
}

function buildFirstRoundMessages({ tenderMarkdown, outlineData, bidAnalysisFactsText, knowledgeItems, originalPlanMarkdown, missingFactPolicy }) {
  const hasOriginalPlan = String(originalPlanMarkdown || '').trim();
  return [
    {
      role: 'system',
      content: `用户正在编写投标书中的技术方案，在编写之前，为了保持全文关键变量一致，需要提前根据招标文件内容和已列出的投标技术方案提纲，把需要全文保持一致的关键变量编辑好。
${hasOriginalPlan ? '当前是“已有方案扩写”模式。用户提供的原方案是本次要扩写的核心草稿，已有事实、承诺、技术路线、服务范围、设备参数、人员安排和实施方法必须优先保留，并与招标文件要求对齐。' : ''}

工作方式：
1. 以“已生成技术方案目录”为主，判断在这些目录的正文写作时，哪些变量一旦随机生成就会导致全文前后不一致。
2. 必须要包含的变量类别：工期、运维期或交货时间，这三个至少有一个，根据项目类型判断用哪个。其他变量类别由你自行判断，比如；岗位配置、时间、品牌、型号、质保期等根据用户提交内容仔细分析。
3. 招标文件、关键解析结果和知识库可以作为参考，如果里面有能用到的信息，优先使用。
4. ${missingFactRule(missingFactPolicy)}
5. 仅编写技术方案部分，不要涉及商务部分所需要的内容。

输出要求：
1. 只返回有价值的变量组。
3. 优先输出可复用的岗位、人数、职责等具体变量。人员配置只描述岗位、配置人数及职责，不要生成姓名字段；不得杜撰姓名。只有用户资料明确提供且需要引用真实人员时才可保留原姓名。人数缺失时遵循事实缺失处理方式，不得把示例人数当作招标要求。
5. 不要输出长段落、分析过程、来源说明、风险提示或正文草稿。
6. 只返回 JSON。`,
    },
    { role: 'user', content: `招标文件原文：\n${tenderMarkdown}` },
    ...(hasOriginalPlan ? [{ role: 'user', content: `原方案正文（本次扩写的核心草稿，必须重点参考并保留其已有内容）：\n${originalPlanMarkdown}` }] : []),
    { role: 'user', content: `关键解析结果：\n${bidAnalysisFactsText}` },
    { role: 'user', content: `已生成技术方案目录：\n${formatOutlineForPrompt(outlineData.outline || [])}` },
    { role: 'user', content: `用户选中的知识库完整条目：\n${formatKnowledgeItemsForPrompt(knowledgeItems)}` },
    {
      role: 'user',
      content: `请返回 JSON，格式如下：
{
  "groups": [
    {
      "id": "project_team",
      "title": "项目角色变量",
      "content": "${missingFactPolicy === 'placeholder' ? '- 项目经理：人数【待填写】，负责总体协调。\\n- 技术负责人：人数【待填写】，负责方案设计和联调验收。' : missingFactPolicy === 'generic' ? '- 项目经理：按招标要求配备，负责总体协调。\\n- 技术负责人：按招标要求配备，负责方案设计和联调验收。' : '- 项目经理：拟配备1名，负责总体协调。\\n- 技术负责人：拟配备1名，负责方案设计和联调验收。'}"
    }
  ]
}`,
    },
  ];
}

function buildSecondRoundMessages({ tenderMarkdown, outlineData, bidAnalysisFactsText, knowledgeItems, groups, originalPlanMarkdown, missingFactPolicy }) {
  const hasOriginalPlan = String(originalPlanMarkdown || '').trim();
  return [
    {
      role: 'system',
      content: `你的任务是帮用户补充“全局变量”的细节。用户会发给你一份全局事实变量。请基于用户输入信息，检查是否还有投标文件技术方案写作时会反复用到、且必须全文保持全文一致的变量需要补充。
${hasOriginalPlan ? '当前是“已有方案扩写”模式。补充变量时必须检查原方案中已经存在的关键事实和承诺，优先保留并规范化这些内容。' : ''}

要求：
1. 不要重新生成全部内容，只返回需要补充或替换的 patches。
2. 重点查漏补缺遗漏的变量，不要重复第一轮已有内容。
3. 如果补充内容属于已有大项，target_group_id 必须使用已有 id。
4. 如果确实需要新增大项，提供 title 和 content。
5. mode 只能是 append、prepend 或 replace；默认使用 append。只有已有大项明显不适合作为变量表时才使用 replace。
6. 每条 content 只写短 bullet，直接给可复用的变量值，不要写分析过程、来源说明、风险提示或正文草稿。
7. 没有可补充内容时返回 {"patches":[]}。
8. ${missingFactRule(missingFactPolicy)}
人员配置只补充岗位、人数及职责，不要补充姓名字段，不得杜撰姓名。仅当用户资料明确提供且需引用真实人员时保留原姓名；人数缺失按上述策略处理。
9. 只返回 JSON。`,
    },
    { role: 'user', content: `招标文件原文：\n${tenderMarkdown}` },
    ...(hasOriginalPlan ? [{ role: 'user', content: `原方案正文（本次扩写的核心草稿，必须重点参考并保留其已有内容）：\n${originalPlanMarkdown}` }] : []),
    { role: 'user', content: `关键解析结果：\n${bidAnalysisFactsText}` },
    { role: 'user', content: `已生成技术方案目录：\n${formatOutlineForPrompt(outlineData.outline || [])}` },
    { role: 'user', content: `用户选中的知识库完整条目：\n${formatKnowledgeItemsForPrompt(knowledgeItems)}` },
    { role: 'user', content: `全局事实变量：\n${JSON.stringify(groups, null, 2)}` },
    {
      role: 'user',
      content: `请返回 JSON，格式如下：
{
  "patches": [
    {
      "target_group_id": "project_team",
      "title": "项目角色变量",
      "mode": "append",
      "content": "- 现场负责人：王强，负责现场实施协调。"
    }
  ]
}`,
    },
  ];
}

async function collectJson(aiService, options) {
  return aiService.collectJsonResponse ? aiService.collectJsonResponse(options) : aiService.requestJson(options);
}

async function runGlobalFactsTask({ aiService, workspaceStore, knowledgeBaseService, credentialLibraryService, updateTask, payload }) {
  let logs = ['开始生成全局事实变量。'];
  let currentProgress = 5;
  function log(message, progress = currentProgress) {
    currentProgress = Math.max(currentProgress, Math.min(progress, 99));
    logs = [...logs, message];
    const technicalPlan = workspaceStore.updateTechnicalPlan({ globalFactsTask: updateTask({ status: 'running', progress: currentProgress, logs }) });
    updateTask({ status: 'running', progress: currentProgress, logs }, technicalPlan);
  }

  const storedPlan = workspaceStore.loadTechnicalPlan() || {};
  const expansion = storedPlan.workflowKind === 'existing-plan-expansion';
  const bidderFacts = expansion ? null : readBidderFacts(storedPlan.contentGenerationOptions, credentialLibraryService);
  const scope = expansion ? 'technical' : bidScope(storedPlan.contentGenerationOptions);
  aiService = scopedAi(aiService, scope, bidderFacts);
  const tenderMarkdown = workspaceStore.readTenderMarkdownForGeneration();
  if (!String(tenderMarkdown || '').trim()) {
    throw new Error('请先上传招标文件，再生成全局事实');
  }
  const outlineData = storedPlan.outlineData;
  if (!outlineData?.outline?.length) {
    throw new Error('请先生成目录，再生成全局事实');
  }
  let originalPlanMarkdown = scope === 'technical' ? readGenerationOriginalPlan(storedPlan, workspaceStore) : '';
  if (!expansion && originalPlanMarkdown) {
    const { materialIndex, distribute } = require('./originalPlanMaterials.cjs');
    const index = materialIndex(storedPlan, workspaceStore, originalPlanMarkdown, storedPlan.contentGenerationOptions, tenderMarkdown);
    const { rows } = distribute(index);
    const assigned = rows.filter(row => row.assigned.length);
    // 跨章节共用的原文仅提交一次，防止暂存或有冲突的旧承诺经全局事实重新进入写作。
    originalPlanMarkdown = assigned.map(row => row.prompt).join('\n\n');
    logs.push(`原方案取材已采用 ${assigned.length} 段，${rows.length - assigned.length} 段待确认。`);
  }

  let technicalPlan = workspaceStore.updateTechnicalPlan({
    globalFactsTask: updateTask({ status: 'running', progress: 5, logs }),
  });
  updateTask({ status: 'running', progress: 5, logs }, technicalPlan);

  const referenceKnowledgeDocumentIds = normalizeReferenceDocumentIds(storedPlan).filter(id=>!payload?.skipReferenceIds?.includes(id));
  log(expansion ? '正在读取技术要求、原方案和参考知识库。' : '正在读取招标文件、Step03 解析结果、目录和参考知识库。', 10);
  const knowledgeItems = loadKnowledgeItems(knowledgeBaseService, referenceKnowledgeDocumentIds, log);

  if (expansion) {
    log('正在从技术要求和原方案提取明确事实。', 25);
    const result = await collectJson(aiService, {
      messages: buildPlanExpansionFactsPrompt({
        tenderMarkdown, originalPlanMarkdown, headings: outlineData.outline.map(item => item.title).join('\n'),
        knowledgeReference: knowledgeItems.map(item => [item.title, item.resume].filter(Boolean).join('：')).join('\n') || '无',
      }),
      temperature: 0.2,
      logTitle: '方案扩写-事实大纲',
      normalizer: (value) => {
        if (!Array.isArray(value?.groups)) throw new Error('事实大纲结果缺少 groups');
        return normalizeGlobalFactsResponse(value);
      },
      progressCallback: (message) => log(message, 45),
    });
    const groups = confirmedFacts(result.groups).filter(group => group.id !== BIDDER_FACT_GROUP_ID);
    const message = groups.length ? `事实大纲已生成，共 ${groups.length} 个大项。` : '未提取到明确事实，可以直接进入下一步。';
    const finalTask = updateTask({ status: 'success', progress: 100, logs: [...logs, message] });
    technicalPlan = workspaceStore.updateTechnicalPlan({ globalFacts: groups, globalFactsTask: finalTask });
    updateTask({}, technicalPlan);
    return;
  }

  const missingFactPolicy = storedPlan.contentGenerationOptions?.missingFactPolicy || 'infer';
  const bidAnalysisFactsText = formatBidAnalysisFactsForPrompt(storedPlan);
  log('正在预设后续正文会反复用到的全局事实变量。', 25);
  const firstRound = await collectJson(aiService, {
    messages: buildFirstRoundMessages({ tenderMarkdown, outlineData, bidAnalysisFactsText, knowledgeItems, originalPlanMarkdown, missingFactPolicy }),
    temperature: 0.2,
    logTitle: '全局事实变量',
    progressLabel: '全局事实变量',
    failureMessage: '模型返回的全局事实变量格式无效',
    normalizer: normalizeGlobalFactsResponse,
    validator: validateGlobalFactsResponse,
    progressCallback: (message) => log(message, 45),
  });
  let groups = firstRound.groups;
  // 两轮完成后一起提交，第一轮结果不能使旧正文失效。

  log('第二轮：正在根据第一轮大项补充遗漏的全局事实变量。', 68);
  const secondRound = await collectJson(aiService, {
    messages: buildSecondRoundMessages({ tenderMarkdown, outlineData, bidAnalysisFactsText, knowledgeItems, groups, originalPlanMarkdown, missingFactPolicy }),
    temperature: 0.2,
    logTitle: '全局事实变量-第二轮补充',
    progressLabel: '全局事实变量第二轮',
    failureMessage: '模型返回的全局事实变量补充格式无效',
    normalizer: normalizeGlobalFactsPatchResponse,
    validator: validateGlobalFactsPatchResponse,
    progressCallback: (message) => log(message, 74),
  });

  groups = mergeGlobalFactPatches(groups, secondRound.patches || []).filter((group) => group.id !== BIDDER_FACT_GROUP_ID);
  if (bidderFacts) groups.push(bidderFacts);
  log(`全局事实变量合并完成：${groups.length} 个大项，补充 ${secondRound.patches?.length || 0} 条。`, 92);
  technicalPlan = workspaceStore.updateTechnicalPlan({
    globalFacts: groups,
    globalFactsTask: updateTask({ status: 'success', progress: 100, logs: [...logs, '全局事实变量生成完成。'], stats: { globalFactsPolicy: missingFactPolicy } }),
  });
  updateTask({ status: 'success', progress: 100, logs: [...logs, '全局事实变量生成完成。'], stats: { globalFactsPolicy: missingFactPolicy } }, technicalPlan);
}

module.exports = {
  mergeGlobalFactPatches,
  normalizeGlobalFactsPatchResponse,
  normalizeGlobalFactsResponse,
  runGlobalFactsTask,
};

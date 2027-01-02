const figures = require('./bidFigure.cjs');
const visio = require('./visioFigure.cjs');
const { chooseVector, selectSections } = require('./contentVectorPolicy.cjs');
const { vectorDefaults, inspectIllustrations } = require('../../src/shared/utils/figureDocument.mjs');
const { contentFailureKind, skipsOverview, isBookProtected } = require('../../src/shared/utils/planChapters.mjs');
const { styleMermaid } = require('../../src/shared/utils/mermaidSource.mjs');
const {
  formatChapterPath, reviewSources,
  prepareReview, reviewGroup, reviewSummary, saveGenerationReview, reconcileGenerationReview, AUDIT_WORD_LIMIT,
} = require('./consistencyReview.cjs');
const { chapterWithIndicators } = require('./documentIndicators.cjs');
const { generationOverview, checkGeneratedOverview } = require('./planOverview.cjs');
const {
  buildChapterContentPlanMessages, buildChapterContentMessages, buildContentExpansionMessages,
} = require('../../src/shared/prompts/contentWriting.cjs');
const { assertCurrentMaterials, bidScope, scopedAi, readGenerationOriginalPlan, usesOriginalPlanForChapter } = require('./bidScopeWorkflow.cjs');
const { enabledIllustrationTypes } = require('./contentImagePolicy.cjs');
const { generateImageWithRetry } = require('./imageGenerationRetry.cjs');
const { countReadableWords } = require('../utils/wordCount.cjs');
const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLocalImageRenderService } = require('./localImageRenderService.cjs');
const { planHtmlChart, insertHtmlChart, generateHtmlIllustration } = require('./htmlIllustrationService.cjs');
const { assertImageExportable, buildDocxResult } = require('./exportService.cjs');
const { readWordLayout, inspectWordLayout, selectLayoutRepairTargets } = require('./contentLayoutRepair.cjs');
const localImageRenderService = createLocalImageRenderService();

const { AI_IMAGE_STYLES } = require('./aiImageStyles.cjs');
const { wordTolerance } = require('../../src/shared/utils/wordTolerance.mjs');
const { normalizeWordCount, resolveSectionWordTarget, allocateSectionWords } = require('./generationWordBudget.cjs');
const { createContentBatchGuard, unavailable } = require('./contentBatchGuard.cjs');
const IMAGE_STYLES = new Set(Object.keys(AI_IMAGE_STYLES));
const TECHNICAL_DIAGRAM_TYPES = new Set(['architecture', 'data-flow', 'flowchart', 'deployment', 'process', 'topology']);
const TECHNICAL_DIAGRAM_STYLES = new Set(['document', 'blueprint', 'clean']);
const DEFAULT_CONTENT_CONCURRENCY = 5;
const MERMAID_REPAIR_ATTEMPTS = 3;
const SVG_IMAGE_CONCURRENCY = 2;
const AI_IMAGE_CONCURRENCY = 2;
const HTML_IMAGE_CONCURRENCY = 2;
const MERMAID_IMAGE_CONCURRENCY = 5;
const TECHNICAL_DIAGRAM_CONCURRENCY = 3;
const DEFAULT_MAX_TECHNICAL_DIAGRAMS = 6;
const INTERRUPTED_SECTION_ERROR = '上次生成被中断，请继续生成。';
const MAX_OUTLINE_EXPANSION_ROUNDS = 3;
const OUTLINE_EXPANSION_STEPS_PER_ROUND = 6;
const OUTLINE_EXPANSION_TARGET_RATIO = 0.8;
const EARLY_CONTENT_PROBE_COUNT = 3;
const MIN_SECTION_EXPANSION_INCREMENT = 800;
const EXPAND_ONLY_SECTION_INCREMENT = 500;
const EXPAND_ONLY_DEFAULT_MIN_SECTION_WORDS = 900;
const DEFAULT_MAX_MERMAID_IMAGES = 6;
const CONSISTENCY_REPAIR_MAX_ATTEMPTS = 2;
const TABLE_REQUIREMENT_LABELS = {
  none: '不要',
  light: '少量',
  moderate: '适中',
  heavy: '大量',
};

function assertGenerationSettingsMatch(snapshot, options = {}) {
  if (!snapshot) return;
  if ((snapshot.bidGenerationScope || 'technical') !== bidScope(options)) throw new Error('生成范围与当前目录不一致，请重新生成目录后再生成正文');
  const current = {
    minimumWords: normalizeWordCount(options.minimumWords ?? options.minimum_words),
    maximumWords: normalizeWordCount(options.maximumWords ?? options.maximum_words),
    sectionWords: normalizeWordCount(options.sectionWords ?? options.section_words),
  };
  if (Object.keys(current).some((key) => (Number(snapshot[key]) || 0) !== current[key])) {
    throw new Error('篇幅设置已与当前目录生成时不同，请重新生成目录后再生成正文');
  }
}

function singleLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function appendGlobalFactsMessage(messages, globalFactsText) {
  const content = String(globalFactsText || '').trim();
  if (!content) return;
  messages.push({
    role: 'user',
    content: `全局事实变量（正文涉及时优先使用这些变量值，避免各章节随机变化）：\n${content}`,
  });
}

function appendSelectedFactsMessage(messages, selectedFactsText) {
  const content = String(selectedFactsText || '').trim();
  if (!content) return;
  messages.push({
    role: 'user',
    content: `本章节需要使用的全局事实变量（正文涉及时优先使用这些变量值，保证全文一致）：\n${content}`,
  });
}

function formatGlobalFactTitlesForPrompt(globalFacts) {
  const titles = (Array.isArray(globalFacts) ? globalFacts : [])
    .map((group) => singleLine(group?.title))
    .filter(Boolean);
  return JSON.stringify([...new Set(titles)]);
}

function normalizeFactTitles(value, allowedFactTitles) {
  const source = Array.isArray(value) ? value : [];
  const titles = source.map((title) => singleLine(title)).filter(Boolean);
  const filtered = allowedFactTitles instanceof Set
    ? titles.filter((title) => allowedFactTitles.has(title))
    : titles;
  return [...new Set(filtered)];
}

function resolveGlobalFactsByTitles(titles, globalFacts) {
  const selected = new Set(normalizeFactTitles(titles));
  if (!selected.size) return [];
  return (Array.isArray(globalFacts) ? globalFacts : [])
    .filter((group) => selected.has(singleLine(group?.title)) && String(group?.content || '').trim())
    .map((group) => ({ title: singleLine(group.title), content: String(group.content || '').trim() }));
}

function formatSelectedGlobalFactsForPrompt(globalFacts) {
  return (Array.isArray(globalFacts) ? globalFacts : [])
    .map((group) => {
      const title = singleLine(group?.title);
      const content = String(group?.content || '').trim();
      return title && content ? `## ${title}\n${content}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

function hasFactSelection(value) {
  const source = value?.plan && typeof value.plan === 'object' ? value.plan : value || {};
  return Object.prototype.hasOwnProperty.call(source || {}, 'facts')
    || Object.prototype.hasOwnProperty.call(source || {}, 'fact_titles')
    || Object.prototype.hasOwnProperty.call(source || {}, 'factTitles')
    || Object.prototype.hasOwnProperty.call(source || {}, 'global_fact_titles')
    || Object.prototype.hasOwnProperty.call(source || {}, 'globalFactTitles');
}

function normalizeGeneratedMarkdown(content) {
  return String(content || '')
    .split(/\r?\n/)
    .map((line) => {
      const normalizedLine = line.replace(/<br\s*\/?\s*>/gi, '<br />');
      if (normalizedLine.trim().startsWith('|')) {
        return normalizedLine;
      }
      return normalizedLine.replace(/\s*<br \/>\s*/g, '  \n');
    })
    .join('\n');
}

function normalizeMermaidCode(value) {
  return String(value || '')
    .replace(/^```mermaid\s*/i, '')
    .replace(/```$/i, '')
    .trim();
}

function compactError(value, maxLength = 220) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function assertMermaidPreviewCompatible(code) {
  const normalized = normalizeMermaidCode(code);
  if (!normalized) {
    throw new Error('Mermaid 代码为空');
  }
  if (/[;；]/.test(normalized)) {
    throw new Error('Mermaid 代码包含分号，前端渲染兼容性较差，请改为每行一个语句且不使用分号');
  }
  if (/\s&\s/.test(normalized) && /-->|---|==>/.test(normalized)) {
    throw new Error('Mermaid 代码包含多节点 & 连接简写，请展开为多条独立连线');
  }
  if (/\[[^\]\n"']*[\u3400-\u9fff][^\]\n"']*\]/u.test(normalized)) {
    throw new Error('Mermaid 中文节点标签需要使用双引号，例如 A["项目启动"]');
  }
  if (/^\s*[\u3400-\u9fff][\w\u3400-\u9fff-]*\s*(?:-->|---|==>)/mu.test(normalized)) {
    throw new Error('Mermaid 节点 ID 需要使用 ASCII 字母数字，不要直接使用中文作为节点 ID');
  }
}

async function validateMermaidRender(code, options) {
  const normalized = normalizeMermaidCode(code);
  assertMermaidPreviewCompatible(normalized);
  const styled = styleMermaid(normalized, options.figureTheme, options.figureStyle);
  const imageDataUrl = await localImageRenderService.renderMermaidToDataUrl(styled);
  await assertImageExportable(imageDataUrl);
  return styled;
}

function normalizePriority(value) {
  const priority = Math.round(Number(value) || 0);
  return Math.max(1, Math.min(priority || 3, 5));
}

function normalizeTechnicalDiagramType(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  return TECHNICAL_DIAGRAM_TYPES.has(normalized) ? normalized : '';
}

function normalizeTechnicalDiagramStyle(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  return TECHNICAL_DIAGRAM_STYLES.has(normalized) ? normalized : 'document';
}

function normalizeTableRequirement(value) {
  const text = String(value || '').trim();
  if (['none', 'light', 'moderate', 'heavy'].includes(text)) {
    return text;
  }
  if (text === '不要') return 'none';
  if (text === '少量') return 'light';
  if (text === '适中') return 'moderate';
  if (text === '大量') return 'heavy';
  return 'heavy';
}

function normalizeContentConcurrency(value) {
  const concurrency = Number(value);
  return Math.max(1, Number.isFinite(concurrency) ? Math.round(concurrency) : DEFAULT_CONTENT_CONCURRENCY);
}

function isDeveloperModeEnabled(aiService) {
  try {
    return Boolean(aiService?.isDeveloperMode?.());
  } catch {
    return false;
  }
}

function countContentWords(content) {
  return countReadableWords(String(content || ''));
}

function maxTablesForRequirement(requirement, leafCount) {
  if (requirement === 'none') return 0;
  if (requirement === 'light') return Math.floor(Math.max(0, leafCount) * 0.2);
  if (requirement === 'moderate') return Math.floor(Math.max(0, leafCount) * 0.4);
  return null;
}

function clearContentPlanTable(contentPlan) {
  return {
    ...contentPlan,
    table: {
      needed: false,
      purpose: '',
    },
  };
}

async function markdownTables(source) {
  if (typeof source !== 'string' || !source.includes('|') || !source.includes('-')) return [];
  const [{ unified }, { default: parse }, { default: gfm }] = await Promise.all([
    import('unified'), import('remark-parse'), import('remark-gfm'),
  ]);
  return unified().use(parse).use(gfm).parse(source).children.filter(block => block.type === 'table');
}

// 只处理新生成的普通 Markdown 表。直接取原单元格源码，避免模型改写时遗漏数值、单位或条件。
async function describeGeneratedTables(source) {
  const parts = [];
  let offset = 0;
  for (const table of await markdownTables(source)) {
    const invalid = () => new Error('本节已选择不要表格，模型返回的表格无法逐项转为文字，请重试本小节。');
    const cells = row => row.children.map(cell => {
      const nodes = cell.children;
      if (!nodes.length || nodes.some(node => node.type === 'html')) throw invalid();
      return source.slice(nodes[0].position.start.offset, nodes.at(-1).position.end.offset);
    });
    const [heading, ...rows] = table.children;
    const headers = cells(heading);
    if (!rows.length) throw invalid();
    parts.push(source.slice(offset, table.position.start.offset));
    const lines = rows.map(row => {
      const values = cells(row);
      if (values.length !== headers.length) throw invalid();
      return '- ' + values.map((value, i) => headers[i] + '为' + value).join('，');
    });
    parts.push(lines.join('\n'));
    offset = table.position.end.offset;
  }
  return offset ? parts.join('') + source.slice(offset) : source;
}

function normalizeKnowledgeItemIds(value, allowedKnowledgeItemIds) {
  const source = Array.isArray(value) ? value : [];
  const ids = source.map((id) => String(id || '').trim()).filter(Boolean);
  const filtered = allowedKnowledgeItemIds instanceof Set
    ? ids.filter((id) => allowedKnowledgeItemIds.has(id))
    : ids;
  return [...new Set(filtered)];
}

function normalizeContentPlan(value, allowedKnowledgeItemIds, allowedFactTitles) {
  const source = value?.plan && typeof value.plan === 'object' ? value.plan : value || {};
  const knowledgeSource = source.knowledge;
  const knowledge = knowledgeSource && typeof knowledgeSource === 'object' && !Array.isArray(knowledgeSource) ? knowledgeSource : {};
  const rawKnowledgeItemIds = Array.isArray(knowledgeSource)
    ? knowledgeSource
    : knowledge.item_ids ?? knowledge.itemIds ?? knowledge.knowledge_item_ids ?? source.knowledge_item_ids ?? source.knowledgeItemIds;
  const factsSource = source.facts;
  const facts = factsSource && typeof factsSource === 'object' && !Array.isArray(factsSource) ? factsSource : {};
  const rawFactTitles = Array.isArray(factsSource)
    ? factsSource
    : facts.titles ?? facts.fact_titles ?? facts.factTitles ?? source.fact_titles ?? source.factTitles ?? source.global_fact_titles ?? source.globalFactTitles;
  const table = source.table && typeof source.table === 'object' ? source.table : {};
  const image = source.image && typeof source.image === 'object' ? source.image : {};
  const mermaid = source.mermaid && typeof source.mermaid === 'object' ? source.mermaid : {};
  const diagram = source.diagram && typeof source.diagram === 'object' ? source.diagram : {};
  const tableNeeded = Boolean(table.needed);
  const mermaidTitle = singleLine(mermaid.title);
  const mermaidCode = normalizeMermaidCode(mermaid.code);
  const mermaidNeeded = Boolean(mermaid.needed) && Boolean(mermaidTitle && mermaidCode);
  const imageStyle = IMAGE_STYLES.has(image.style) ? image.style : '';
  const imageTitle = singleLine(image.title);
  const imagePrompt = String(image.prompt || '').trim();
  const imageNeeded = Boolean(image.needed) && Boolean(imageStyle && imageTitle && imagePrompt);
  const diagramType = normalizeTechnicalDiagramType(diagram.type || diagram.diagram_type || diagram.diagramType);
  const diagramTitle = singleLine(diagram.title);
  const diagramPrompt = String(diagram.prompt || diagram.structure_prompt || diagram.structurePrompt || '').trim();
  const diagramNeeded = Boolean(diagram.needed) && Boolean(diagramType && diagramTitle && diagramPrompt);

  return {
    illustration_needed: Boolean(source.illustration_needed ?? source.illustrationNeeded) || mermaidNeeded || imageNeeded || diagramNeeded,
    knowledge: {
      item_ids: normalizeKnowledgeItemIds(rawKnowledgeItemIds, allowedKnowledgeItemIds),
    },
    facts: {
      titles: normalizeFactTitles(rawFactTitles, allowedFactTitles),
    },
    table: {
      needed: tableNeeded,
      purpose: tableNeeded ? singleLine(table.purpose) : '',
    },
    mermaid: {
      needed: mermaidNeeded,
      title: mermaidNeeded ? mermaidTitle : '',
      code: mermaidNeeded ? mermaidCode : '',
      priority: mermaidNeeded ? normalizePriority(mermaid.priority) : 0,
      reason: mermaidNeeded ? singleLine(mermaid.reason) : '',
    },
    image: {
      needed: imageNeeded,
      style: imageNeeded ? imageStyle : '',
      title: imageNeeded ? imageTitle : '',
      prompt: imageNeeded ? imagePrompt : '',
      priority: imageNeeded ? normalizePriority(image.priority) : 0,
      reason: imageNeeded ? singleLine(image.reason) : '',
    },
    diagram: {
      needed: diagramNeeded,
      type: diagramNeeded ? diagramType : '',
      style: diagramNeeded ? normalizeTechnicalDiagramStyle(diagram.style) : '',
      title: diagramNeeded ? diagramTitle : '',
      prompt: diagramNeeded ? diagramPrompt : '',
      priority: diagramNeeded ? normalizePriority(diagram.priority) : 0,
      reason: diagramNeeded ? singleLine(diagram.reason) : '',
    },
  };
}

function normalizeIllustrationType(value) {
  return ['ai', 'mermaid', 'diagram', 'none'].includes(value) ? value : 'none';
}

function normalizeIllustrationTypes(value) {
  const source = Array.isArray(value) ? value : [value];
  return [...new Set(source.map((item) => normalizeIllustrationType(item)).filter((item) => item !== 'none'))];
}

function createStoredContentPlan(plan, illustrationType) {
  const illustrationTypes = normalizeIllustrationTypes(illustrationType);
  return {
    plan: normalizeContentPlan(plan),
    illustration_type: illustrationTypes[0] || 'none',
    illustration_types: illustrationTypes,
    updated_at: now(),
  };
}

function normalizeStoredContentPlan(value) {
  if (!value || typeof value !== 'object') {
    return null;
  }

  if (!hasFactSelection(value)) {
    return null;
  }

  const plan = normalizeContentPlan(value.plan || value.contentPlan || value);
  const illustrationTypes = normalizeIllustrationTypes(value.illustration_types || value.illustrationTypes || value.illustration_type || value.illustrationType);
  return {
    plan,
    illustration_type: illustrationTypes[0] || 'none',
    illustration_types: illustrationTypes,
    updated_at: value.updated_at || value.updatedAt || now(),
  };
}

function pruneContentGenerationPlans(plans, leaves) {
  const leafIds = new Set(leaves.map(({ item }) => item.id));
  const next = {};
  for (const [itemId, value] of Object.entries(plans || {})) {
    if (!leafIds.has(itemId)) {
      continue;
    }
    const storedPlan = normalizeStoredContentPlan(value);
    if (storedPlan) {
      next[itemId] = storedPlan;
    }
  }
  return next;
}

function validateContentPlan(plan) {
  if (!plan || typeof plan !== 'object') {
    throw new Error('正文编排决策必须是对象');
  }
  if (!plan.knowledge || !Array.isArray(plan.knowledge.item_ids)) {
    throw new Error('正文编排决策缺少 knowledge.item_ids');
  }
  if (!plan.facts || !Array.isArray(plan.facts.titles)) {
    throw new Error('正文编排决策缺少 facts.titles');
  }
  if (!plan.table || typeof plan.table.needed !== 'boolean') {
    throw new Error('正文编排决策缺少 table.needed');
  }
  if (!plan.image || typeof plan.image.needed !== 'boolean') {
    throw new Error('正文编排决策缺少 image.needed');
  }
  if (!plan.mermaid || typeof plan.mermaid.needed !== 'boolean') {
    throw new Error('正文编排决策缺少 mermaid.needed');
  }
  if (!plan.diagram || typeof plan.diagram.needed !== 'boolean') {
    throw new Error('正文编排决策缺少 diagram.needed');
  }
  if (plan.image.needed && !IMAGE_STYLES.has(plan.image.style)) {
    throw new Error('正文配图风格无效');
  }
  if (plan.diagram.needed && !TECHNICAL_DIAGRAM_TYPES.has(plan.diagram.type)) {
    throw new Error('技术图谱类型无效');
  }
}

function normalizeMermaidRepairResult(value) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  return {
    code: normalizeMermaidCode(source.code || source.fixed_code || source.mermaid_code || source.mermaid?.code || ''),
  };
}

function validateMermaidRepairResult(result) {
  if (!result?.code) {
    throw new Error('Mermaid 修复结果缺少 code');
  }
  if (/```/.test(result.code)) {
    throw new Error('Mermaid 修复结果不能包含 Markdown 代码围栏');
  }
}

function buildMermaidRepairMessages({ chapter, parentChapters, siblingChapters, projectOverview, selectedFactsText, regenerateRequirement, mermaidPlan, invalidCode, errorMessage, attempt }) {
  const chapterId = chapter.id || 'unknown';
  const chapterTitle = chapter.title || '未命名章节';
  const messages = [
    {
      role: 'system',
      content: `你是 Mermaid 图代码修复助手。请根据渲染错误修复现有 Mermaid 代码。

要求：
1. 只返回 JSON，不要输出解释、总结或 Markdown。
2. 目标是让 Mermaid 在浏览器前端稳定渲染，优先做最小必要修改。
3. 优先使用 flowchart TD；节点 ID 只使用 ASCII 字母、数字和下划线。
4. 中文节点标签必须写成 A["中文标签"]，不要写成 A[中文标签]。
5. 不使用 & 多节点连接简写，必须展开成多条独立连线。
6. 不使用分号；每行只写一个 Mermaid 语句。
7. 不要输出 Markdown 代码围栏。
8. 如果原图结构过于复杂，请简化为可渲染的核心流程图。`,
    },
  ];

  if (String(projectOverview || '').trim()) {
    messages.push({ role: 'user', content: `项目概述信息：\n${projectOverview}` });
  }
  appendSelectedFactsMessage(messages, selectedFactsText);
  if (parentChapters?.length) {
    messages.push({
      role: 'user',
      content: ['上级章节信息：', ...parentChapters.map((parent) => `- ${parent.id || 'unknown'} ${parent.title || '未命名章节'}\n  ${parent.description || ''}`)].join('\n'),
    });
  }
  if (siblingChapters?.length) {
    const siblingLines = ['同级章节信息：'];
    for (const sibling of siblingChapters) {
      if (sibling.id !== chapterId) {
        siblingLines.push(`- ${sibling.id || 'unknown'} ${sibling.title || '未命名章节'}\n  ${sibling.description || ''}`);
      }
    }
    if (siblingLines.length > 1) {
      messages.push({ role: 'user', content: siblingLines.join('\n') });
    }
  }
  if (String(regenerateRequirement || '').trim()) {
    messages.push({ role: 'user', content: `用户对本次重新生成的额外要求：\n${regenerateRequirement}` });
  }

  messages.push({
    role: 'user',
    content: `当前章节：${chapterId} ${chapterTitle}
章节描述：${chapter.description || ''}
Mermaid 图标题：${mermaidPlan.title || '流程图'}
修复轮次：${attempt}/${MERMAID_REPAIR_ATTEMPTS}
渲染错误：${errorMessage || '未知错误'}

待修复 Mermaid 代码：
\`\`\`mermaid
${normalizeMermaidCode(invalidCode)}
\`\`\`

请返回 JSON：
{
  "code": "修复后的 Mermaid 代码，不包含 Markdown 代码围栏"
}`,
  });

  return messages;
}

function createOutlineNodeMap(items) {
  const map = new Map();
  function visit(nodes, level = 1, parent = null) {
    for (const item of nodes || []) {
      const id = String(item?.id || '').trim();
      if (id) {
        map.set(id, { item, level, parent });
      }
      if (item?.children?.length) {
        visit(item.children, level + 1, item);
      }
    }
  }
  visit(items || []);
  return map;
}

function formatOutlineExpansionContext(items, level = 1, lines = []) {
  for (const item of items || []) {
    const id = String(item?.id || 'unknown').trim() || 'unknown';
    const title = singleLine(item?.title || '未命名章节');
    const indent = '  '.repeat(Math.max(0, level - 1));
    const addState = level >= 1 && level <= 3 ? `add:L${level + 1}` : 'locked';
    lines.push(`${indent}- ${id} | L${level} | ${addState} | ${title}`);
    if (item?.children?.length) {
      formatOutlineExpansionContext(item.children, level + 1, lines);
    }
  }
  return lines.join('\n');
}

function buildOutlineExpansionMessages({ projectOverview, globalFactsText, outlineData, currentWords, minimumWords, medianLeafWords, round, nodeMap }) {
  const sampleParentId = Array.from(nodeMap.entries()).find(([, info]) => info.level === 1)?.[0] || '1';
  return [
    {
      role: 'user',
      content: `你是投标技术方案目录补充专家。当前技术方案正文字数不足，需要通过补充二级、三级或四级目录扩展可生成正文的空间。

要求：
1. 只返回 JSON，不要输出解释、总结或 Markdown。
2. 只能新增二级、三级、四级目录，严禁新增、删除、重命名或调整一级目录。
3. parent_id 只能使用目录上下文中标记为 add:* 的节点 ID，必须逐字复制；locked 节点不能作为 parent_id。
4. 只输出新增目录，不要输出完整目录，不要输出正文内容。
5. 允许补充通用但不违背项目的技术方案内容，例如组织管理、质量控制、安全管理、进度保障、验收交付、运维服务、培训计划、资料管理、风险控制、应急响应等。
6. 不要重复已有目录，不要输出明显凑字数的空泛标题。
7. 四级目录不能再包含 children。
8. 新增目录不得引入与全局事实变量冲突的项目范围、周期、地点、验收、质保、售后或技术边界方向。

返回格式：
{
  "additions": [
    {
      "parent_id": "${sampleParentId}",
      "title": "新增目录标题",
      "description": "新增目录说明",
      "children": [
        { "title": "可选下级目录标题", "description": "可选下级目录说明" }
      ]
    }
  ]
}`,
    },
    { role: 'user', content: `项目概述：\n${projectOverview || '未提供'}` },
    ...(String(globalFactsText || '').trim() ? [{ role: 'user', content: `全局事实变量（新增目录不得冲突）：\n${globalFactsText}` }] : []),
    { role: 'user', content: `目录上下文（每行：id | 层级 | 可挂载状态 | 标题）：\n${formatOutlineExpansionContext(outlineData.outline || [])}` },
    { role: 'user', content: `当前总字数：${currentWords}\n预期最低字数：${minimumWords}\n当前叶子节点字数中位数：${medianLeafWords}\n本次补目录轮次：${round}/${MAX_OUTLINE_EXPANSION_ROUNDS}\n请只返回新增目录 JSON。` },
  ];
}

const OUTLINE_EXPANSION_TOP_LEVEL_KEYS = new Set(['additions']);
const OUTLINE_EXPANSION_ADDITION_KEYS = new Set(['parent_id', 'parentId', 'title', 'name', 'description', 'summary', 'resume', 'children']);
const OUTLINE_EXPANSION_CHILD_KEYS = new Set(['title', 'name', 'description', 'summary', 'resume', 'children']);
const OUTLINE_EXPANSION_FORBIDDEN_KEY_NAMES = new Set([
  'id',
  'outline',
  'content',
  'markdown',
  'body',
  'image',
  'images',
  'picture',
  'pictures',
  'table',
  'tables',
  'plan',
  'plans',
  'contentplan',
  'contentplans',
  'contentgenerationplans',
  'contentgenerationsections',
  'illustration',
  'illustrationtype',
  'mermaid',
]);

function normalizeFieldName(value) {
  return String(value || '').replace(/[_\-\s]/g, '').toLowerCase();
}

function collectUnexpectedOutlineExpansionKeys(value, path, allowedKeys, issues) {
  for (const key of Object.keys(value || {})) {
    if (allowedKeys.has(key)) {
      continue;
    }
    const normalizedKey = normalizeFieldName(key);
    if (OUTLINE_EXPANSION_FORBIDDEN_KEY_NAMES.has(normalizedKey)) {
      issues.push(`${path}.${key} 不允许返回完整目录、正文、图片、表格或编排计划字段`);
    } else {
      issues.push(`${path}.${key} 不是允许的新增目录字段`);
    }
  }
}

function normalizeOutlineExpansionChild(value, level, path, issues, allowedKeys = OUTLINE_EXPANSION_CHILD_KEYS) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    issues.push(`${path} 必须是对象`);
    return null;
  }
  collectUnexpectedOutlineExpansionKeys(value, path, allowedKeys, issues);
  const title = singleLine(value.title || value.name);
  if (!title) {
    issues.push(`${path}.title 缺失`);
    return null;
  }
  const description = String(value.description || value.summary || value.resume || title).trim() || title;
  const node = { title, description };
  if (level < 4 && Array.isArray(value.children) && value.children.length) {
    const children = [];
    value.children.forEach((child, index) => {
      const normalized = normalizeOutlineExpansionChild(child, level + 1, `${path}.children[${index}]`, issues);
      if (normalized) children.push(normalized);
    });
    if (children.length) node.children = children;
  }
  if (level >= 4 && Array.isArray(value.children) && value.children.length) {
    issues.push(`${path}.children 四级目录不能包含下级目录`);
  }
  return node;
}

function normalizeOutlineExpansionResponse(payload, context) {
  const raw = payload?.result && typeof payload.result === 'object' ? payload.result : payload || {};
  const issues = [];
  const additions = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('补目录返回格式无效：顶层必须是只包含 additions 数组的对象');
  }

  collectUnexpectedOutlineExpansionKeys(raw, 'root', OUTLINE_EXPANSION_TOP_LEVEL_KEYS, issues);

  if (raw.additions === undefined) {
    issues.push('root.additions 缺失');
  } else if (!Array.isArray(raw.additions)) {
    issues.push('root.additions 必须是数组');
  }

  const candidates = Array.isArray(raw.additions) ? raw.additions : [];

  candidates.forEach((candidate, index) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      issues.push(`additions[${index}] 必须是对象`);
      return;
    }
    const parentId = String(candidate.parent_id || candidate.parentId || '').trim();
    const parentInfo = context.nodeMap.get(parentId);
    if (!parentId || !parentInfo || parentInfo.level < 1 || parentInfo.level > 3) {
      issues.push(`additions[${index}].parent_id 无效：${parentId || '空'}`);
      return;
    }
    const child = normalizeOutlineExpansionChild(candidate, parentInfo.level + 1, `additions[${index}]`, issues, OUTLINE_EXPANSION_ADDITION_KEYS);
    if (child) {
      additions.push({ parent_id: parentId, ...child });
    }
  });

  if (issues.length) {
    throw new Error(`补目录返回格式无效：${issues.join('；')}`);
  }

  return { additions };
}

function validateOutlineExpansionResponse(payload) {
  if (!payload || !Array.isArray(payload.additions)) {
    throw new Error('补目录结果缺少 additions 数组');
  }
}

function buildOutlineExpansionRepairMessages({ invalidContent, issues }, outlineItems) {
  const issueLines = (issues || []).map((item, index) => `${index + 1}. ${item}`).join('\n');
  return [
    {
      role: 'user',
      content: `你是严格的 JSON 修复器。请把模型输出修复为“最低字数补目录”JSON。

必须满足：
1. 顶层只能有 additions 数组。
2. 每条 additions 必须包含 parent_id、title、description，可以包含 children。
3. parent_id 只能使用目录上下文中标记为 add:* 的节点 ID，必须逐字复制；locked 节点不能作为 parent_id。
4. 只能新增二级、三级、四级目录；四级目录不能包含 children。
5. 禁止输出完整 outline、正文、图片、表格或解释文字。
6. 如果没有可补充目录，返回 {"additions":[]}。

目录上下文（每行：id | 层级 | 可挂载状态 | 标题）：
${formatOutlineExpansionContext(outlineItems || [])}`,
    },
    { role: 'user', content: `错误列表：\n${issueLines}` },
    { role: 'user', content: `待修复内容：\n\`\`\`json\n${String(invalidContent || '').slice(0, 60000)}\n\`\`\`` },
  ];
}

function normalizeContentExpansionPatch(value) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  const rawPatch = Array.isArray(source.operations) ? source.operations[0] : Array.isArray(source.patches) ? source.patches[0] : source;
  const operation = String(rawPatch.operation || rawPatch.type || '').trim().toLowerCase();
  const anchor = singleLine(rawPatch.anchor || rawPatch.position || rawPatch.after || rawPatch.target || rawPatch.replace_target || 'end') || 'end';
  const content = normalizeGeneratedMarkdown(String(rawPatch.content || rawPatch.paragraph || rawPatch.text || rawPatch.new_content || ''))
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .trim();
  return { operation, anchor, content };
}

function validateContentExpansionPatch(patch) {
  if (!patch || !['insert', 'replace'].includes(patch.operation)) {
    throw new Error(`扩写结果 operation 无效：${patch?.operation || '空'}，只能是 insert 或 replace`);
  }
  if (!String(patch.content || '').trim()) {
    throw new Error('扩写结果缺少 content');
  }
}

function buildContentExpansionRepairMessages({ invalidContent, issues }) {
  const issueLines = (issues || []).map((item, index) => `${index + 1}. ${item}`).join('\n');
  return [
    {
      role: 'user',
      content: `你是严格的 JSON 修复器。请把模型输出修复为“正文局部扩写”JSON。

必须满足：
1. 顶层只能包含 operation、anchor、content。
2. operation 只能是 "insert" 或 "replace"。
3. 严禁使用 delete、rewrite_full、rewrite、append、update 或其他 operation。
4. insert 表示新增段落；anchor 写建议插入在哪个原段落之后，无法确定时写 "end"。
5. replace 表示重写并扩写一个原段落；anchor 必须是要替换的原段落关键摘录。
6. content 只能是新增或替换后的正文片段，不要返回完整章节正文。
7. content 不得包含章节标题、Markdown 标题、图片 Markdown、Mermaid、代码块或解释文字。
8. 只返回 JSON，不要输出 Markdown 代码围栏或解释。`,
    },
    { role: 'user', content: `错误列表：\n${issueLines}` },
    { role: 'user', content: `待修复内容：\n\`\`\`json\n${String(invalidContent || '').slice(0, 60000)}\n\`\`\`` },
  ];
}

function normalizeNewlines(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function stripPromptLineNumbers(text) {
  return normalizeNewlines(text)
    .split('\n')
    .map((line) => line.replace(/^\[\d{1,6}\]\s?/, ''))
    .join('\n');
}

function normalizeConsistencyPatchText(text) {
  return stripPromptLineNumbers(text).trim();
}

function formatContentWithLineNumbers(content) {
  const lines = normalizeNewlines(content).split('\n');
  const width = Math.max(3, String(lines.length).length);
  return lines
    .map((line, index) => `[${String(index + 1).padStart(width, '0')}] ${line}`)
    .join('\n');
}

function findExactOccurrences(content, search) {
  const indexes = [];
  if (!search) return indexes;
  let startIndex = 0;
  while (startIndex <= content.length) {
    const index = content.indexOf(search, startIndex);
    if (index < 0) break;
    indexes.push(index);
    startIndex = index + search.length;
  }
  return indexes;
}

function extractLineRangeText(content, startLine, endLine) {
  const lines = normalizeNewlines(content).split('\n');
  const start = Math.max(1, Math.round(Number(startLine) || 0));
  const end = Math.max(start, Math.round(Number(endLine) || 0));
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end > lines.length) {
    return null;
  }
  return lines.slice(start - 1, end).join('\n');
}

function replaceLineRange(content, startLine, endLine, replacement) {
  const lines = normalizeNewlines(content).split('\n');
  const start = Math.max(1, Math.round(Number(startLine) || 0));
  const end = Math.max(start, Math.round(Number(endLine) || 0));
  const nextLines = [
    ...lines.slice(0, start - 1),
    ...normalizeNewlines(replacement).split('\n'),
    ...lines.slice(end),
  ];
  return nextLines.join('\n');
}

function applyExactConsistencyPatch(content, patch) {
  const currentContent = normalizeNewlines(content);
  const oldText = normalizeConsistencyPatchText(patch.old_text);
  const newText = normalizeConsistencyPatchText(patch.new_text);
  if (!oldText) {
    throw new Error('old_text 为空');
  }
  if (!newText) {
    throw new Error('new_text 为空');
  }
  if (oldText === newText) {
    throw new Error('old_text 与 new_text 相同');
  }

  const startLine = Number(patch.start_line);
  const endLine = Number(patch.end_line);
  if (Number.isFinite(startLine) && Number.isFinite(endLine) && startLine > 0 && endLine >= startLine) {
    const candidate = extractLineRangeText(currentContent, startLine, endLine);
    if (candidate === oldText) {
      return replaceLineRange(currentContent, startLine, endLine, newText);
    }
  }

  const matches = findExactOccurrences(currentContent, oldText);
  if (!matches.length) {
    throw new Error('old_text 未在当前小节正文中找到');
  }
  if (matches.length > 1) {
    throw new Error('old_text 在当前小节正文中出现多次，请提供更多上下文确保唯一定位');
  }
  const index = matches[0];
  return `${currentContent.slice(0, index)}${newText}${currentContent.slice(index + oldText.length)}`;
}

function applyConsistencyRepairPatches(content, patches) {
  let nextContent = normalizeNewlines(content);
  const errors = [];
  let appliedCount = 0;

  for (const [index, patch] of (patches || []).entries()) {
    try {
      nextContent = applyExactConsistencyPatch(nextContent, patch);
      appliedCount += 1;
    } catch (error) {
      errors.push(`patch[${index}] ${error.message || '应用失败'}`);
    }
  }

  return { content: nextContent, appliedCount, errors };
}

function buildConsistencyRepairMessages({ context, conflicts, globalFactsText, bidAnalysisFactsText, currentContent, attempt, failures }) {
  const { item } = context;
  const failureBlock = (failures || []).length
    ? `\n上次修复应用失败原因：\n${failures.map((failure, index) => `${index + 1}. ${failure}`).join('\n')}\n请重新返回能够在当前正文中唯一定位的 old_text。`
    : '';

  return [
    {
      role: 'user',
      content: `你是投标技术方案正文一致性修复助手。请只针对当前小节返回局部精确替换 patch。

要求：
1. 只返回 JSON，不要输出解释、总结或 Markdown 代码围栏。
2. 不要返回完整正文，只返回需要局部替换的 patches。
3. 事实输入比当前小节实际需要的更多；正文没有涉及的事实必须忽略。
4. 目标只修正正文中与事实冲突的内容，不要参照事实重写或扩充正文。
5. 不要优化文风，不要新增无关事实，不要新增新的承诺。
6. old_text 必须是当前小节正文中逐字存在的原文块，建议包含足够前后上下文，确保只出现一次。
7. 如果修改表格，old_text 必须包含完整表格行或完整表格块，不要只返回单元格碎片。
8. new_text 是替换后的正文块，不要包含章节标题，不要包含行号。
9. 保留 Markdown 表格、列表、代码块、图片和 Mermaid 块结构。
10. start_line/end_line 使用下方带行号正文中的 1-based 行号；如果不确定也必须提供可唯一匹配的 old_text。

返回格式：
{
  "patches": [
    {
      "section_id": "${item.id || 'unknown'}",
      "start_line": 2,
      "end_line": 4,
      "old_text": "当前正文中逐字存在且唯一的原文块，不包含行号",
      "new_text": "替换后的正文块，不包含行号",
      "reason": "修复了哪个事实冲突"
    }
  ]
}`,
    },
    { role: 'user', content: `Step04 全局事实变量：\n${globalFactsText || '未提供'}` },
    { role: 'user', content: `Step02 关键解析结果（项目信息、甲方信息、交货和服务要求）：\n${bidAnalysisFactsText || '未提供'}` },
    { role: 'user', content: `当前小节：${item.id || 'unknown'} ${item.title || '未命名章节'}\n路径：${formatChapterPath(context)}\n描述：${item.description || ''}` },
    { role: 'user', content: `审计发现的冲突：\n${JSON.stringify(conflicts || [], null, 2)}` },
    { role: 'user', content: `当前小节正文（带行号；patch 的 old_text/new_text 不要包含这些行号）：\n${formatContentWithLineNumbers(currentContent)}` },
    { role: 'user', content: `修复尝试次数：${attempt}/${CONSISTENCY_REPAIR_MAX_ATTEMPTS}${failureBlock}\n请只返回 JSON。` },
  ];
}

function normalizeConsistencyRepairResponse(value, expectedSectionId) {
  const source = value?.result && typeof value.result === 'object' ? value.result : value || {};
  const rawPatches = Array.isArray(source)
    ? source
    : Array.isArray(source.patches)
      ? source.patches
      : Array.isArray(source.operations)
        ? source.operations
        : (source.old_text || source.oldText || source.new_text || source.newText)
          ? [source]
          : [];
  const patches = rawPatches.map((patch) => {
    const sectionId = singleLine(patch?.section_id || patch?.sectionId || patch?.id || expectedSectionId);
    return {
      section_id: sectionId,
      start_line: Number(patch?.start_line ?? patch?.startLine ?? patch?.line_start ?? patch?.lineStart ?? 0) || 0,
      end_line: Number(patch?.end_line ?? patch?.endLine ?? patch?.line_end ?? patch?.lineEnd ?? 0) || 0,
      old_text: normalizeConsistencyPatchText(patch?.old_text ?? patch?.oldText ?? patch?.original ?? patch?.before ?? ''),
      new_text: normalizeConsistencyPatchText(patch?.new_text ?? patch?.newText ?? patch?.replacement ?? patch?.after ?? ''),
      reason: String(patch?.reason || patch?.description || '').trim(),
    };
  });
  const invalidSection = patches.find((patch) => expectedSectionId && patch.section_id !== expectedSectionId);
  if (invalidSection) {
    throw new Error(`一致性修复结果 section_id 无效：${invalidSection.section_id || '空'}`);
  }
  return { patches };
}

function validateConsistencyRepairResponse(value) {
  if (!value || !Array.isArray(value.patches)) {
    throw new Error('一致性修复结果缺少 patches 数组');
  }
  value.patches.forEach((patch, index) => {
    if (!patch.section_id) {
      throw new Error(`patches[${index}].section_id 缺失`);
    }
    if (!patch.old_text) {
      throw new Error(`patches[${index}].old_text 缺失`);
    }
    if (!patch.new_text) {
      throw new Error(`patches[${index}].new_text 缺失`);
    }
    if (patch.old_text === patch.new_text) {
      throw new Error(`patches[${index}].old_text 与 new_text 相同`);
    }
  });
}

function buildConsistencyRepairJsonRepairMessages({ invalidContent, issues }, expectedSectionId) {
  const issueLines = (issues || []).map((item, index) => `${index + 1}. ${item}`).join('\n');
  return [
    {
      role: 'user',
      content: `你是严格的 JSON 修复器。请把模型输出修复为“正文一致性局部修复”JSON。

必须满足：
1. 顶层只能包含 patches 数组。
2. 每条 patch 必须包含 section_id、start_line、end_line、old_text、new_text、reason。
3. section_id 必须是 ${expectedSectionId}。
4. old_text 和 new_text 都不能包含行号，不能相同，不能为空。
5. 不要返回完整正文，不要输出 Markdown 或解释文字。
6. 如果无法修复，返回 {"patches":[]}。`,
    },
    { role: 'user', content: `错误列表：\n${issueLines}` },
    { role: 'user', content: `待修复内容：\n\`\`\`json\n${String(invalidContent || '').slice(0, 60000)}\n\`\`\`` },
  ];
}

function normalizeChildren(item) {
  return Array.isArray(item.children) ? item.children : [];
}

function collectChapterContexts(items, parents = []) {
  const results = [];
  for (const [siblingIndex, item] of (items || []).entries()) {
    const children = normalizeChildren(item);
    results.push({ item, parentChapters: parents, siblingChapters: items, siblingIndex });
    if (children.length) results.push(...collectChapterContexts(children, [...parents, item]));
  }
  return results;
}

function normalizeReferenceDocumentIds(storedPlan) {
  const raw = storedPlan?.referenceKnowledgeDocumentIds ?? [];
  return Array.isArray(raw)
    ? [...new Set(raw.map((id) => String(id || '').trim()).filter(Boolean))]
    : [];
}

function loadContentKnowledgeItems(knowledgeBaseService, documentIds, log) {
  if (!documentIds.length) {
    log('本次正文编排未选择参考知识库。');
    return [];
  }
  if (!knowledgeBaseService?.getOutlineReferences) {
    log('未找到知识库读取服务，正文编排不使用知识库。');
    return [];
  }

  try {
    const result = knowledgeBaseService.getOutlineReferences(documentIds);
    const items = Array.isArray(result?.items) ? result.items.map((item) => ({
      id: String(item?.id || '').trim(),
      title: String(item?.title || '').trim(),
      resume: String(item?.resume || '').trim(),
    })).filter((item) => item.id && item.title && item.resume) : [];
    log(items.length ? `正文编排已读取 ${items.length} 条知识库轻量条目。` : '未读取到可用知识库轻量条目，正文编排不使用知识库。');
    return items;
  } catch (error) {
    log(`读取正文编排参考知识库失败，已跳过：${error.message || String(error)}`);
    return [];
  }
}

function loadContentKnowledgeContentMap(knowledgeBaseService, documentIds, log) {
  const map = new Map();
  if (!documentIds.length || !knowledgeBaseService?.readItems) {
    return map;
  }

  const names = new Map();
  try {
    for (const doc of knowledgeBaseService.list?.().documents || []) names.set(doc.id,doc.file_name);
  } catch { log('未能读取知识库文档名称。'); }
  for (const documentId of documentIds) {
    try {
      const items = knowledgeBaseService.readItems(documentId);
      for (const item of Array.isArray(items) ? items : []) {
        const itemId = String(item?.id || '').trim();
        const content = String(item?.content || '').trim();
        if (!itemId || !content) {
          continue;
        }
        const id = `${documentId}::${itemId}`;
        map.set(id, { content, ref:{ id, title:item.title || '未命名条目', document:names.get(documentId) || '参考文档' } });
      }
    } catch (error) {
      log(`读取知识库正文素材失败，已跳过文档 ${documentId}：${error.message || String(error)}`);
    }
  }

  if (map.size) {
    log(`正文生成可用知识库正文素材 ${map.size} 条。`);
  }
  return map;
}

function resolveKnowledgeContents(itemIds, knowledgeContentMap) {
  const selected = new Set(normalizeKnowledgeItemIds(itemIds));
  if (!selected.size || !(knowledgeContentMap instanceof Map) || !knowledgeContentMap.size) {
    return [];
  }

  const contents = [];
  for (const [id, item] of knowledgeContentMap.entries()) {
    if (selected.has(id) && item?.content) {
      contents.push(item);
    }
  }
  return contents;
}

function resolveSelectedFactsText(contentPlan, globalFacts) {
  const selectedFacts = resolveGlobalFactsByTitles(contentPlan?.facts?.titles, globalFacts);
  return formatSelectedGlobalFactsForPrompt(selectedFacts);
}

function updateOutlineItemContent(items, targetId, content) {
  return (items || []).map((item) => {
    if (item.id === targetId) {
      return { ...item, content };
    }

    const children = normalizeChildren(item);
    if (!children.length) {
      return item;
    }

    return { ...item, children: updateOutlineItemContent(children, targetId, content) };
  });
}

function cloneOutlineItems(items) {
  return (items || []).map((item) => ({
    ...item,
    ...(item.knowledge_item_ids?.length ? { knowledge_item_ids: [...item.knowledge_item_ids] } : {}),
    ...(item.children?.length ? { children: cloneOutlineItems(item.children) } : {}),
  }));
}

function outlineDepth(items) {
  return items?.length ? 1 + Math.max(...items.map((item) => outlineDepth(item.children || []))) : 0;
}

function flattenOutlineRows(items, level = 1, parent = null, rows = []) {
  (items || []).forEach((item, index) => {
    const id = String(item?.id || '').trim();
    const row = {
      item,
      id,
      title: String(item?.title || '').trim(),
      description: String(item?.description || '').trim(),
      level,
      parent,
      path: parent ? `${parent.path}.children[${index}]` : `outline[${index}]`,
    };
    rows.push(row);
    flattenOutlineRows(normalizeChildren(item), level + 1, row, rows);
  });
  return rows;
}

function validateOutlineTree(rows) {
  const issues = [];
  const seenIds = new Set();

  for (const row of rows) {
    if (!row.id) {
      issues.push(`${row.path}.id 缺失`);
    } else if (seenIds.has(row.id)) {
      issues.push(`${row.path}.id 重复：${row.id}`);
    } else {
      seenIds.add(row.id);
    }
    if (!row.title) {
      issues.push(`${row.path}.title 缺失`);
    }
    if (!row.description) {
      issues.push(`${row.path}.description 缺失`);
    }
    if (row.level > 4) {
      issues.push(`${row.path} 目录层级不能超过四级`);
    }
    if (row.parent?.id && row.id && !row.id.startsWith(`${row.parent.id}.`)) {
      issues.push(`${row.path}.id 必须挂在父级 ${row.parent.id} 下`);
    }
  }

  return issues;
}

function validateOutlineExpansionApplied(beforeItems, afterItems) {
  if (!(afterItems || []).length) {
    throw new Error('补目录后完整目录不能为空');
  }
  if (outlineDepth(afterItems) > 4) {
    throw new Error('补目录后目录层级不能超过四级');
  }
  if ((beforeItems || []).length !== (afterItems || []).length) {
    throw new Error('补目录不允许改变一级目录数量');
  }

  const beforeRows = flattenOutlineRows(beforeItems || []);
  const afterRows = flattenOutlineRows(afterItems || []);
  const beforeById = new Map(beforeRows.filter((row) => row.id).map((row) => [row.id, row]));
  const afterById = new Map(afterRows.filter((row) => row.id).map((row) => [row.id, row]));
  const treeIssues = validateOutlineTree(afterRows);
  if (treeIssues.length) {
    throw new Error(`补目录后完整目录结构无效：${treeIssues.join('；')}`);
  }

  (beforeItems || []).forEach((beforeItem, index) => {
    const afterItem = afterItems[index];
    if (String(beforeItem.id || '').trim() !== String(afterItem?.id || '').trim()) {
      throw new Error('补目录不允许修改一级目录 ID 或顺序');
    }
    if (String(beforeItem.title || '').trim() !== String(afterItem?.title || '').trim()) {
      throw new Error('补目录不允许修改一级目录标题');
    }
  });

  for (const beforeRow of beforeRows) {
    const afterRow = beforeRow.id ? afterById.get(beforeRow.id) : null;
    if (!afterRow) {
      throw new Error(`补目录不允许删除既有目录节点：${beforeRow.id || beforeRow.path}`);
    }
    if (beforeRow.level !== afterRow.level) {
      throw new Error(`补目录不允许改变既有目录层级：${beforeRow.id}`);
    }
    if (beforeRow.title !== afterRow.title) {
      throw new Error(`补目录不允许修改既有目录标题：${beforeRow.id}`);
    }
    if (beforeRow.description !== afterRow.description) {
      throw new Error(`补目录不允许修改既有目录说明：${beforeRow.id}`);
    }
  }

  for (const afterRow of afterRows) {
    if (!beforeById.has(afterRow.id) && (afterRow.level < 2 || afterRow.level > 4)) {
      throw new Error(`新增目录只能出现在二级、三级、四级：${afterRow.id}`);
    }
  }
}

function nextChildId(parent, existingIds) {
  const prefix = `${parent.id}.`;
  const childIndexes = normalizeChildren(parent)
    .map((child) => String(child.id || ''))
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length).split('.')[0]))
    .filter((value) => Number.isFinite(value));
  let nextIndex = childIndexes.length ? Math.max(...childIndexes) + 1 : 1;
  let id = `${prefix}${nextIndex}`;
  while (existingIds.has(id)) {
    nextIndex += 1;
    id = `${prefix}${nextIndex}`;
  }
  existingIds.add(id);
  return id;
}

function createOutlineItemFromExpansion(addition, parent, existingIds, invalidatedItemIds) {
  const item = {
    id: nextChildId(parent, existingIds),
    title: addition.title,
    description: addition.description || addition.title,
  };
  const children = Array.isArray(addition.children) ? addition.children : [];
  if (children.length) {
    item.children = [];
    for (const child of children) {
      item.children.push(createOutlineItemFromExpansion(child, item, existingIds, invalidatedItemIds));
    }
  }
  return item;
}

function applyOutlineExpansionAdditions(outlineItems, patch) {
  const beforeOutline = outlineItems || [];
  const outline = cloneOutlineItems(beforeOutline);
  const nodeMap = createOutlineNodeMap(outline);
  const existingIds = new Set(Array.from(nodeMap.keys()));
  const invalidatedItemIds = new Set();
  let addedCount = 0;

  for (const addition of patch.additions || []) {
    const parent = nodeMap.get(addition.parent_id);
    if (!parent || parent.level < 1 || parent.level > 3) {
      continue;
    }
    invalidatedItemIds.add(parent.item.id);
    const nextItem = createOutlineItemFromExpansion(addition, parent.item, existingIds, invalidatedItemIds);
    parent.item.children = [...(parent.item.children || []), nextItem];
    delete parent.item.content;
    function register(node, level) {
      nodeMap.set(node.id, { item: node, level, parent: parent.item });
      addedCount += 1;
      if (node.children?.length) node.children.forEach((child) => register(child, level + 1));
    }
    register(nextItem, parent.level + 1);
  }

  validateOutlineExpansionApplied(beforeOutline, outline);
  return { outline, invalidatedItemIds, addedCount };
}

function normalizeParagraphs(content) {
  return String(content || '').split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
}

// 精简只允许删减措辞。逐项比较，避免把 190 误作 90、丢失负号或少掉重复的百分比。
function numericDetails(text) {
  const pattern = /[+−±-]?\d+(?:[.,]\d+)*(?:[ \t]*(?:%|‰|°[CF]|日历天|日历日|工作日|小时|分钟|毫秒|秒|天|日|个月|月|年|万元|元|人次|人|台|套|次|平方米|米|[KMGT]i?B(?:\/s)?|[KMGT]?bps|[KMG]?Hz|kg|km|cm|mm|ms))?/gi;
  return (text.normalize('NFKC').match(pattern) || []).map(value => value.replace(/[ \t]/g, '').replace('−', '-')).join('|');
}

function isMostlyNonNarrativeContent(content) {
  const lines = normalizeNewlines(content)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) {
    return true;
  }

  const nonNarrativeLines = lines.filter((line) => (
    line.startsWith('|')
    || /^!\[[^\]]*\]\([^)]*\)/.test(line)
    || /^```/.test(line)
    || /^\s*[-*+]\s*\[[ xX]\]/.test(line)
  )).length;
  const narrativeChars = lines
    .filter((line) => !line.startsWith('|') && !/^!\[[^\]]*\]\([^)]*\)/.test(line) && !/^```/.test(line))
    .join('')
    .replace(/[#>*`_\-\d.、\s]/g, '')
    .length;

  return nonNarrativeLines / lines.length >= 0.65 && narrativeChars < 180;
}

async function applyContentExpansionPatch(content, patch, protectTables = false) {
  const normalizedContent = String(content || '').trim();
  const patchContent = normalizeGeneratedMarkdown(patch.content).trim();
  if (!normalizedContent) {
    return patchContent;
  }

  const paragraphs = normalizeParagraphs(normalizedContent);
  const anchor = String(patch.anchor || '').trim();
  const anchorKey = anchor.replace(/\s+/g, ' ').trim();
  let anchorIndex = anchorKey && !/^end$/i.test(anchorKey)
    ? paragraphs.findIndex(paragraph => paragraph.replace(/\s+/g, ' ').includes(anchorKey))
    : -1;
  if (anchorIndex < 0 && anchorKey && !/^end$/i.test(anchorKey)) {
    anchorIndex = paragraphs.findIndex(paragraph => anchorKey.includes(paragraph.replace(/\s+/g, ' ')));
  }

  if (patch.operation === 'replace' && anchorIndex >= 0) {
    if (protectTables && (await markdownTables(paragraphs[anchorIndex])).length) {
      throw Error('扩写替换位置包含原表，已保留原文。请改为补充普通段落。');
    }
    const next = [...paragraphs];
    next[anchorIndex] = patchContent;
    return next.join('\n\n');
  }

  if (/^start$/i.test(anchorKey)) {
    return [patchContent, ...paragraphs].join('\n\n');
  }

  if (anchorIndex >= 0) {
    const next = [...paragraphs];
    next.splice(anchorIndex + 1, 0, patchContent);
    return next.join('\n\n');
  }

  return `${normalizedContent}\n\n${patchContent}`;
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unwrapMarkdownTitle(line) {
  let normalized = String(line || '').trim();
  normalized = normalized.replace(/^#{1,6}\s+/, '').trim();
  normalized = normalized.replace(/^\*\*(.+)\*\*$/, '$1').trim();
  normalized = normalized.replace(/^__(.+)__$/, '$1').trim();
  return normalized.replace(/[：:：。\s]+$/, '').trim();
}

function stripRepeatedChapterTitle(content, chapter) {
  const title = String(chapter?.title || '').trim();
  if (!title) {
    return content;
  }

  const rawLines = String(content || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  let firstContentLine = rawLines.findIndex((line) => line.trim());
  if (firstContentLine < 0) {
    return content;
  }

  const chapterId = String(chapter?.id || '').trim();
  const firstLine = unwrapMarkdownTitle(rawLines[firstContentLine]);
  let comparable = firstLine;

  if (chapterId) {
    comparable = comparable.replace(new RegExp(`^${escapeRegExp(chapterId)}\\s+`), '').trim();
  }
  comparable = comparable.replace(/^[一二三四五六七八九十]+[、.．]\s*/, '').trim();

  if (comparable !== title && firstLine !== `${chapterId} ${title}`.trim()) {
    return content;
  }

  const nextLines = rawLines.slice(firstContentLine + 1);
  while (nextLines.length && !nextLines[0].trim()) {
    nextLines.shift();
  }
  return [...rawLines.slice(0, firstContentLine), ...nextLines].join('\n').trimStart();
}

function stripMarkdownHeadingsFromLeafContent(content) {
  let inFence = false;
  return String(content || '').split(/\r?\n/).map((line) => {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) {
      return line;
    }

    const match = /^(\s*)#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) {
      return line;
    }

    const text = match[2].trim();
    const unwrapped = text
      .replace(/^\*\*(.+)\*\*$/, '$1')
      .replace(/^__(.+)__$/, '$1')
      .trim();
    return `${match[1]}**${unwrapped || text}**`;
  }).join('\n');
}

function normalizeLeafContentForSave(content, chapter) {
  return stripMarkdownHeadingsFromLeafContent(
    stripRepeatedChapterTitle(normalizeGeneratedMarkdown(content), chapter),
  );
}

function appendGeneratedImageMarkdown(content, imagePlan, generatedImage) {
  if (!generatedImage?.asset_url) {
    return content;
  }

  const title = singleLine(imagePlan.title || generatedImage.title || '技术方案配图');
  const caption = title.endsWith('示意图') ? title : `${title}示意图`;
  const normalizedContent = String(content || '').trimEnd();
  return `${normalizedContent}\n\n<!-- yibiao-illustration:ai -->\n![${caption}](${generatedImage.asset_url})\n\n*图：${caption}*`;
}

async function assertGeneratedImageSaved(image, label) {
  if (!image?.asset_url || !image?.file_path || !fs.existsSync(image.file_path) || fs.statSync(image.file_path).size === 0) {
    throw new Error(`${label}未保存为可用的本地图片`);
  }
  try {
    await assertImageExportable(image.asset_url);
  } catch (error) {
    throw new Error(`${label}无法写入 Word：${error.message || '图片数据损坏'}`);
  }
}

function hasUnexpectedGeneratedIllustration(content) {
  const text = String(content || '');
  return /!\[[^\]]*\]\([^)]*\)|<img\b|```\s*(?:mermaid|plantuml|graphviz|dot)\b|mermaid\.ink\//i.test(text);
}

function containsImageForWord(content) {
  return inspectIllustrations(String(content || '')).count > 0;
}

async function checkSectionImagesForWord(item, content) {
  const images = inspectIllustrations(String(content || ''));
  if (!images.count) return [];
  if (images.html) {
    return ['图片无法导出：正文包含 HTML 图片，请重新生成或改用本地 Markdown 图片'];
  }
  try {
    const result = await buildDocxResult({
      documentScope: 'bid',
      exportMode: 'basic',
      outline: [{ ...item, children: [], content }],
    });
    return result.warnings.filter((warning) => String(warning).startsWith('图片无法导出：'));
  } catch (error) {
    return [`图片无法导出：${error.message || 'Word 图片校验失败'}`];
  }
}

function hasExistingIllustration(content, illustrationType) {
  const { prose:text, count } = inspectIllustrations(String(content || ''));
  if (!count) return false;
  const hasIllustrationMarkers = /<!--\s*yibiao-illustration:(?:ai|mermaid|diagram|html|svg|visio)\s*-->/i.test(text);
  const marker = new RegExp(`<!--\\s*yibiao-illustration:${illustrationType}\\s*-->`, 'i');

  if (illustrationType === 'ai' || illustrationType === 'mermaid' || illustrationType === 'diagram' || illustrationType === 'html') {
    if (hasIllustrationMarkers) return marker.test(text);
    return true;
  }
  return false;
}

function stripIllustrationsForExpansion(content) {
  return String(content || '')
    .replace(/<!--\s*yibiao-illustration:(?:ai|mermaid|diagram|html|svg|visio)\s*-->/gi, '\n')
    .replace(/```\s*mermaid[\s\S]*?```/gi, '\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/^\s*\*?图[:：][^\n]*\*?\s*$/gm, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function appendMermaidImageMarkdown(content, mermaidPlan) {
  if (!mermaidPlan?.code) {
    return content;
  }

  const title = singleLine(mermaidPlan.title || '流程图');
  const caption = title.endsWith('图') ? title : `${title}图`;
  const code = normalizeMermaidCode(mermaidPlan.code);
  const normalizedContent = String(content || '').trimEnd();
  return `${normalizedContent}\n\n<!-- yibiao-illustration:mermaid -->\n\`\`\`mermaid\n${code}\n\`\`\`\n\n*图：${caption}*`;
}

function appendTechnicalDiagramMarkdown(content, diagramPlan, generatedDiagram) {
  if (!generatedDiagram?.asset_url) {
    return content;
  }

  const title = singleLine(diagramPlan.title || generatedDiagram.title || '技术图谱');
  const caption = title.endsWith('图') || title.endsWith('图谱') ? title : `${title}图`;
  const normalizedContent = String(content || '').trimEnd();
  return `${normalizedContent}\n\n<!-- yibiao-illustration:diagram -->\n![${caption}](${generatedDiagram.asset_url})\n\n*图：${caption}*`;
}

function normalizeTechnicalDiagramStructure(value, diagramPlan) {
  const source = value?.diagram && typeof value.diagram === 'object' ? value.diagram : value || {};
  const nodes = Array.isArray(source.nodes) ? source.nodes : [];
  const arrows = Array.isArray(source.arrows) ? source.arrows : source.edges;
  return {
    type: normalizeTechnicalDiagramType(source.type || source.diagram_type || source.diagramType || diagramPlan?.type) || diagramPlan?.type || 'architecture',
    style: normalizeTechnicalDiagramStyle(source.style || diagramPlan?.style),
    title: singleLine(source.title || diagramPlan?.title || '技术图谱'),
    subtitle: singleLine(source.subtitle || source.description || ''),
    nodes: nodes.map((node, index) => {
      const item = node && typeof node === 'object' ? node : {};
      return {
        id: singleLine(item.id || `node-${index + 1}`),
        label: singleLine(item.label || item.name || item.title),
        sublabel: singleLine(item.sublabel || item.subtitle || item.type_label || item.type),
        group: singleLine(item.group || item.layer || item.container),
        kind: singleLine(item.kind || item.shape || 'service'),
      };
    }).filter((node) => node.id && node.label),
    arrows: (Array.isArray(arrows) ? arrows : []).map((arrow) => {
      const item = arrow && typeof arrow === 'object' ? arrow : {};
      return {
        from: singleLine(item.from || item.source || item.start),
        to: singleLine(item.to || item.target || item.end),
        label: singleLine(item.label || item.text || item.name),
        flow: singleLine(item.flow || item.type || 'primary'),
      };
    }).filter((arrow) => arrow.from && arrow.to),
    legend: (Array.isArray(source.legend) ? source.legend : []).map((item) => ({
      flow: singleLine(item?.flow || item?.type || 'primary'),
      label: singleLine(item?.label || item?.text),
    })).filter((item) => item.label),
  };
}

function validateTechnicalDiagramStructure(value) {
  if (!value || typeof value !== 'object') {
    throw new Error('技术图谱结构必须是对象');
  }
  if (!TECHNICAL_DIAGRAM_TYPES.has(value.type)) {
    throw new Error('技术图谱类型无效');
  }
  if (!Array.isArray(value.nodes) || value.nodes.length < 2) {
    throw new Error('技术图谱至少需要 2 个节点');
  }
  if (!Array.isArray(value.arrows) || value.arrows.length < 1) {
    throw new Error('技术图谱至少需要 1 条箭头关系');
  }
}

function buildTechnicalDiagramMessages({ chapter, parentChapters, siblingChapters, projectOverview, selectedFactsText, regenerateRequirement, diagramPlan, baseContent }) {
  const chapterId = chapter.id || 'unknown';
  const chapterTitle = chapter.title || '未命名章节';
  const messages = [
    {
      role: 'system',
      content: `你是投标技术方案的技术图谱结构设计助手。请根据章节正文和图谱要求，输出可渲染为 SVG 的结构化 JSON。

要求：
1. 只返回 JSON，不要输出 Markdown、SVG、Mermaid、PlantUML、draw.io XML 或解释文字。
2. 图谱必须服务于投标技术方案表达，专业、克制、结构清晰。
3. 节点名称要短，优先 2-8 个汉字或简短技术名词；不要把长段落塞进节点。
4. group 表示分层或区域，例如 用户接入层、应用服务层、数据支撑层、运维保障层。
5. kind 可取 service、gateway、database、decision、actor；真实的判断、分支、审批或条件节点使用 decision，智能体、引擎、中心、平台、系统和服务一律使用 service；没有把握时用 service。
6. flow 可取 primary、data、control、write、read、async、feedback。
7. 不要编造与全局事实冲突的时间、地点、设备数量、服务承诺或验收标准。`,
    },
    {
      role: 'user',
      content: `章节信息：
章节ID：${chapterId}
章节标题：${chapterTitle}
章节描述：${chapter.description || ''}

技术图谱计划：
类型：${diagramPlan.type}
风格：${diagramPlan.style || 'document'}
标题：${diagramPlan.title}
图谱要求：${diagramPlan.prompt}`,
    },
  ];

  if (String(projectOverview || '').trim()) {
    messages.push({ role: 'user', content: `项目概述信息：\n${projectOverview}` });
  }
  appendSelectedFactsMessage(messages, selectedFactsText);
  if (parentChapters?.length) {
    messages.push({
      role: 'user',
      content: ['上级章节信息：', ...parentChapters.map((parent) => `- ${parent.id || 'unknown'} ${parent.title || '未命名章节'}\n  ${parent.description || ''}`)].join('\n'),
    });
  }
  if (siblingChapters?.length) {
    messages.push({
      role: 'user',
      content: ['同级章节信息：', ...siblingChapters.filter((item) => item.id !== chapterId).map((item) => `- ${item.id || 'unknown'} ${item.title || '未命名章节'}\n  ${item.description || ''}`)].join('\n'),
    });
  }
  if (String(regenerateRequirement || '').trim()) {
    messages.push({ role: 'user', content: `用户额外要求：\n${regenerateRequirement}` });
  }
  messages.push({
    role: 'user',
    content: `本章节已生成正文：
${stripIllustrationsForExpansion(baseContent)}

请返回 JSON：
{
  "type": "${diagramPlan.type}",
  "style": "${diagramPlan.style || 'document'}",
  "title": "${diagramPlan.title}",
  "subtitle": "可选副标题，尽量简短",
  "nodes": [
    { "id": "唯一英文或拼音ID", "label": "节点名称", "sublabel": "可选短说明", "group": "分层名称", "kind": "service" }
  ],
  "arrows": [
    { "from": "源节点ID", "to": "目标节点ID", "label": "关系说明", "flow": "primary" }
  ],
  "legend": [
    { "flow": "primary", "label": "主流程" }
  ]
}`,
  });

  return messages;
}

async function prepareRenderableMermaidPlan({ aiService, context, projectOverview, selectedFactsText, regenerateRequirement, mermaidPlan, generationOptions }) {
  const { item, parentChapters, siblingChapters } = context;
  let currentPlan = { ...mermaidPlan, code: normalizeMermaidCode(mermaidPlan.code) };
  let lastError = null;

  try {
    const styled = await validateMermaidRender(currentPlan.code, generationOptions);
    return { ok: true, plan: { ...currentPlan, code:styled }, attempts: 0 };
  } catch (error) {
    lastError = error;
  }

  for (let attempt = 1; attempt <= MERMAID_REPAIR_ATTEMPTS; attempt += 1) {
    try {
      const repaired = await aiService.collectJsonResponse({
        messages: buildMermaidRepairMessages({
          chapter: item,
          parentChapters,
          siblingChapters,
          projectOverview,
          selectedFactsText,
          regenerateRequirement,
          mermaidPlan: currentPlan,
          invalidCode: currentPlan.code,
          errorMessage: compactError(lastError?.message || lastError),
          attempt,
        }),
        temperature: 0.1,
        logTitle: `Mermaid配图修复-${item.id}-${currentPlan.title || item.title || '未命名章节'}`,
        progressLabel: 'Mermaid 配图修复',
        failureMessage: '模型返回的 Mermaid 修复结果格式无效',
        normalizer: normalizeMermaidRepairResult,
        validator: validateMermaidRepairResult,
        max_retries: 1,
      });
      currentPlan = { ...currentPlan, code: repaired.code };
      const styled = await validateMermaidRender(currentPlan.code, generationOptions);
      return { ok: true, plan: { ...currentPlan, code:styled }, attempts: attempt };
    } catch (error) {
      lastError = error;
    }
  }

  return { ok: false, plan: currentPlan, attempts: MERMAID_REPAIR_ATTEMPTS, error: compactError(lastError?.message || lastError || '渲染失败') };
}

function pickDistributedImageTargets(plannedItems, limit) {
  if (limit <= 0 || !plannedItems.length) {
    return new Set();
  }

  if (plannedItems.length <= limit) {
    return new Set(plannedItems.map(({ item }) => item.id));
  }

  const selected = new Map();
  for (let slot = 0; slot < limit; slot += 1) {
    const start = Math.floor((slot * plannedItems.length) / limit);
    const end = Math.floor(((slot + 1) * plannedItems.length) / limit);
    const group = plannedItems.slice(start, Math.max(start + 1, end));
    const best = group.reduce((current, candidate) => (
      candidate.plan.image.priority > current.plan.image.priority ? candidate : current
    ), group[0]);
    selected.set(best.item.id, best);
  }

  if (selected.size < limit) {
    const remaining = plannedItems
      .filter(({ item }) => !selected.has(item.id))
      .sort((a, b) => b.plan.image.priority - a.plan.image.priority);
    for (const candidate of remaining) {
      if (selected.size >= limit) break;
      selected.set(candidate.item.id, candidate);
    }
  }

  return new Set(selected.keys());
}

function pickDistributedTechnicalDiagramTargets(plannedItems, limit) {
  return pickDistributedImageTargets(
    plannedItems.map((candidate) => ({
      ...candidate,
      plan: {
        image: {
          priority: candidate.plan?.diagram?.priority || 0,
        },
      },
    })),
    limit,
  );
}

function pickDistributedMermaidTargets(plannedItems, limit) {
  return pickDistributedImageTargets(
    plannedItems.map((candidate) => ({
      ...candidate,
      plan: {
        image: {
          priority: candidate.plan?.mermaid?.priority || 0,
        },
      },
    })),
    limit,
  );
}

function pickDistributedTableTargets(plannedItems, limit) {
  if (limit <= 0 || !plannedItems.length) {
    return new Set();
  }

  if (plannedItems.length <= limit) {
    return new Set(plannedItems.map(({ item }) => item.id));
  }

  const selected = new Map();
  for (let slot = 0; slot < limit; slot += 1) {
    const start = Math.floor((slot * plannedItems.length) / limit);
    const end = Math.floor(((slot + 1) * plannedItems.length) / limit);
    const group = plannedItems.slice(start, Math.max(start + 1, end));
    const candidate = group[Math.floor(group.length / 2)] || group[0];
    selected.set(candidate.item.id, candidate);
  }

  return new Set(selected.keys());
}

function countRetainedTablePlans(plans, excludedItemIds) {
  let count = 0;
  for (const [itemId, value] of Object.entries(plans || {})) {
    if (excludedItemIds?.has(itemId)) {
      continue;
    }
    const storedPlan = normalizeStoredContentPlan(value);
    if (storedPlan?.plan?.table?.needed) {
      count += 1;
    }
  }
  return count;
}

function countRetainedIllustrationPlans(plans, excludedItemIds, illustrationType) {
  let count = 0;
  for (const [itemId, value] of Object.entries(plans || {})) {
    if (excludedItemIds?.has(itemId)) {
      continue;
    }
    const storedPlan = normalizeStoredContentPlan(value);
    if (storedPlan?.illustration_types?.includes(illustrationType) || storedPlan?.illustration_type === illustrationType) {
      count += 1;
    }
  }
  return count;
}

function createImageStat() {
  return { planned: 0, attempted: 0, success: 0, failed: 0, skipped: 0 };
}

function sumImageStats(...stats) {
  return {
    planned: stats.reduce((sum, item) => sum + item.planned, 0),
    attempted: stats.reduce((sum, item) => sum + item.attempted, 0),
    success: stats.reduce((sum, item) => sum + item.success, 0),
    failed: stats.reduce((sum, item) => sum + item.failed, 0),
    skipped: stats.reduce((sum, item) => sum + item.skipped, 0),
  };
}

function normalizeStringArray(value) {
  return Array.isArray(value) ? [...new Set(value.map((item) => String(item || '').trim()).filter(Boolean))] : [];
}

function normalizeContentGenerationRuntime(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    writingVersion: source.writingVersion,
    failureRetry: source.failureRetry,
    phase: String(source.phase || ''),
    touched_item_ids: normalizeStringArray(source.touched_item_ids || source.touchedItemIds),
    rewrite_item_ids: normalizeStringArray(source.rewrite_item_ids),
    outline_expansion_completed: Math.max(0, Math.round(Number(source.outline_expansion_completed ?? source.outlineExpansionCompleted) || 0)),
    expansion_cycle_item_ids: normalizeStringArray(source.expansion_cycle_item_ids || source.expansionCycleItemIds),
    expansion_attempted_item_ids: normalizeStringArray(source.expansion_attempted_item_ids || source.expansionAttemptedItemIds),
    ...(source.expansion_text_complete === true && {
      expansion_text_complete: true,
      expansion_failed_item_ids: normalizeStringArray(source.expansion_failed_item_ids),
    }),
    expansion_cycle_start_words: Math.max(0, Math.round(Number(source.expansion_cycle_start_words ?? source.expansionCycleStartWords) || 0)),
    target_item_id: String(source.target_item_id || source.targetItemId || '').trim(),
    regenerate_requirement: String(source.regenerate_requirement || source.regenerateRequirement || '').trim(),
    expand_only: Boolean(source.expand_only || source.expandOnly),
    expand_target_item_ids: normalizeStringArray(source.expand_target_item_ids || source.expandTargetItemIds),
    generation_options: source.generation_options && typeof source.generation_options === 'object' && !Array.isArray(source.generation_options)
      ? source.generation_options : undefined,
    updated_at: source.updated_at || source.updatedAt || now(),
  };
}

function orderExpansionCandidates(candidates) {
  if (!candidates.length) return [];

  const middle = Math.floor(candidates.length / 2);
  const ordered = [candidates[middle]];
  const maxOffset = Math.max(middle, candidates.length - 1 - middle);
  for (let offset = 1; offset <= maxOffset; offset += 1) {
    if (middle - offset >= 0) {
      ordered.push(candidates[middle - offset]);
    }
    if (middle + offset < candidates.length) {
      ordered.push(candidates[middle + offset]);
    }
  }
  return ordered;
}

async function runWorkerPool({ limit, getNextItem, worker, shouldStop, onItemStart, onItemComplete }) {
  const workerCount = Math.max(1, Math.floor(Number(limit) || 1));
  let activeCount = 0;

  async function runWorker() {
    while (true) {
      if (shouldStop?.()) {
        return;
      }
      const item = getNextItem();
      if (!item) {
        return;
      }

      activeCount += 1;
      onItemStart?.(item, activeCount);
      try {
        const result = await worker(item);
        activeCount -= 1;
        await onItemComplete?.(item, result, activeCount);
      } catch (error) {
        activeCount -= 1;
        throw error;
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, runWorker));
}

async function runItemsWithWorkerPool(items, limit, worker, shouldStop) {
  const workerCount = Math.min(Math.max(1, Math.floor(Number(limit) || 1)), Math.max(1, items.length));
  let nextIndex = 0;

  await runWorkerPool({
    limit: workerCount,
    shouldStop,
    getNextItem() {
      if (nextIndex >= items.length) {
        return null;
      }
      const item = items[nextIndex];
      nextIndex += 1;
      return item;
    },
    worker,
  });
}

function figureFailure(section) {
  const kind = contentFailureKind(section);
  return !!kind && kind !== 'text';
}

function canIllustrate(section) {
  if (section?.status === 'success') return true;
  const kind = contentFailureKind(section);
  return !!kind && kind !== 'text' && kind !== 'validation';
}

function needsWriting(section, content) {
  return !String(content || '').trim() || (section?.status === 'error' && !figureFailure(section));
}

// 沿用自动补字和精简识别的定稿标记。仍须审计和提示冲突，不能在后处理阶段自动改稿。
function preserveDraft(content) {
  return /定稿勿动|请勿修改|不要修改/.test(content);
}

function createInitialSections(leaves, existingSections) {
  const next = { ...(existingSections || {}) };
  const leafIds = new Set(leaves.map(({ item }) => item.id));

  for (const key of Object.keys(next)) {
    if (!leafIds.has(key)) {
      delete next[key];
    }
  }

  for (const { item } of leaves) {
    const existing = next[item.id];
    const interrupted = existing?.status === 'running';
    const content = item.content ?? existing?.content ?? '';
    // 正文以目录内容为准；旧任务可能留下「已有正文、状态仍为 idle」的记录。
    const existingStatus = interrupted ? 'error' : existing?.status === 'idle' && content.trim() ? 'success' : existing?.status;
    next[item.id] = {
      id: item.id,
      title: item.title || '未命名章节',
      status: existingStatus || (content.trim() ? 'success' : 'idle'),
      content,
      knowledgeRefs: existing?.knowledgeRefs,
      error: interrupted ? INTERRUPTED_SECTION_ERROR : existing?.error,
      updated_at: existing?.updated_at,
    };
  }

  return next;
}

function summarizeSections(chapters, sections) {
  const result = { total: chapters.length, succeeded: 0, failed: 0, pending: 0 };
  for (const { item } of chapters) {
    const status = sections[item.id]?.status;
    if (status === 'success') result.succeeded++;
    else if (status === 'error') result.failed++;
    else result.pending++;
  }
  return result;
}

function now() {
  return new Date().toISOString();
}

function withSection(sections, item, partial) {
  return {
    ...(sections || {}),
    [item.id]: {
      id: item.id,
      title: item.title || '未命名章节',
      status: 'idle',
      content: '',
      ...(sections || {})[item.id],
      ...partial,
      updated_at: now(),
    },
  };
}

async function runContentGenerationTask({ app, aiService, technicalDiagramService, workspaceStore, knowledgeBaseService, configStore, templateStore, updateTask, payload, taskControl, previousState, failureRetry }) {
  const retryFigures = failureRetry?.mode === 'figure';
  const retryText = failureRetry?.mode === 'text';
  const retryItems = new Map(failureRetry?.items.map(row => [row.id, row]));
  const retryDone = new Set(failureRetry?.completed);
  const retryPending = ({ item }) => retryItems.has(item.id) && !retryDone.has(item.id);
  const resume = Boolean(payload.resume);
  const storedPlan = previousState || workspaceStore.loadTechnicalPlan() || {};
  if (storedPlan.workflowKind === 'existing-plan-expansion') return require('./planExpansionTask.cjs').runPlanExpansionTask({ app,technicalDiagramService,configStore,aiService, workspaceStore, knowledgeBaseService, updateTask, payload, taskControl, previousState: storedPlan });
  const sources = reviewSources(storedPlan);
  const { scope, globalFacts, bidderFacts, globalFactsText, bidAnalysisFactsText } = sources;
  let outlineData = storedPlan.outlineData;

  if (!outlineData?.outline?.length) {
    throw new Error('请先生成目录，再生成正文');
  }

  if (scope !== 'technical') assertCurrentMaterials(storedPlan.contentGenerationOptions);
  if (!globalFactsText || storedPlan.globalFactsTask?.status !== 'success') {
    throw new Error('请先完成全局事实设定，再生成正文');
  }
  if (scope !== 'technical' && storedPlan.contentGenerationOptions?.bidderCompanyId && !bidderFacts) {
    throw new Error('当前全局事实缺少投标企业资料，请重新生成全局事实');
  }
  aiService = require('./planWritingAi.cjs').planWritingAi(aiService, configStore);
  aiService = scopedAi(aiService, scope, bidderFacts, { bidderFirst:true });
  const interrupted = () => !!(taskControl?.isPauseRequested?.() || taskControl?.isStopRequested?.() || taskControl?.signal?.aborted);
  const textBatch = createContentBatchGuard(aiService, interrupted);
  const retryOnResume = new Set();
  // 商务和完整标的企业快照已经随公共消息发送，不在小节选取的事实中重复附上。
  const chapterFacts = bidderFacts ? globalFacts.filter(group => group !== bidderFacts) : globalFacts;
  const globalFactTitlesText = formatGlobalFactTitlesForPrompt(globalFacts);
  const allowedFactTitles = new Set(globalFacts.map((group) => singleLine(group?.title)).filter(Boolean));
  const originalPlanMarkdown = retryFigures ? '' : readGenerationOriginalPlan(storedPlan, workspaceStore);

  const projectOverview = outlineData.project_overview || storedPlan.projectOverview || '';
  if (resume && storedPlan.contentGenerationTask?.status !== 'paused') {
    throw new Error('没有可继续的已暂停正文生成任务');
  }
  let contentRuntime = normalizeContentGenerationRuntime(resume ? storedPlan.contentGenerationRuntime : {});
  const writingVersion = storedPlan.tenderFile?.writing?.id;
  if (resume && contentRuntime.writingVersion !== writingVersion) throw Error('写作依据已变化，请重新选择章节。');
  contentRuntime.writingVersion = writingVersion;
  const regenerate = !resume && Boolean(payload.regenerate);
  const expandOnly = resume ? contentRuntime.expand_only : Boolean(payload.expandOnly || payload.expand_only);
  const targetItemId = resume ? contentRuntime.target_item_id : String(payload.targetItemId || '').trim();
  const expandTargetItemIds = new Set(resume
    ? contentRuntime.expand_target_item_ids
    : normalizeStringArray(payload.targetItemIds || payload.target_item_ids));
  if (expandOnly && !expandTargetItemIds.size) {
    throw new Error('继续扩写缺少已选择的小节范围，请重新选择小节后启动任务');
  }
  const fullRegenerate = regenerate && !targetItemId;
  // 旧稿一直是正式内容。只有取得完整的新正文后才切换对应小节。
  const pendingRewrites = new Set(contentRuntime.rewrite_item_ids);

  let allChapters = collectChapterContexts(outlineData.outline);
  const withIndicators = retryFigures ? null : chapterWithIndicators(storedPlan, workspaceStore, allChapters);
  const evidence = retryFigures ? null : require('./tenderWritingBasis.cjs').chapterEvidence(workspaceStore.readWritingBasis?.());
  const paths = new Map(allChapters.map(({item,parentChapters}) => [item.id,parentChapters.map(p=>p.title).join(' / ')]));
  const blind = require('./bidBlind.cjs');
  const blindPolicies = blind.chapterPolicies(storedPlan,blind.savedPolicy(workspaceStore,storedPlan));
  const writingChapter = item => {
    const limits = require('../../src/shared/prompts/bidBlind.cjs').blindInstructions(blindPolicies.get(item.id));
    const chapter = withIndicators(limits ? {...item, description:[limits,item.description].filter(Boolean).join('\n')} : item);
    if (!writingVersion || scope === 'business' || ['business','pricing'].includes(item.section_purpose)) return chapter;
    return { ...chapter, description: [chapter.description,evidence(item,paths.get(item.id))].filter(Boolean).join('\n') };
  };
  if (!allChapters.length) {
    throw new Error('当前目录没有可生成正文的小节');
  }
  const regenerateRequirement = resume ? contentRuntime.regenerate_requirement : String(payload.requirement || '').trim();
  const { chapterModelIds: ignoredModels, ...generationOptions } = resume && (failureRetry || expandOnly || targetItemId)
    ? contentRuntime.generation_options || storedPlan.contentGenerationOptions || {}
    : payload.generationOptions || payload.generation_options || storedPlan.contentGenerationOptions || { useSvgImages: true, imageQuantity: 30 };
  const materials = require('./originalPlanMaterials.cjs');
  const sourceIndex = originalPlanMarkdown ? materials.materialIndex(storedPlan, workspaceStore, originalPlanMarkdown, generationOptions) : null;
  const originalMaterials = sourceIndex && materials.distribute(sourceIndex);
  if (allChapters.some(({item})=>isBookProtected(item) &&
      (item.id === targetItemId || expandTargetItemIds.has(item.id) || retryItems.has(item.id)))) {
    throw Error('请按整册目录约定手工处理该章节。');
  }
  const writable = ({ item }) => !isBookProtected(item) && !skipsOverview(item, generationOptions.overviewOverrides);
  let leaves = allChapters.filter(writable);
  // 全文任务可能在运行中扩充目录。仅局部任务固定目标，暂停恢复也沿用原选择。
  const selectedIds = failureRetry ? new Set(retryItems.keys()) : expandOnly ? expandTargetItemIds
    : targetItemId ? new Set([targetItemId]) : null;
  const selectedChapters = selectedIds && leaves.filter(({ item }) => selectedIds.has(item.id));
  if (selectedIds && (!selectedChapters.length || selectedChapters.length !== selectedIds.size)) {
    throw new Error(targetItemId ? '未找到要重新生成的正文小节' : '部分所选小节不存在或已设为不写，请重新选择。');
  }
  const factPolicy = storedPlan.contentGenerationOptions?.missingFactPolicy || 'infer';
  const generatedFactPolicy = storedPlan.globalFactsTask?.stats?.globalFactsPolicy;
  if (generatedFactPolicy && generatedFactPolicy !== factPolicy) {
    throw new Error('事实缺失处理方式已变更，请重新解析全局事实后再生成正文');
  }
  if (factPolicy === 'placeholder') {
    const pending = (storedPlan.globalFacts || []).filter((group) => String(group.content || '').includes('【待填写】'));
    if (pending.length) {
      const names = pending.slice(0, 3).map(group => String(group.title || '未命名事实').slice(0, 32)).join('、');
      throw new Error(`请先补齐 ${pending.length} 个全局事实大项中的【待填写】（${names}${pending.length > 3 ? '等' : ''}），再生成正文`);
    }
  }
  const requestedImageStyle = IMAGE_STYLES.has(generationOptions.aiImageStyle) ? generationOptions.aiImageStyle : '';
  const contentConcurrency = normalizeContentConcurrency(
    generationOptions.contentConcurrency ?? generationOptions.content_concurrency ?? payload.concurrency,
  );
  const developerModeEnabled = isDeveloperModeEnabled(aiService);
  const tableRequirement = normalizeTableRequirement(generationOptions.tableRequirement ?? generationOptions.table_requirement);
  // 逐节配置优先，单节重写的要求只作用于该节。主动继续扩写仍保留用户选择的范围。
  const overviewPolicies = new Map();
  function overviewFor(item) {
    if (expandOnly) return;
    if (!overviewPolicies.has(item.id)) {
      overviewPolicies.set(item.id,generationOverview(item,generationOptions,item.id===targetItemId ? regenerateRequirement : ''));
    }
    return overviewPolicies.get(item.id);
  }
  const ordinary = ({item}) => !overviewFor(item);
  let ordinaryCount = leaves.filter(ordinary).length;
  let maxTables = maxTablesForRequirement(tableRequirement, ordinaryCount);
  const minimumWords = targetItemId ? 0 : normalizeWordCount(generationOptions.minimumWords ?? generationOptions.minimum_words);
  const maximumWords = targetItemId ? 0 : normalizeWordCount(generationOptions.maximumWords ?? generationOptions.maximum_words);
  const { lower, upper } = wordTolerance(minimumWords, maximumWords);
  const wordCountRepair = generationOptions.wordCountRepair === true;
  const layoutCheck = !failureRetry && generationOptions.layoutCheck === true;
  const configuredSectionWords = normalizeWordCount(generationOptions.sectionWords ?? generationOptions.section_words);
  if (maximumWords > 0 && minimumWords > maximumWords) {
    throw new Error('全文参考上限不能低于最低字数，请先调整生成设置');
  }
  if (!retryFigures && !resume && !expandOnly && !targetItemId && storedPlan.generationSettingsSnapshot) {
    assertGenerationSettingsMatch(storedPlan.generationSettingsSnapshot, generationOptions);
  }
  let sectionTargets = new Map();
  // 单节重写和失败项重试不独占全文剩余篇幅。概述仍按逐节规则处理。
  const retryWordTarget = retryText ? resolveSectionWordTarget(configuredSectionWords,
    maximumWords ? Math.max(1, maximumWords - leaves.reduce((sum, { item }) => sum + (overviewFor(item)?.words || 0), 0)) : 0,
    ordinaryCount) : minimumWords || maximumWords ? 0 : configuredSectionWords;
  const referenceKnowledgeDocumentIds = normalizeReferenceDocumentIds(storedPlan);
  const imageAvailability = aiService.getImageModelAvailability
    ? aiService.getImageModelAvailability()
    : { available: false, message: '生图模型不可用' };
  const vector = vectorDefaults(generationOptions);
  const priority = generationOptions.useVisioImages && generationOptions.imageQuantity !== 0
    ? generationOptions.visio?.priority : undefined;
  const onlyVisio = priority === 'only';
  const visioEnabled = generationOptions.useVisioImages === true && generationOptions.imageQuantity !== 0;
  const svgEnabled = !onlyVisio && !failureRetry && generationOptions.useSvgImages === true;
  const singleDirection = targetItemId ? require('../../src/shared/utils/expansionDirections.mjs').directionDetails(regenerateRequirement) : null;
  const singleFigure = targetItemId && !failureRetry ? generationOptions.singleFigure : undefined;
  if (singleFigure) {
    const { format, kind } = singleFigure;
    if (format==='visio' ? kind!=='auto' && !require('../../src/shared/utils/visioCatalog.mjs').visioType(kind)
      : format==='svg' ? typeof kind!=='string' || (!['auto','info','diagram'].includes(kind) && !Object.hasOwn(require('./bidFigureLayouts.cjs').layouts,kind))
      : format!=='none') throw Error('本节配图格式或图型无效，请重新选择。');
  }
  const noFigures = !!singleFigure || !!failureRetry || generationOptions.imageQuantity === 0 || singleDirection?.noFigure === true ||
    !leaves.some(context => (!targetItemId || context.item.id === targetItemId) && ordinary(context));
  const requestedAiImages = !onlyVisio && (generationOptions.useAiImages ?? generationOptions.use_ai_images);
  if (!noFigures && requestedAiImages === true && !imageAvailability.available) {
    throw new Error(`已启用 AI 配图，但${imageAvailability.message || '生图模型不可用'}。请先检查生图模型设置。`);
  }
  const aiImagesEnabled = !noFigures && requestedAiImages === true && imageAvailability.available;
  const mermaidImagesEnabled = !onlyVisio && !noFigures && Boolean(generationOptions.useMermaidImages ?? generationOptions.use_mermaid_images ?? false);
  const htmlImagesEnabled = !onlyVisio && !noFigures && Boolean(generationOptions.useHtmlImages);
  const illustrateEverySection = !noFigures && generationOptions.illustrateEverySection === true;
  const maxHtmlImages = Math.max(0, Math.min(30, Math.round(Number(generationOptions.maxHtmlImages ?? 10) || 0)));
  const technicalDiagramEnabled = !onlyVisio && !noFigures && Boolean(
    technicalDiagramService?.generateDiagram
    && aiService.isSkillEnabled?.('technical-diagram')
    && (generationOptions.useTechnicalDiagrams ?? generationOptions.use_technical_diagrams ?? false),
  );
  if (!noFigures && !svgEnabled && !visioEnabled && !htmlImagesEnabled && illustrateEverySection && !mermaidImagesEnabled && !technicalDiagramEnabled && !aiImagesEnabled) {
    throw new Error('每小节至少配一张图需要至少启用一种配图策略。');
  }
  const enableConsistencyAudit = !failureRetry && Boolean(generationOptions.enableConsistencyAudit ?? generationOptions.enable_consistency_audit ?? true);
  const requestedMaxImages = Number(generationOptions.maxAiImages ?? generationOptions.max_ai_images);
  const configuredMaxAiImages = aiImagesEnabled
    ? Math.max(0, Math.min(Number.isFinite(requestedMaxImages) ? Math.round(requestedMaxImages) : 6, targetItemId ? 1 : leaves.length))
    : 0;
  const configuredMaxTechnicalDiagrams = technicalDiagramEnabled
    ? Math.max(0, Math.min(DEFAULT_MAX_TECHNICAL_DIAGRAMS, targetItemId ? 1 : leaves.length))
    : 0;
  const configuredMaxMermaidImages = mermaidImagesEnabled
    ? Math.max(0, Math.min(DEFAULT_MAX_MERMAID_IMAGES, targetItemId ? 1 : leaves.length))
    : 0;
  const imageStats = { visio: createImageStat(), svg:createImageStat(), ai: createImageStat(), mermaid: createImageStat(), diagram: createImageStat(), html: createImageStat() };
  const expansionCompletedItemIds = new Set();
  const expansionFailedItemIds = new Set();
  const contentStats = {
    phase: retryFigures ? 'illustrating' : 'planning',
    scope: failureRetry ? 'retry' : expandOnly ? 'expand' : targetItemId ? 'single' : 'full',
    ...(failureRetry && { retry_mode:failureRetry.mode, retry_total:retryItems.size }),
    planning_total: 0,
    planning_completed: 0,
    generation_total: 0,
    generation_completed: 0,
    outline_expansion_total: MAX_OUTLINE_EXPANSION_ROUNDS,
    outline_expansion_completed: 0,
    outline_expansion_step_total: MAX_OUTLINE_EXPANSION_ROUNDS * OUTLINE_EXPANSION_STEPS_PER_ROUND,
    outline_expansion_step_completed: 0,
    outline_expansion_round: 0,
    outline_expansion_round_total: MAX_OUTLINE_EXPANSION_ROUNDS,
    outline_expansion_step_label: '',
    minimum_words: minimumWords,
    current_words: 0,
    audit_group_total: 0,
    audit_group_completed: 0,
    audit_conflict_total: 0,
    audit_fix_total: 0,
    audit_fix_completed: 0,
    audit_fix_failed: 0,
    illustration_total: 0,
    illustration_completed: 0,
    expansion_total: 0,
    expansion_completed: 0,
    expansion_failed: 0,
  };
  contentRuntime = normalizeContentGenerationRuntime({
    ...contentRuntime,
    target_item_id: targetItemId,
    regenerate_requirement: regenerateRequirement,
    expand_only: expandOnly,
    expand_target_item_ids: [...expandTargetItemIds],
    failureRetry,
    generation_options: failureRetry || expandOnly || targetItemId
      ? generationOptions : undefined,
  });
  const contentPlans = new Map();
  let storedContentPlans = failureRetry ? { ...storedPlan.contentGenerationPlans } : pruneContentGenerationPlans(fullRegenerate ? {} : storedPlan.contentGenerationPlans, leaves);
  let knowledgeItems = [];
  let allowedKnowledgeItemIds = new Set();
  let knowledgeContentMap = new Map();
  let selectedAiImageIds = new Set();
  let selectedTechnicalDiagramIds = new Set();
  let aiImageTargets = [];
  let mermaidImageTargets = [];
  let technicalDiagramTargets = [];
  const restoredContentCount = failureRetry || fullRegenerate || resume ? 0 : leaves.filter(({ item }) => {
    const section = storedPlan.contentGenerationSections?.[item.id];
    return section?.status === 'idle' && String(section.content || item.content || '').trim();
  }).length;
  let sections = failureRetry ? { ...storedPlan.contentGenerationSections } : createInitialSections(allChapters, storedPlan.contentGenerationSections);
  if (failureRetry) {
    for (const { item } of leaves) {
      const section = sections[item.id];
      if (section && item.content != null && section.content !== item.content) {
        sections[item.id] = { ...section, content:item.content };
      }
    }
  }
  // 保存设置、单节重写及重试均不改动其他章节。保留标题及下级，只清空本节。
  if (!resume && !targetItemId && !expandOnly && !failureRetry) {
    for (const context of allChapters) {
      if (writable(context) || isBookProtected(context.item)) continue;
      const { item } = context;
      item.content = '';
      sections[item.id] = { id:item.id, title:item.title, content:'', status:'idle' };
    }
  }
  const invalidExistingImages = [];
  if (!failureRetry && !fullRegenerate && !resume && !expandOnly) {
    for (const { item } of leaves) {
      if (targetItemId && item.id !== targetItemId) continue;
      const section = sections[item.id];
      const content = section?.content || item.content || '';
      const recheck = figureFailure(section) && /^(配图校验失败|图片无法导出)/.test(section.error);
      if ((!recheck && section?.status !== 'success') || !containsImageForWord(content)) continue;
      const imageWarnings = await checkSectionImagesForWord(item, content);
      if (!imageWarnings.length) {
        if (recheck) sections[item.id] = { ...section, status:'success', error:undefined };
        continue;
      }
      sections[item.id] = { ...section, status: 'error', error: imageWarnings[0] };
      invalidExistingImages.push(`${item.id} ${item.title || '未命名章节'}：${imageWarnings[0]}`);
    }
  }
  const touchedItemIds = new Set(contentRuntime.touched_item_ids);
  let tasksToRun = failureRetry ? (retryText ? leaves.filter(retryPending) : []) : leaves.filter(({ item }) => {
    const section = sections[item.id];
    const content = section?.content || item.content || '';
    return regenerate || pendingRewrites.has(item.id) || needsWriting(section, content);
  });
  if (expandOnly) {
    tasksToRun = [];
  }
  if (targetItemId) {
    const targetSection = sections[targetItemId];
    tasksToRun = resume && targetSection?.status === 'success' && touchedItemIds.has(targetItemId)
      ? []
      : selectedChapters;
  }

  // 尚未开始的重试保留原错误，暂停、停止和编排失败都不会丢失重试入口。
  for (const { item } of tasksToRun) {
    if (retryText) continue;
    const existing = sections[item.id] || {};
    const content = existing.content || item.content || '';
    if (content.trim()) pendingRewrites.add(item.id);
    sections[item.id] = {
      id: item.id,
      title: item.title || '未命名章节',
      status: 'idle',
      content,
      knowledgeRefs: existing.knowledgeRefs,
      error: undefined,
      updated_at: now(),
    };
  }

  let runLimits = { maxTablesForRun: maxTables, maxAiImagesForRun: configuredMaxAiImages, maxTechnicalDiagramsForRun: configuredMaxTechnicalDiagrams, maxMermaidImagesForRun: configuredMaxMermaidImages, retainedTableCount: 0, retainedAiImageCount: 0, retainedTechnicalDiagramCount: 0 };

  function refreshRunLimits(targets = tasksToRun) {
    const taskItemIds = new Set(targets.map(({ item }) => item.id));
    maxTables = maxTablesForRequirement(tableRequirement, ordinaryCount);
    const retainedTableCount = maxTables === null ? 0 : countRetainedTablePlans(storedContentPlans, taskItemIds);
    const retainedAiImageCount = countRetainedIllustrationPlans(storedContentPlans, taskItemIds, 'ai');
    const retainedTechnicalDiagramCount = countRetainedIllustrationPlans(storedContentPlans, taskItemIds, 'diagram');
    runLimits = {
      maxTablesForRun: maxTables === null ? null : Math.max(0, maxTables - retainedTableCount),
      maxAiImagesForRun: Math.max(0, configuredMaxAiImages - retainedAiImageCount),
      maxTechnicalDiagramsForRun: Math.max(0, configuredMaxTechnicalDiagrams - retainedTechnicalDiagramCount),
      maxMermaidImagesForRun: configuredMaxMermaidImages,
      retainedTableCount,
      retainedAiImageCount,
      retainedTechnicalDiagramCount,
    };
    return runLimits;
  }

  refreshRunLimits(tasksToRun);
  // 计时只跟踪本轮的工作量，原有章节和失败章节的展示、重试规则保持不变。
  let generationTargets = tasksToRun;
  let shorteningStartWords = 0;
  let expansionStartWords = 0;
  let expansionAttempts = 0;
  let validationTotal = 0;
  let validationCompleted = 0;
  let layoutTotal = 1;
  let layoutCompleted = 0;
  let logs = [resume
    ? `继续已暂停的正文生成任务，共 ${leaves.length} 个小节。`
    : expandOnly
      ? `准备继续扩写已有正文，共 ${leaves.length} 个小节。`
      : `准备生成正文，共 ${leaves.length} 个小节。`];
  if (targetItemId) {
    logs = [`准备重新生成正文小节：${targetItemId}。`];
  }
  if (invalidExistingImages.length) {
    logs = [...logs, `发现 ${invalidExistingImages.length} 个已有小节的图片无法写入 Word，已保留原正文，请在配图管理中修复或移除缺失图片。`, ...invalidExistingImages];
  }
  if (restoredContentCount) {
    logs = [...logs, `已核对并恢复 ${restoredContentCount} 个已有正文小节的完成状态，保留原有内容。`];
  }
  logs = [...logs, `正文生成并发速度：${contentConcurrency}。`];
  logs = [...logs, tableRequirement === 'heavy'
    ? '表格需求：大量，保持现有表格编排逻辑。'
    : tableRequirement === 'none'
      ? '表格需求：不要，本次正文编排不会安排表格。'
      : `表格需求：${TABLE_REQUIREMENT_LABELS[tableRequirement]}，全文最多 ${maxTables} 个表格，本轮最多新增 ${runLimits.maxTablesForRun} 个。`];
  logs = [...logs, aiImagesEnabled
    ? `AI 生图已启用，将在整体编排后择优生成，全文最多 ${configuredMaxAiImages} 张，本轮最多新增 ${runLimits.maxAiImagesForRun} 张。`
    : 'AI 生图未启用或不可用，本次不会调用生图接口。'];
  if (expandOnly) {
    logs = [...logs, minimumWords > 0
      ? `主动扩写模式：将按段落评估并加厚正文，目标总字数 ${minimumWords} 字。`
      : '主动扩写模式：将按段落评估并加厚已生成正文。'];
    if (expandTargetItemIds.size) {
      logs = [...logs, `主动扩写范围：已选择 ${expandTargetItemIds.size} 个小节。`];
    }
  } else if (minimumWords > 0) {
    logs = [...logs, wordCountRepair
      ? `最低字数目标：${minimumWords} 字；正文完成后将检查并修复字数差额。`
      : `最低字数目标：${minimumWords} 字；未启用字数修复，正文完成后只统计差额。`];
  }
  logs = [...logs, mermaidImagesEnabled
    ? 'Mermaid 图片已启用，适合简单图示的小节会优先使用 Mermaid 图。'
    : 'Mermaid 图片未启用。'];
  logs = [...logs, technicalDiagramEnabled
    ? `technical-diagram 技能已启用，适合结构化表达的小节会择优生成技术图谱，全文最多 ${configuredMaxTechnicalDiagrams} 张。`
    : 'technical-diagram 技能未启用。'];
  logs = [...logs, enableConsistencyAudit
    ? expandOnly
      ? '全文一致性审计已启用，继续扩写完成后将检查并修复事实冲突。'
      : '全文一致性审计已启用，正文扩写完成后将在配图前检查并修复事实冲突。'
    : '全文一致性审计未启用，本次正文生成将直接进入配图阶段。'];
  const originalWords = new Map();
  if (originalMaterials) {
    // 只统计实际送入本章的正文，排除行号、取材提示和未确认的冲突片段。
    for (const block of originalMaterials.rows) {
      if (!block.assigned.length) continue;
      const words = countContentWords(block.text);
      for (const id of block.assigned) originalWords.set(id, (originalWords.get(id) || 0) + words);
    }
    const pending = originalMaterials.rows.filter(row => !row.assigned.length);
    const shared = originalMaterials.rows.filter(row => row.assigned.length > 1);
    logs = [...logs, `原方案取材共 ${originalMaterials.rows.length} 段，其中 ${shared.length} 段跨章共用，${pending.length} 段待确认。未分配片段不参与写作，可在正文工具中核对。`];
    if (sourceIndex.outdated) logs.push('原方案或写作依据已变化，旧的手动关联已失效。');
  }

  if (failureRetry) {
    const action = retryFigures ? '重试失败配图' : '重试失败正文';
    logs = [`${resume ? '继续' : ''}${action}，共 ${retryItems.size} 节，已处理 ${retryDone.size} 节。仅处理所选小节，跳过全文审计、字数调整和版式补写。`,
      retryFigures ? '补图后请核对分页和版式。' : '重写后请复核篇幅、一致性、配图和版式。'];
  }

  // 模型流式状态与同一阶段的计数共用一次推送。无延后定时器，暂停后不会发出迟到的运行状态。
  let lastProgressAt = -Infinity;
  function reportTemporaryProgress(message) {
    const timestamp = Date.now();
    if (timestamp - lastProgressAt < 250 || isPauseRequested()) return;
    lastProgressAt = timestamp;
    updateTask({
      status: 'running', progress: progressFor(leaves, sections), stats: statsSnapshot(),
      logs: message ? [...logs, message] : logs,
    }, {}, { progressOnly: true });
  }

  function appendDeveloperLog(message) {
    if (!developerModeEnabled) {
      return;
    }
    logs = [...logs, message];
    reportTemporaryProgress();
  }

  const availableDocumentIds = retryFigures ? [] : referenceKnowledgeDocumentIds.filter(id=>!payload.skipReferenceIds?.includes(id));
  if (!retryFigures && availableDocumentIds.length < referenceKnowledgeDocumentIds.length) logs.push('已按确认跳过本次不可用的参考文档。');
  knowledgeItems = loadContentKnowledgeItems(knowledgeBaseService, availableDocumentIds, (message) => {
    logs = [...logs, message];
  });
  allowedKnowledgeItemIds = new Set(knowledgeItems.map((item) => item.id));
  knowledgeContentMap = loadContentKnowledgeContentMap(knowledgeBaseService, availableDocumentIds, (message) => {
    logs = [...logs, message];
  });

  function getLeafContentForWords(item) {
    if (pendingRewrites.has(item.id) && ['idle','running'].includes(sections[item.id]?.status)) return '';
    return sections[item.id]?.content || item.content || '';
  }

  // 进度、预算、排版反复统计同一份正文，每个小节只保留当前版本的计数。
  const wordCounts = new Map();
  function leafWords(item) {
    const content = getLeafContentForWords(item);
    const cached = wordCounts.get(item.id);
    if (cached?.content === content) return cached.words;
    const words = countContentWords(content);
    wordCounts.set(item.id, { content, words });
    return words;
  }

  function countTotalContentWords() {
    return leaves.reduce((sum, { item }) => sum + leafWords(item), 0);
  }

  function allocatePendingWords() {
    if (!minimumWords && !maximumWords) return;
    const pending = new Set(tasksToRun.map(({ item }) => item.id));
    const items = [];
    let reserved = 0;
    for (const { item } of leaves) {
      if (!pending.has(item.id)) reserved += leafWords(item);
      else if (overviewFor(item)) reserved += overviewFor(item).words;
      else items.push(item);
    }
    if (!items.length) return;
    sectionTargets = allocateSectionWords(items, { minimumWords, maximumWords, sectionWords: configuredSectionWords, reserved });
    const budget = [...sectionTargets.values()].reduce((sum, words) => sum + words, 0);
    logs = [...logs, budget
      ? `已写正文和待写概述预留 ${reserved} 字，另外 ${items.length} 节按关联条款分配约 ${budget} 字。`
      : `已有正文和概述已占 ${reserved} 字，剩余目标不足以分配到各节。保留已有内容，其余章节优先完整响应。`];
  }

  function countExpansionTargetWords() {
    return leaves
      .filter(({ item }) => !expandTargetItemIds.size || expandTargetItemIds.has(item.id))
      .reduce((sum, { item }) => sum + leafWords(item), 0);
  }

  function leafWordStats() {
    return leaves.map((context) => ({
      ...context,
      content: getLeafContentForWords(context.item),
      words: leafWords(context.item),
    }));
  }

  function meterWork() {
    const stats = contentStats;
    const work = [];
    const add = (stage, total, completed = 0, concurrency = contentConcurrency) => {
      work.push({ stage, total, completed, concurrency });
    };
    const phase = stats.phase;
    if (phase === 'done') return work;
    if (phase === 'layout-checking') {
      add(phase, layoutTotal, layoutCompleted, 1);
      return work;
    }
    if (phase === 'validating-images') {
      add(phase, validationTotal, validationCompleted, 1);
    } else {
      if (phase === 'planning') add(phase, stats.planning_total, stats.planning_completed);
      if (phase === 'outline-expanding') add(phase, stats.outline_expansion_step_total, stats.outline_expansion_step_completed, 1);
      if (!expandOnly && ['planning', 'outline-expanding', 'generating'].includes(phase)) {
        const completed = retryText ? generationTargets.filter(({item}) => retryDone.has(item.id)).length : generationTargets.filter(({ item }) => ['success', 'error'].includes(sections[item.id]?.status)).length;
        add('generating', generationTargets.length, completed);
      }
      if (phase === 'expanding' && stats.word_repair_mode === 'maximum') {
        // 精简次数是上限，按每次实际减少的字数动态缩短预测。
        const done = stats.word_repair_completed;
        const reduced = shorteningStartWords - stats.current_words;
        const excess = Math.max(0, stats.current_words - upper);
        const expected = done > 0 && reduced > 0 ? done + Math.ceil(excess * done / reduced) : stats.word_repair_total;
        add('shortening', Math.min(expected, stats.word_repair_total), done, 1);
      } else if (phase === 'expanding') {
        const target = expandOnly ? minimumWords : lower;
        const words = expandOnly ? countExpansionTargetWords() : stats.current_words;
        const gain = (words - expansionStartWords) / Math.max(1, expansionAttempts);
        const increment = gain > 0 ? gain : expandOnly ? EXPAND_ONLY_SECTION_INCREMENT : MIN_SECTION_EXPANSION_INCREMENT;
        const left = Math.ceil(Math.max(0, target - words) / increment);
        add(phase, target ? expansionAttempts + left : stats.expansion_total, expansionAttempts);
      }
      if (phase === 'auditing') {
        if (stats.audit_fix_total) add('fixing', stats.audit_fix_total, stats.audit_fix_completed);
        else add(phase, stats.audit_group_total, stats.audit_group_completed);
      } else if (enableConsistencyAudit && !stats.audit_group_total && phase !== 'illustrating' && !stats.word_repair_mode) {
        add('auditing', Math.max(1, Math.ceil(stats.current_words / AUDIT_WORD_LIMIT)));
      }

      // 编排时先按计划估计，进入配图后改用实际队列。各类配图串行切换，类内并发。
      const queues = [['html', HTML_IMAGE_CONCURRENCY], ['ai', AI_IMAGE_CONCURRENCY],
        ['diagram', TECHNICAL_DIAGRAM_CONCURRENCY], ['mermaid', MERMAID_IMAGE_CONCURRENCY], ['visio', SVG_IMAGE_CONCURRENCY], ['svg', SVG_IMAGE_CONCURRENCY]];
      let finished = stats.illustration_completed;
      let planned = 0;
      for (const [kind, concurrency] of queues) {
        const total = imageStats[kind].planned;
        if (!total) continue;
        const completed = Math.min(finished, total);
        if (completed < total) add(kind, total, completed, concurrency);
        finished -= completed;
        planned += total;
      }
      if (phase !== 'illustrating' && !noFigures && (svgEnabled || visioEnabled)) {
        const scope = expandOnly ? expandTargetItemIds.size : targetItemId ? 1 : ordinaryCount;
        const slots = figures.slots(scope, illustrateEverySection ? 100 : generationOptions.imageQuantity);
        if (slots > planned) add(visioEnabled ? 'visio' : 'svg', slots - planned, 0, SVG_IMAGE_CONCURRENCY);
      }
    }
    if (layoutCheck && !targetItemId) add('layout-checking', 1, 0, 1);
    return work;
  }

  function progressFor(chapters, results) {
    // 重试和扩写开始前就有失败状态或旧稿，不能据此把本次工作量算作已完成。
    if (failureRetry) return Math.round(100 * retryDone.size / retryItems.size);
    if (expandOnly) {
      if (contentRuntime.expansion_text_complete) return 100;
      return Math.round(100 * expansionCompletedItemIds.size / selectedIds.size);
    }
    const targets = selectedChapters || chapters;
    const done = targets.filter(({ item }) => ['success', 'error'].includes(results[item.id]?.status)).length;
    return targets.length ? Math.round(100 * done / targets.length) : 0;
  }

  function statsSnapshot() {
    contentStats.generation_total = generationTargets.length;
    contentStats.generation_completed = generationTargets.filter(({ item }) => ['success', 'error'].includes(sections[item.id]?.status)).length;
    if (failureRetry) {
      contentStats.retry_completed = retryDone.size;
      contentStats.generation_total = retryText ? retryItems.size : 0;
      contentStats.generation_completed = retryText ? retryDone.size : 0;
    }
    contentStats.current_words = countTotalContentWords();
    contentStats.minimum_words = minimumWords;
    taskControl?.setMeterWork?.(meterWork());
    return { images: { total: sumImageStats(imageStats.ai, imageStats.mermaid, imageStats.diagram, imageStats.html, imageStats.svg, imageStats.visio), visio: { ...imageStats.visio }, svg:{...imageStats.svg}, ai: { ...imageStats.ai }, mermaid: { ...imageStats.mermaid }, diagram: { ...imageStats.diagram }, html: { ...imageStats.html } }, content: { ...contentStats } };
  }

  function syncRuntime(partial = {}) {
    contentRuntime = normalizeContentGenerationRuntime({
      ...contentRuntime,
      ...partial,
      phase: partial.phase || contentStats.phase,
      failureRetry: failureRetry && { ...failureRetry, completed:[...retryDone] },
      touched_item_ids: Array.from(touchedItemIds),
      rewrite_item_ids: Array.from(pendingRewrites),
      updated_at: now(),
    });
    return contentRuntime;
  }

  function isPauseRequested() {
    return textBatch.paused || interrupted();
  }

  function isStopRequested() {
    return Boolean(taskControl?.isStopRequested?.());
  }

  function pauseIfRequested(message = '正文生成已暂停，可导出当前已完成内容，稍后继续。') {
    if (!isPauseRequested()) {
      return;
    }

    if (isStopRequested()) {
      const stopMessage = expandOnly
        ? '继续扩写已停止，已保留当前已完成内容。'
        : '正文生成已停止，已保留当前已完成内容。';
      logs = [...logs, stopMessage];
      const runtime = syncRuntime();
      const saved = workspaceStore.updateTechnicalPlan({
        outlineData,
        contentGenerationSections: sections,
        contentGenerationPlans: storedContentPlans,
        contentGenerationRuntime: undefined,
        contentGenerationTask: updateTask({ status: 'stopped', progress: progressFor(leaves, sections), logs, stats: statsSnapshot(), pause_requested: false, stop_requested: false }),
      });
      updateTask({ status: 'stopped', progress: progressFor(leaves, sections), logs, stats: statsSnapshot(), pause_requested: false, stop_requested: false }, saved);
      const stopError = new Error('CONTENT_GENERATION_STOPPED');
      stopError.code = 'CONTENT_GENERATION_STOPPED';
      throw stopError;
    }

    // 先等待池内任务落盘。成功和业务校验失败的条目不重复派发，未取得回复的条目保留重试资格。
    for (const id of retryOnResume) retryDone.delete(id);
    logs = [...logs, textBatch.paused ? textBatch.message : message];
    const runtime = syncRuntime();
    const saved = workspaceStore.updateTechnicalPlan({
      outlineData,
      contentGenerationSections: sections,
      contentGenerationPlans: storedContentPlans,
      contentGenerationRuntime: runtime,
      contentGenerationTask: updateTask({ status: 'paused', progress: progressFor(leaves, sections), logs, stats: statsSnapshot(), pause_requested: false }),
    });
    updateTask({ status: 'paused', progress: progressFor(leaves, sections), logs, stats: statsSnapshot(), pause_requested: false }, saved);
    const pauseError = new Error('CONTENT_GENERATION_PAUSED');
    pauseError.code = 'CONTENT_GENERATION_PAUSED';
    throw pauseError;
  }

  function rememberTouchedItem(itemId) {
    if (itemId) {
      touchedItemIds.add(itemId);
      syncRuntime();
    }
  }

  const initialRuntime = syncRuntime();
  let technicalPlan = workspaceStore.updateTechnicalPlan({
    outlineData,
    contentGenerationSections: sections,
    contentGenerationPlans: storedContentPlans,
    contentGenerationRuntime: initialRuntime,
    referenceKnowledgeDocumentIds,
    contentGenerationTask: updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }),
  });
  updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, technicalPlan, {
    contentRuntime: initialRuntime,
    technicalPlanPatch: {
      outlineData,
      contentGenerationSections: sections,
      contentGenerationPlans: storedContentPlans,
      contentGenerationRuntime: initialRuntime,
      referenceKnowledgeDocumentIds,
    },
  });

  if (!leaves.length) {
    contentStats.phase = 'done';
    const done = { status:'success', progress:100, logs:[...logs, '没有需要自动撰写的章节，已保留标题和人工填写内容。'], stats:statsSnapshot() };
    const saved = workspaceStore.updateTechnicalPlan({ contentGenerationTask:updateTask(done), contentGenerationRuntime:null });
    updateTask(done, saved);
    return;
  }
  if (!selectedIds && !tasksToRun.length) {
    logs = [...logs, '正文已全部生成，将继续执行已启用的字数、审计、配图和版式检查。'];
  }

  function saveSection(item, partial, contentForOutline, taskPartial = {}) {
    const prev = workspaceStore.loadTechnicalPlan() || {};
    const hasPartialContent = Object.prototype.hasOwnProperty.call(partial || {}, 'content');
    const hasOutlineContent = contentForOutline !== undefined;
    const nextPartial = { ...(partial || {}) };
    if (failureRetry && !retryItems.has(item.id)) throw Error('小节不在本次重试范围内。');
    if (failureRetry && ['success','error'].includes(nextPartial.status)) retryDone.add(item.id);
    const retainOriginal = retryFigures || nextPartial.status === 'running' || nextPartial.status === 'error';
    if (hasPartialContent && !retainOriginal) {
      nextPartial.content = normalizeLeafContentForSave(nextPartial.content, item);
    }
    sections = withSection(prev.contentGenerationSections || sections, item, nextPartial);
    const currentOutlineData = prev.outlineData || outlineData;
    const raw = contentForOutline ?? sections[item.id].content ?? '';
    const outlineContent = retainOriginal ? raw : normalizeLeafContentForSave(raw, item);
    if (hasOutlineContent || hasPartialContent) {
      sections = {
        ...sections,
        [item.id]: {
          ...sections[item.id],
          content: outlineContent,
        },
      };
    }
    const nextOutlineData = {
      ...currentOutlineData,
      outline: updateOutlineItemContent(currentOutlineData.outline || outlineData.outline, item.id, outlineContent),
    };
    outlineData = nextOutlineData;
    const runtime = syncRuntime();
    // 只在重写成功后解除该节的留空设置。取消、失败和暂停时仍沿用旧设置。
    const restored = {};
    if (item.id === targetItemId && nextPartial.status === 'success' && outlineContent.trim()
        && skipsOverview(item, prev.contentGenerationOptions?.overviewOverrides)) {
      const key = item.chapterKey || item.id;
      const overrides = { ...prev.contentGenerationOptions.overviewOverrides };
      const rule = generationOptions.overviewOverrides?.[key];
      if (rule) overrides[key] = rule;
      else delete overrides[key];
      restored.contentGenerationOptions = { ...prev.contentGenerationOptions, overviewOverrides:overrides };
    }
    const saved = workspaceStore.updateTechnicalPlan({
      ...restored,
      contentGenerationSections: sections,
      outlineData: nextOutlineData,
      contentGenerationRuntime: runtime,
    });
    // 目录结构不变时，界面通过 contentSection 合并本节内容，避免每写一节重复发送整本正文。
    updateTask({ status: 'running', progress: progressFor(leaves, sections), stats: statsSnapshot(), ...taskPartial }, saved, {
      contentSection: sections[item.id],
      contentRuntime: runtime,
    });
    return saved;
  }

  // 复用知识库与事实选择。历史编排同样遵守当前表格设置，概述仍以逐节选项为准。
  function scopedPlan(item, plan) {
    const overview = overviewFor(item);
    if (!overview) return tableRequirement === 'none' ? clearContentPlanTable(plan) : plan;
    return normalizeContentPlan({knowledge:plan.knowledge, facts:plan.facts,
      table:{needed:overview.table, purpose:overview.table ? '归纳关键内容' : ''}});
  }

  function disallowsGeneratedTables({ item, parentChapters }) {
    return tableRequirement === 'none' && !overviewFor(item) &&
      ![item, ...parentChapters].some(chapter => ['business', 'pricing'].includes(chapter.section_purpose)) &&
      usesOriginalPlanForChapter(scope, item, parentChapters);
  }

  async function enforceTablePolicy(context, source) {
    if (!disallowsGeneratedTables(context)) return source;
    const result = await describeGeneratedTables(source);
    if (result !== source) logs = [...logs, context.item.id + ' 已按禁表设置逐行保留表头和数据，转为文字。'];
    return result;
  }

  function illustrationTypeForSinglePlan(contentPlan) {
    return [
      contentPlan.image.needed ? 'ai' : null,
      contentPlan.diagram.needed ? 'diagram' : null,
      contentPlan.mermaid.needed ? 'mermaid' : null,
    ].filter(Boolean);
  }

  function getPrimaryIllustrationType() {
    if (mermaidImagesEnabled) return 'mermaid';
    if (technicalDiagramEnabled) return 'diagram';
    if (aiImagesEnabled) return 'ai';
    return 'none';
  }

  function ensurePrimaryIllustrationPlans(targets) {
    const primaryType = getPrimaryIllustrationType();
    if (primaryType === 'none') return;

    for (const context of targets) {
      const currentPlan = contentPlans.get(context.item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
      const planKey = primaryType === 'ai' ? 'image' : primaryType;
      if (currentPlan[planKey]?.needed) continue;

      const title = singleLine(context.item.title || '本章节', 48);
      const fallbackPlan = primaryType === 'diagram'
        ? {
          needed: true,
          type: 'architecture',
          style: 'document',
          title: `${title}技术图谱`,
          prompt: `请围绕“${title}”生成一张结构清晰的技术架构图，至少包含输入、核心处理和输出/验收三个层次，节点名称简短，箭头表达主要数据流或控制流。`,
          priority: 3,
          reason: '每个章节至少保留一种统一的基础配图形式。',
        }
        : primaryType === 'mermaid'
          ? {
            needed: true,
            title: `${title}流程图`,
            code: `flowchart LR\n  start["${title}"] --> process["实施要点"]\n  process --> result["验收成果"]`,
            priority: 3,
            reason: '每个章节至少保留一种统一的基础配图形式。',
          }
          : {
            needed: true,
            style: 'engineering_diagram',
            title: `${title}工程示意图`,
            prompt: `请生成与“${title}”相关的专业工程示意图，突出实施对象、关键组成和现场关系，避免添加无法从章节内容确认的具体参数。`,
            priority: 3,
            reason: '每个章节至少保留一种统一的基础配图形式。',
          };
      contentPlans.set(context.item.id, { ...currentPlan, [planKey]: fallbackPlan });
    }
  }

  function selectMandatoryAndOptionalTargets(plannedItems, primaryType, limit, picker) {
    if (primaryType === 'none' || primaryType === 'ai') return picker(plannedItems, limit);
    return new Set(plannedItems.map(({item})=>item.id));
  }

  function applyIllustrationTargets(targets, getIllustrationType) {
    selectedAiImageIds = new Set();
    selectedTechnicalDiagramIds = new Set();
    aiImageTargets = [];
    mermaidImageTargets = [];
    technicalDiagramTargets = [];

    for (const context of targets) {
      const illustrationTypes = enabledIllustrationTypes(normalizeIllustrationTypes(getIllustrationType(context)), { ai: aiImagesEnabled, mermaid: mermaidImagesEnabled, diagram: technicalDiagramEnabled });
      for (const illustrationType of illustrationTypes) {
        if (illustrationType === 'ai') {
          selectedAiImageIds.add(context.item.id);
          aiImageTargets.push(context);
        } else if (illustrationType === 'diagram') {
          if (!technicalDiagramEnabled) {
            imageStats.diagram.skipped += 1;
            continue;
          }
          selectedTechnicalDiagramIds.add(context.item.id);
          technicalDiagramTargets.push(context);
        } else if (illustrationType === 'mermaid') {
          mermaidImageTargets.push(context);
        }
      }
    }

    imageStats.ai.planned = aiImageTargets.length;
    imageStats.mermaid.planned = mermaidImageTargets.length;
    imageStats.diagram.planned = technicalDiagramTargets.length;
  }

  function retainOneIllustrationPerItem() {
    const candidates = new Map();
    for (const [kind, targets] of [
      ['ai', aiImageTargets],
      ['diagram', technicalDiagramTargets],
      ['mermaid', mermaidImageTargets],
    ]) {
      for (const context of targets) {
        const plan = contentPlans.get(context.item.id);
        const priority = Number(plan?.[kind === 'ai' ? 'image' : kind]?.priority) || 0;
        const current = candidates.get(context.item.id);
        if (!current || priority > current.priority || (priority === current.priority && kind === 'mermaid')) {
          candidates.set(context.item.id, { kind, priority });
        }
      }
    }
    aiImageTargets = aiImageTargets.filter(({ item }) => candidates.get(item.id)?.kind === 'ai');
    technicalDiagramTargets = technicalDiagramTargets.filter(({ item }) => candidates.get(item.id)?.kind === 'diagram');
    mermaidImageTargets = mermaidImageTargets.filter(({ item }) => candidates.get(item.id)?.kind === 'mermaid');
    selectedAiImageIds = new Set(aiImageTargets.map(({ item }) => item.id));
    selectedTechnicalDiagramIds = new Set(technicalDiagramTargets.map(({ item }) => item.id));
    imageStats.ai.planned = aiImageTargets.length;
    imageStats.diagram.planned = technicalDiagramTargets.length;
    imageStats.mermaid.planned = mermaidImageTargets.length;
  }

  function persistContentPlans(targets, getIllustrationType) {
    const nextPlans = { ...storedContentPlans };
    for (const context of targets) {
      const contentPlan = contentPlans.get(context.item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
      nextPlans[context.item.id] = createStoredContentPlan(contentPlan, getIllustrationType(context));
    }
    storedContentPlans = failureRetry ? nextPlans : pruneContentGenerationPlans(nextPlans, leaves);
    contentStats.planning_completed = targets.length;
    const saved = workspaceStore.updateTechnicalPlan({ contentGenerationPlans: storedContentPlans, contentGenerationRuntime: syncRuntime() });
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, saved);
    return saved;
  }

  function reportModelProgress(stage, item, message) {
    if (message) reportTemporaryProgress(`${stage} · ${item.id} · ${message}`);
  }

  async function planOne(context) {
    const { item, parentChapters, siblingChapters } = context;
    let contentPlan;
    let transient = false;
    const overview = overviewFor(item);

    try {
      contentPlan = await textBatch.collectJsonResponse({
        messages: buildChapterContentPlanMessages({
          chapter: writingChapter(item),
          parentChapters,
          siblingChapters,
          projectOverview,
          bidAnalysisFactsText,
          globalFactTitlesText,
          regenerateRequirement,
          tableRequirementLabel: TABLE_REQUIREMENT_LABELS[tableRequirement],
          imageStyles: AI_IMAGE_STYLES,
          tableRequirement: overview ? (overview.table ? 'heavy' : 'none') : tableRequirement,
          maxTables,
          tableTotalSections: ordinaryCount,
          imageGenerationAvailable: !overview && aiImagesEnabled && runLimits.maxAiImagesForRun > 0,
          mermaidGenerationAvailable: !overview && mermaidImagesEnabled,
          technicalDiagramAvailable: !overview && technicalDiagramEnabled && runLimits.maxTechnicalDiagramsForRun > 0,
          htmlGenerationAvailable: !overview && htmlImagesEnabled,
          illustrateEverySection: !overview && illustrateEverySection,
          maxAiImages: runLimits.maxAiImagesForRun,
          maxTechnicalDiagrams: runLimits.maxTechnicalDiagramsForRun,
          totalSections: tasksToRun.length || leaves.length,
          knowledgeItems,
        }),
        temperature: 0.2,
        logTitle: `正文编排-${item.id}-${item.title || '未命名章节'}`,
        progressLabel: '正文编排决策',
        progressCallback: message => reportModelProgress('正文编排', item, message),
        failureMessage: '模型返回的正文编排决策格式无效',
        normalizer: (value) => normalizeContentPlan(value, allowedKnowledgeItemIds, allowedFactTitles),
        validator: validateContentPlan,
      });
    } catch (error) {
      transient = unavailable(error) || interrupted();
      contentPlan = normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
      logs = [...logs, `编排失败：${item.id} ${item.title || '未命名章节'}，${error.message || '模型返回无效'}，将按纯正文生成。`];
    }

    contentPlan = scopedPlan(item, contentPlan);
    contentPlans.set(item.id, contentPlan);
    // 短暂故障仍按原有纯文字策略处理。整批因服务故障暂停时，不能把降级结果当作已完成的编排。
    if (!transient) {
      storedContentPlans = pruneContentGenerationPlans({
        ...storedContentPlans,
        [item.id]: createStoredContentPlan(contentPlan, 'none'),
      }, leaves);
      workspaceStore.updateTechnicalPlan({ contentGenerationPlans: storedContentPlans, contentGenerationRuntime: syncRuntime() });
    }
    if (!transient) contentStats.planning_completed += 1;
    logs = [...logs, `编排完成：${item.id} ${item.title || '未命名章节'}（知识库：${contentPlan.knowledge.item_ids.length} 条，事实变量：${contentPlan.facts.titles.length} 项，表格：${contentPlan.table.needed ? '需要' : '不需要'}，Mermaid：${contentPlan.mermaid.needed ? '需要' : '不需要'}，技术图谱：${contentPlan.diagram.needed ? '需要' : '不需要'}，AI 图：${contentPlan.image.needed ? '需要' : '不需要'}）`];
    reportTemporaryProgress();
  }

  async function planAll() {
    refreshRunLimits(tasksToRun);
    contentStats.phase = 'planning';
    generationTargets = tasksToRun;
    contentStats.planning_total = tasksToRun.length;
    const planningTargets = [];
    for (const context of tasksToRun) {
      const storedContentPlan = normalizeStoredContentPlan(storedContentPlans[context.item.id]);
      if (storedContentPlan?.plan) {
        contentPlans.set(context.item.id, scopedPlan(context.item, storedContentPlan.plan));
      } else {
        planningTargets.push(context);
      }
    }
    contentStats.planning_completed = tasksToRun.length - planningTargets.length;
    contentStats.generation_total = tasksToRun.length;
    logs = [...logs, planningTargets.length === tasksToRun.length
      ? `开始整体编排决策，共 ${tasksToRun.length} 个小节。`
      : `继续整体编排决策，共 ${tasksToRun.length} 个小节，复用 ${tasksToRun.length - planningTargets.length} 个历史编排。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    await runItemsWithWorkerPool(planningTargets, contentConcurrency, planOne, isPauseRequested);
    pauseIfRequested('正文生成已在编排阶段暂停，可导出当前已完成内容，稍后继续。');

    if (illustrateEverySection) ensurePrimaryIllustrationPlans(tasksToRun.filter(ordinary));
    const tableCandidates = tasksToRun.filter(ctx => ordinary(ctx) && contentPlans.get(ctx.item.id)?.table.needed);
    const selectedTableIds = runLimits.maxTablesForRun === null
      ? new Set(tableCandidates.map(({ item }) => item.id))
      : pickDistributedTableTargets(tableCandidates, runLimits.maxTablesForRun);
    if (runLimits.maxTablesForRun !== null) {
      for (const { item } of tableCandidates) {
        if (!selectedTableIds.has(item.id)) {
          contentPlans.set(item.id, clearContentPlanTable(contentPlans.get(item.id)));
        }
      }
    }

    const mermaidCandidates = (mermaidImagesEnabled ? tasksToRun : []).filter(({ item }) => contentPlans.get(item.id)?.mermaid.needed);
    const technicalDiagramCandidates = (technicalDiagramEnabled ? tasksToRun : []).filter(({ item }) => contentPlans.get(item.id)?.diagram.needed);
    const aiImageCandidates = (aiImagesEnabled ? tasksToRun : []).filter(({ item }) => contentPlans.get(item.id)?.image.needed);
    const primaryIllustrationType = getPrimaryIllustrationType();
    selectedAiImageIds = selectMandatoryAndOptionalTargets(
      aiImageCandidates.map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'ai' ? primaryIllustrationType : 'none',
      runLimits.maxAiImagesForRun,
      pickDistributedImageTargets,
    );
    selectedTechnicalDiagramIds = selectMandatoryAndOptionalTargets(
      technicalDiagramCandidates
        .map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'diagram' ? primaryIllustrationType : 'none',
      runLimits.maxTechnicalDiagramsForRun,
      pickDistributedTechnicalDiagramTargets,
    );
    const selectedMermaidIds = selectMandatoryAndOptionalTargets(
      mermaidCandidates.map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'mermaid' ? primaryIllustrationType : 'none',
      runLimits.maxMermaidImagesForRun,
      pickDistributedMermaidTargets,
    );
    aiImageTargets = tasksToRun.filter(({ item }) => selectedAiImageIds.has(item.id));
    technicalDiagramTargets = tasksToRun.filter(({ item }) => selectedTechnicalDiagramIds.has(item.id));
    mermaidImageTargets = tasksToRun.filter(({ item }) => selectedMermaidIds.has(item.id));
    retainOneIllustrationPerItem();
    imageStats.mermaid.planned = mermaidImageTargets.length;
    imageStats.mermaid.skipped += Math.max(0, mermaidCandidates.length - mermaidImageTargets.length);
    imageStats.ai.planned = aiImageTargets.length;
    imageStats.ai.skipped += Math.max(0, aiImageCandidates.length - selectedAiImageIds.size);
    imageStats.diagram.planned = technicalDiagramTargets.length;
    imageStats.diagram.skipped += Math.max(0, technicalDiagramCandidates.length - selectedTechnicalDiagramIds.size);

    logs = [...logs, `整体编排完成：表格候选 ${tableCandidates.length} 个，${runLimits.maxTablesForRun === null ? '保持现有编排' : `入选 ${selectedTableIds.size} 个`}；AI 生图候选 ${aiImageCandidates.length} 张，入选 ${selectedAiImageIds.size} 张；技术图谱候选 ${technicalDiagramCandidates.length} 张，入选 ${selectedTechnicalDiagramIds.size} 张；Mermaid 候选 ${mermaidCandidates.length} 张，执行 ${mermaidImageTargets.length} 张。`];
    const mermaidImageIds = new Set(mermaidImageTargets.map(({ item }) => item.id));
    const technicalDiagramIds = new Set(technicalDiagramTargets.map(({ item }) => item.id));
    persistContentPlans(tasksToRun, ({ item }) => {
      return [
        selectedAiImageIds.has(item.id) ? 'ai' : null,
        technicalDiagramIds.has(item.id) ? 'diagram' : null,
        mermaidImageIds.has(item.id) ? 'mermaid' : null,
      ].filter(Boolean);
    });
    contentStats.phase = 'generating';
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function prepareSingleSectionPlan() {
    const context = tasksToRun[0];
    const storedContentPlan = normalizeStoredContentPlan(storedContentPlans[context.item.id]);
    contentStats.phase = 'planning';
    contentStats.planning_total = 1;
    contentStats.planning_completed = 0;
    contentStats.generation_total = 1;

    if (storedContentPlan && !overviewFor(context.item) && !generationOptions.overviewOverrides?.[context.item.chapterKey || context.item.id]?.regular) {
      contentPlans.set(context.item.id, scopedPlan(context.item, storedContentPlan.plan));
      contentStats.planning_completed = 1;
      logs = [...logs, `复用历史编排：${context.item.id} ${context.item.title || '未命名章节'}（配图：${(storedContentPlan.illustration_types || [storedContentPlan.illustration_type]).join('、') || '无'}）。`];
      applyIllustrationTargets([context], () => storedContentPlan.illustration_types || storedContentPlan.illustration_type);
      retainOneIllustrationPerItem();
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    } else {
      logs = [...logs, `未找到历史编排结果，将仅重新编排当前小节：${context.item.id} ${context.item.title || '未命名章节'}。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      await planOne(context);
      pauseIfRequested('正文生成已在小节编排后暂停，可导出当前已完成内容，稍后继续。');
      if (illustrateEverySection && ordinary(context)) ensurePrimaryIllustrationPlans([context]);
      const contentPlan = contentPlans.get(context.item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
      const illustrationTypes = illustrationTypeForSinglePlan(contentPlan);
      applyIllustrationTargets([context], () => illustrationTypes);
      retainOneIllustrationPerItem();
      persistContentPlans([context], () => [
        selectedAiImageIds.has(context.item.id) ? 'ai' : null,
        selectedTechnicalDiagramIds.has(context.item.id) ? 'diagram' : null,
        mermaidImageTargets.some(({ item }) => item.id === context.item.id) ? 'mermaid' : null,
      ].filter(Boolean));
      logs = [...logs, `当前小节编排已保存：${context.item.id} ${context.item.title || '未命名章节'}（配图：${illustrationTypes.join('、') || '无'}）。`];
    }

    pauseIfRequested('正文生成已在小节编排阶段暂停，可导出当前已完成内容，稍后继续。');
    contentStats.phase = 'generating';
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function runOne(context) {
    const { item, parentChapters, siblingChapters } = context;
    const previousSection = sections[item.id] || {};
    const previousContent = previousSection.content || item.content || '';

    logs = [...logs, `开始生成：${item.id} ${item.title || '未命名章节'}`];
    saveSection(item, {
      status: 'running',
      content: previousContent,
      error: undefined,
    }, previousContent, { logs });

    try {
      const contentPlan = contentPlans.get(item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
      const references = resolveKnowledgeContents(contentPlan.knowledge?.item_ids, knowledgeContentMap);
      const knowledgeContents = references.map(row=>row.content);
      const selectedFactsText = resolveSelectedFactsText(contentPlan, chapterFacts);

      const overview = overviewFor(item);
      const sectionWordTarget = sectionTargets.get(item.id) ?? retryWordTarget;
      const originalPlanMarkdown = usesOriginalPlanForChapter(scope, item, parentChapters) ? originalMaterials?.forChapter(item.id) || '' : '';
      const originalPlanWords = originalPlanMarkdown ? originalWords.get(item.id) || 0 : 0;
      if (!overview && sectionWordTarget && originalPlanWords >= sectionWordTarget) {
        logs = [...logs, `${item.id} 原方案取材约 ${originalPlanWords} 字，已达到本节参考篇幅 ${sectionWordTarget} 字。按当前要求整理，保留导入原稿。`];
      }
      const messages = buildChapterContentMessages({
        generationScope: scope, chapter: writingChapter(item), parentChapters, siblingChapters, projectOverview,
        selectedFactsText, regenerateRequirement, contentPlan, knowledgeContents, sectionWordTarget, overview,
        originalPlanMarkdown, originalPlanWords,
      });
      let generatedContent = '', correction = '';
      const attempts = overview ? 2 : 3;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        let truncated = false;
        generatedContent = await textBatch.chat({
          measureFirstText: true,
          reject_truncated_output: true,
          progressCallback: message => reportModelProgress('正文生成', item, message),
          responseMetaCallback: meta => { truncated = meta?.finishReason === 'length'; },
          messages: correction ? [...messages, { role: 'user', content: correction }] : messages,
          temperature: overview ? 0.3 : 0.7,
          logTitle: `正文生成-${item.id}-${item.title || '未命名章节'}${attempt ? `-重试${attempt}` : ''}`,
        });
        if (truncated) throw Error('正文达到输出上限被截断，请缩短单节篇幅后重试。');
        if (overview) {
          try {
            const checked = checkGeneratedOverview(normalizeLeafContentForSave(generatedContent,item), overview);
            console.debug('[content-generation:overview]', {id:item.id, attempt:attempt+1, ...checked});
            break;
          } catch (error) {
            if (attempt+1 === attempts) throw error;
            correction = error.message;
            logs = [...logs, item.id + ' ' + correction + ' 正在重试一次。'];
            continue;
          }
        }
        if (!hasUnexpectedGeneratedIllustration(generatedContent)) break;
        correction = '上次输出包含图片链接或图表代码，无法保证图片可用。请重新生成完整正文，只输出' +
          (contentPlan.table.needed ? '文字、列表和表格' : '文字和列表') + '，不要包含任何图片、图片网址或图表代码。';
        logs = [...logs, `正文包含未经校验的图片或图表：${item.id}，重新生成（第 ${attempt + 1} 次）。`];
      }
      if (hasUnexpectedGeneratedIllustration(generatedContent)) {
        throw new Error('模型连续返回未经校验的图片或图表，请重试本小节');
      }
      const generatedBody = normalizeLeafContentForSave(await enforceTablePolicy(context, generatedContent), item);
      if (!generatedBody.trim()) {
        throw new Error('模型未返回可用的小节正文，请重试本小节');
      }
      // runOne 始终生成完整小节。继续扩写另走 runExpandOnly。
      const content = generatedBody;
      pendingRewrites.delete(item.id);
      logs = [...logs, `生成完成：${item.id} ${item.title || '未命名章节'}`];
      rememberTouchedItem(item.id);
      saveSection(item, { status: 'success', content, error: undefined, knowledgeRefs:references.map(row=>row.ref) }, content, { logs });
    } catch (error) {
      if (retryText && (unavailable(error) || interrupted())) retryOnResume.add(item.id);
      const message = error.code === 'FACTORY_OUTPUT_TRUNCATED' ? '正文达到输出上限被截断，请缩短单节篇幅后重试。' : error.message || '正文生成失败';
      console.warn('[content-generation] 未采用失败的正文', { id:item.id, preserved:!!previousContent.trim(), code:error.code });
      logs = [...logs, `生成失败：${item.id} ${item.title || '未命名章节'}，${message}${previousContent.trim() ? '。已保留原正文。' : ''}`];
      saveSection(item, {
        status: 'error',
        content: previousContent,
        error: message,
      }, previousContent, { logs });
    }
  }

  function pruneRuntimeContentPlans() {
    const leafIds = new Set(leaves.map(({ item }) => item.id));
    for (const itemId of Array.from(contentPlans.keys())) {
      if (!leafIds.has(itemId)) {
        contentPlans.delete(itemId);
      }
    }
  }

  function refreshOutlineState(nextOutline, invalidatedItemIds = new Set()) {
    outlineData = { ...outlineData, outline: nextOutline };
    for (const itemId of invalidatedItemIds) {
      delete sections[itemId];
      delete storedContentPlans[itemId];
      contentPlans.delete(itemId);
    }
    allChapters = collectChapterContexts(outlineData.outline);
    leaves = allChapters.filter(writable);
    overviewPolicies.clear();
    ordinaryCount = leaves.filter(ordinary).length;
    sectionTargets.clear();
    sections = createInitialSections(allChapters, sections);
    for (const id of pendingRewrites) if (sections[id]?.status === 'success') sections[id].status = 'idle';
    storedContentPlans = pruneContentGenerationPlans(storedContentPlans, leaves);
    pruneRuntimeContentPlans();
    refreshRunLimits(tasksToRun);
    const runtime = syncRuntime();
    const saved = workspaceStore.updateTechnicalPlan({
      outlineData,
      contentGenerationSections: sections,
      contentGenerationPlans: storedContentPlans,
      contentGenerationRuntime: runtime,
    });
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, saved, {
      outlineData,
      contentRuntime: runtime,
      technicalPlanPatch: {
        contentGenerationSections: sections,
        contentGenerationPlans: storedContentPlans,
        contentGenerationRuntime: runtime,
      },
    });
    return saved;
  }

  function medianLeafWords() {
    const words = leafWordStats().filter(ordinary)
      .map((item) => item.words)
      .filter((value) => value > 0)
      .sort((a, b) => a - b);
    if (!words.length) return 600;
    return words[Math.floor(words.length / 2)] || 600;
  }

  function pendingContentContexts() {
    return leaves.filter(({ item }) => {
      const section = sections[item.id];
      const content = section?.content || item.content || '';
      return pendingRewrites.has(item.id) || needsWriting(section, content);
    });
  }

  function selectEarlyContentProbeTargets(targets) {
    const source = Array.isArray(targets) ? targets : [];
    if (source.length <= EARLY_CONTENT_PROBE_COUNT) {
      return source;
    }

    const indexes = [0, Math.floor((source.length - 1) / 2), source.length - 1];
    const selected = new Map();
    for (const index of indexes) {
      const context = source[index];
      if (context?.item?.id) {
        selected.set(context.item.id, context);
      }
    }
    return Array.from(selected.values());
  }

  function averageGeneratedWords(targets) {
    const words = (Array.isArray(targets) ? targets : [])
      .map(({ item }) => leafWords(item))
      .filter((value) => value > 0);
    if (!words.length) {
      return 0;
    }
    return Math.round(words.reduce((sum, value) => sum + value, 0) / words.length);
  }

  function estimateTotalWords(leafAverageWords) {
    const averageWords = Number(leafAverageWords);
    const fallbackWords = medianLeafWords();
    const wordsPerPendingLeaf = Number.isFinite(averageWords) && averageWords > 0 ? averageWords : fallbackWords;
    return pendingContentContexts().reduce((sum,{item})=>sum + (overviewFor(item)?.words || wordsPerPendingLeaf), countTotalContentWords());
  }

  function updateOutlineExpansionProgress(round, stepCompleted, label, planSnapshot) {
    const normalizedRound = Math.max(1, Math.min(MAX_OUTLINE_EXPANSION_ROUNDS, Math.round(Number(round) || 1)));
    const normalizedStep = Math.max(0, Math.min(OUTLINE_EXPANSION_STEPS_PER_ROUND, Math.round(Number(stepCompleted) || 0)));
    contentStats.phase = 'outline-expanding';
    contentStats.outline_expansion_total = MAX_OUTLINE_EXPANSION_ROUNDS;
    contentStats.outline_expansion_completed = normalizedStep >= OUTLINE_EXPANSION_STEPS_PER_ROUND
      ? normalizedRound
      : normalizedRound - 1;
    contentStats.outline_expansion_step_total = MAX_OUTLINE_EXPANSION_ROUNDS * OUTLINE_EXPANSION_STEPS_PER_ROUND;
    contentStats.outline_expansion_step_completed = ((normalizedRound - 1) * OUTLINE_EXPANSION_STEPS_PER_ROUND) + normalizedStep;
    contentStats.outline_expansion_round = normalizedRound;
    contentStats.outline_expansion_round_total = MAX_OUTLINE_EXPANSION_ROUNDS;
    contentStats.outline_expansion_step_label = label || '';
    return updateTask(
      { status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() },
      planSnapshot || workspaceStore.loadTechnicalPlan(),
    );
  }

  async function runOutlineExpansionRound(round) {
    const nodeMap = createOutlineNodeMap(outlineData.outline || []);
    const currentWords = countTotalContentWords();
    contentStats.phase = 'outline-expanding';
    contentStats.outline_expansion_total = MAX_OUTLINE_EXPANSION_ROUNDS;
    contentStats.outline_expansion_completed = round - 1;
    syncRuntime({ phase: 'outline-expanding' });
    logs = [...logs, `最低字数未达标，开始第 ${round}/${MAX_OUTLINE_EXPANSION_ROUNDS} 轮补目录。`];
    const started = workspaceStore.updateTechnicalPlan({ contentGenerationRuntime: contentRuntime });
    updateOutlineExpansionProgress(round, 1, '准备目录上下文和字数统计', started);

    updateOutlineExpansionProgress(round, 2, '正在请求 AI 生成新增目录');

    const patch = await aiService.collectJsonResponse({
      messages: buildOutlineExpansionMessages({
        projectOverview,
        globalFactsText,
        outlineData,
        currentWords,
        minimumWords,
        medianLeafWords: medianLeafWords(),
        round,
        nodeMap,
      }),
      temperature: 0.4,
      logTitle: `最低字数补目录第${round}轮`,
      progressLabel: '最低字数补目录',
      failureMessage: '模型返回的补目录数据格式无效',
      normalizer: (value) => normalizeOutlineExpansionResponse(value, { nodeMap }),
      validator: validateOutlineExpansionResponse,
      repairMessagesBuilder: (context) => buildOutlineExpansionRepairMessages(context, outlineData.outline || []),
      progressCallback: (message) => updateOutlineExpansionProgress(round, 2, message || '补目录结果格式校验失败，正在修复'),
    });

    updateOutlineExpansionProgress(round, 3, `补目录结果校验通过，返回 ${patch.additions.length} 条新增目录`);

    if (!patch.additions.length) {
      syncRuntime({ outline_expansion_completed: round });
      logs = [...logs, `第 ${round} 轮补目录未返回可用新增目录。`];
      updateOutlineExpansionProgress(round, 5, '本轮未返回可用新增目录，准备评估字数');
      return 0;
    }

    updateOutlineExpansionProgress(round, 4, '正在应用新增目录并校验完整目录结构');
    const { outline, invalidatedItemIds, addedCount } = applyOutlineExpansionAdditions(outlineData.outline || [], patch);
    syncRuntime({ outline_expansion_completed: round });
    logs = [...logs, `第 ${round} 轮补目录已应用：新增 ${addedCount} 个目录节点，清空 ${invalidatedItemIds.size} 个受影响的上级正文并返还其编排额度。`];
    refreshOutlineState(outline, invalidatedItemIds);
    updateOutlineExpansionProgress(round, 5, `已新增 ${addedCount} 个目录节点，正在刷新待生成小节`);
    return addedCount;
  }

  async function runOutlineExpansionIfNeeded(initialEstimatedWords, leafAverageWords) {
    if (allChapters.some(({item})=>item.book)) return 0;
    if (minimumWords <= 0) {
      return 0;
    }

    let estimatedWords = Number(initialEstimatedWords);
    if (!Number.isFinite(estimatedWords)) {
      estimatedWords = estimateTotalWords(leafAverageWords);
    }
    if (estimatedWords >= minimumWords * OUTLINE_EXPANSION_TARGET_RATIO) {
      return 0;
    }

    let addedTotal = 0;
    const completedRounds = Math.min(contentRuntime.outline_expansion_completed || 0, MAX_OUTLINE_EXPANSION_ROUNDS);
    for (let round = completedRounds + 1; round <= MAX_OUTLINE_EXPANSION_ROUNDS; round += 1) {
      try {
        addedTotal += await runOutlineExpansionRound(round);
        updateOutlineExpansionProgress(round, OUTLINE_EXPANSION_STEPS_PER_ROUND, '本轮补目录已完成，正在检查暂停请求');
        pauseIfRequested('正文生成已在补目录阶段暂停，可导出当前已完成内容，稍后继续。');
      } catch (error) {
        if (error?.code === 'CONTENT_GENERATION_PAUSED') {
          throw error;
        }
        logs = [...logs, `第 ${round} 轮补目录失败：${error.message || '模型返回无效'}。`];
        syncRuntime({ outline_expansion_completed: round });
        updateOutlineExpansionProgress(round, OUTLINE_EXPANSION_STEPS_PER_ROUND, '本轮补目录失败，准备评估是否继续');
      }

      updateOutlineExpansionProgress(round, OUTLINE_EXPANSION_STEPS_PER_ROUND, '正在预估补目录后的可达字数');
      estimatedWords = estimateTotalWords(leafAverageWords);
      if (estimatedWords >= minimumWords * OUTLINE_EXPANSION_TARGET_RATIO) {
        logs = [...logs, `补目录预估可达到最低字数的 ${Math.round(OUTLINE_EXPANSION_TARGET_RATIO * 100)}%，准备补充新增小节编排。`];
        updateOutlineExpansionProgress(round, OUTLINE_EXPANSION_STEPS_PER_ROUND, '预估字数已达标，准备补充新增小节编排');
        break;
      }
    }

    return addedTotal;
  }

  async function runEarlyContentProbeIfNeeded() {
    if (minimumWords <= 0 || targetItemId || !tasksToRun.length) {
      return false;
    }

    const probeTargets = selectEarlyContentProbeTargets(tasksToRun.filter(ordinary));
    if (!probeTargets.length) {
      return false;
    }

    logs = [...logs, `最低字数预估：先生成 ${probeTargets.length} 个样本小节。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    await runItemsWithWorkerPool(probeTargets, contentConcurrency, runOne, isPauseRequested);
    pauseIfRequested('正文生成已在最低字数采样阶段暂停，可导出当前已完成内容，稍后继续。');

    const averageWords = averageGeneratedWords(probeTargets);
    tasksToRun = pendingContentContexts();

    if (averageWords <= 0) {
      logs = [...logs, '最低字数预估：样本正文未成功生成，跳过前置补目录。'];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return false;
    }

    const estimatedWords = estimateTotalWords(averageWords);
    logs = [...logs, `最低字数预估：样本平均 ${averageWords} 字，预计全文约 ${estimatedWords} 字。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    const addedCount = await runOutlineExpansionIfNeeded(estimatedWords, averageWords);
    tasksToRun = pendingContentContexts();
    if (addedCount > 0) {
      logs = [...logs, `补目录完成，开始为 ${tasksToRun.length} 个待生成小节补充编排。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      await planAll();
      pauseIfRequested('正文生成已在补目录新增正文编排后暂停，可导出当前已完成内容，稍后继续。');
      tasksToRun = pendingContentContexts();
      return true;
    }

    const nextEstimatedWords = estimateTotalWords(averageWords);
    logs = [...logs, nextEstimatedWords >= minimumWords * OUTLINE_EXPANSION_TARGET_RATIO
      ? '最低字数预估已达到补目录阈值，继续生成正文。'
      : '补目录未新增可用目录，继续生成正文并由后续扩写兜底。'];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    return false;
  }

  function refreshIllustrationTargetsFromStoredPlans(candidateItemIds) {
    imageStats.ai = createImageStat();
    imageStats.mermaid = createImageStat();
    imageStats.diagram = createImageStat();
    const currentPlan = workspaceStore.loadTechnicalPlan() || {};
    const currentSections = currentPlan.contentGenerationSections || sections;
    const candidateIds = candidateItemIds instanceof Set ? candidateItemIds : new Set();
    const targets = leaves.filter(({ item }) => {
      if (!candidateIds.has(item.id) || overviewFor(item)) {
        return false;
      }
      const section = currentSections[item.id] || {};
      const content = section.content || item.content || '';
      return canIllustrate(section) && String(content || '').trim();
    });
    applyIllustrationTargets(targets, ({ item }) => {
      const storedContentPlan = normalizeStoredContentPlan(storedContentPlans[item.id]);
      if (storedContentPlan?.plan) {
        contentPlans.set(item.id, storedContentPlan.plan);
      }
      const illustrationTypes = storedContentPlan?.illustration_types || normalizeIllustrationTypes(storedContentPlan?.illustration_type);
      const content = currentSections[item.id]?.content || item.content || '';
      return illustrationTypes.filter((illustrationType) => {
        if (hasExistingIllustration(content, 'html')) {
          imageStats[illustrationType].skipped += 1;
          return false;
        }
        if (hasExistingIllustration(content, illustrationType)) {
          imageStats[illustrationType].skipped += 1;
          return false;
        }
        return true;
      });
    });
  }

  function createExpansionCycle(currentWords) {
    const candidates = leafWordStats().filter(ordinary)
      .filter(({ item, content }) => {
        const text = String(content || '');
        return sections[item.id]?.status === 'success'
          && (!expandTargetItemIds.size || expandTargetItemIds.has(item.id))
          && text.trim()
          && !preserveDraft(text) && !text.includes('无需扩写')
          && !isMostlyNonNarrativeContent(text);
      })
      .sort((a, b) => a.words - b.words);
    const orderedIds = orderExpansionCandidates(candidates).map(({ item }) => item.id);
    syncRuntime({
      expansion_cycle_item_ids: orderedIds,
      expansion_attempted_item_ids: [],
      expansion_cycle_start_words: currentWords,
    });
    return orderedIds;
  }

  function getExpansionCycle(currentWords) {
    let cycleIds = contentRuntime.expansion_cycle_item_ids.filter((itemId) => sections[itemId]?.status === 'success');
    let attemptedIds = new Set(contentRuntime.expansion_attempted_item_ids);
    if (!cycleIds.length || cycleIds.every((itemId) => attemptedIds.has(itemId))) {
      cycleIds = createExpansionCycle(currentWords);
      attemptedIds = new Set(contentRuntime.expansion_attempted_item_ids);
    }

    return { cycleIds, attemptedIds };
  }

  function selectNextExpansionContext(cycleIds, attemptedIds) {
    const statsById = new Map(leafWordStats().filter(ordinary).map((context) => [context.item.id, context]));
    for (const itemId of cycleIds) {
      if (attemptedIds.has(itemId)) {
        continue;
      }
      const context = statsById.get(itemId);
      if (context && sections[itemId]?.status === 'success' && String(context.content || '').trim()) {
        return context;
      }
      attemptedIds.add(itemId);
    }
    return null;
  }

  async function runExpansionWorkerPool(startWords, options = {}) {
    const threshold = expandOnly ? minimumWords : lower;
    const forceOneCycle = Boolean(options.forceOneCycle);
    let currentWords = startWords;
    const { cycleIds, attemptedIds } = getExpansionCycle(currentWords);
    let launchedCount = 0;
    let minimumReachedLogged = false;
    let pauseLogged = false;

    appendDeveloperLog(`扩写工作池启动：并发 ${contentConcurrency}，候选 ${cycleIds.filter((itemId) => !attemptedIds.has(itemId)).length} 个，当前 ${currentWords}/${minimumWords} 字。`);

    await runWorkerPool({
      limit: contentConcurrency,
      shouldStop: () => (!forceOneCycle && currentWords >= threshold) || isPauseRequested(),
      getNextItem() {
        if (!forceOneCycle && currentWords >= threshold) {
          if (!minimumReachedLogged) {
            appendDeveloperLog('扩写已进入目标字数范围，停止调度新请求，等待已发出的请求完成。');
            minimumReachedLogged = true;
          }
          return null;
        }
        if (isPauseRequested()) {
          if (!pauseLogged) {
            appendDeveloperLog('扩写暂停请求已收到，停止调度新请求，等待已发出的请求完成。');
            pauseLogged = true;
          }
          return null;
        }

        const context = selectNextExpansionContext(cycleIds, attemptedIds);
        if (!context) {
          return null;
        }

        // 派发只在本轮内占位。未返回的请求不能进入可恢复的已完成列表。
        attemptedIds.add(context.item.id);
        launchedCount += 1;
        return context;
      },
      onItemStart(context, activeCount) {
        appendDeveloperLog(`扩写请求发出：${context.item.id} ${context.item.title || '未命名章节'}，在飞 ${activeCount}/${contentConcurrency}。`);
      },
      async worker(context) {
        await expandOneSection(context);
        return context.item;
      },
      onItemComplete(_context, item, activeCount) {
        currentWords = expandOnly ? countExpansionTargetWords() : countTotalContentWords();
        appendDeveloperLog(`扩写请求完成：${item.id} ${item.title || '未命名章节'}，当前 ${currentWords}/${minimumWords} 字，在飞 ${activeCount}/${contentConcurrency}。`);
        if (currentWords >= threshold) {
          if (!minimumReachedLogged) {
            appendDeveloperLog('扩写已进入目标字数范围，停止调度新请求，等待已发出的请求完成。');
            minimumReachedLogged = true;
          }
        } else if (isPauseRequested()) {
          if (!pauseLogged) {
            appendDeveloperLog('扩写暂停请求已收到，停止调度新请求，等待已发出的请求完成。');
            pauseLogged = true;
          }
        }
      },
    });

    return {
      currentWords,
      completesCycle: cycleIds.length > 0 && cycleIds.every((itemId) => attemptedIds.has(itemId)),
      launchedCount,
    };
  }

  async function expandOneSection(context, options = {}) {
    const { item, content, words } = context;
    const contentForPrompt = options.layoutRepair ? content : stripIllustrationsForExpansion(content) || content;
    const targetWords = options.layoutRepair ? words + 250 : expandOnly
      ? Math.max(EXPAND_ONLY_DEFAULT_MIN_SECTION_WORDS, words + EXPAND_ONLY_SECTION_INCREMENT)
      : Math.max(words * 2, words + MIN_SECTION_EXPANSION_INCREMENT);
    const storedContentPlan = normalizeStoredContentPlan(storedContentPlans[item.id]);
    const contentPlan = contentPlans.get(item.id) || storedContentPlan?.plan || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
    const selectedFactsText = resolveSelectedFactsText(contentPlan, chapterFacts);
    logs = [...logs, `开始扩写：${item.id} ${item.title || '未命名章节'}（当前 ${words} 字，目标 ${targetWords} 字）。`];
    reportTemporaryProgress();

    try {
      const messages = buildContentExpansionMessages({
        outlineData,
        context: { ...context, item: writingChapter(item) },
        projectOverview,
        selectedFactsText,
        currentContent: contentForPrompt,
        currentWords: words,
        targetWords,
        expandOnly,
        tableRequirement,
      });
      if (options.layoutRepair) messages.push({ role: 'user', content: `这是 Word 第 ${context.layoutPage || '相关'} 页的图片挤出留白修复。当前页末尾文字：${context.precedingText || '未取得'}。请在这处文字之后、下一张图片或图示之前补充约 250 字有实质内容的实施说明。不得放在图片之后，不得新增标题，也不得修改原图。` });
      const patch = await textBatch.collectJsonResponse({
        messages,
        temperature: 0.7,
        logTitle: `正文扩写-${item.id}-${item.title || '未命名章节'}`,
        progressLabel: '正文扩写',
        failureMessage: '模型返回的正文扩写结果格式无效',
        normalizer: normalizeContentExpansionPatch,
        validator: validateContentExpansionPatch,
        repairMessagesBuilder: buildContentExpansionRepairMessages,
      });
      if (options.layoutRepair) {
        const anchor = String(patch.anchor || '').replace(/\s+/g, ' ').trim();
        const matches = normalizeParagraphs(content).filter(paragraph => paragraph.replace(/\s+/g, ' ').includes(anchor));
        if (!anchor || /^end$/i.test(anchor) || patch.operation !== 'insert' ||
            matches.length !== 1 || matches[0] !== context.layoutAnchor) {
          throw new Error('格式补写未唯一定位到图片前的正文段落，已保留原稿');
        }
      }
      // 扩写只能整理本次新增的片段，不能重排原正文中的表格。
      const nextContent = await applyContentExpansionPatch(content, {
        ...patch, content: await enforceTablePolicy(context, patch.content),
      }, disallowsGeneratedTables(context));
      const nextWords = countContentWords(nextContent);
      logs = [...logs, `扩写完成：${item.id} ${item.title || '未命名章节'}（${words} -> ${nextWords} 字）。`];
      if (!options.layoutRepair) {
        expansionAttempts++;
        expansionCompletedItemIds.add(item.id);
        expansionFailedItemIds.delete(item.id);
        // 与小节正文一起落盘。最后一个请求返回时恰好暂停，也不能在恢复后再追加一遍。
        const completed = new Set(contentRuntime.expansion_attempted_item_ids);
        completed.add(item.id);
        syncRuntime({
          expansion_attempted_item_ids: [...completed],
          expansion_text_complete: expandOnly && !minimumWords &&
            contentRuntime.expansion_cycle_item_ids.every(id => completed.has(id)),
        });
      }
      contentStats.expansion_completed = expansionCompletedItemIds.size;
      contentStats.expansion_failed = expansionFailedItemIds.size;
      rememberTouchedItem(item.id);
      saveSection(item, { status: 'success', content: nextContent, error: undefined }, nextContent, { logs });
    } catch (error) {
      if (!options.layoutRepair) {
        expansionAttempts++;
        expansionCompletedItemIds.add(item.id);
        expansionFailedItemIds.add(item.id);
      }
      contentStats.expansion_completed = expansionCompletedItemIds.size;
      contentStats.expansion_failed = expansionFailedItemIds.size;
      logs = [...logs, `扩写失败：${item.id} ${item.title || '未命名章节'}，${error.message || '模型返回无效'}。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    }
  }

  async function ensureMinimumWords() {
    let currentWords = countTotalContentWords();
    logs = [...logs, `最低字数兜底检查：当前总字数 ${currentWords} 字，最低字数 ${minimumWords} 字。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    if (currentWords >= lower) {
      logs = [...logs, '当前字数已达到目标或在 10% 容差内。'];
      return;
    }
    expansionStartWords = currentWords;
    expansionAttempts = 0;
    while (currentWords < lower) {
      contentStats.phase = 'expanding';
      logs = [...logs, `开始正文扩写，当前 ${currentWords}/${minimumWords} 字。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

      const expansionResult = await runExpansionWorkerPool(currentWords);
      currentWords = expansionResult.currentWords;
      pauseIfRequested('正文生成已在扩写阶段暂停，可导出当前已完成内容，稍后继续。');
      if (!expansionResult.launchedCount) {
        logs = [...logs, '没有可补写的小节，保留现有正文并继续后续检查。'];
        return;
      }
      if (expansionResult.completesCycle) {
        const expansionCycleStartWords = Number.isFinite(contentRuntime.expansion_cycle_start_words)
          ? contentRuntime.expansion_cycle_start_words
          : currentWords;
        if (currentWords <= expansionCycleStartWords) {
          const message = `正文扩写已覆盖一轮可选小节，但总字数没有增长，无法继续补足最低字数（当前 ${currentWords}/${minimumWords} 字）。`;
          logs = [...logs, message];
          updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
          return;
        }
        syncRuntime({
          expansion_cycle_item_ids: [],
          expansion_attempted_item_ids: [],
          expansion_cycle_start_words: currentWords,
        });
      }
      workspaceStore.updateTechnicalPlan({ contentGenerationRuntime: syncRuntime() });
      pauseIfRequested('正文生成已在扩写阶段暂停，可导出当前已完成内容，稍后继续。');
    }

    logs = [...logs, `已进入目标字数容差范围：${currentWords}/${minimumWords} 字，准备进入后续阶段。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function ensureMaximumWords() {
    if (countTotalContentWords() <= upper) return;
    contentStats.phase = 'expanding';
    contentStats.word_repair_mode = 'maximum';
    shorteningStartWords = countTotalContentWords();
    const maxAttempts = Math.min(24, Math.max(4, leaves.length * 2));
    contentStats.word_repair_total = maxAttempts;
    contentStats.word_repair_completed = 0;
    logs = [...logs, `全文超过上限：当前 ${countTotalContentWords()} 字，上限 ${maximumWords} 字，开始逐节精简重复表述。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    const attempted = new Set();
    let attempts = 0;
    while (countTotalContentWords() > upper && attempts < maxAttempts) {
      attempts += 1;
      contentStats.word_repair_completed = attempts - 1;
      pauseIfRequested('正文已在字数精简阶段暂停，可稍后继续。');
      const context = leafWordStats().filter(ordinary)
        .filter(({ item, content, words }) => sections[item.id]?.status === 'success' && words >= 350 && content.trim() && !attempted.has(item.id) && !preserveDraft(content))
        .sort((a, b) => b.words - a.words)[0];
      if (!context) break;
      attempted.add(context.item.id);
      const { item, content, words } = context;
      const selectedFactsText = resolveSelectedFactsText(normalizeStoredContentPlan(storedContentPlans[item.id])?.plan, chapterFacts);
      try {
        const patch = await textBatch.collectJsonResponse({
          messages: [
            { role: 'user', content: `你是投标技术方案正文精简助手。全文超过字数上限，请只精简当前小节一个重复或冗长的纯文字段落。返回 JSON：{"operation":"replace","anchor":"原段落连续摘录","content":"精简后的完整段落"}。必须保留事实、数值、承诺、范围、风险、验收要求和全局事实；不得修改标题、表格、图片、Mermaid、代码块或引用。新段落必须短于原段落，不得删除实质信息。不要返回完整正文。` },
            { role: 'user', content: `项目概述：${projectOverview || '未提供'}\n相关全局事实：${selectedFactsText || '无'}\n小节：${item.title || '未命名章节'}\n当前字数：${words}\n全文超额：${countTotalContentWords() - maximumWords}\n当前正文：\n${content}` },
          ],
          temperature: 0.2,
          logTitle: `正文精简-${item.id}-${item.title || '未命名章节'}`,
          progressLabel: '字数不达标修复',
          failureMessage: '模型返回的正文精简结果格式无效',
          normalizer: normalizeContentExpansionPatch,
          validator: (value) => { validateContentExpansionPatch(value); if (value.operation !== 'replace') throw new Error('精简只能替换纯文字段落'); },
          repairMessagesBuilder: buildContentExpansionRepairMessages,
        });
        const anchor = String(patch.anchor || '').replace(/\s+/g, ' ').trim();
        const paragraphs = normalizeParagraphs(content);
        const matches = paragraphs.flatMap((text, index) => text.replace(/\s+/g, ' ').includes(anchor) ? [index] : []);
        const originalParagraph = paragraphs[matches[0]];
        if (!anchor || matches.length !== 1 || /!\[[^\]]*\]\(|```|~~~|<table\b|^\s*[#|]/im.test(originalParagraph + '\n' + patch.content)
          || (await markdownTables(originalParagraph)).length || (await markdownTables(patch.content)).length) {
          throw new Error('未定位到可安全精简的纯文字段落');
        }
        if (numericDetails(originalParagraph) !== numericDetails(patch.content)) throw new Error('精简结果与原段落数值或单位不符，已拒绝改写');
        // 使用校验过的同一段，不能再按相似锚点重新查找。
        paragraphs[matches[0]] = patch.content;
        const nextContent = paragraphs.join('\n\n');
        const reduction = words - countContentWords(nextContent);
        if (reduction < 20) throw new Error('精简后字数减少不足 20 字');
        rememberTouchedItem(item.id);
        saveSection(item, { status: 'success', content: nextContent, error: undefined }, nextContent, { logs });
        logs = [...logs, `已精简 ${item.title || item.id}：减少 ${reduction} 字，全文现为 ${countTotalContentWords()} 字。`];
        attempted.clear();
      } catch (error) {
        const rateLimited = Number(error?.status) === 429 || /速率限制|频率限制|rate.?limit|too many requests/i.test(String(error?.message || error));
        logs = [...logs, rateLimited
          ? '模型请求达到服务商速率限制，停止本轮字数精简；已保留正文，继续执行配图。'
          : `精简 ${item.title || item.id} 未生效：${compactError(error?.message || error)}。`];
        if (rateLimited) break;
      }
      contentStats.word_repair_completed = attempts;
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    }
    if (countTotalContentWords() > upper) {
      const message = `字数修复未达标：仍超出上限 ${countTotalContentWords() - maximumWords} 字；已保留原文实质信息，请人工复核。`;
      logs = [...logs, message];
      contentStats.word_limit_warning = message;
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    }
  }

  async function runLayoutCheckIfEnabled() {
    if (!layoutCheck || targetItemId) return;
    if (leaves.some(({ item }) => sections[item.id]?.status !== 'success')) {
      logs = [...logs, '格式自检跳过：仍有正文小节未完成，请先补齐失败小节。'];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return;
    }
    const mode = generationOptions.wordExportMode || 'basic';
    const templateId = String(generationOptions.wordExportTemplateId || '').trim();
    const template = mode === 'custom-template' ? templateStore?.get?.(templateId) : null;
    if (mode === 'custom-template' && !template) throw new Error('格式自检无法读取所选 Word 模板，请到生成设置重新选择');
    const config = configStore?.load?.() || null;
    if (mode === 'word-optimization' && !config?.skill_settings?.skills?.['word-optimization']?.enabled) {
      throw new Error('格式自检所选的 word-optimization 已停用，请到技能管理启用或更换导出方式');
    }
    contentStats.phase = 'layout-checking';
    logs = [...logs, '开始格式自检：按本项目的 Word 导出样式试排版并检查分页留白。'];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    const inspect = async () => {
      pauseIfRequested('正文已在格式自检前暂停，可稍后继续。');
      const directory = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'yibiao-layout-check-'));
      try {
        const result = await buildDocxResult({
          documentScope: 'bid', exportMode: mode, exportFormat: template?.config,
          project_name: outlineData.project_name || '技术方案', outline: outlineData.outline,
        }, { config });
        const file = path.join(directory, '格式自检.docx');
        await fsPromises.writeFile(file, result.buffer);
        return inspectWordLayout(await readWordLayout(file));
      } finally {
        await fsPromises.rm(directory, { recursive: true, force: true }).catch((error) => {
          console.warn('[content-layout] 清理格式自检临时目录失败', error);
        });
      }
    };

    let audit = await inspect();
    let previousIssueCount = audit.issues.length;
    logs = [...logs, `格式自检完成：检查 ${audit.checkedPages} 页，发现 ${previousIssueCount} 处版面提示。`];
    for (let round = 1; round <= 2; round += 1) {
      const targets = selectLayoutRepairTargets(audit, leafWordStats().filter(ordinary))
        .filter(({ content }) => !preserveDraft(content) && !content.includes('无需扩写'))
        .filter(({ item }) => !expandOnly || !expandTargetItemIds.size || expandTargetItemIds.has(item.id))
        .slice(0, 4);
      if (!targets.length) break;
      layoutCompleted++;
      layoutTotal += targets.length + 1;
      updateTask({ stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      let changed = false;
      for (const context of targets) {
        pauseIfRequested('正文已在格式补写阶段暂停，可稍后继续。');
        const before = leafWords(context.item);
        await expandOneSection(context, { layoutRepair: true });
        layoutCompleted++;
        const after = leafWords(context.item);
        if (after > before) changed = true;
      }
      if (!changed) break;
      audit = await inspect();
      logs = [...logs, `格式补写第 ${round} 轮复查：仍有 ${audit.issues.length} 处版面提示。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      if (audit.issues.length === 0 || audit.issues.length >= previousIssueCount) break;
      previousIssueCount = audit.issues.length;
    }
    if (audit.issues.length) logs = [...logs, `格式自检仍有 ${audit.issues.length} 处需人工核对：${audit.issues.slice(0, 4).map((issue) => `第 ${issue.page} 页${issue.message}`).join('；')}`];
    else logs = [...logs, '格式自检通过，未发现明显分页留白或越界文字。'];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function runExpandOnly() {
    const successfulTargets = leafWordStats()
      .filter(({ item, content }) => sections[item.id]?.status === 'success'
        && (!expandTargetItemIds.size || expandTargetItemIds.has(item.id))
        && String(content || '').trim());
    if (!successfulTargets.length) {
      throw new Error(expandTargetItemIds.size ? '已选择的小节没有可继续扩写的已生成正文' : '没有可继续扩写的已生成正文小节，请先生成正文');
    }

    let currentWords = countExpansionTargetWords();
    expansionStartWords = currentWords;
    contentStats.phase = 'expanding';
    contentStats.expansion_total = successfulTargets.length;
    contentStats.expansion_completed = 0;
    contentStats.expansion_failed = 0;
    expansionCompletedItemIds.clear();
    if (resume) {
      for (const { item } of successfulTargets) {
        if (touchedItemIds.has(item.id)) expansionCompletedItemIds.add(item.id);
      }
      contentStats.expansion_completed = expansionCompletedItemIds.size;
      if (contentRuntime.expansion_text_complete) {
        for (const id of contentRuntime.expansion_failed_item_ids) {
          expansionFailedItemIds.add(id);
          expansionCompletedItemIds.add(id);
        }
        contentStats.expansion_completed = expansionCompletedItemIds.size;
        contentStats.expansion_failed = expansionFailedItemIds.size;
        logs = [...logs, '已恢复完成的扩写正文，继续后续检查。'];
        return;
      }
    }
    expansionFailedItemIds.clear();
    logs = [...logs, minimumWords > 0
      ? `开始继续扩写，当前 ${currentWords}/${minimumWords} 字。`
      : `开始继续扩写，将按段落评估 ${successfulTargets.length} 个已生成小节。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    if (minimumWords > 0) {
      while (currentWords < minimumWords) {
        const expansionResult = await runExpansionWorkerPool(currentWords);
        currentWords = expansionResult.currentWords;
        pauseIfRequested('继续扩写已暂停，可导出当前已完成内容，稍后继续。');
        if (!expansionResult.launchedCount) {
          throw new Error(`没有可扩写的成功正文小节，无法达到目标字数（当前 ${currentWords}/${minimumWords} 字）`);
        }
        if (expansionResult.completesCycle) {
          const expansionCycleStartWords = Number.isFinite(contentRuntime.expansion_cycle_start_words)
            ? contentRuntime.expansion_cycle_start_words
            : currentWords;
          if (currentWords <= expansionCycleStartWords && currentWords < minimumWords) {
            throw new Error(`继续扩写已覆盖一轮可选小节，但总字数没有增长，无法达到目标字数（当前 ${currentWords}/${minimumWords} 字）`);
          }
          syncRuntime({
            expansion_cycle_item_ids: [],
            expansion_attempted_item_ids: [],
            expansion_cycle_start_words: currentWords,
          });
          if (currentWords >= minimumWords) {
            break;
          }
        }
      }
    } else {
      const expansionResult = await runExpansionWorkerPool(currentWords, { forceOneCycle: true });
      currentWords = expansionResult.currentWords;
      pauseIfRequested('继续扩写已暂停，可导出当前已完成内容，稍后继续。');
      if (!expansionResult.launchedCount) {
        throw new Error('没有可扩写的成功正文小节，请检查所选正文是否为空、是否标注定稿勿动，或是否主要为表格/图片内容');
      }
      syncRuntime({
        expansion_cycle_item_ids: [],
        expansion_attempted_item_ids: [],
        expansion_cycle_start_words: currentWords,
      });
    }

    workspaceStore.updateTechnicalPlan({ contentGenerationRuntime: syncRuntime({
      expansion_text_complete: true, expansion_failed_item_ids: [...expansionFailedItemIds],
    }) });
    logs = [...logs, minimumWords > 0
      ? `继续扩写完成，当前 ${currentWords}/${minimumWords} 字。`
      : `继续扩写完成，当前总字数 ${currentWords} 字。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function planExpandOnlyIllustrationsIfNeeded() {
    if (!expandOnly || (!aiImagesEnabled && !mermaidImagesEnabled && !technicalDiagramEnabled)) {
      return;
    }

    const candidateIds = expandTargetItemIds.size
      ? new Set(expandTargetItemIds)
      : new Set(touchedItemIds);
    const targets = leaves.filter(({ item }) => {
      const content = sections[item.id]?.content || item.content || '';
      return candidateIds.has(item.id) && sections[item.id]?.status === 'success' && String(content || '').trim();
    });
    if (!targets.length) {
      logs = [...logs, '扩写配图跳过：没有本次扩写成功的小节。'];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return;
    }

    refreshRunLimits(targets);
    contentStats.phase = 'planning';
    contentStats.planning_total = targets.length;
    contentStats.planning_completed = 0;
    logs = [...logs, `开始扩写配图编排：${targets.length} 个小节。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    await runItemsWithWorkerPool(targets, contentConcurrency, planOne, isPauseRequested);
    pauseIfRequested('继续扩写已在配图编排阶段暂停，可导出当前已完成内容，稍后继续。');

    if (illustrateEverySection) ensurePrimaryIllustrationPlans(targets);

    const mermaidCandidates = mermaidImagesEnabled ? targets.filter(({ item }) => contentPlans.get(item.id)?.mermaid.needed) : [];
    const technicalDiagramCandidates = technicalDiagramEnabled ? targets.filter(({ item }) => contentPlans.get(item.id)?.diagram.needed) : [];
    const aiImageCandidates = aiImagesEnabled ? targets.filter(({ item }) => contentPlans.get(item.id)?.image.needed) : [];
    const primaryIllustrationType = getPrimaryIllustrationType();
    selectedAiImageIds = selectMandatoryAndOptionalTargets(
      aiImageCandidates.map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'ai' ? primaryIllustrationType : 'none',
      runLimits.maxAiImagesForRun,
      pickDistributedImageTargets,
    );
    selectedTechnicalDiagramIds = selectMandatoryAndOptionalTargets(
      technicalDiagramCandidates
        .map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'diagram' ? primaryIllustrationType : 'none',
      runLimits.maxTechnicalDiagramsForRun,
      pickDistributedTechnicalDiagramTargets,
    );
    const selectedMermaidIds = selectMandatoryAndOptionalTargets(
      mermaidCandidates.map((context) => ({ ...context, plan: contentPlans.get(context.item.id) })),
      illustrateEverySection && primaryIllustrationType === 'mermaid' ? primaryIllustrationType : 'none',
      runLimits.maxMermaidImagesForRun,
      pickDistributedMermaidTargets,
    );
    aiImageTargets = targets.filter(({ item }) => selectedAiImageIds.has(item.id));
    technicalDiagramTargets = targets.filter(({ item }) => selectedTechnicalDiagramIds.has(item.id));
    mermaidImageTargets = targets.filter(({ item }) => selectedMermaidIds.has(item.id));
    retainOneIllustrationPerItem();
    imageStats.ai.planned = aiImageTargets.length;
    imageStats.ai.skipped += Math.max(0, aiImageCandidates.length - aiImageTargets.length);
    imageStats.mermaid.planned = mermaidImageTargets.length;
    imageStats.mermaid.skipped += Math.max(0, mermaidCandidates.length - mermaidImageTargets.length);
    imageStats.diagram.planned = technicalDiagramTargets.length;
    imageStats.diagram.skipped += Math.max(0, technicalDiagramCandidates.length - technicalDiagramTargets.length);
    const mermaidImageIds = new Set(mermaidImageTargets.map(({ item }) => item.id));
    const technicalDiagramIds = new Set(technicalDiagramTargets.map(({ item }) => item.id));
    persistContentPlans(targets, ({ item }) => {
      return [
        selectedAiImageIds.has(item.id) ? 'ai' : null,
        technicalDiagramIds.has(item.id) ? 'diagram' : null,
        mermaidImageIds.has(item.id) ? 'mermaid' : null,
      ].filter(Boolean);
    });
    logs = [...logs, `扩写配图编排完成：AI 图 ${aiImageTargets.length} 张，技术图谱 ${technicalDiagramTargets.length} 张，Mermaid 图 ${mermaidImageTargets.length} 张。`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function repairConsistencySection({ context, conflicts }) {
    const { item } = context;
    let currentContent = sections[item.id]?.content || item.content || '';
    if (preserveDraft(currentContent)) {
      return { appliedCount: 0, failed: true, errors: ['本节标注了保留原稿，请人工核对冲突。'] };
    }
    let failures = [];
    let appliedTotal = 0;

    for (let attempt = 1; attempt <= CONSISTENCY_REPAIR_MAX_ATTEMPTS; attempt += 1) {
      if (isPauseRequested()) {
        return { appliedCount: appliedTotal, failed: false, paused: true };
      }

      try {
        const response = await textBatch.collectJsonResponse({
          messages: buildConsistencyRepairMessages({
            context,
            conflicts,
            globalFactsText,
            bidAnalysisFactsText,
            currentContent,
            attempt,
            failures,
          }),
          temperature: 0.1,
          logTitle: `一致性修复-${item.id}-${item.title || '未命名章节'}`,
          progressLabel: '正文一致性修复',
          failureMessage: '模型返回的正文一致性修复结果格式无效',
          normalizer: (value) => normalizeConsistencyRepairResponse(value, item.id),
          validator: validateConsistencyRepairResponse,
          repairMessagesBuilder: (contextForRepair) => buildConsistencyRepairJsonRepairMessages(contextForRepair, item.id),
          max_retries: 1,
        });

        if (isStopRequested()) return { appliedCount:appliedTotal, paused:true };
        if (!response.patches.length) {
          failures = ['模型未返回可应用的 patches'];
        } else {
          const result = applyConsistencyRepairPatches(currentContent, response.patches);
          if (result.appliedCount > 0) {
            const overview = overviewFor(item);
            if (overview) checkGeneratedOverview(normalizeLeafContentForSave(result.content,item), overview);
            currentContent = result.content;
            appliedTotal += result.appliedCount;
            rememberTouchedItem(item.id);
            saveSection(item, { status: 'success', content: currentContent, error: undefined }, currentContent, { logs });
          }
          if (!result.errors.length) {
            return { appliedCount: appliedTotal, failed: false, paused: false };
          }
          failures = result.errors;
        }
      } catch (error) {
        failures = [error.message || '模型返回无效'];
      }

      logs = [...logs, `一致性修复第 ${attempt}/${CONSISTENCY_REPAIR_MAX_ATTEMPTS} 次未完成：${item.id} ${item.title || '未命名章节'}，${failures.join('；')}。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    }

    return { appliedCount: appliedTotal, failed: true, paused: false, errors: failures };
  }

  let auditedOutline;
  async function runConsistencyAuditIfEnabled(options = {}) {
    if (!enableConsistencyAudit) {
      logs = [...logs, '全文一致性审计未启用，跳过审计阶段。'];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return { ran: false, fixedCount: 0, failedCount: 0 };
    }

    const id = options.targetItemId || targetItemId;
    const within = options.targetItemIds || (id ? new Set([id]) : undefined);
    const current = () => {
      const saved = workspaceStore.loadTechnicalPlan();
      return { ...storedPlan, outlineData, contentGenerationSections:sections, consistencyTask:saved.consistencyTask,
        contentGenerationOptions:{ ...storedPlan.contentGenerationOptions, overviewOverrides:saved.contentGenerationOptions?.overviewOverrides } };
    };
    const index = prepareReview(current(), aiService, within, sources);
    const repairTargets = [];
    const auditGroups = index.groups;
    contentStats.phase = 'auditing';
    Object.assign(contentStats, {
      audit_group_total:auditGroups.length, audit_group_completed:0, audit_conflict_total:0,
      audit_fix_total:0, audit_fix_completed:0, audit_fix_failed:0,
      audit_reused:index.reused.length, audit_submitted:index.count, audit_extracted:index.extracted,
    });
    const progress = () => updateTask({
      status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot(),
    }, workspaceStore.loadTechnicalPlan());
    workspaceStore.updateTechnicalPlan({ contentGenerationRuntime: syncRuntime({ phase: 'auditing' }) });
    logs = [...logs, `${options.reaudit ? '一致性复审' : '一致性审计'}：复用 ${index.reused.length} 节，送审 ${index.count} 节，共 ${auditGroups.length} 组。本地更新 ${index.extracted} 节事实。`];
    progress();
    await runItemsWithWorkerPool(auditGroups, contentConcurrency, async group => {
      const result = await reviewGroup(textBatch, group, sources);
      if (isStopRequested()) return;
      repairTargets.push(...result.conflicts);
      contentStats.audit_conflict_total = repairTargets.length;
      contentStats.audit_group_completed++;
      const note = result.failed ? '复核失败，请在综合质量报告查看未完成章节' :
        `${result.conflicts.length} 节有冲突，${result.unverified} 节引文无法核验`;
      logs = [...logs, `一致性审计第 ${group.index}/${group.total} 组，${note}。`];
      saveGenerationReview(workspaceStore, index, logs.slice(-1));
      progress();
    }, isPauseRequested);
    pauseIfRequested('正文生成已在一致性审计阶段暂停，继续后复用已通过的章节。');

    contentStats.audit_fix_total = repairTargets.length;
    if (repairTargets.length) {
      logs = [...logs, `一致性审计发现 ${repairTargets.length} 个冲突小节，开始局部修复，并发 ${contentConcurrency}。`];
      progress();
    }
    const repaired = new Set();
    let fixedCount = 0;
    await runItemsWithWorkerPool(repairTargets, contentConcurrency, async (target) => {
      const item = target.context.item;
      try {
        const result = await repairConsistencySection(target);
        if (result.appliedCount > 0) {
          fixedCount += 1;
          if (!result.failed && !result.paused) repaired.add(item.id);
          logs = [...logs, `一致性修复完成：${item.id} ${item.title || '未命名章节'}，应用 ${result.appliedCount} 个局部替换。`];
        }
        if (result.failed) {
          contentStats.audit_fix_failed += 1;
          logs = [...logs, `一致性修复需人工核对：${item.id} ${item.title || '未命名章节'}，${(result.errors || []).join('；') || '未能唯一定位替换内容'}。`];
        }
      } catch (error) {
        contentStats.audit_fix_failed += 1;
        logs = [...logs, `一致性修复失败：${item.id} ${item.title || '未命名章节'}，${error.message || '模型返回无效'}。`];
      } finally {
        contentStats.audit_fix_completed += 1;
        updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      }
    }, isPauseRequested);

    pauseIfRequested('正文生成已在一致性修复阶段暂停，可导出当前已完成内容，稍后继续。');

    // 修复改变了原文。只重取这些章节的事实，修复记录不可冒充新稿已通过模型核验。
    const latest = current();
    const finalIndex = fixedCount ? prepareReview(latest, aiService, within, sources) : index;
    for (const itemId of repaired) {
      const context = finalIndex.contexts.get(itemId);
      if (context) {
        context.row.status = 'repaired';
        delete context.row.findings;
      }
    }
    const summary = reviewSummary(latest, finalIndex);
    contentStats.audit_cross_chapter = summary.differences;
    logs = [...logs, ...summary.logs];
    saveGenerationReview(workspaceStore, finalIndex, summary.logs, true);
    auditedOutline = outlineData;
    progress();
    return { ran:true, fixedCount, failedCount:contentStats.audit_fix_failed };
  }

  function getCurrentSuccessfulContent(item) {
    const currentPlan = workspaceStore.loadTechnicalPlan() || {};
    const currentSections = currentPlan.contentGenerationSections || sections;
    const section = currentSections[item.id] || {};
    return canIllustrate(section) ? String(section.content || '') : '';
  }

  async function runAiIllustration(context) {
    const { item } = context;
    const contentPlan = contentPlans.get(item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
    const baseContent = getCurrentSuccessfulContent(item);

    if (!baseContent.trim()) {
      imageStats.ai.skipped += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, `跳过 AI 配图：${item.id} ${item.title || '未命名章节'}，正文未成功生成。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return;
    }

    imageStats.ai.attempted += 1;
    logs = [...logs, `开始 AI 配图：${item.id} ${contentPlan.image.title}`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    try {
      const generatedImage = await generateImageWithRetry(aiService, {
        signal: taskControl?.signal,
        title: contentPlan.image.title,
        logTitle: `AI生图-${item.id}-${contentPlan.image.title || item.title || '未命名章节'}`,
        prompt: contentPlan.image.prompt,
        style: requestedImageStyle || contentPlan.image.style,
      }, {
        interrupted: isPauseRequested,
        onRetry(message) {
          logs = [...logs, `${item.id} ${message}`];
          updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
        },
      });
      if (isStopRequested()) return;
      await assertGeneratedImageSaved(generatedImage, 'AI 配图');
      const content = appendGeneratedImageMarkdown(baseContent, contentPlan.image, generatedImage);
      imageStats.ai.success += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, `AI 配图完成：${item.id} ${contentPlan.image.title}`];
      saveSection(item, { status: 'success', content, error: undefined }, content, { logs });
    } catch (imageError) {
      if (isPauseRequested()) return;
      imageStats.ai.failed += 1;
      contentStats.illustration_completed += 1;
      const message = `AI 配图失败：${imageError.message || '生图失败'}`;
      logs = [...logs, `${message}（${item.id} ${contentPlan.image.title}），已保留正文，需重试本小节。`];
      saveSection(item, { status: 'error', content: baseContent, error: message }, baseContent, { logs });
    }
  }

  async function runMermaidIllustration(context) {
    const { item } = context;
    const contentPlan = contentPlans.get(item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
    const baseContent = getCurrentSuccessfulContent(item);

    if (!baseContent.trim()) {
      imageStats.mermaid.skipped += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, `跳过 Mermaid 配图：${item.id} ${item.title || '未命名章节'}，正文未成功生成。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return;
    }

    imageStats.mermaid.attempted += 1;
    logs = [...logs, `开始校验 Mermaid 配图：${item.id} ${contentPlan.mermaid.title}`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    const mermaidResult = await prepareRenderableMermaidPlan({
      generationOptions,
      aiService,
      context,
      projectOverview,
      selectedFactsText: resolveSelectedFactsText(contentPlan, chapterFacts),
      regenerateRequirement,
      mermaidPlan: contentPlan.mermaid,
    });
    if (mermaidResult.ok) {
      const content = appendMermaidImageMarkdown(baseContent, mermaidResult.plan);
      imageStats.mermaid.success += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, mermaidResult.attempts > 0
        ? `Mermaid 配图已修复并完成：${item.id} ${mermaidResult.plan.title}（修复 ${mermaidResult.attempts} 轮）`
        : `Mermaid 配图完成：${item.id} ${mermaidResult.plan.title}`];
      saveSection(item, { status: 'success', content, error: undefined }, content, { logs });
    } else {
      imageStats.mermaid.failed += 1;
      contentStats.illustration_completed += 1;
      const message = `Mermaid 配图失败：${mermaidResult.error || '渲染失败'}`;
      logs = [...logs, `${message}（${item.id} ${contentPlan.mermaid.title}），已保留正文，需重试本小节。`];
      saveSection(item, { status: 'error', content: baseContent, error: message }, baseContent, { logs });
    }
  }

  async function runTechnicalDiagramIllustration(context) {
    const { item, parentChapters, siblingChapters } = context;
    const contentPlan = contentPlans.get(item.id) || normalizeContentPlan({}, allowedKnowledgeItemIds, allowedFactTitles);
    const baseContent = getCurrentSuccessfulContent(item);

    if (!baseContent.trim()) {
      imageStats.diagram.skipped += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, `跳过技术图谱：${item.id} ${item.title || '未命名章节'}，正文未成功生成。`];
      updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      return;
    }

    if (!technicalDiagramService?.generateDiagram) {
      imageStats.diagram.skipped += 1;
      contentStats.illustration_completed += 1;
      const message = '技术图谱服务不可用';
      logs = [...logs, `技术图谱失败：${item.id} ${item.title || '未命名章节'}，${message}。`];
      saveSection(item, { status: 'error', content: baseContent, error: message }, baseContent, { logs });
      return;
    }

    imageStats.diagram.attempted += 1;
    logs = [...logs, `开始生成技术图谱：${item.id} ${contentPlan.diagram.title}`];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    try {
      const diagramStructure = await aiService.collectJsonResponse({
        messages: buildTechnicalDiagramMessages({
          chapter: item,
          parentChapters,
          siblingChapters,
          projectOverview,
          selectedFactsText: resolveSelectedFactsText(contentPlan, chapterFacts),
          regenerateRequirement,
          diagramPlan: contentPlan.diagram,
          baseContent,
        }),
        temperature: 0.25,
        logTitle: `技术图谱-${item.id}-${contentPlan.diagram.title || item.title || '未命名章节'}`,
        progressLabel: '技术图谱结构生成',
        failureMessage: '模型返回的技术图谱结构无效',
        normalizer: (value) => normalizeTechnicalDiagramStructure(value, contentPlan.diagram),
        validator: validateTechnicalDiagramStructure,
        max_retries: 1,
      });
      const generatedDiagram = technicalDiagramService.generateDiagram(diagramStructure);
      await assertGeneratedImageSaved(generatedDiagram, '技术图谱');
      const content = appendTechnicalDiagramMarkdown(baseContent, contentPlan.diagram, generatedDiagram);
      imageStats.diagram.success += 1;
      contentStats.illustration_completed += 1;
      logs = [...logs, `技术图谱完成：${item.id} ${contentPlan.diagram.title}`];
      saveSection(item, { status: 'success', content, error: undefined }, content, { logs });
    } catch (error) {
      imageStats.diagram.failed += 1;
      contentStats.illustration_completed += 1;
      const message = `技术图谱失败：${error.message || '生成失败'}`;
      logs = [...logs, `${message}（${item.id} ${contentPlan.diagram.title}），已保留正文，需重试本小节。`];
      saveSection(item, { status: 'error', content: baseContent, error: message }, baseContent, { logs });
    }
  }

  function remainingImageBudget(kind) {
    const marker = new RegExp('<!--\\s*yibiao-illustration:' + kind + '\\s*-->', 'gi');
    const retained = leaves.reduce((sum, {item}) =>
      sum + ((sections[item.id]?.content || item.content || '').match(marker) || []).length, 0);
    const cap = kind === 'html' ? maxHtmlImages : Math.round(Number.isFinite(requestedMaxImages) ? requestedMaxImages : 6);
    return Math.max(0, cap - retained);
  }

  async function runIllustrations() {
    const candidates = leaves.filter(({item})=>(!targetItemId || item.id===targetItemId) && (!expandOnly || expandTargetItemIds.has(item.id)));
    // 单节重写只覆盖本次任务。正文生成失败或恢复时已有图，均不可重绘旧正文。
    if (singleFigure) {
      const ctx = candidates[0];
      if (!ctx || singleFigure.format==='none' || !canIllustrate(sections[ctx.item.id])) return;
      const base = getCurrentSuccessfulContent(ctx.item);
      if (!base || containsImageForWord(base)) return;
      const profile = chooseVector(ctx.item.title,base,undefined,priority,ctx);
      const target = {...ctx,profile};
      return singleFigure.format==='visio'
        ? executeIllustrationQueue(candidates,[],[],[{...target,visioMode:singleFigure.kind}])
        : executeIllustrationQueue(candidates,[{...target,svgMode:singleFigure.kind}],[],[]);
    }
    // 逐节指定配图的概述独立于全篇配图比例。
    const summaryTargets = candidates.filter(({item})=>overviewFor(item)?.figure && (touchedItemIds.has(item.id) || figureFailure(sections[item.id]))
      && canIllustrate(sections[item.id]) && !containsImageForWord(getLeafContentForWords(item)));
    const summaryVisio = visioEnabled && !svgEnabled ? summaryTargets : [];
    const summarySvg = summaryVisio.length ? [] : summaryTargets;
    if (noFigures && !summaryTargets.length) return;
    const scoped = noFigures ? [] : candidates.filter(ordinary);
    const forceSvg = svgEnabled && singleDirection?.flowTable;
    const mixed = svgEnabled && visioEnabled && !forceSvg && priority !== 'chapter';
    const vectors = svgEnabled || visioEnabled;
    const otherTargets = new Set([...aiImageTargets, ...technicalDiagramTargets, ...mermaidImageTargets].map(t => t.item.id));
    const ranked = scoped.map((ctx, index) => {
      const { item } = ctx;
      const text = getLeafContentForWords(item);
      const hasFigure = containsImageForWord(text);
      const chosen = priority === 'chapter' && generationOptions.visioChapters?.[item.id] === item.title;
      const plan = contentPlans.get(item.id) || storedContentPlans[item.id]?.plan;
      const profile = vectors ? chooseVector(item.title, text, plan, priority, ctx) : undefined;
      const required = chosen || illustrateEverySection || figureFailure(sections[item.id]) || !!singleDirection?.wantsFigure;
      const other = otherTargets.has(item.id) || (htmlImagesEnabled && plan?.illustration_needed);
      const score = profile ? profile.score : figures.score(item.title, text);
      const worthDrawing = vectors ? profile.needed || other :
        scoped.length === 1 || generationOptions.imageQuantity == null || score || plan?.illustration_needed;
      const eligible = canIllustrate(sections[item.id]) && (required || worthDrawing);
      return { ctx, index, score, chosen, required, eligible, hasFigure, profile };
    });
    const free = Math.max(0, figures.slots(scoped.length, illustrateEverySection ? 100 : generationOptions.imageQuantity)
      - ranked.filter(row => row.hasFigure).length);
    const queue = selectSections(ranked, free).map(({ctx, profile, required, chosen}) => {
      const allowVector = Boolean(profile && (required || profile.needed));
      const prefersVisio = allowVector && visioEnabled && !forceSvg &&
        (priority === 'chapter' ? chosen : onlyVisio || profile.format === 'visio');
      return { ...ctx, profile, allowVector, prefersVisio, vectorChoice: mixed ? profile : undefined };
    });
    // 先保留 Visio 名额，再依次安排其他已启用的策略和剩余 SVG，避免同一小节重复出图。
    const preferredIds = new Set(queue.filter(row => row.prefersVisio).map(row => row.item.id));
    const allowed = new Set(forceSvg ? [] : queue.map(({item}) => item.id).filter(id => !preferredIds.has(id)));
    const eligible = ({item})=>allowed.has(item.id);
    aiImageTargets = aiImageTargets.filter(eligible);
    technicalDiagramTargets = technicalDiagramTargets.filter(eligible);
    mermaidImageTargets = mermaidImageTargets.filter(eligible);
    const aiBudget = remainingImageBudget('ai');
    aiImageTargets = aiImageTargets.slice(0,aiBudget);
    const htmlBudget = htmlImagesEnabled ? remainingImageBudget('html') : 0;
    const htmlCandidates = htmlBudget && !forceSvg ? queue
      .map(({ item, profile }) => {
        if (preferredIds.has(item.id)) return null;
        const content = getCurrentSuccessfulContent(item);
        if (!((!targetItemId || item.id === targetItemId)
          && (!expandOnly || !expandTargetItemIds.size || expandTargetItemIds.has(item.id))
          && content && !/<!--\s*yibiao-illustration:html\s*-->/i.test(content))) return null;
        const storedContentPlan = normalizeStoredContentPlan(storedContentPlans[item.id]);
        if (!illustrateEverySection && !storedContentPlan?.plan?.illustration_needed && !svgEnabled) return null;
        if ([...aiImageTargets,...technicalDiagramTargets,...mermaidImageTargets].some(t=>t.item.id===item.id)) return null;
        const plan = planHtmlChart(item.title, content);
        return plan ? { item, plan, profile } : null;
      }).filter(Boolean) : [];
    const htmlTargetIds = new Set([...htmlCandidates]
      .sort((left, right) => right.plan.score - left.plan.score)
      .slice(0, targetItemId ? Math.min(1,htmlBudget) : htmlBudget)
      .map(({ item }) => item.id));
    const htmlTargets = htmlCandidates.filter(({ item }) => htmlTargetIds.has(item.id));
    const reserved = new Set([...aiImageTargets,...technicalDiagramTargets,...mermaidImageTargets,...htmlTargets].map(t=>t.item.id));
    const visioTargets = visioEnabled && !forceSvg
      ? queue.filter(({item, allowVector, prefersVisio}) => prefersVisio ||
        (allowVector && priority !== 'chapter' && !svgEnabled && !reserved.has(item.id)))
      : [];
    visioTargets.push(...summaryVisio);
    for (const { item } of visioTargets) reserved.add(item.id);
    const svgTargets = [...summarySvg, ...(svgEnabled ? queue.filter(t=>t.allowVector && !reserved.has(t.item.id)) : [])];
    await executeIllustrationQueue(candidates, svgTargets, htmlTargets, visioTargets);
  }

  // 直接使用失败记录里的图种，不再按全篇比例排名，也不允许其他小节占用名额。
  async function retrySelectedFigures() {
    const targets = leaves.filter(retryPending);
    const visioTargets = [];
    const svgTargets = [];
    const htmlTargets = [];
    const aiLimit = remainingImageBudget('ai');
    const htmlLimit = remainingImageBudget('html');
    for (const context of targets) {
      const { item } = context;
      const { kind, svgMode, visioMode } = retryItems.get(item.id);
      const plan = normalizeStoredContentPlan(storedContentPlans[item.id])?.plan;
      if (plan) contentPlans.set(item.id, plan);
      if (kind === 'visio') {
        visioTargets.push({...context,visioMode});
        continue;
      }
      if (kind === 'svg') {
        svgTargets.push({ item, svgMode });
        continue;
      }
      if (kind === 'html' && generationOptions.useHtmlImages) {
        const chart = planHtmlChart(item.title, getCurrentSuccessfulContent(item));
        if (chart && htmlTargets.length < htmlLimit) {
          htmlTargets.push({ item, plan:chart });
          continue;
        }
      }
      if (kind === 'ai' && plan?.image.needed && requestedAiImages && imageAvailability.available && aiImageTargets.length < aiLimit) {
        aiImageTargets.push(context);
        continue;
      }
      if (kind === 'mermaid' && plan?.mermaid.needed && (generationOptions.useMermaidImages ?? generationOptions.use_mermaid_images)) {
        mermaidImageTargets.push(context);
        continue;
      }
      if (kind === 'diagram' && plan?.diagram.needed && (generationOptions.useTechnicalDiagrams ?? generationOptions.use_technical_diagrams)
          && technicalDiagramService?.generateDiagram && aiService.isSkillEnabled?.('technical-diagram')) {
        technicalDiagramTargets.push(context);
        continue;
      }
      const reason = kind === 'visio' ? '请开启 Visio 配图并将配图比例设为大于零' :
        kind === 'ai' && !imageAvailability.available ? '生图模型不可用' :
        (kind === 'ai' && aiImageTargets.length >= aiLimit) || (kind === 'html' && htmlTargets.length >= htmlLimit)
          ? '已达配图上限' : '原配图方案不可用';
      const message = sections[item.id].error.split(/[：:]/)[0] + '：' + reason + '，请在配图与版本中处理。';
      logs = [...logs, item.id + ' ' + message];
      saveSection(item, { status:'error', error:message });
    }
    await executeIllustrationQueue(targets, svgTargets, htmlTargets, visioTargets);
  }

  async function executeIllustrationQueue(candidates, svgTargets, htmlTargets, visioTargets) {
    imageStats.visio.planned = visioTargets.length;
    imageStats.svg.planned = svgTargets.length;
    imageStats.html.planned = htmlTargets.length;
    imageStats.ai.planned = aiImageTargets.length;
    imageStats.diagram.planned = technicalDiagramTargets.length;
    imageStats.mermaid.planned = mermaidImageTargets.length;
    const illustrationTotal = visioTargets.length + svgTargets.length + aiImageTargets.length + technicalDiagramTargets.length + mermaidImageTargets.length + htmlTargets.length;
    contentStats.phase = 'illustrating';
    contentStats.illustration_total = illustrationTotal;
    contentStats.illustration_completed = 0;
    logs = [...logs, illustrationTotal
      ? `开始配图：Visio 图 ${visioTargets.length} 张，SVG 图 ${svgTargets.length} 张，HTML 图 ${htmlTargets.length} 张，AI 生图 ${aiImageTargets.length} 张，技术图谱 ${technicalDiagramTargets.length} 张，Mermaid 图 ${mermaidImageTargets.length} 张。`
      : '本次没有需要执行的配图。'];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());

    if (!illustrationTotal) {
      return;
    }

    await runItemsWithWorkerPool(htmlTargets, HTML_IMAGE_CONCURRENCY, async ({ item, plan, profile }) => {
      const baseContent = getCurrentSuccessfulContent(item);
      const chartType = plan.type;
      imageStats.html.attempted += 1;
      try {
        const result = await generateHtmlIllustration({ app, aiService, figureTheme:generationOptions.figureTheme, figureStyle:generationOptions.figureStyle, signal:taskControl?.signal, title: item.title, content: baseContent, chartType, itemId: item.id, focusText: plan.anchor });
        await assertGeneratedImageSaved(result, 'HTML 配图');
        const caption = result.fallback
          ? `${singleLine(item.title)}正文要点图`
          : singleLine(item.title).includes(chartType) ? singleLine(item.title) : `${singleLine(item.title)}${chartType}`;
        const content = insertHtmlChart(baseContent, plan, result.asset_url, caption);
        imageStats.html.success += 1;
        contentStats.illustration_completed += 1;
        logs = [...logs, result.fallback
          ? `HTML 原图多次生成失败，已自动改用正文摘录信息图：${item.id}（原因：${result.fallback_reason}；仅呈现原文要点，插在相关段落后）。`
          : `HTML 配图完成：${item.id} ${chartType}（依据：${plan.evidence.join('、')}；插在相关段落后）${result.layout_warnings?.length ? `；排版提示：${result.layout_warnings.join('；')}` : ''}`];
        saveSection(item, { status: 'success', content, error: undefined }, content, { logs });
      } catch (error) {
        imageStats.html.failed += 1;
        contentStats.illustration_completed += 1;
        logs = [...logs, `HTML 配图失败：${item.id} ${error.message || '生成失败'}，已保留正文。`];
        saveSection(item, { status: 'error', content: baseContent, error: 'HTML 配图失败：' + (error.message || '生成失败') }, baseContent, { logs });
        if (svgEnabled && !isStopRequested()) {
          svgTargets.push({ item, profile });
          imageStats.svg.planned += 1;
          contentStats.illustration_total += 1;
        }
      }
    }, isPauseRequested);
    // 不同类型按顺序执行，避免同一章节的正文更新互相覆盖。
    await runItemsWithWorkerPool(aiImageTargets, AI_IMAGE_CONCURRENCY, runAiIllustration, isPauseRequested);
    await runItemsWithWorkerPool(technicalDiagramTargets, TECHNICAL_DIAGRAM_CONCURRENCY, runTechnicalDiagramIllustration, isPauseRequested);
    await runItemsWithWorkerPool(mermaidImageTargets, MERMAID_IMAGE_CONCURRENCY, runMermaidIllustration, isPauseRequested);

    await runItemsWithWorkerPool(visioTargets, SVG_IMAGE_CONCURRENCY, async ({ item, vectorChoice, profile, visioMode }) => {
      const base = getCurrentSuccessfulContent(item);
      if (!base) return;
      imageStats.visio.attempted++;
      try {
        const figure = await visio.drawVisio({ app, aiService, outline: outlineData.outline, settings: visioMode ? {...vector.visio,type:visioMode} : vector.visio, title: item.title, content: base, profile, direction:singleDirection?.direction, signal: taskControl?.signal });
        if (isStopRequested()) return;
        const content = base.trimEnd() + '\n\n<!-- yibiao-illustration:visio -->\n![' + figure.title + '](' + figure.url + ')';
        logs = [...logs, item.id + ' Visio 智能生成 · ' + figure.kind + (vectorChoice ? '（' + vectorChoice.reason + '）' : '')];
        imageStats.visio.success++;
        contentStats.illustration_completed++;
        saveSection(item, { status: 'success', content, error: undefined }, content, { logs });
      } catch (error) {
        if (isStopRequested()) return;
        imageStats.visio.failed++;
        contentStats.illustration_completed++;
        const message = 'Visio 配图失败：' + error.message;
        // 仅混合分配的普通小节可改用 SVG。指定章节、单图重试和中止均保留原意。
        if (vectorChoice && !taskControl?.signal?.aborted && error.name !== 'AbortError') {
          logs = [...logs, item.id + ' ' + message + '，改用 SVG。'];
          svgTargets.push({ item, profile, vectorChoice: { reason: 'Visio 失败后改用 SVG' } });
          imageStats.svg.planned++;
          contentStats.illustration_total++;
          return;
        }
        logs = [...logs, item.id + ' ' + message + '，已保留正文。'];
        saveSection(item, { status: 'error', content: base, error: message }, base, { logs });
      }
    }, isPauseRequested);

    // 按目录顺序选图，保留原来的评分优先级、并发和配图数量。
    let layoutPlan;
    if (svgTargets.length) {
      const profiles = new Map(svgTargets.map(({item, profile}) => [item.id, profile]));
      layoutPlan = figures.planLayouts(candidates.filter(({item}) => profiles.has(item.id))
        .map(({item}) => ({id:item.id, title:item.title, content:getLeafContentForWords(item), preferred: profiles.get(item.id)?.svgKind})));
    }
    await runItemsWithWorkerPool(svgTargets, SVG_IMAGE_CONCURRENCY, async ({item, svgMode, vectorChoice, profile})=>{
      const base = getCurrentSuccessfulContent(item);
      if (!base) return;
      imageStats.svg.attempted++;
      try {
        const figure = await figures.draw({app,aiService,outline:outlineData.outline,title:item.title,content:base,chapterPath:profile?.path,layoutPlan,nodeId:item.id,kind:svgMode,theme:blindPolicies.get(item.id)?.mono ? 'mono' : vector.figureTheme,style:vector.figureStyle,detail:vector.visio.detail,direction:singleDirection?.direction,participants:singleDirection?.participants,signal:taskControl?.signal});
        if (isStopRequested()) return;
        imageStats.svg.success++;
        contentStats.illustration_completed++;
        if (vectorChoice) logs = [...logs, item.id + ' SVG（' + vectorChoice.reason + '）'];
        const content = figures.append(base,figure);
        saveSection(item,{status:'success',content,error:undefined},content,{logs});
      } catch(error) {
        if (isStopRequested()) return;
        imageStats.svg.failed++;
        contentStats.illustration_completed++;
        if (retryFigures) logs = [...logs, item.id + ' SVG 配图失败，保留正文。' + error.message];
        saveSection(item,{status:'error',content:base,error:'SVG 配图失败：'+error.message},base,{logs});
      }
    },isPauseRequested);
    pauseIfRequested('正文生成已在配图阶段暂停，可导出当前已完成内容，稍后继续。');

    logs = [...logs, '配图阶段完成。'];
    updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
  }

  async function runStandardGeneration() {
    if (expandOnly) {
      await runExpandOnly();
      pauseIfRequested('继续扩写已在一致性审计前暂停，可导出当前已完成内容，稍后继续。');
      await runConsistencyAuditIfEnabled({ targetItemIds: expandTargetItemIds });
      await planExpandOnlyIllustrationsIfNeeded();
    } else if (tasksToRun.length) {
      if (targetItemId) {
        await prepareSingleSectionPlan();
        pauseIfRequested('正文生成已在正文编排后暂停，可导出当前已完成内容，稍后继续。');
        await runItemsWithWorkerPool(tasksToRun, contentConcurrency, runOne, isPauseRequested);
        pauseIfRequested('正文生成已在正文生成阶段暂停，可导出当前已完成内容，稍后继续。');
      } else {
        await planAll();
        pauseIfRequested('正文生成已在正文编排后暂停，可导出当前已完成内容，稍后继续。');
        allocatePendingWords();
        await runEarlyContentProbeIfNeeded();
        if (tasksToRun.length) {
          if (minimumWords) allocatePendingWords();
          await runItemsWithWorkerPool(tasksToRun, contentConcurrency, runOne, isPauseRequested);
          pauseIfRequested('正文生成已在正文生成阶段暂停，可导出当前已完成内容，稍后继续。');
        }
      }
    }

    if (expandOnly) {
      // 扩写模式的配图目标已由 planExpandOnlyIllustrationsIfNeeded 设置。
    } else if (!targetItemId) {
      const priorLimitFailure = !tasksToRun.length && /字数修复未达标/.test(String(storedPlan.contentGenerationTask?.error || ''));
      if (wordCountRepair && minimumWords > 0 && !priorLimitFailure) {
        await ensureMinimumWords();
        pauseIfRequested('正文生成已在最低字数检查后暂停，可导出当前已完成内容，稍后继续。');
      }
      if (!priorLimitFailure) await runConsistencyAuditIfEnabled();
      if (wordCountRepair && minimumWords > 0 && countTotalContentWords() < lower && !priorLimitFailure) {
        logs = [...logs, `一致性修复后总字数低于最低字数，准备重新扩写补足（当前 ${countTotalContentWords()}/${minimumWords} 字）。`];
        updateTask({ status: 'running', progress: progressFor(leaves, sections), logs, stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
        await ensureMinimumWords();
        pauseIfRequested('正文生成已在一致性审计后的最低字数补足阶段暂停，可导出当前已完成内容，稍后继续。');
        await runConsistencyAuditIfEnabled({ reaudit: true });
      }
      if (wordCountRepair && maximumWords > 0 && !priorLimitFailure) await ensureMaximumWords();
      if (priorLimitFailure) {
        contentStats.word_limit_warning = `全文仍超出字数上限 ${Math.max(0, countTotalContentWords() - maximumWords)} 字，请人工复核。`;
        logs = [...logs, '继续上次中断的任务：保留已生成正文，直接执行未完成的配图和版式检查。'];
      }
      refreshIllustrationTargetsFromStoredPlans(new Set(leaves.map(({ item }) => item.id)));
    } else if (!tasksToRun.length) {
      await runConsistencyAuditIfEnabled({ targetItemId });
      refreshIllustrationTargetsFromStoredPlans(new Set([targetItemId]));
    } else {
      await runConsistencyAuditIfEnabled({ targetItemId });
    }

    if (!expandOnly || aiImageTargets.length || technicalDiagramTargets.length || mermaidImageTargets.length || htmlImagesEnabled || svgEnabled || visioEnabled) {
      pauseIfRequested(expandOnly ? '继续扩写已在配图前暂停，可导出当前已完成内容，稍后继续。' : '正文生成已在配图前暂停，可导出当前已完成内容，稍后继续。');
      await runIllustrations();
      pauseIfRequested(expandOnly ? '继续扩写已在完成前暂停，可导出当前已完成内容，稍后继续。' : '正文生成已在完成前暂停，可导出当前已完成内容，稍后继续。');
    }
  }

  try {
    if (retryFigures) {
      await retrySelectedFigures();
    } else if (retryText) {
      if (tasksToRun.length) {
        await planAll();
        pauseIfRequested();
        await runItemsWithWorkerPool(tasksToRun, contentConcurrency, runOne, isPauseRequested);
      }
    } else {
      await runStandardGeneration();
    }
    pauseIfRequested();

    contentStats.phase = 'validating-images';
    const taskChapters = selectedChapters || leaves;
    const validationTargets = taskChapters.filter(({ item }) => sections[item.id]?.status === 'success');
    validationTotal = validationTargets.length;
    let validationUpdate = Date.now();
    updateTask({ stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
    for (const { item } of validationTargets) {
      const section = sections[item.id];
      const content = section.content || item.content || '';
      const imageWarnings = await checkSectionImagesForWord(item, content);
      validationCompleted++;
      if (Date.now() - validationUpdate >= 3000) {
        validationUpdate = Date.now();
        updateTask({ stats: statsSnapshot() }, workspaceStore.loadTechnicalPlan());
      }
      if (!imageWarnings.length) continue;
      const message = `配图校验失败：${imageWarnings[0]}`;
      logs = [...logs, `${item.id} ${item.title || '未命名章节'}：${message}，请重试本小节。`];
      saveSection(item, { status: 'error', content, error: message }, content, { logs });
    }

    if (!failureRetry) await runLayoutCheckIfEnabled();
    pauseIfRequested();
    const retried = [...retryItems.keys()].filter(id => sections[id]?.status === 'success').length;
    if ((auditedOutline && auditedOutline !== outlineData) || (retryText && retried > 0)) {
      const summary = reconcileGenerationReview(workspaceStore);
      if (summary) {
        contentStats.audit_cross_chapter = summary.differences;
        logs = [...logs, ...summary.logs];
      }
    }

    const document = summarizeSections(leaves, sections);
    contentStats.document = document;
    const { failed: failedCount, pending: pendingCount } = selectedChapters ? summarizeSections(taskChapters, sections) : document;
    const finalProgress = progressFor(leaves, sections);
    // 继续扩写失败时旧正文依然有效，不能把它标成待整节重写，也不能据此宣告扩写成功。
    const failedExpansions = expandOnly ? [...expansionFailedItemIds] : [];
    const finalStatus = failedExpansions.length || failedCount || pendingCount ? 'error' : 'success';
    contentStats.phase = 'done';
    const finalWords = countTotalContentWords();
    if ((!failureRetry || (retryText && retried > 0)) && !targetItemId && !expandOnly) {
      delete contentStats.word_limit_warning;
      if (finalWords < lower || (upper && finalWords > upper)) {
        const difference = finalWords < lower ? `低于目标下限 ${minimumWords - finalWords}` : `超过目标上限 ${finalWords - maximumWords}`;
        contentStats.word_limit_warning = `全文 ${finalWords} 字，${difference} 字，偏差超过 10%，请复核篇幅。`;
        logs = [...logs, contentStats.word_limit_warning];
      }
    }
    const failedIds = taskChapters.filter(({ item }) => sections[item.id]?.status === 'error').map(({ item }) => item.id);
    if (failureRetry) contentStats.retry_success = retried;
    const followUp = !retried ? '' : retryFigures ? '，请复核版式' : '，请复核篇幅、一致性、配图和版式';
    const retrySummary = failureRetry ? `${retryFigures ? '配图' : '正文'}重试成功 ${retried}/${retryItems.size} 节${followUp}` : '';
    const finalError = [
      failureRetry && (failedCount || pendingCount) ? retrySummary : '',
      failedExpansions.length ? `${failedExpansions.length} 节扩写失败（${failedExpansions.slice(0, 5).join('、')}${failedExpansions.length > 5 ? '等' : ''}），已保留原正文，请重新选择这些小节扩写` : '',
      pendingCount ? `${pendingCount} 个小节尚未完成` : '',
      failedCount ? `${failedCount} 个小节失败（${failedIds.slice(0, 5).join('、')}${failedCount > 5 ? '等' : ''}），请筛选“生成失败”查看原因，配图异常可在配图管理中处理。` : '',
    ].filter(Boolean).join('。') || undefined;
    const summary = finalError || retrySummary || (expandOnly ? '继续扩写完成' : targetItemId ? '小节重新生成完成' : '正文生成完成');
    const overall = selectedIds ? `全文已完成 ${document.succeeded}/${document.total} 节，${document.failed} 节失败，${document.pending} 节待写。` : '';
    logs = [...logs, `${summary.replace(/。$/, '')}。${overall}`];
    technicalPlan = workspaceStore.updateTechnicalPlan({
      outlineData,
      contentGenerationSections: sections,
      contentGenerationPlans: storedContentPlans,
      contentGenerationRuntime: undefined,
      contentGenerationTask: updateTask({ status: finalStatus, progress: finalProgress, logs, stats: statsSnapshot(), error: finalError, pause_requested: false }),
    });
    updateTask({ status: finalStatus, progress: finalProgress, logs, stats: statsSnapshot(), error: finalError, pause_requested: false }, technicalPlan);
  } catch (error) {
    if (error?.code === 'CONTENT_GENERATION_PAUSED') {
      return;
    }
    if (error?.code === 'CONTENT_GENERATION_STOPPED') {
      return;
    }
    throw error;
  }
}

module.exports = { runContentGenerationTask, stripRepeatedChapterTitle, assertGenerationSettingsMatch };

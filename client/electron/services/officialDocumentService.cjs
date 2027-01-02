const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { dialog } = require('electron');
const { parseDocumentWithConfig, resolveFileParser } = require('./fileService.cjs');
const { getOfficialDocumentDir } = require('../utils/paths.cjs');

const initialInput = {
  documentType: '通知',
  scenario: '',
  issuer: '',
  recipient: '',
  audienceRelation: '下行',
  facts: '',
  tone: '庄重、平实、克制',
  length: '约 800 字',
  needTitle: true,
  needSignature: true,
  specialRequirements: '',
};

const initialState = {
  input: initialInput,
  draft: '',
  review: '',
  prompt: '',
  revisions: [],
  importedFileName: '',
  task: undefined,
  updated_at: '',
};

const documentTypeNotes = {
  通知: '用于下行或平行告知办理、执行、周知事项，重点写清对象、事项、责任、时限。',
  请示: '用于向上级请求指示、批准或支持，坚持一文一事，一般只送一个主送机关。',
  报告: '用于向上级汇报工作、反映情况或答复询问，不夹带请示事项。',
  函: '用于不相隶属机关之间商洽、询问、答复或请求批准，语气平等礼貌。',
  纪要: '用于记载会议主要情况和议定事项，写清会议认为、议定、要求和落实责任。',
  工作方案: '用于专项任务组织实施，重点写目标、任务、步骤、分工和保障。',
  工作总结: '用于阶段工作回顾，写总体情况、做法成效、问题不足和下步安排。',
  讲话稿: '用于会议、活动、座谈发言，可有判断和动员，但必须落到具体工作。',
  调研报告: '用于反映调研结果，结构为背景、现状、问题原因、对策建议。',
  宣传稿: '用于面向公众展示政策、活动或典型，表达可更生动但避免过度拔高。',
};

const validDocumentTypes = new Set(Object.keys(documentTypeNotes));
const validRelations = new Set(['上行', '下行', '平行', '面向公众']);
// 与 createReviewPrompt 的审核依据保持一致。仅调整篇幅、语气等不影响已有检查。
const reviewFields = ['documentType', 'audienceRelation', 'issuer', 'recipient', 'facts'];
const revisionLabels = { draft: '生成版', polish: '润色版', rewrite: '改写版', manual: '手动版' };

function now() {
  return new Date().toISOString();
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeJsonParse(value, fallback) {
  try {
    return JSON.parse(String(value || ''));
  } catch {
    return fallback;
  }
}

function normalizeString(value, maxLength = 20000) {
  return String(value || '').trim().slice(0, maxLength);
}

function normalizeInput(input = {}) {
  const merged = { ...initialInput, ...input };
  return {
    documentType: validDocumentTypes.has(merged.documentType) ? merged.documentType : initialInput.documentType,
    scenario: normalizeString(merged.scenario, 2000),
    issuer: normalizeString(merged.issuer, 500),
    recipient: normalizeString(merged.recipient, 800),
    audienceRelation: validRelations.has(merged.audienceRelation) ? merged.audienceRelation : initialInput.audienceRelation,
    facts: normalizeString(merged.facts, 60000),
    tone: normalizeString(merged.tone, 500) || initialInput.tone,
    length: normalizeString(merged.length, 200) || initialInput.length,
    needTitle: Boolean(merged.needTitle),
    needSignature: Boolean(merged.needSignature),
    specialRequirements: normalizeString(merged.specialRequirements, 2000),
  };
}

function cloneState(state) {
  return {
    ...initialState,
    ...state,
    input: normalizeInput(state?.input),
    task: state?.task,
    draft: String(state?.draft || ''),
    review: String(state?.review || ''),
    prompt: String(state?.prompt || ''),
    revisions: Array.isArray(state?.revisions) ? state.revisions.map(normalizeRevision).filter(Boolean).slice(0, 10) : [],
    importedFileName: normalizeString(state?.importedFileName, 260),
  };
}

function normalizeRevision(revision) {
  if (!revision || typeof revision !== 'object') return null;
  const content = String(revision.content || '');
  if (!content.trim()) return null;
  return {
    id: normalizeString(revision.id, 80) || `revision-${Date.now()}`,
    type: ['draft', 'polish', 'rewrite', 'manual'].includes(revision.type) ? revision.type : 'manual',
    title: normalizeString(revision.title, 120) || '未命名版本',
    summary: normalizeString(revision.summary, 300),
    content,
    created_at: normalizeString(revision.created_at, 60) || now(),
  };
}

function createRevision(type, content, input, summary) {
  return {
    id: `${type}-${randomUUID()}`,
    type,
    title: `${input.documentType}${revisionLabels[type]}`,
    summary: summary || `${input.documentType}｜${input.scenario || '未填写场景'}`,
    content,
    created_at: now(),
  };
}

function appendRevision(revisions, revision) {
  // 同一篇稿件再次手动存档或备份时，保留原有的类型、时间和身份。
  const existing = revision.type === 'manual' && revisions.find(item => item.content === revision.content);
  return [existing || revision, ...revisions.filter(item => item.content !== revision.content)].slice(0, 10);
}

function replaceDraft(state, type, draft, summary) {
  let { revisions } = state;
  if (state.draft.trim() && state.draft !== draft) {
    revisions = appendRevision(revisions, createRevision('manual', state.draft, state.input, '替换前的原稿'));
  }
  return { draft, revisions: appendRevision(revisions, createRevision(type, draft, state.input, summary)) };
}

function recoverInterruptedTask(state) {
  if (state?.task?.status !== 'running') return state;
  return {
    ...state,
    task: {
      ...state.task,
      status: 'error',
      progress: 0,
      message: '上次任务未完成，请重新执行。',
      finished_at: now(),
    },
  };
}

function createPrompt(input) {
  const titleRule = input.needTitle ? '需要标题。' : '如不影响使用，可省略标题。';
  const signatureRule = input.needSignature ? '需要落款和成文日期，日期未知时使用〔日期〕占位。' : '如不影响使用，可省略落款。';
  const rules = [
    '你是党政机关公文和事务文书写作助手，输出中文，文风稳妥、克制、具体、可交付。',
    '先判断文种、行文关系和用途是否匹配；如用户指定文种明显不合适，应在不编造事实的前提下修正结构或简要提示。',
    '不得编造法律法规、文件名称、会议、领导、人名、数字、部门、预算、日期、成果或批复。',
    '正式公文默认包含标题、主送机关、正文、落款和日期；发文字号、附件、抄送、版记仅在用户提供或明确要求时写。',
    '正文优先写事实、任务、责任、时限、反馈路径，再写必要判断。避免空泛套话、机械排比和万能结尾。',
    '请示坚持一文一事，结尾使用“妥否，请批示。”或同类请求语；报告不得夹带“请予批准”。',
    '层次序数按“一、（一）1.（1）”顺序使用，不跳层、不乱序。',
    '输出前自检：文种是否匹配、事实是否具体、判断是否有依据、每段是否有功能、抽象词是否有落点。',
  ];

  return [
    rules.join('\n'),
    '',
    '请根据以下信息起草一份可直接修改使用的公文或机关材料：',
    `文种：${input.documentType}`,
    `使用场景：${input.scenario || '〔请根据材料合理推断〕'}`,
    `发文/讲话主体：${input.issuer || '〔发文机关〕'}`,
    `面向对象/主送机关：${input.recipient || '〔主送机关〕'}`,
    `行文关系：${input.audienceRelation || '〔上行/下行/平行/面向公众〕'}`,
    `材料要点：${input.facts || '〔请补充具体事实、动作、数据、时限、责任主体〕'}`,
    `希望语气：${input.tone || '庄重、平实、克制'}`,
    `篇幅要求：${input.length || '不限，优先完整可用'}`,
    `格式要求：${titleRule}${signatureRule}`,
    `特殊要求：${input.specialRequirements || '无'}`,
    '',
    '输出要求：',
    '1. 先输出完整正文，不要只给提纲。',
    '2. 信息缺失但不影响起草时，用少量方括号占位，例如〔数量〕、〔日期〕。',
    '3. 如关键事实缺失导致文稿不可用，在正文后用“需补充信息”列出最多 5 项。',
    '4. 不输出写作过程和评分表。',
  ].join('\n');
}

function createReviewPrompt(input, draft) {
  return [
    '你是党政机关公文审核助手。请依据 GB/T 9704-2012 核心格式要点、公文文种规则和“降 AI 味”标准，检查以下公文草稿。',
    '',
    '检查边界：',
    '1. 不得编造事实、法规、会议、领导、数字、日期或批复。',
    '2. 只基于用户提供的文种、行文关系、材料要点和草稿内容判断。',
    '3. 重点发现可执行问题，不做泛泛表扬。',
    '',
    `文种：${input.documentType}`,
    `行文关系：${input.audienceRelation}`,
    `发文/讲话主体：${input.issuer || '未填写'}`,
    `面向对象/主送机关：${input.recipient || '未填写'}`,
    `材料要点：${input.facts || '未填写'}`,
    '',
    '请按 Markdown 输出以下栏目：',
    '## 总体判断',
    '- 给出 0-100 分评分和一句话结论。',
    '## 格式与文种问题',
    '- 检查标题、主送机关、正文结构、结尾语、落款日期、附件提示、层次序数、请示/报告/函等文种匹配问题。',
    '## 事实密度与 AI 味',
    '- 指出空泛套话、过度拔高、机械排比、抽象词无落点、万能结尾等问题。',
    '## 修改建议',
    '- 给出可直接执行的修改建议，必要时提供替换句。',
    '',
    '草稿如下：',
    draft,
  ].join('\n');
}

function createPolishPrompt(input, draft) {
  return [
    '你是党政机关公文润色助手。请对以下草稿进行“降 AI 味”和格式修正，输出一版可直接使用的完整正文。',
    '',
    '润色规则：',
    '1. 保留原有事实、数据、主体、时限和责任边界，不新增未提供的信息。',
    '2. 降低空泛套话、机械排比、过度拔高和万能结尾。',
    '3. 每段尽量有明确功能：背景、问题、依据、措施、责任、时限、保障或结尾。',
    '4. 按文种调整语气和结尾：请示不写成报告，报告不夹带批准请求，函保持平等商洽语气。',
    '5. 只输出润色后的完整文稿，不输出说明、清单或评分。',
    '',
    `文种：${input.documentType}`,
    `行文关系：${input.audienceRelation}`,
    `发文/讲话主体：${input.issuer || '未填写'}`,
    `面向对象/主送机关：${input.recipient || '未填写'}`,
    `篇幅要求：${input.length || '不限'}`,
    `特殊要求：${input.specialRequirements || '无'}`,
    '',
    '草稿如下：',
    draft,
  ].join('\n');
}

function createRewritePrompt(input, draft, instruction) {
  return [
    '你是党政机关公文改写助手。请根据用户的具体修改要求，对以下草稿进行定向改写，输出一版完整文稿。',
    '',
    '硬性规则：',
    '1. 不新增草稿和用户要求之外的事实、数据、法规、会议、领导、人名、预算、日期或批复。',
    '2. 保留文种和行文关系的基本规范；如用户要求与文种冲突，应优先保持公文规范。',
    '3. 输出完整文稿，不输出解释、清单或修改说明。',
    '4. 文风保持庄重、平实、克制，减少空泛套话。',
    '',
    `文种：${input.documentType}`,
    `行文关系：${input.audienceRelation}`,
    `发文/讲话主体：${input.issuer || '未填写'}`,
    `面向对象/主送机关：${input.recipient || '未填写'}`,
    `用户修改要求：${instruction || '请在保持事实不变的前提下优化结构和表达。'}`,
    '',
    '草稿如下：',
    draft,
  ].join('\n');
}

function buildExtractInputMessages(draft) {
  return [
    {
      role: 'system',
      content: [
        '你是公文要素抽取助手，只输出 JSON。',
        '不得编造草稿中没有的信息；缺失字段输出空字符串或合理默认值。',
        'documentType 只能取：通知、请示、报告、函、纪要、工作方案、工作总结、讲话稿、调研报告、宣传稿。',
        'audienceRelation 只能取：上行、下行、平行、面向公众。',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        '请从以下公文草稿中抽取起草要素，输出 JSON：',
        '',
        'JSON 字段：',
        '{',
        '  "documentType": "通知",',
        '  "scenario": "使用场景或事由",',
        '  "issuer": "发文/讲话主体",',
        '  "recipient": "主送机关或面向对象",',
        '  "audienceRelation": "上行/下行/平行/面向公众",',
        '  "facts": "从草稿中提炼出的关键事实、任务、责任、时限、数据、依据，使用换行分条",',
        '  "tone": "语气风格",',
        '  "length": "篇幅估计",',
        '  "specialRequirements": "后续修改应注意的问题"',
        '}',
        '',
        '草稿：',
        draft,
      ].join('\n'),
    },
  ];
}

function createOfficialDocumentService({ app, aiService, configStore }) {
  const subscribers = new Set();
  let activeTask = null;
  let importing = false;

  function ensureIdle() {
    if (activeTask) throw new Error('公文正在处理中，请等待任务结束后再操作。');
    if (importing) throw new Error('正在导入草稿，请等待导入结束后再操作。');
  }

  const dir = () => ensureDir(getOfficialDocumentDir(app));
  const statePath = () => path.join(dir(), 'state.json');
  const draftPath = () => path.join(dir(), 'draft.md');

  function loadState() {
    const state = fs.existsSync(statePath())
      ? safeJsonParse(fs.readFileSync(statePath(), 'utf-8'), initialState)
      : initialState;
    const normalized = cloneState(activeTask ? state : recoverInterruptedTask(state));
    if (fs.existsSync(draftPath())) {
      const content = fs.readFileSync(draftPath(), 'utf-8');
      if (content !== normalized.draft) normalized.review = '';
      normalized.draft = content;
    }
    if (!activeTask && state?.task?.status === 'running') {
      fs.writeFileSync(statePath(), JSON.stringify(normalized, null, 2), 'utf-8');
    }
    return normalized;
  }

  function saveState(partial, current = loadState()) {
    const nextState = cloneState({ ...current, ...partial, updated_at: now() });
    const draftChanged = nextState.draft !== current.draft;
    if (draftChanged || reviewFields.some(key => nextState.input[key] !== current.input[key])) {
      nextState.review = '';
      if (!partial.task) nextState.task = undefined;
    }
    if (partial.input && partial.prompt === undefined) nextState.prompt = createPrompt(nextState.input);
    if (!nextState.draft) nextState.importedFileName = '';
    if (nextState.draft && (draftChanged || !fs.existsSync(draftPath()))) {
      fs.writeFileSync(draftPath(), nextState.draft, 'utf-8');
    } else if (!nextState.draft && fs.existsSync(draftPath())) {
      fs.rmSync(draftPath(), { force: true });
    }
    fs.writeFileSync(statePath(), JSON.stringify(nextState, null, 2), 'utf-8');
    broadcast(nextState);
    return nextState;
  }

  function broadcast(state) {
    for (const webContents of subscribers) {
      if (!webContents || webContents.isDestroyed()) {
        subscribers.delete(webContents);
        continue;
      }
      webContents.send('official-document:event', state);
    }
  }

  function subscribe(webContents) {
    if (!webContents || webContents.isDestroyed()) return;
    if (subscribers.has(webContents)) return;
    subscribers.add(webContents);
    webContents.once('destroyed', () => subscribers.delete(webContents));
    webContents.send('official-document:event', loadState());
  }

  function ensureTextModelReady(actionName) {
    if (!configStore) return;
    const config = configStore.load();
    const missing = [];
    if (!String(config?.api_key || '').trim()) missing.push('API Key');
    if (!String(config?.base_url || '').trim()) missing.push('Base URL');
    if (!String(config?.model_name || '').trim()) missing.push('模型名称');
    if (missing.length) {
      throw new Error(`无法${actionName}：请先到“设置 - 文本模型”完善${missing.join('、')}。`);
    }
  }

  // 只记录真实的开始和结束状态。等待模型期间不反复读写长稿，也不伪造进度。
  async function runTask(type, payload, action, successMessage, execute) {
    ensureIdle();
    const current = loadState();
    const input = normalizeInput(payload.input || (type === 'draft' ? payload : current.input));
    const draft = type === 'draft' ? current.draft : String(payload.draft ?? current.draft);
    if (type !== 'draft') {
      if (!draft.trim()) throw new Error('请先导入、生成或填写公文草稿。');
      const limit = type === 'extract' ? 60000 : 120000;
      if (draft.length > limit) throw new Error(`单次${action}最多支持 ${limit} 个字符，请分段处理。`);
    }
    ensureTextModelReady(action);
    const task = {
      id: `official-document-${randomUUID()}`,
      type,
      status: 'running',
      progress: 0,
      message: `正在${action}，请稍候…`,
      started_at: now(),
    };
    activeTask = task;
    try {
      const started = saveState({ input, draft, task }, current);
      const update = await execute(started);
      const latest = loadState();
      if (latest.draft !== draft || latest.task?.id !== task.id || latest.task?.status !== 'running') {
        throw new Error('处理期间草稿已更改，请核对最新内容后重试。');
      }
      return saveState({
        ...update,
        task: { ...task, status: 'success', progress: 100, message: successMessage, finished_at: now() },
      }, latest);
    } catch (error) {
      const latest = loadState();
      if (latest.task?.id === task.id && latest.task.status === 'running') {
        saveState({
          task: { ...task, status: 'error', message: error?.message || `${action}失败`, finished_at: now() },
        }, latest);
      } else {
        broadcast(latest);
      }
      throw error;
    } finally {
      activeTask = null;
    }
  }

  async function requestText(system, prompt, temperature, logTitle) {
    const text = await aiService.chat({
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
      temperature,
      logTitle,
      reject_truncated_output: true,
    });
    if (typeof text !== 'string' || !text.trim()) throw new Error('模型没有返回有效内容，请重试。');
    return text.trim();
  }

  function generateDraft(payload = {}) {
    return runTask('draft', payload, '生成公文草稿', '公文草稿已生成', async (state) => {
      const draft = await requestText(
        '你是专业、克制、事实优先的中文公文写作助手。',
        state.prompt, 0.45, `公文写作-${state.input.documentType}`,
      );
      return { ...replaceDraft(state, 'draft', draft, '生成公文草稿'), importedFileName: '' };
    });
  }

  function saveInput(input) {
    ensureIdle();
    return saveState({ input: normalizeInput(input) });
  }

  function saveDraft(draft) {
    ensureIdle();
    return saveState({ draft: String(draft || '') });
  }

  function saveRevision(payload = {}) {
    ensureIdle();
    const currentState = loadState();
    const input = normalizeInput(payload.input || currentState.input);
    const content = String(payload.content ?? currentState.draft);
    if (!content.trim()) throw new Error('请先填写公文草稿');
    return saveState({
      input,
      draft: content,
      revisions: appendRevision(currentState.revisions, createRevision('manual', content, input, '手动保存版本')),
    }, currentState);
  }

  async function importDraft() {
    ensureIdle();
    importing = true;
    try {
      return await chooseDraft();
    } finally {
      importing = false;
    }
  }

  async function chooseDraft() {
    const initialDraft = loadState().draft;
    const config = configStore ? configStore.load() : { file_parser: { provider: 'local' } };
    const provider = config.file_parser?.provider || 'local';
    const result = await dialog.showOpenDialog({
      title: '选择公文草稿',
      properties: ['openFile'],
      filters: [
        { name: '公文草稿', extensions: ['docx', 'doc', 'wps', 'pdf', 'md', 'markdown', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, message: '已取消选择', state: loadState() };
    }

    const filePath = result.filePaths[0];
    const parser = resolveFileParser(config, filePath);
    let draft = '';
    try {
      draft = (await parseDocumentWithConfig(app, filePath, config, {
        assetScope: 'official-document',
        preserveImages: false,
      })).trim();
    } catch (error) {
      return {
        success: false,
        message: error?.message || `当前解析方式不支持该文件格式`,
        fileName: path.basename(filePath),
        parserProvider: parser.provider || provider,
        state: loadState(),
      };
    }

    if (!draft) {
      return {
        success: false,
        message: '未提取到有效文本内容，请检查文件内容',
        fileName: path.basename(filePath),
        parserProvider: parser.provider || provider,
        state: loadState(),
      };
    }

    const currentState = loadState();
    if (currentState.draft !== initialDraft) throw new Error('导入期间草稿已更改，请核对最新内容后重试。');
    const nextState = saveState({
      ...replaceDraft(currentState, 'manual', draft, `导入草稿：${path.basename(filePath)}`),
      importedFileName: path.basename(filePath),
      task: undefined,
    }, currentState);
    return {
      success: true,
      message: parser.fallbackToLocal ? '草稿已导入，当前格式已自动使用本地解析' : '草稿已导入',
      fileName: path.basename(filePath),
      parserProvider: parser.provider || provider,
      state: nextState,
    };
  }

  function extractInputFromDraft(payload = {}) {
    return runTask('extract', payload, '提取公文要素', '起草要素已提取', async ({ input, draft }) => {
      const extracted = await aiService.requestJson({
        logTitle: '公文要素提取',
        progressLabel: '公文要素提取',
        temperature: 0.2,
        timeout_ms: 300000,
        messages: buildExtractInputMessages(draft),
        fail_on_truncated_output: true,
        failureMessage: '未能提取起草要素，请检查正文后重试。',
      });

      // 提取不到的字段不覆盖人工输入。标题和落款开关不属于提取结果。
      const fields = {};
      for (const key of Object.keys(initialInput)) {
        const value = extracted?.[key];
        if (typeof initialInput[key] !== 'string' || typeof value !== 'string' || !value.trim()) continue;
        if (key === 'documentType' && !validDocumentTypes.has(value)) continue;
        if (key === 'audienceRelation' && !validRelations.has(value)) continue;
        fields[key] = value;
      }
      if (!Object.keys(fields).length) throw new Error('未提取到可用要素，请确认正文中是否有具体事项。');
      return { input: { ...input, ...fields } };
    });
  }

  function checkDraft(payload = {}) {
    return runTask('check', payload, '检查公文草稿', '格式检查已完成', async ({ input, draft }) => ({
      review: await requestText(
        '你是严谨、克制、面向实务修改的中文公文审核助手。',
        createReviewPrompt(input, draft), 0.25, `公文检查-${input.documentType}`,
      ),
    }));
  }

  function polishDraft(payload = {}) {
    return runTask('polish', payload, '润色公文草稿', '公文润色已完成', async (state) => {
      const draft = await requestText(
        '你是专业、克制、事实优先的中文公文润色助手。',
        createPolishPrompt(state.input, state.draft), 0.35, `公文润色-${state.input.documentType}`,
      );
      return replaceDraft(state, 'polish', draft, '润色后的正文');
    });
  }

  async function rewriteDraft(payload = {}) {
    const instruction = String(payload.instruction || '').trim();
    if (!instruction) throw new Error('请先填写改写要求。');
    if (instruction.length > 3000) throw new Error('改写要求最多支持 3000 个字符，请精简后重试。');
    return runTask('rewrite', payload, '改写公文草稿', '定向改写已完成', async (state) => {
      const draft = await requestText(
        '你是专业、克制、事实优先的中文公文改写助手。',
        createRewritePrompt(state.input, state.draft, instruction), 0.35, `公文改写-${state.input.documentType}`,
      );
      return replaceDraft(state, 'rewrite', draft, `定向改写：${instruction.slice(0, 80)}`);
    });
  }

  function clear() {
    ensureIdle();
    if (fs.existsSync(dir())) fs.rmSync(dir(), { recursive: true, force: true });
    return { success: true, state: saveState(initialState) };
  }

  return {
    loadState,
    saveInput,
    saveDraft,
    saveRevision,
    importDraft,
    extractInputFromDraft,
    generateDraft,
    checkDraft,
    polishDraft,
    rewriteDraft,
    clear,
    subscribe,
  };
}

module.exports = {
  createOfficialDocumentService,
};

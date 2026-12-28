const { createHash } = require('node:crypto');
const { bidScope } = require('./bidScopeWorkflow.cjs');
const { contentChapters } = require('../../src/shared/utils/planChapters.mjs');

const hash = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const technical = /技术(?:卷|标|文件|部分|册|方案|暗标)|施工组织设计|监理大纲|技术建议书/;
const business = /商务(?:卷|标|文件|部分|册)|资格审查|资信(?:标|卷)|报价(?:卷|部分|文件)/;
const signature = /签字|签章|签署|盖章|签名|授权委托|法定代表人|投标函|身份证明/;
function purpose(text) {
  const tech = technical.test(text),
    biz = business.test(text);
  return tech === biz ? undefined : tech ? 'technical' : 'business';
}
function basisKey(state) {
  const file = state.tenderFile;
  return hash([
    file?.contentHash,
    file?.importedAt,
    state.selectedBidSectionId,
    file?.writing?.id,
    bidScope(state.contentGenerationOptions),
  ]);
}

function sourceRows(store, state) {
  const basis = store.readWritingBasis?.();
  if (state.tenderFile?.writing && state.tenderFile.writing.id !== basis?.id) throw Error('写作依据已变化，请重新核对。');
  if (basis)
    return basis.entries.map((row) => ({
      text: row.text,
      heading: row.sources[0]?.heading || '',
      source: row.citations.join('、'),
    }));
  const lines = store.readTenderMarkdownForGeneration({ keepLineNumbers: true }).split(/\r?\n/);
  let heading = '',
    fence;
  const result = [];
  for (const [i, line] of lines.entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence || !line.trim()) continue;
    if (/^#{1,6}\s+|^第[一二三四五六七八九十\d]+章/.test(line)) heading = line;
    result.push({
      text: line.trim(),
      heading,
      source: (state.tenderFile?.fileName || '招标文件') + ' · 第 ' + (i + 1) + ' 行',
    });
  }
  return result;
}

function candidates(rows) {
  const rules = [],
    pricing = [];
  for (const { text, source, heading } of rows) {
    if (/报价|限价|控制价|单价|金额|四舍五入|取整|保留.{0,5}位小数/.test(text) && pricing.length < 100) {
      pricing.push({ text: text.slice(0, 500), source, heading: heading.slice(0, 150) });
    }
    let section = purpose(heading);
    for (const part of text.split(/[。；;\n]|[，,](?=(?:其中)?(?:商务|资信|资格|技术|报价|签章))/)) {
      const clause = part.trim();
      const mixed = technical.test(clause) && business.test(clause);
      section = mixed ? undefined : purpose(clause) || section;
      if (
        !/暗标|明标|匿名|实名|署名|不得.{0,12}(?:单位|名称|投标人|标识|标志|签[字章])|黑白|灰度|黑色|彩色|单色|禁用颜色/.test(
          clause,
        )
      )
        continue;
      // 条款仍展示给用户。否定、条件、混合范围和未勾选的选项不能当作明确要求。
      const compact = clause.replace(/\s/g, '');
      const ambiguous =
        /(?:如|若|当|是否|视情况|可选|不适用|□).{0,12}(?:暗标|匿名|黑白|灰度)|(?:暗标|匿名).{0,10}(?:否|不适用|不启用|不采用|不执行|取消|关闭|不要求|无需)|(?:非|禁止|取消|无需|无须|不(?:得|按|采用|实行|要求|使用|需|作|启用|适用|是|用|属于|进行)).{0,6}(?:暗标|匿名)|明标|实名|应署名|需署名/.test(compact);
      const anonymous = /暗标|匿名|不得.{0,12}(?:名称|单位|投标人|标识|标志|签[字章]|署名)/.test(compact);
      const mono =
        !/(?<!不)(?:允许|可以|可使用|可用).{0,6}彩色|(?:无需|无须|禁止|不(?:限|要求|必|用|需|得|采用|使用)).{0,5}(?:黑白|黑色|灰度|单色)|颜色不限|黑白和彩色均可|黑白或彩色/.test(compact) &&
        /黑白|灰度|黑色|单色|(?:禁止|不得|不允许|不可|不能|禁用).{0,8}(?:彩色|颜色)/.test(compact);
      const target = section || 'unspecified';
      const id = hash([source, clause, rules.length]).slice(0, 16);
      const review = !section || clause.length > 600 || ambiguous;
      rules.push({
        id,
        source,
        quote: clause.slice(0, 600),
        heading: heading === text ? '' : heading.slice(0, 150),
        target,
        anonymous: !review && anonymous,
        mono: !review && mono,
      });
    }
  }
  return { rules, pricing };
}

function savedPolicy(store, state) {
  const saved = store.readBlindPolicy?.();
  return saved?.basis === basisKey(state) ? saved : undefined;
}

// 只在明确用途的正文执行，签章、报价及原表保持原样。
function chapterPolicies(state, policy) {
  const map = new Map();
  if (!policy?.choices?.length) return map;
  function visit(items, parent, protectedBranch = false) {
    for (const item of items || []) {
      const kind = (item.section_purpose !== 'general' && item.section_purpose) || purpose(item.title) || parent;
      const exempt =
        protectedBranch ||
        signature.test(item.title) ||
        kind === 'pricing' ||
        /^(?:投标)?报价(?:表|卷|文件|清单|明细)|开标一览表|已标价工程量清单/.test(item.title);
      const rules = policy.choices.filter((rule) => rule.target === kind || rule.target === 'all');
      if (!exempt && (!item.book || item.book.mode === 'write') && rules.length) {
        map.set(item.id, { anonymous: rules.some((r) => r.anonymous), mono: rules.some((r) => r.mono) });
      }
      visit(item.children, kind, exempt);
    }
  }
  visit(state.outlineData?.outline, bidScope(state.contentGenerationOptions));
  return map;
}

function reviewBidDocument(store, request) {
  const state = store.loadTechnicalPlan();
  if (!state.tenderFile) throw Error('请先导入招标文件。');
  const { rules, pricing } = candidates(sourceRows(store, state));
  const basis = basisKey(state);
  const saved = savedPolicy(store, state);
  if (request.action === 'status') return { confirmed: !!saved, count: rules.length };
  const token = hash([basis, rules, saved]);
  const chapters = contentChapters(state.outlineData?.outline);
  if (request.action === 'load') {
    const policies = chapterPolicies(state, saved);
    return {
      rules,
      pricing,
      token,
      confirmed: !!saved,
      terms: saved?.terms || [],
      choices: saved?.choices || [],
      lot:
        state.tenderFile.writing?.title ||
        state.bidSections?.find((row) => row.id === state.selectedBidSectionId)?.title ||
        '当前项目',
      targets: chapters.filter((row) => policies.has(row.id)).map(({ id, title }) => ({ id, title, ...policies.get(id) })),
      priceForms: chapters
        .filter((row) => row.section_purpose === 'pricing' && row.book)
        .map(({ id, title, book }) => ({ id, title, source: book.citation })),
    };
  }
  if (request.action !== 'confirm' || request.token !== token) throw Error('项目依据或确认记录已变化，请重新打开核对。');
  if (
    [state.contentGenerationTask, state.outlineGenerationTask, state.bidAnalysisTask, state.revisionTask].some((task) =>
      ['running', 'pausing', 'stopping', 'paused'].includes(task?.status),
    )
  )
    throw Error('请先完成或结束正在执行的任务，再确认暗标要求。');
  const ids = new Set(rules.map((row) => row.id).concat('manual'));
  if (
    !Array.isArray(request.choices) ||
    !Array.isArray(request.terms) ||
    request.terms.length > 100 ||
    request.terms.some((word) => typeof word !== 'string' || !word.trim() || word.length > 100)
  )
    throw Error('请检查匿名核对词，每行一个，至多 100 个。');
  const choices = request.choices.map((row) => {
    if (
      !ids.delete(row?.id) ||
      !['technical', 'business', 'all'].includes(row.target) ||
      typeof row.anonymous !== 'boolean' ||
      typeof row.mono !== 'boolean' ||
      (!row.anonymous && !row.mono)
    )
      throw Error('请为启用的要求选择适用范围。');
    return { id: row.id, target: row.target, anonymous: row.anonymous, mono: row.mono };
  });
  store.saveBlindPolicy({ basis, choices, terms: [...new Set(request.terms.map((term) => term.trim()))] });
  return reviewBidDocument(store, { action: 'load' });
}

function identityTerms(state, policy) {
  const names = new Set(policy?.terms || []);
  for (const group of state.globalFacts || []) {
    for (const match of String(group.content || '').matchAll(
      /(?:投标人名称|投标单位|投标企业|企业名称|统一社会信用代码|法定代表人姓名)[：:]\s*([^\n，；。|]{2,80})/g,
    )) {
      const value = match[1].trim();
      if (!/待填|未提供|未明确|未知|^无$/.test(value)) names.add(value);
    }
  }
  return [...names].map((name) => name.replace(/\s/g, '')).filter(Boolean);
}

function identityRisk(text, terms) {
  const compact = String(text || '').replace(/\s/g, '');
  return (
    terms.some((term) => compact.includes(term)) ||
    /(?:投标人|投标单位|编制单位|联系人|法定代表人|项目经理姓名)[：:][\u4e00-\u9fa5A-Za-z0-9]{2,}|[\u4e00-\u9fa5]{2,}有限公司|1[3-9]\d{9}(?!\d)|[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i.test(
      compact,
    )
  );
}

module.exports = { reviewBidDocument, candidates, sourceRows, savedPolicy, chapterPolicies, identityTerms, identityRisk };

export const reviewModes = {
  special: { label: '废标项专项检查', description: '复用已解析废标项，本地核对原文、★ 条款和补充项', response: '废标与重点条款' },
  technical: { label: '技术方案检查', description: '技术参数、功能要求、性能指标及技术评分', response: '技术响应' },
  full: { label: '全面检查', description: '检查格式、技术、评分及关键事实，按招标要求核验资格和商务', response: '资格与实质性响应' },
};

export function reviewScopeSummary(scope) {
  if (!scope) return '';
  const describe = (name, state) => state === 'active' ? '已纳入' + name
    : state === 'skipped' ? '未发现' + name + '，已跳过' : name + '待核实';
  return describe('资格要求',scope.qualification) + ' · ' + describe('商务及履约要求',scope.business);
}

export function normalizeReviewOptions(options) {
  const mode = options?.mode === 'technical' || options?.mode === 'full' ? options.mode : 'special';
  return {
    mode, rejectionCheck: true,
    typoCheck: options?.typoCheck ?? mode === 'full',
    completenessCheck: options?.completenessCheck === true,
    logicCheck: options?.logicCheck ?? mode === 'full',
  };
}

export function reviewVersion(mode) {
  if (mode === 'special') return 'requirement-review-v14-special';
  return mode === 'technical' ? 'requirement-review-v13-technical' : 'requirement-review-v6-tender-standard';
}

export function resultMode(signature) {
  const version = signature?.split('\n---yibiao-rejection-check-input---\n').at(-4);
  if (version === 'requirement-review-v3-tender-standard' || version === 'requirement-review-v4-tender-standard' || version === 'requirement-review-v5-tender-standard' || version === reviewVersion('full')) return 'full';
  if (['requirement-review-v4-special', 'requirement-review-v5-special', 'requirement-review-v6-special', 'requirement-review-v7-special', 'requirement-review-v8-special', 'requirement-review-v9-special', 'requirement-review-v10-special', 'requirement-review-v11-special', 'requirement-review-v12-special', 'requirement-review-v13-special', reviewVersion('special')].includes(version)) return 'special';
  if (['requirement-review-v4-technical', 'requirement-review-v5-technical', 'requirement-review-v6-technical', 'requirement-review-v7-technical', 'requirement-review-v8-technical', 'requirement-review-v9-technical', 'requirement-review-v10-technical', 'requirement-review-v11-technical', 'requirement-review-v12-technical', reviewVersion('technical')].includes(version)) return 'technical';
  return undefined;
}

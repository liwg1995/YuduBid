const { buildRequirementVerdictPrompt } = require('../../src/shared/prompts/rejectionRequirementPrompts.cjs');
const collections = { format: 'complianceMatrix', mandatory: 'complianceMatrix', qualification: 'qualificationChecks', scoring: 'scoringMatrix', fact: 'factConsistencyChecks' };
const statuses = { complianceMatrix: ['met', 'partial', 'missing', 'unclear'], qualificationChecks: ['met', 'partial', 'missing', 'manual'], scoringMatrix: ['covered', 'partial', 'missing', 'unclear'], factConsistencyChecks: ['consistent', 'conflict', 'unclear'] };
const labels = { format: '格式', mandatory: '实质性响应', qualification: '资格', scoring: '评分', fact: '关键事实' };
function pendingRequirement(req, reason) {
  const common = { id: req.id, requirementSource: req.source, evidence: reason, risk: reason, suggestion: '请依据招标原文与投标材料人工核验本项。' };
  if (req.kind === 'qualification') return { ...common, category: '核验待完成', requirement: req.requirement, status: 'manual', subject: '', certificate: '', validity: '' };
  if (req.kind === 'scoring') return { ...common, category: '核验待完成', scoringItem: req.title || req.requirement, scoringRule: req.quote, response: reason, status: 'unclear', gap: reason, scoreBasis: '未取得有效核验结论，不估分。' };
  if (req.kind === 'fact') return { ...common, category: '核验待完成', label: req.requirement, status: 'unclear', canonicalValue: '', occurrences: [], risk: `${req.source}；${reason}` };
  return { ...common, kind: req.kind, requirement: req.requirement, response: reason, status: 'unclear' };
}
function invalid(message) {
  const error = new Error(message);
  error.code = 'REJECTION_VERDICT_INVALID';
  return error;
}
function readVerdict(payload, req, normalize) {
  const key = collections[req.kind];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid('返回值不是结果对象');
  if (payload.requirementId !== req.id) throw invalid('要求编号缺失或不匹配');
  if (!Array.isArray(payload[key])) throw invalid(`缺少${key}结果数组`);
  if (payload[key].length !== 1) throw invalid(`${key}返回${payload[key].length}条，应为1条`);
  if ([...new Set(Object.values(collections))].some((name) => name !== key && Array.isArray(payload[name]) && payload[name].length)) throw invalid('混入其他类别结论');
  if (!statuses[key].includes(payload[key][0]?.status)) throw invalid('核验状态缺失或无效');
  const required = { complianceMatrix: ['requirement', 'response', 'evidence'], qualificationChecks: ['requirement', 'evidence'], scoringMatrix: ['scoringItem', 'scoringRule', 'evidence'], factConsistencyChecks: ['label'] }[key];
  if (required.some((field) => typeof payload[key][0][field] !== 'string' || !payload[key][0][field].trim())) throw invalid('该项结论的必需字段缺失或类型错误');
  const rows = normalize(key, payload);
  if (rows.length !== 1) throw invalid('该项结论的必需字段不完整');
  return { ...rows[0], id: req.id };
}
function isRecoverableResponseError(error) {
  if (error?.code === 'REJECTION_VERDICT_INVALID') return true;
  // Cancellation, connectivity and provider failures stop the task; they must not
  // become hundreds of artificial manual findings or repeated paid requests.
  if (error?.name === 'AbortError' || /ABORT|CANCEL|ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN/.test(error?.code || '') || error?.status || error?.statusCode) return false;
  const message = String(error?.message || '');
  if (/取消|停止|网络|超时|fetch failed|network|rate.limit|429|401|403/i.test(message)) return false;
  if (error instanceof SyntaxError) return true;
  return /JSON|格式无效|格式错误|结构无效|未返回内容|返回内容为空/i.test(message);
}
async function adjudicateRequirement({ ask, normalize, req, records, bidSegments, onProgress, index, total }) {
  const context = `要求${index}/${total}（${labels[req.kind]}，${String(req.source).match(/招标原文第\d+行/)?.[0] || '已核实招标依据'}，编号${req.id}）`;
  let failure;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const payload = await ask(buildRequirementVerdictPrompt(bidSegments, req, records, attempt > 0), attempt ? '重试单项核验定稿' : '缺项复核与评分定稿');
      const row = readVerdict(payload, req, normalize);
      if (attempt) onProgress(`单项定稿诊断：${context}重试成功。`);
      return row;
    } catch (error) {
      if (!isRecoverableResponseError(error)) {
        if (error?.name !== 'AbortError' && !/ABORT|CANCEL/.test(error?.code || '') && !/取消|停止/.test(String(error?.message || ''))) onProgress(`单项定稿诊断：${context}定稿中断，保留此前已完成结果。`);
        throw error;
      }
      failure = error.code === 'REJECTION_VERDICT_INVALID' ? error.message : '模型未返回有效JSON结论';
      onProgress(`单项定稿诊断：${context}第${attempt + 1}次返回无效：${failure}；${attempt ? '保留为待核验，继续其他要求' : '正在重试一次'}。`);
    }
  }
  return pendingRequirement(req, `本项模型核验结论经重试仍无效（${failure}），请手动查验。`);
}
module.exports = { adjudicateRequirement, pendingRequirement, collections, isRecoverableResponseError };

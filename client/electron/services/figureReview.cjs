const { createHash } = require('node:crypto');
const { reviewMessages } = require('../../src/shared/prompts/figureReview.cjs');
const { extractSource } = require('../../src/shared/prompts/bidFigure.cjs');

// 图稿和复核都是小型 JSON，防止服务端无界推理。用户设定的较小上限始终优先。
function figureOutputLimit(aiService) {
  const configured = Number(aiService.contextLimits?.()?.outputTokens);
  return configured > 0 ? Math.min(configured, 24576) : 24576;
}

function messagesOf(draft) {
  if (draft.items?.[0]?.from && draft.items[0].to) return draft.items;
  const rows = draft.messages || (draft.type !== 'network' && draft.links);
  return Array.isArray(rows) ? rows.filter(Array.isArray).map(([from,to,label])=>({from,to,label})) : [];
}

const compact = s => String(s).normalize('NFKC').replace(/[\s*]/g,'');
// 模型只能返回原文编号。仅在所引原句能定位双方且含消息内容时解除模糊方向提示。
function mentions(name, text, lines) {
  if (!name) return false;
  const full = compact(name);
  if (text.includes(full)) return true;
  // 只接受正文首处已经出现的完整产品名及其独立英文名称，例如 Alpha-X 训练框架和 Alpha-X。
  const token = full.match(/^[A-Za-z][A-Za-z0-9_-]{2,}(?=[\u4e00-\u9fff])/u)?.[0];
  if (!lines.some(s=>compact(s).includes(full))) return false;
  if (!token) {
    // 正文中以独立的简称再次出现，如“模型评测服务”与“评测服务”。相同后缀的其他参与方不算。
    if (!/^[\u4e00-\u9fff]{6,}$/.test(full)) return false;
    for (let i=1; i<=Math.min(3, full.length-4); i++) {
      const alias = full.slice(i);
      if (new RegExp('(?:^|[，,、：:。；;]|由|经|向|通过|调用|来自)'+alias).test(text)) return true;
    }
    return false;
  }
  const standalone = new RegExp('(?<![a-zA-Z0-9_-])'+token+'(?![a-zA-Z0-9_-])');
  return standalone.test(text);
}

function evidenceFor(row, refs, lines) {
  if (!Array.isArray(refs) || !refs.length || refs.length > 5 ||
      refs.some(i=>!Number.isInteger(i) || !lines[i-1])) return;
  // 对直接收发消息，不能拼接相隔多段的两个对象与第三处的动作。
  if (refs.length > 1 && /返回|上报|下发|推送|回写|回传|转发|发送|上传|下载|传递|下达/.test(row.label || '')) {
    const indices = [...new Set(refs)].sort((a,b)=>a-b);
    if (indices.at(-1)-indices[0] > 1) {
      for (const ref of indices) {
        const match = evidenceFor(row, indices.filter(i=>i===ref || i===ref+1), lines);
        if (match) return match;
      }
      return;
    }
  }
  const quote = refs.map(i=>lines[i-1]).join('\n');
  const text = compact(quote);
  if (![row.from,row.to].every(name=>mentions(name,text,lines))) return;
  const actions = /上报|下发|推送|回写|申请|审批|注册|授权|同步|回传|转发|上传|下载|落库|签发|下达/g;
  const asserted = (row.label || '').match(actions) || [];
  if (asserted.some(verb=>!text.includes(verb))) return;
  const words = compact(row.label || '') + '|' + compact(row.detail || '');
  if (!Array.from(words).some((_,i)=>i+1<words.length && text.includes(words.slice(i,i+2)))) return;
  return {from:row.from,to:row.to,label:row.label,refs};
}

// 省略主语或引用短名时只向相邻句回溯，不从整章拼凑互不相干的端点。
function locateEvidence(row, refs, lines) {
  const exact = evidenceFor(row,refs,lines);
  if (exact) return exact;
  for (const ref of refs) {
    for (const delta of [0,-1,1]) {
      const group = [ref+delta, ref+delta+1].filter(i=>lines[i-1]);
      if (!group.includes(ref)) continue;
      const found = evidenceFor(row,group,lines);
      if (found) return found;
    }
  }
  return undefined;
}

async function reviewFigure(aiService, source, draft, signal) {
  const edges = messagesOf(draft);
  // 短而无关系、无条件的简单素材沿用本地校验，复杂图稿独立审读。
  const implicitEdges = ['cycle','flow','dataflow','timeline'].includes(draft.kind) ||
    ['flow','scenarioPanorama'].includes(draft.type);
  if (source.length < 200 && !implicitEdges && !edges.length && !/前提|条件下|仅当|不含|除外|不得|尚未|不超过|不低于|知悉范围|审批|审核通过|待补证/.test(source)) return;
  const material = extractSource(source, draft.title);
  const lines = material.split(/\n+|(?<=[。！？])/).map(s=>s.trim()).filter(Boolean);
  const { style, theme, ...data } = draft;
  function validate(result) {
    if (!Array.isArray(result?.issues) || !result.issues.every(s=>typeof s==='string' && s.trim()) ||
        (!result.issues.length && edges.length && (!Array.isArray(result.refs) || result.refs.length!==edges.length ||
          result.refs.some(group=>!Array.isArray(group) || !group.length || group.length>5 ||
            group.some(i=>!Number.isInteger(i) || !lines[i-1])))))
      throw Error('请逐线提供正文中存在的句号编号。');
  }
  const messages = reviewMessages(lines, data, edges.length);
  const result = await aiService.collectJsonResponse({
    messages, signal, output_token_limit:figureOutputLimit(aiService),
    repairMessagesBuilder: ({issues})=>[...messages, {role:'user', content:issues.join('\n').slice(0,400)}],
    normalizer: result => Array.isArray(result?.issues) ? {...result, issues:result.issues.map(s=>
      s && typeof s === 'object' ? JSON.stringify(s) : s)} : result, logTitle:'配图正文复核',
    temperature:0, bid_stream:true, fail_on_truncated_output:true, max_retries:1,
    validator:validate, failureMessage:'配图正文复核缺少有效依据',
  });
  signal?.throwIfAborted();
  validate(result);
  if (result.issues.length) {
    console.warn('[figure] 正文复核未通过', {kind:draft.kind || draft.type, count:result.issues.length});
    const error = Error('图稿与正文不符，请对照原文修正：'+result.issues.join('；').slice(0,650));
    error.figureMismatch = true;
    throw error;
  }
  const evidence = edges.map((row,i)=>locateEvidence(row,result.refs[i],lines));
  if (draft.kind === 'collaboration' && source.length >= 500 && evidence.some(item=>!item)) {
    const missing = edges.flatMap((r,i)=>evidence[i]?[]:[r.from+'→'+r.to+'（'+r.label+'）']);
    const error = Error('下列消息的端点或动作无法在引用句核实：'+missing.join('、')+'。改用同一个原句中明确交接的两个原词和动作，优先选2至4条最有把握的消息。');
    error.figureMismatch = true;
    throw error;
  }
  return { method:'model', contentHash:createHash('sha256').update(JSON.stringify(draft.items || [])).digest('hex'),
    evidence: evidence.map((item,i)=>item && {...item,line:i+1,evidence:item.refs.map(j=>lines[j-1]).join('\n')}).filter(Boolean) };
}

module.exports = { reviewFigure, evidenceFor, figureOutputLimit };

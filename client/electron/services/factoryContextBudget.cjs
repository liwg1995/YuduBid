// Estimates are planning aids, never billed-token statistics.
const messageEstimates = new WeakMap();

function estimateMessage(message) {
  const content = message.content;
  const cacheable = typeof content === 'string';
  const cached = cacheable && messageEstimates.get(message);
  if (cached && cached.content === content) return cached.tokens;

  const text = cacheable ? content : JSON.stringify(content || '');
  let ascii = 0, other = 0;
  for (const char of text) {
    if (char.codePointAt(0) < 128) ascii++;
    else other++;
  }
  const tokens = 5 + Math.ceil(ascii / 3 + other);
  if (cacheable) messageEstimates.set(message, { content, tokens });
  return tokens;
}

function estimate(messages = []) {
  return messages.reduce((tokens, message) => tokens + estimateMessage(message), 3);
}
function budget(limits={}){const configured=Number(limits.contextTokens),contextTokens=Number.isFinite(configured)&&configured>0?Math.floor(configured):64000;const outputTokens=Math.min(Math.max(512,Number(limits.outputTokens)||8192),Math.floor(contextTokens*.5));const inputTokens=Math.max(1,contextTokens-outputTokens-Math.min(2048,Math.floor(contextTokens*.08)));return {contextTokens,outputTokens,inputTokens,pressureTokens:Math.floor(inputTokens*.72),targetTokens:Math.floor(inputTokens*.48),source:Number.isFinite(configured)&&configured>0?'configured':'fallback'};}
function overflow(error){return /context[_ -]?(?:length|window|limit)|maximum context|上下文.{0,16}(?:超|容量|限制)|超过上下文输入预算|too many tokens|prompt.{0,12}too long/i.test(error?.message||String(error));}
function inputRatio(limits){return Math.max(.5,Math.min(3,Number(limits?.inputRatio)||1));}
function meter(messages,limits){return {...budget(limits),estimatedTokens:Math.ceil(estimate(messages)*inputRatio(limits)),estimated:true};}
module.exports={estimate,estimateMessage,budget,inputRatio,meter,overflow};

function buildTypoCheckMessages(input) {
  return [
    { role: 'user', content: `【错别字检查输入 v1｜投标文件原文】
以下是完整投标文件 Markdown 原文。后续只能检查这份原文中真实存在的文字。

${input.bidContent}` },
    { role: 'user', content: `【错别字检查任务 v1】
请检查投标文件中的错别字、明显别字、同音错字、形近错字和明显录入错误，并输出 JSON。

检查要求：
1. 只输出你高度确信的错别字，不输出风格建议、标点偏好、表达优化或术语争议。
2. 每条必须来自投标文件原文，wrongText 必须是原文中出现的原始错字或短词。
3. correctText 是建议改成的正确字词。
4. 每个不同位置都单独输出一条，不要只报第一处，也不要对同一位置用长短不同词重复报告。originalExcerpt 必须逐字摘录足够上下文，以便在全文唯一定位；同一字在其他语境可能合法，不得仅靠全局字符串匹配判错。
5. 如果没有明确错别字，返回 {"findings":[]}。

JSON 格式：{"findings":[{"wrongText":"原文中的错别字或短词","correctText":"建议正确字词","originalExcerpt":"包含错别字的原文短片段","reason":"为什么判断为错别字"}]}

仅输出 JSON，不要输出 Markdown、代码块或解释。` },
  ];
}


module.exports = { buildTypoCheckMessages };

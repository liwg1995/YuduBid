// 有些模型将整篇文稿包在 Markdown 代码围栏中。仅拆除完整的外层，不处理正文内的示例。
export function unwrapMarkdownDocument(source) {
  if (!/^\s*(?:`{3,}|~{3,})/.test(source)) return source;
  let lines = source.trim().split(/\r?\n/);
  const outer = /^(`{3,}|~{3,})[ \t]*(markdown|md)?[ \t]*$/i.exec(lines[0]);
  if (!outer || lines.length < 2) return source;
  const end = lines.at(-1).trim();
  if (!end.startsWith(outer[1]) || !/^(?:`+|~+)$/.test(end)) return source;

  // 旧稿有时在思考结束标记前重复输出未闭合的整稿，只折叠逐字相同的一份。
  const divider = lines.findIndex(line => line.trim() === '</think>');
  if (outer[2] && divider > 0 && lines.slice(0, divider).join('\n').trim() === lines.slice(divider + 1, -1).join('\n').trim()) {
    lines = lines.slice(divider + 1).join('\n').trim().split('\n');
  }

  let inner = '';
  for (const line of lines.slice(1, -1)) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!mark) continue;
    if (inner) {
      if (mark[1].startsWith(inner) && !mark[2].trim()) inner = '';
    } else if (mark[1].startsWith(outer[1]) && !mark[2].trim()) {
      // 第一段已经闭合，后面还有其他段落，不能把两端的独立围栏误认为整篇包装。
      return source;
    } else {
      inner = mark[1];
    }
  }
  if (inner) return source;
  const content = lines.slice(1, -1).join('\n');
  // 无语言标记的代码块需要有明确的文档结构，否则仍按代码展示。
  if (!outer[2] && !/^(?:#{1,6}[ \t]+|>[ \t]+\*\*|\|[ \t]*:?-{3,}:?[ \t]*\|)/m.test(content)) return source;
  return content;
}

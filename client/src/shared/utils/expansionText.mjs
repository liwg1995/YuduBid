// 统计可读正文，忽略图源、链接地址和排版符号。保留表格中的文字。
export function expansionText(value = '', preserveIdentifiers = false) {
  return String(value || '').replace(/^```(?:mermaid|html)[^\n]*\n[\s\S]*?^```\s*$/gim, '')
    .replace(/<!--\s*yibiao-illustration:\w+\s*-->/g, '')
    .replace(/!\[[^\]]*\]\([^\n]*?\)(?:\s*\*图[：:][^*\n]*\*)?/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[原有表格\]|^\s*\|[\s:|-]+\|\s*$|^\s*#+\s+|[|`*]/gm, '').replace(preserveIdentifiers ? /(?<!\w)_|_(?!\w)/g : /_/g, '');
}

export function expansionWords(value) {
  return expansionText(value).replace(/\s/g, '').length;
}

export function repeatedParagraphs(chapters, onRepeat) {
  const seen = new Map(), warnings = new Map();
  for (const item of chapters) {
    for (const paragraph of expansionText(item.content).split(/\n+/)) {
      const key = paragraph.replace(/[\s，。、；：！？]/g, '');
      if (key.length < 40) continue;
      const first = seen.get(key);
      if (first && first.id !== item.id) {
        warnings.set(first.id, item.id);
        warnings.set(item.id, first.id);
        onRepeat?.(first, { id: item.id, paragraph });
      } else seen.set(key, { id: item.id, paragraph });
    }
  }
  return warnings;
}

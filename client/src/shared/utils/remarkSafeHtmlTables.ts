interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hChildren: SafeTableNode[] };
}

type SafeTableNode = { type: 'text'; value: string } | {
  type: 'element';
  tagName: 'thead' | 'tbody' | 'tfoot' | 'tr' | 'td' | 'th' | 'br';
  properties: { rowSpan?: number; colSpan?: number };
  children: SafeTableNode[];
};

function cellText(node: Node): string {
  if (node.nodeType === 3) return node.textContent || '';
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (['script', 'style', 'template'].includes(tag)) return '';
  if (tag === 'br') return '\n';
  const text = Array.from(element.childNodes).map(cellText).join('');
  return ['p', 'div', 'li'].includes(tag) ? `\n${text}\n` : text;
}

function safeCell(cell: HTMLTableCellElement, remaining: number, first: boolean): SafeTableNode {
  const children: SafeTableNode[] = [];
  cellText(cell).replace(/[^\S\n]+/g, ' ').trim().split(/\n+/).forEach((line, index) => {
    if (index) children.push({ type: 'element', tagName: 'br', properties: {}, children: [] });
    children.push({ type: 'text', value: line.trim() });
  });
  return {
    type: 'element', tagName: first || cell.tagName === 'TH' ? 'th' : 'td', children,
    properties: { colSpan: cell.colSpan, rowSpan: Math.min(cell.rowSpan || remaining, remaining) },
  };
}

function tableNode(html: string): MarkdownNode {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const table = document.querySelector('table');
  // GFM 固定把首行单独放入 thead，跨行合并不能跨行组生效。保留原表行组及整行续格，
  // 只输出白名单结构、文本和浏览器规范化后的跨度，不复制原属性或启用 rehypeRaw。
  const groups: SafeTableNode[] = [];
  if (table) {
    for (const section of [table.tHead, ...Array.from(table.tBodies), table.tFoot]) {
      if (!section?.rows.length) continue;
      const rows = Array.from(section.rows);
      groups.push({
        type: 'element', tagName: section === table.tHead ? 'thead' : section === table.tFoot ? 'tfoot' : 'tbody',
        properties: {},
        children: rows.map((row, index) => ({
          type: 'element', tagName: 'tr', properties: {},
          children: Array.from(row.cells, cell => safeCell(cell, rows.length - index, !groups.length && index === 0)),
        })),
      });
    }
  }
  return groups.length ? { type: 'table', children: [], data: { hChildren: groups } }
    : { type: 'paragraph', children: [{ type: 'text', value: table ? cellText(table).trim() : '' }] };
}

export default function remarkSafeHtmlTables() {
  return (tree: MarkdownNode) => {
    if (typeof DOMParser === 'undefined') return;
    const visit = (parent: MarkdownNode, inCell = false) => {
      if (!parent.children) return;
      const tableCell = inCell || parent.type === 'tableCell';
      for (let index = 0; index < parent.children.length; index += 1) {
        const node = parent.children[index];
        if (tableCell && node.type === 'html' && /^<br\s*\/?>$/i.test(node.value || '')) {
          parent.children[index] = { type: 'break' };
          continue;
        }
        if (node.type !== 'html' || !node.value || !/<table\b/i.test(node.value)) { visit(node, tableCell); continue; }
        const pattern = /<table\b[\s\S]*?<\/table>/gi;
        const replacements: MarkdownNode[] = [];
        let offset = 0;
        for (const match of node.value.matchAll(pattern)) {
          const start = match.index ?? 0;
          if (start > offset) replacements.push({ type: 'html', value: node.value.slice(offset, start) });
          replacements.push(tableNode(match[0])); offset = start + match[0].length;
        }
        if (!replacements.length) continue;
        if (offset < node.value.length) replacements.push({ type: 'html', value: node.value.slice(offset) });
        parent.children.splice(index, 1, ...replacements); index += replacements.length - 1;
      }
    };
    visit(tree);
  };
}

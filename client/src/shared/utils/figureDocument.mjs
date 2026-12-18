// 渲染和配色控件共用原始主色，绘图时再按文字对比度调整。
export const figureThemeColors = {
  software: '#2454a5',
  engineering: '#126c67',
  service: '#594999',
  business: '#24415b',
  official: '#9a3433',
  mono: '#242424',
};

// 只把紧跟图片且具有专用表头的逐线表纳入同步，其他表格一律保留。
const tableHeader = /^\|\s*连线\s*\|\s*发送方\s*\|\s*接收方\s*\|\s*数据项\s*\|\s*数据内容\s*\|[ \t]*$/;
export function flowTable(items) {
  const rows = [
    ['连线', '发送方', '接收方', '数据项', '数据内容'],
    Array(5).fill('---'),
    ...items.map(({ from, to, label, detail }, i) => [String(i + 1).padStart(2, '0'), from, to, label, detail]),
  ];
  return rows
    .map(
      (row) =>
        '| ' +
        row
          .map((v) =>
            String(v)
              .replace(/\|/g, '\\|')
              .replace(/[\r\n]/g, ' '),
          )
          .join(' | ') +
        ' |',
    )
    .join('\n');
}
export function figureBlocks(text = '') {
  return Array.from(
    text.matchAll(
      /(?:<!--\s*yibiao-illustration:\w+\s*-->\s*)?!\[([^\]\n]*)\]\((yibiao-asset:\/\/[^)\n]+)\)(?:\s*\*图[：:]([^*\n]*)\*)?/g,
    ),
    (m, index) => {
      const start = m.index,
        end = start + m[0].length;
      const table = text.slice(end).match(/^[ \t]*\r?\n(?:[ \t]*\r?\n)*(\|[^\n]+(?:\n\|[^\n]+)+)/)?.[0] || '';
      const paired = tableHeader.test(table.trim().split(/\r?\n/)[0]);
      return {
        index,
        start,
        end,
        url: m[2],
        originalKey: m[0].match(/^<!--\s*yibiao-illustration:svg_(\d+_[a-f0-9]{64})\s*-->/)?.[1],
        title: m[1] || m[3] || '',
        caption: m[3],
        block: m[0],
        table: paired ? table.trim().replace(/\r\n/g, '\n') : '',
        tableEnd: paired ? end + table.trimEnd().length : end,
      };
    },
  );
}
export function figureMarkdown(figure) {
  const title = figure.title.replace(/[\[\]*\r\n]/g, '').trim();
  const caption = ['word', 'inside'].includes(figure.style?.caption) ? '' : '\n\n*图：' + title + '*';
  return (
    '<!-- yibiao-illustration:svg -->\n![' +
    title +
    '](' +
    figure.url +
    ')' +
    caption +
    (figure.paired && figure.flows?.length ? '\n\n' + flowTable(figure.flows) : '')
  );
}
export function replaceFigure(text, block, figure, keepTable = false, originalKey = block?.originalKey) {
  let next = figure ? figureMarkdown(figure) : '';
  // 原稿已有图题和段落，替换图只在原来的位置显示一次。
  if (figure && originalKey) {
    if (!/^\d+_[a-f0-9]{64}$/.test(originalKey)) throw Error('原稿图片位置无效');
    next = figureMarkdown({ ...figure, style: { caption: 'inside' }, paired: false }).replace(
      'yibiao-illustration:svg ',
      'yibiao-illustration:svg_' + originalKey + ' ',
    );
  }
  if (!block) return text.trimEnd() + '\n\n' + next;
  return text.slice(0, block.start) + next + text.slice(keepTable ? block.end : block.tableEnd);
}
export function originalFigures(content) {
  if (!content?.includes('yibiao-illustration:svg_')) return { content, replacements: [] };
  const replacements = figureBlocks(content).filter((block) => block.originalKey);
  for (let i = replacements.length - 1; i >= 0; i--) {
    const block = replacements[i];
    content = content.slice(0, block.start) + content.slice(block.end);
  }
  return { content: content.trim(), replacements };
}

export function mapOriginalImages(blocks, replacements) {
  if (!replacements.length) return blocks;
  return blocks.map((block) =>
    block.type === 'paragraph'
      ? {
          ...block,
          parts: block.parts.map((part) => {
            const replacement =
              part.type === 'image' && part.imageKey && replacements.find((b) => b.originalKey === part.imageKey);
            return replacement ? { ...part, src: replacement.url, alt: replacement.title } : part;
          }),
        }
      : {
          ...block,
          rows: block.rows.map((row) => ({
            ...row,
            cells: row.cells.map((cell) => ({
              ...cell,
              blocks: mapOriginalImages(cell.blocks, replacements),
            })),
          })),
        },
  );
}

export function figureSource(text) {
  const blocks = figureBlocks(text);
  for (const b of blocks.reverse()) text = text.slice(0, b.start) + text.slice(b.tableEnd);
  return text.replace(/\s+/g, ' ').trim();
}

// 首次写正文保留所有预先排好的图片。后续重写也保留原稿替换图及手动插入的知识库素材。
export function expansionArtwork(content = '') {
  const first = !figureSource(content);
  const blocks = figureBlocks(content);
  const keep = blocks.filter(b => first || b.originalKey || b.url.startsWith('yibiao-asset://knowledge-images/'));
  return {
    first,
    retained: first ? content.trim() : keep.map(b => content.slice(b.start, b.tableEnd)).join('\n\n'),
    removed: blocks.length - keep.length,
  };
}

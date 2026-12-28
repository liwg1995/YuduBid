// 渲染和配色控件共用原始主色，绘图时再按文字对比度调整。
export const figureThemeColors = {
  software: '#2454a5',
  engineering: '#126c67',
  service: '#594999',
  business: '#24415b',
  official: '#9a3433',
  mono: '#242424',
};

export const figureFonts = {
  yahei: 'Microsoft YaHei,PingFang SC,sans-serif',
  song: 'SimSun,Songti SC,serif',
  hei: 'SimHei,Heiti SC,sans-serif',
  deng: 'DengXian,PingFang SC,sans-serif',
};
const pick = (v, choices) => (choices.includes(v) ? v : choices[0]);
export function normalizeFigureStyle(input = {}) {
  const s = input || {};
  return {
    font: pick(s.font, Object.keys(figureFonts)),
    size: pick(s.size, [9, 10, 11, 12]),
    look: pick(s.look, ['flat', 'technical', 'depth', 'academic']),
    aspect: pick(s.aspect, ['auto', 'wide', 'classic', 'portrait']),
    caption: pick(s.caption, ['outside', 'inside', 'word', 'both']),
    numbering: pick(s.numbering, ['continuous', 'chapter']),
    ...(typeof s.color === 'string' && /^#[a-f\d]{6}$/i.test(s.color) && { color: s.color }),
  };
}
// 全篇只继承样式。旧项目的固定图型仍留在原配置中，不进入自动生成和章节新图。
export function vectorDefaults(input) {
  const options = input?.vectorAppearance || input || {};
  const visio = input?.visio || {};
  const style = options.figureStyle || {};
  const figureTheme = options.figureTheme || visio.theme || (input?.useVisioImages && !input.useSvgImages ? 'engineering' : 'software');
  const look = style.look ?? ({ solid:'depth', outline:'academic' }[visio.look] || visio.look);
  const figureStyle = normalizeFigureStyle({
    ...style,
    look,
    size: style.size ?? visio.size ?? (input?.useVisioImages ? 11 : 9),
    font: style.font ?? visio.font,
    color: figureTheme === 'mono' ? undefined : style.color ?? (options.figureTheme ? undefined : visio.color),
    caption: style.caption ?? (visio.showTitle ? 'both' : 'outside'),
  });
  return {
    figureTheme, figureStyle,
    visio: {
      // 新图统一匹配设备素材，不沿用旧项目指定的图库或面板偏好。
      ...visio, iconSet: 'auto', deviceView: 'auto', type: 'auto',
      theme: figureTheme, font: figureStyle.font, size: figureStyle.size,
      color: figureStyle.color, showTitle: ['inside','both'].includes(figureStyle.caption),
      look: ({ depth:'solid', academic:'outline' })[figureStyle.look] || figureStyle.look,
    },
  };
}

export function figurePalette(theme, style) {
  if (theme === 'mono') return ['#242424', '#484848', '#333333', '#545454', '#424242', '#222222'];
  const base = style.color || (Object.hasOwn(figureThemeColors, theme) ? figureThemeColors[theme] : figureThemeColors.software);
  const rgb = base.match(/[a-f\d]{2}/gi).map((h) => parseInt(h, 16));
  // 白字背景保持足够深，其他层次使用同一色相。
  const factor = Math.min(1, 115 / (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114));
  return [1, 0.74, 0.9, 0.58, 0.82, 0.66].map(
    (k) =>
      '#' +
      rgb
        .map((v) =>
          Math.round(v * k * factor)
            .toString(16)
            .padStart(2, '0'),
        )
        .join(''),
  );
}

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
  if (!text.includes('yibiao-asset://')) return [];
  const { prose: visible } = illustrationProse(text);
  const matches = text.matchAll(
    /(?:<!--\s*yibiao-illustration:\w+\s*-->\s*)?!\[([^\]\n]*)\]\((yibiao-asset:\/\/[^)\n]+)\)(?:\s*\*图[：:]([^*\n]*)\*)?/g,
  );
  return Array.from(matches)
    .filter(m => visible[m.index] === text[m.index])
    .map((m, index) => {
      const start = m.index,
        end = start + m[0].length;
      const table = text.slice(end).match(/^[ \t]*\r?\n(?:[ \t]*\r?\n)*(\|[^\n]+(?:\n\|[^\n]+)+)/)?.[0] || '';
      const paired = tableHeader.test(table.trim().split(/\r?\n/)[0]);
      return {
        index,
        start,
        end,
        url: m[2],
        originalKey: m[0].match(/^<!--\s*yibiao-illustration:(?:svg|visio)_(\d+_[a-f0-9]{64})\s*-->/)?.[1],
        title: m[1] || m[3] || '',
        caption: m[3],
        block: m[0],
        table: paired ? table.trim().replace(/\r\n/g, '\n') : '',
        tableEnd: paired ? end + table.trimEnd().length : end,
      };
    });
}
export function figureMarkdown(figure) {
  const title = figure.title.replace(/[\[\]*\r\n]/g, '').trim();
  if (/^yibiao-asset:\/\/generated-images\/visio-[\da-f-]{36}\.png$/.test(figure.url))
    return '<!-- yibiao-illustration:visio -->\n![' + title + '](' + figure.url + ')';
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
      /yibiao-illustration:(svg|visio) /,
      'yibiao-illustration:$1_' + originalKey + ' ',
    );
  }
  if (!block) return text.trimEnd() + '\n\n' + next;
  return text.slice(0, block.start) + next + text.slice(keepTable ? block.end : block.tableEnd);
}
export function originalFigures(content) {
  if (!/yibiao-illustration:(?:svg|visio)_/.test(content)) return { content, replacements: [] };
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
  // 本地样式注释不是正文，换色不应让同节 SVG 的正文指纹失效。
  return text.replace(/\r?\n%% yibiao-style #[a-f\d]{6} (?:yahei|song|hei|deng) (?:9|10|11|12) (?:continuous|chapter)[ \t]*(?=\r?\n {0,3}(?:`{3,}|~{3,}))/gi,'')
    .replace(/\s+/g, ' ').trim();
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

// 预览、导出和配图名额使用同一套围栏边界。代码示例中的图片不能占用配图名额。
function* codeFences(text) {
  const fences = /^ {0,3}(`{3,}|~{3,})([^\n]*)\r?\n/gm;
  for (let open; (open = fences.exec(text)); ) {
    const close = new RegExp('^ {0,3}' + open[1][0] + '{' + open[1].length + ',}[ \\t]*\\r?$', 'gm');
    const start = close.lastIndex = fences.lastIndex;
    const end = close.exec(text);
    yield { opening:open.index, start, end:end?.index, after:end ? close.lastIndex : text.length,
      mermaid:!!end && /^mermaid(?:\s|$)/i.test(open[2].trim()) };
    if (!end) return;
    fences.lastIndex = close.lastIndex;
  }
}

// 审计依赖正文。保留普通代码示例和段落，只移除本地配图、逐线表和完整的 Mermaid 围栏及图题。
export function reviewProse(text = '') {
  const ranges = figureBlocks(text).map(block => [block.start, block.tableEnd]);
  for (const { opening, after, mermaid } of codeFences(text)) {
    if (!mermaid) continue;
    const caption = text.slice(after).match(/^\s*\*图[：:][^*\n]+\*/)?.[0] || '';
    ranges.push([opening, after + caption.length]);
  }
  const parts = [];
  let cursor = 0;
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (cursor < start) parts.push(text.slice(cursor, start));
    cursor = Math.max(cursor, end);
  }
  parts.push(text.slice(cursor));
  return parts.join('\n').replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n\n').trim();
}

function illustrationProse(text) {
  // 等长占位让单图替换仍能按原文位置寻址。保留换行，避免把围栏两侧拼成一张图。
  const mask = match => match.replace(/[^\r\n]/g, ' ');
  const maskExamples = line => line
    .replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, mask)
    .replace(/(?<!\\)(\\+)(?=!\[|<img\b)(.)/gi, (match, slashes) => slashes.length % 2 ? mask(match) : match);
  let cursor = 0, mermaid = 0;
  const visible = [];
  for (const fence of codeFences(text)) {
    visible.push(maskExamples(text.slice(cursor, fence.opening)), mask(text.slice(fence.opening, fence.after)));
    if (fence.mermaid) mermaid++;
    cursor = fence.after;
  }
  visible.push(maskExamples(text.slice(cursor)));
  const prose = visible.join('');
  return { prose, mermaid };
}

export function inspectIllustrations(text = '') {
  const { prose, mermaid } = illustrationProse(text);
  const html = prose.match(/<img\b[^>]*>/gi)?.length || 0;
  const markdown = prose.match(/!\[[^\]\n]*\]\([^\n)]*\)/g)?.length || 0;
  return { prose, html, count: html + markdown + mermaid };
}

// 单图编辑仍按图片序号寻址。
export function illustrationBlocks(text = '') {
  const rows = [];
  const images = figureBlocks(text);
  let index = 0;
  for (const {opening, start, end, after, mermaid} of codeFences(text)) {
    while (images[index]?.start < opening) rows.push(images[index++]);
    while (images[index]?.start < after) index++;
    if (!mermaid) continue;
    const code = text.slice(start, end).replace(/\r?\n$/, '');
    const caption = text.slice(after).match(/^\s*\*图[：:]([^*\n]+)\*/)?.[1]?.trim();
    rows.push({mermaid:true, start, end:start+code.length, block:code, title:caption || 'Mermaid 图',
      caption, url:'', index:rows.length, table:'', tableEnd:start+code.length});
  }
  return rows.concat(images.slice(index));
}

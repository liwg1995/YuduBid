import { figureFonts, figurePalette, normalizeFigureStyle } from './figureDocument.mjs';

function repairXyChart(code) {
  let source = String(code || '').replace(/\r\n?/g, '\n').trim();
  if (!/^\s*xychart-beta\b/i.test(source)) {
    return source;
  }

  source = source
    .replace(/^\s*xychart-beta\s+/i, 'xychart-beta\n')
    .replace(/[ \t]+(title|x-axis|y-axis|line|bar)\b/g, '\n$1')
    .replace(/\n{2,}/g, '\n')
    .trim();

  source = source.replace(/^(\s*title\s+)(?!["'])(.+)$/gim, (_match, prefix, title) => {
    const cleanTitle = String(title || '').trim().replace(/^["']|["']$/g, '');
    return `${prefix}"${cleanTitle}"`;
  });

  source = source.replace(/^(\s*y-axis\s+)(?!["'\[])(.+?)\s+(-?\d+(?:\.\d+)?\s*-->\s*-?\d+(?:\.\d+)?)\s*$/gim, (_match, prefix, label, range) => {
    const cleanLabel = String(label || '').trim().replace(/^["']|["']$/g, '');
    return `${prefix}"${cleanLabel}" ${range}`;
  });

  return source;
}

function repairFlowchart(source) {
  let invalidLoopDepth = 0;
  const normalizedLines = [];

  for (const rawLine of String(source || '').split('\n')) {
    const trimmedLine = rawLine.trim();
    if (/^loop(?:\s|$)/i.test(trimmedLine)) {
      invalidLoopDepth += 1;
      continue;
    }
    if (invalidLoopDepth > 0 && /^end\s*$/i.test(trimmedLine)) {
      invalidLoopDepth -= 1;
      continue;
    }

    const multiSourceEdge = rawLine.match(/^(\s*)((?:[A-Za-z][\w-]*\s*&\s*)+[A-Za-z][\w-]*)\s*(-->|---|-.->|==>)\s*(.+?)\s*$/);
    if (multiSourceEdge) {
      const [, indent, sources, arrow, target] = multiSourceEdge;
      normalizedLines.push(...sources.split(/\s*&\s*/).map((nodeId) => `${indent}${nodeId} ${arrow} ${target}`));
      continue;
    }

    normalizedLines.push(rawLine);
  }

  return normalizedLines.join('\n')
    .replace(/\s*;\s*/g, '\n')
    .replace(/[ \t]+(?=[A-Za-z][\w-]*(?:\[[^\n]*?\]|\([^\n]*?\)|\{[^\n]*?\})?\s*(?:-->|---|-.->|==>))/g, '\n');
}

function cleanMermaidSource(code) {
  return String(code || '')
    .replace(/^\s*```(?:mermaid)?[ \t]*\r?\n/i, '')
    .replace(/\r?\n[ \t]*```[ \t]*$/i, '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(styleLine, '').trimEnd();
}

// Keep valid Mermaid intact. These repairs are only tried after it fails to render.
export function normalizeMermaidForExport(code) {
  let source = repairXyChart(cleanMermaidSource(code));

  if (/^\s*sequenceDiagram\b/i.test(source)) {
    source = source
      .replace(/[ \t]+(?=(?:loop|alt|opt|par|critical|break|rect)\b)/gi, '\n')
      .replace(/[ \t]+(?=(?:else|and)\b)/gi, '\n')
      .replace(/[ \t]+end(?=\s|$)/gi, '\nend\n')
      .replace(/[ \t]+(?=[A-Za-z][\w-]*\s*(?:--?>>?|->>?)\s*[A-Za-z][\w-]*\s*:)/g, '\n');
  } else if (/^\s*(?:flowchart|graph)\b/i.test(source)) {
    source = repairFlowchart(source);
  }

  return source.replace(/\n{3,}/g, '\n\n').trim();
}

export function mermaidRenderCandidates(code) {
  const source = cleanMermaidSource(code);
  return source ? [...new Set([source, normalizeMermaidForExport(source)])] : [];
}

// 仅保存白名单字段，保留图源，不把正文提供的配置直接交给 Mermaid。
const styleLine = /(?:^|\r?\n)%% yibiao-style (#[a-f\d]{6}) (yahei|song|hei|deng) (9|10|11|12) (continuous|chapter)[ \t]*$/i;
export function styleMermaid(code, theme, input) {
  const style = normalizeFigureStyle(input);
  const [color] = figurePalette(theme, style);
  const newline = code.includes('\r\n') ? '\r\n' : '\n';
  return code.replace(styleLine, '') + newline + '%% yibiao-style ' +
    [color, style.font, style.size, style.numbering].join(' ');
}

export function mermaidStyle(code) {
  const match = styleLine.exec(String(code || '').trimEnd());
  if (!match) return;
  const [, color, font, size, numbering] = match;
  return normalizeFigureStyle({color, font, size:Number(size), numbering});
}

export function mermaidAppearance(code) {
  const style = mermaidStyle(code);
  if (!style) return {};
  const fontFamily = figureFonts[style.font];
  const fontSize = Math.round(style.size * 20 / 9);
  const color = style.color;
  const tint = (ratio) => '#' + color.match(/[\da-f]{2}/gi).map(pair =>
    Math.round(255 - (255 - parseInt(pair,16)) * ratio).toString(16).padStart(2,'0')).join('');
  return {
    theme: 'base', fontFamily, fontSize,
    themeVariables: {
      fontFamily, fontSize:fontSize+'px', background:'#ffffff', textColor:'#172331',
      primaryColor:tint(.10), primaryBorderColor:color, primaryTextColor:'#172331',
      secondaryColor:tint(.18), secondaryBorderColor:color, secondaryTextColor:'#172331',
      tertiaryColor:tint(.04), tertiaryBorderColor:color, tertiaryTextColor:'#172331',
      lineColor:color, edgeLabelBackground:'#ffffff', clusterBkg:tint(.04), clusterBorder:color,
      actorBkg:tint(.10), actorBorder:color, actorTextColor:'#172331', signalColor:color,
      signalTextColor:'#172331', noteBkgColor:tint(.14), noteTextColor:'#172331', noteBorderColor:color,
    },
  };
}

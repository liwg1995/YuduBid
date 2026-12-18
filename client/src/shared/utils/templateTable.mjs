// 预览与 DOCX 使用同一套尺寸。内部单位为 1/20 磅，最后一次分配时取整。
const bodyCell = {
  font: '宋体', size: '小四', alignment: '居中对齐',
  text_color: '#000000', background_color: '#FFFFFF',
};

export const tableDefaults = {
  full_width: false,
  border_width: 1.5,
  inner_border_width: 0.5,
  border_color: '#000000',
  cell_padding_pt: 5.4,
  cell_vertical_padding_pt: 0,
  allow_row_split: true,
  repeat_header: true,
  caption_enabled: true,
  caption_font: '宋体',
  caption_size: '小五',
  caption_alignment: '居中对齐',
  caption_bold: false,
  caption_italic: false,
  header_row: { ...bodyCell, font: '黑体' },
  first_column_enabled: false,
  first_column: { ...bodyCell },
  body_cell: { ...bodyCell },
  table_width: { value: 0, unit: 'cm' },
  row_height: { value: 0, unit: 'cm' },
  row_rule: 'atLeast',
  cell_width: { value: 0, unit: 'cm' },
  column_widths: [],
  alignment: '左对齐',
  vertical_alignment: 'center',
  header_fill: false,
};

export function restoreTableDefaults(config) {
  return { ...config, table: structuredClone(tableDefaults) };
}

const factors = { cm: 1440 / 2.54, mm: 1440 / 25.4, in: 1440, pt: 20 };
function measure(length, reference) {
  return length.value * (length.unit === '%' ? reference / 100 : factors[length.unit]);
}

export function contentArea(page, paper) {
  const landscape = page.orientation === 'landscape';
  const width = ((landscape ? paper.height : paper.width) - 10 * (page.margin_left_cm + page.margin_right_cm)) * factors.mm;
  const height = ((landscape ? paper.width : paper.height) - 10 * (page.margin_top_cm + page.margin_bottom_cm)) * factors.mm;
  return { width: Math.max(1, Math.round(page.two_column ? (width - 480) / 2 : width)), height: Math.max(1, Math.round(height)) };
}

export function tableGeometry(config, area, count) {
  const table = { ...tableDefaults, ...config };
  const requested = table.full_width ? area.width : measure(table.table_width, area.width);
  const limit = Math.min(area.width, requested || area.width);
  const row = Math.min(area.height, Math.round(measure(table.row_height, area.height)));
  const columns = Array.from({ length: count }, (_, i) => {
    const col = table.column_widths[i];
    return col?.value ? measure(col, limit) : 0;
  });
  const used = columns.reduce((a,b) => a+b, 0);
  const free = columns.filter(x => !x).length;
  const cell = measure(table.cell_width, limit);
  if (!requested && !used && !cell) return { width: 0, columns: [], row };
  // 指定列优先。自动表宽按单元格收缩，固定表宽由未指定的列平分余量。
  const rest = (!requested && cell) || (free && used < limit ? (limit - used) / free : limit / count);
  const sizes = columns.map(x => x || rest);
  const total = sizes.reduce((a,b) => a+b, 0);
  const width = Math.max(count, Math.round(requested ? limit : Math.min(limit, total)));
  let previous = 0, sum = 0;
  const grid = sizes.map((size, i) => {
    sum += size;
    const edge = Math.min(width - count + i + 1, Math.max(previous + 1, Math.round(sum / total * width)));
    const span = edge - previous;
    previous = edge;
    return span;
  });
  return { width, columns: grid, row };
}

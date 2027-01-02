import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type { Nodes, Root } from 'mdast';

// 表格、连续列表、跨段引用等不能从中间切断。在独立线程用与正文相同的解析器处理。
const parser = unified().use(remarkParse).use(remarkGfm);

function omitPositions(node: Nodes, depth = 0): boolean {
  // 阅读模式不依赖源位置。避免把每个单元格的行、列、偏移重复传回 UI。
  delete node.position;
  let standalone = node.type !== 'footnoteDefinition' && (node.type !== 'definition' || depth === 1);
  if ('children' in node) {
    for (const child of node.children) if (!omitPositions(child, depth + 1)) standalone = false;
  }
  return standalone;
}

function splitBlocks(tree: Root) {
  // 链接定义必须随引用它的段落一起交给渲染器。脚注编号、嵌套定义仍以整篇为单位。
  const definitions = tree.children.filter(node => node.type === 'definition');
  // 参考文献过多时避免将全部定义复制到每一批，让正文转换器一次解析引用。
  if (definitions.length > 64) {
    omitPositions(tree);
    return [tree];
  }
  const blocks: Root[] = [];
  let current: Root = { type: 'root', children: [] };
  let start = 0;
  for (const node of tree.children) {
    if (node.type === 'definition') continue;
    const offset = node.position?.start.offset ?? start;
    if (current.children.length && offset - start >= 1800) {
      current.children.push(...definitions);
      blocks.push(current);
      current = { type: 'root', children: [] };
      start = offset;
    }
    current.children.push(node);
  }
  current.children.push(...definitions);
  blocks.push(current);
  const standalone = omitPositions(tree);
  return standalone ? blocks : [tree];
}

self.onmessage = ({ data }: MessageEvent<string>) => {
  const tree = parser.parse(data);
  self.postMessage(splitBlocks(tree));
};

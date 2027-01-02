import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';

// 预览工具栏和 Word 章节都已包含阶段标题。只移除开头同名的一行，保留自拟标题。
export function projectDocumentBody(content: string, title: string) {
  const markdown = unwrapMarkdownDocument(content).replace(/^(?:[ \t]*\r?\n)+/, '');
  const end = markdown.indexOf('\n');
  const heading = /^#{1,6}[ \t]+(.+)$/.exec((end < 0 ? markdown : markdown.slice(0, end)).trim());
  if (!heading) return markdown;
  const name = heading[1].replace(/^[\d.、\s]+/, '').replace(/^《(.+)》$/, '$1').trim();
  if (name !== title) return markdown;
  return end < 0 ? '' : markdown.slice(end + 1).replace(/^(?:[ \t]*\r?\n)+/, '');
}

const labels = [
  '项目名称', '文档版本', '版本号', '版本', '编制日期', '日期', '编制人', '所属公司',
  '所属单位', '适用对象', '适用周期', '汇报周期', '汇报人', '甲方/客户', '乙方/交付方',
].map(label => [...label].join('\\s*')).join('|');
const metaLabel = new RegExp(`^(${labels})\\s*[:：]\\s*`);

export function normalizeProjectManagementExportContent(content: string, title: string) {
  const body = projectDocumentBody(content, title);
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  let fence = '';
  let headingOffset: number | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line) continue;
    // 代码和图表中的 #、缩进、标签等都属于原始数据。
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = '';
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    const heading = /^(#{1,6})[ \t]+/.exec(line);
    if (heading) {
      headingOffset ??= heading[1].length === 1 ? 1 : 0;
      if (heading[1].length === 1 || (headingOffset && heading[1].length < 6)) lines[index] = '#' + line;
      continue;
    }
    if (!/[:：]/.test(line)) continue;
    const field = line.replace(/^(\*\*|__)([^*_]+?)\1/, '$2');
    const label = metaLabel.exec(field);
    if (label) {
      const separator = index && lines[index - 1] ? '\n' : '';
      lines[index] = separator + label[1].replace(/\s/g, '') + '：' + field.slice(label[0].length);
    }
  }
  return lines.join('\n');
}

import { useMemo, useState } from 'react';
import type { OutlineItem } from '../../../shared/types';
import './versionComparison.css';

type Block = { kind: '正文' | '目录' | '配图'; text: string; url?: string };
type Row = { before?: Block; after?: Block; changed: boolean };

function blocks(body: string, children: OutlineItem[]) {
  const result: Block[] = [];
  function append(content: string) {
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim() || /^\s*<!--\s*yibiao-illustration:\w+\s*-->\s*$/.test(line)) continue;
      for (const part of line.split(/(!\[[^\]]*\]\([^)]+\))/g)) {
        if (!part.trim()) continue;
        const image = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(part);
        if (image) result.push({ kind: '配图', text: image[1] || '无图题', url: image[2] });
        else result.push({ kind: /^#{1,6}\s/.test(part) ? '目录' : '正文', text: part });
      }
    }
  }
  append(body);
  for (const child of children) {
    result.push({ kind: '目录', text: child.title });
    append(child.content || '');
  }
  return result;
}
const equal = (a: Block, b: Block) => a.kind === b.kind && a.text === b.text && a.url === b.url;

// 限制每行的向前搜索范围，避免长章节构造平方级差异矩阵。
function align(left: Block[], right: Block[]) {
  const rows: Row[] = [];
  let i = 0,
    j = 0;
  while (i < left.length && j < right.length) {
    if (equal(left[i], right[j])) {
      rows.push({ before: left[i++], after: right[j++], changed: false });
      continue;
    }
    let skipLeft = 0,
      skipRight = 0;
    for (let n = 1; n <= 32; n++) {
      if (left[i + n] && equal(left[i + n], right[j])) {
        skipLeft = n;
        break;
      }
      if (right[j + n] && equal(left[i], right[j + n])) {
        skipRight = n;
        break;
      }
    }
    if (!skipLeft && !skipRight) {
      if (left[i].kind === right[j].kind) rows.push({ before: left[i++], after: right[j++], changed: true });
      else if (left[i].kind === '正文') skipRight = 1;
      else skipLeft = 1;
    }
    for (let k = 0; k < skipLeft; k++) rows.push({ before: left[i++], changed: true });
    for (let k = 0; k < skipRight; k++) rows.push({ after: right[j++], changed: true });
  }
  while (i < left.length) rows.push({ before: left[i++], changed: true });
  while (j < right.length) rows.push({ after: right[j++], changed: true });
  return rows;
}
function Cell({ block }: { block?: Block }) {
  if (!block) return <div aria-label="此版本无对应内容">—</div>;
  return (
    <div>
      {block.kind !== '正文' && <strong>{block.kind} · </strong>}
      {block.text}
      {block.url &&
        (block.url.startsWith('yibiao-asset://') ? (
          <img loading="lazy" src={block.url} alt={block.text} />
        ) : (
          <small>（仅比较图片引用，未加载外部图片）</small>
        ))}
    </div>
  );
}
interface Props {
  labels?: [string, string];
  before: string;
  after: string;
  previousChildren?: OutlineItem[];
  currentChildren?: OutlineItem[];
}
export default function VersionComparison({ before, after, previousChildren, currentChildren, labels }: Props) {
  const [onlyChanges, setOnlyChanges] = useState(true);
  const rows = useMemo(
    () => align(blocks(before, previousChildren || []), blocks(after, currentChildren || [])),
    [before, after, previousChildren, currentChildren],
  );
  const changes = rows.filter((row) => row.changed);
  return (
    <section className="bid-version-diff" aria-label="历史版本对比">
      <header>
        <div>
          <strong>{labels?.[0] || '历史版本'}</strong>
          <strong>{labels?.[1] || '当前版本'}</strong>
        </div>
        <label>
          <input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> 只看变化（
          {changes.length} 处）
        </label>
        {previousChildren && <small>含自动子节，手动目录不参与对比。</small>}
      </header>
      {!changes.length && <p>未发现正文、标题或图片引用的差异。</p>}
      {(onlyChanges ? changes : rows).map((row, index) => (
        <div key={index} className="bid-version-row" data-changed={row.changed}>
          {row.changed && (
            <small>
              {!row.before ? '新增' : !row.after ? '移除' : '修改'} · {(row.before || row.after)?.kind}
            </small>
          )}
          <Cell block={row.before} />
          <Cell block={row.after} />
        </div>
      ))}
    </section>
  );
}

import { useMemo } from 'react';
import { ChevronRightIcon, Pencil1Icon } from '@radix-ui/react-icons';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import type { FactoryExecutionFileDiff } from '../../shared/types/factoryProjects';
import { highlightFactoryCode } from './FactoryCodePreview';
import { factoryVersionDiff, type FactoryDiffLine } from './factoryVersionDiff';

const previewLimit = 240;

function FileDiff({ file, rows, coarse }: { file: string; rows: FactoryDiffLine[]; coarse: boolean }) {
  const visible = new Set<number>();
  for (let index = 0; index < rows.length; index++) {
    if (rows[index].kind === 'same') continue;
    for (let nearby = Math.max(0, index - 2); nearby <= Math.min(rows.length - 1, index + 2); nearby++) visible.add(nearby);
  }
  const indices = [...visible];
  return <div className="factory-file-change-diff">
    <header title={file}>{file}</header>
    {indices.length ? <div className="factory-file-change-lines factory-code-preview hljs" tabIndex={0} aria-label="代码差异">
      {indices.slice(0, previewLimit).map((index, offset) => {
        const row = rows[index];
        const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '−' : '';
        return <div key={index} className="factory-file-change-row" data-change={row.kind}>
          {offset > 0 && index > indices[offset - 1] + 1 && <span className="factory-file-change-gap">…</span>}
          <span className="factory-file-change-number" aria-hidden="true">{row.newLine ?? row.oldLine}</span>
          <span className="factory-file-change-sign" aria-label={row.kind === 'added' ? '新增' : row.kind === 'removed' ? '删除' : undefined}>{sign}</span>
          <code dangerouslySetInnerHTML={{ __html: highlightFactoryCode(file, row.text) || ' ' }}/>
        </div>;
      })}
    </div> : <p>没有可显示的文本行差异。</p>}
    {(coarse || indices.length > previewLimit) && <small>{coarse ? '大段改写按整段标记。' : ''}{indices.length > previewLimit ? '仅预览前 '+previewLimit+' 行差异。' : ''}</small>}
  </div>;
}

export default function FactoryExecutionFileChange({ file, before, after }: FactoryExecutionFileDiff) {
  const { rows, coarse } = useMemo(() => factoryVersionDiff(before || '', after || '', true), [before, after]);
  const additions = rows.filter(row => row.kind === 'added').length;
  const removals = rows.filter(row => row.kind === 'removed').length;
  const created = before === undefined;
  const label = created ? '已新建' : after === undefined ? '已删除' : '已编辑';
  return <DeferredDetails className="factory-file-change" summary={<>
    <Pencil1Icon aria-hidden="true"/>
    <span className="factory-file-change-label">{label}</span>
    <span className="factory-file-change-name" title={file}>{file.split('/').at(-1)}</span>
    <span className="factory-file-change-count"><span data-change="added">+{additions}</span> <span data-change="removed">−{removals}</span></span>
    {created && <span className="factory-file-change-new" aria-hidden="true"/>}
    <ChevronRightIcon className="factory-file-change-arrow" aria-hidden="true"/>
  </>}>
    <FileDiff file={file} rows={rows} coarse={coarse}/>
  </DeferredDetails>;
}

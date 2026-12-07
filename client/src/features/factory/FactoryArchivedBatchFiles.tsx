import { useEffect, useState } from 'react';
import { ArrowRightIcon, CodeIcon } from '@radix-ui/react-icons';
import type { FactoryArchivedChanges } from '../../shared/types/factoryRequirements';
import type { FactoryProjectFile } from '../../shared/types/factoryProjects';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryCodePreview from './FactoryCodePreview';

const kinds = { added: '新增', modified: '修改', deleted: '删除', recorded: '有写入记录' };

export default function FactoryArchivedBatchFiles({ id, batchId }: { id: string; batchId: string }) {
  const [changes, setChanges] = useState<FactoryArchivedChanges>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [preview, setPreview] = useState<FactoryProjectFile & { description: string }>();
  const { showToast } = useToast();

  useEffect(() => {
    let disposed = false;
    Promise.resolve().then(() => window.yibiao!.factory.requirementArchiveChanges({ id, batchId })).then(value => {
      if (!disposed) setChanges(value);
    }).catch(() => {
      if (!disposed) setError('暂时无法读取本批档案。');
    });
    return () => { disposed = true; };
  }, [id, batchId, retry]);

  if (error) return <div className="factory-archive-batch-state" role="alert">{error}
    <button type="button" onClick={() => { setError(''); setRetry(value => value + 1); }}>重新读取</button>
  </div>;
  if (!changes) return <p className="factory-archive-batch-state" role="status">正在读取本批档案…</p>;

  const { source, files, truncated, report } = changes;
  async function openFile(file: FactoryArchivedChanges['files'][number]) {
    const before = file.kind === 'deleted';
    setOpening(file.path);
    try {
      const value = await window.yibiao!.factory.requirementArchiveFile({ id, batchId, file: file.path, source, side: before ? 'before' : 'after' });
      const description = source === 'record' ? '工作区当前版本，可能包含后续批次的改动。' : before ? '本批删除前保存的文件版本。' : '本批完成时保存的文件版本。';
      setPreview({ ...value, description });
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), 'error');
    } finally { setOpening(undefined); }
  }

  return <div className="factory-archive-batch-content">
    {report && <DeferredDetails className="factory-archive-batch-report" summary="本批报告">
      <div className="factory-review-document"><MarkdownRenderer allowRawHtml={false}>{report}</MarkdownRenderer></div>
    </DeferredDetails>}
    {files.length ? <>
      <p className="factory-field-hint">{source === 'version' ? `${files.length} 个文件 · 保存的版本差异` : `${files.length} 个文件 · 历史写入记录，打开后查看工作区当前版本`}{truncated && ' · 列表已截取'}</p>
      <ul className="factory-archive-file-list">
        {files.map(file => <li key={file.path}><button type="button" disabled={Boolean(opening)} onClick={() => void openFile(file)}>
          <CodeIcon aria-hidden="true" />
          <span>{file.path}</span>
          <small data-change={file.kind}>{opening === file.path ? '读取中…' : kinds[file.kind]}</small>
          <ArrowRightIcon aria-hidden="true" />
        </button></li>)}
      </ul>
    </> : <p className="factory-field-hint">{source === 'version' ? '本批版本没有代码文件改动。' : '本批没有可确认的代码文件记录。'}</p>}
    {preview && <FactoryCodePreview {...preview} onClose={() => setPreview(undefined)} />}
  </div>;
}

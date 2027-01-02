import { useEffect, useState } from 'react';
import { ArrowRightIcon, CodeIcon, FileTextIcon } from '@radix-ui/react-icons';
import type { FactoryArchivedChanges } from '../../shared/types/factoryRequirements';
import type { FactoryProjectFile } from '../../shared/types/factoryProjects';
import AppDialog from '../../shared/ui/AppDialog';
import { useCollectionPage } from '../../shared/ui/CollectionPagination';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryCodePreview from './FactoryCodePreview';

const kinds = { added: '新增', modified: '修改', deleted: '删除', recorded: '有写入记录' };

export default function FactoryArchivedBatchFiles({ id, batchId, title }: { id: string; batchId: string; title: string }) {
  const [changes, setChanges] = useState<FactoryArchivedChanges>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [opening, setOpening] = useState<string>();
  const [preview, setPreview] = useState<FactoryProjectFile & { description: string }>();
  const [reportOpen, setReportOpen] = useState(false);
  const page = useCollectionPage(changes?.files || [], {
    label: '改动文件', pageSize: 8, compact: true, disabled: Boolean(opening), scrollListIntoView: true,
  });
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
    <div className="factory-archive-batch-tools">
      <p>{files.length > 0
        ? <><strong>{files.length}</strong> 个文件 · {source === 'version' ? '保存的版本差异' : '历史写入记录，打开后查看工作区当前版本'}{truncated && ' · 列表已截取'}</>
        : source === 'version' ? '本批版本没有代码文件改动。' : '本批没有可确认的代码文件记录。'}
      </p>
      {report && <button type="button" className="factory-archive-batch-report" aria-haspopup="dialog"
        disabled={Boolean(opening)} onClick={() => setReportOpen(true)}>
        <FileTextIcon aria-hidden="true" />查看本批报告
      </button>}
    </div>
    {files.length > 0 && <ul className="factory-archive-file-list">
      {page.items.map(file => <li key={file.path}><button type="button" disabled={Boolean(opening)} onClick={() => void openFile(file)}>
        <CodeIcon aria-hidden="true" />
        <span>{file.path}</span>
        <small data-change={file.kind}>{opening === file.path ? '读取中…' : kinds[file.kind]}</small>
        <ArrowRightIcon aria-hidden="true" />
      </button></li>)}
    </ul>}
    {page.pagination}
    {reportOpen && <AppDialog open title="本批报告" description={<span title={title}>{title}</span>}
      cardClassName="factory-archive-report-dialog" onOpenChange={setReportOpen}>
      <div className="factory-archive-report-body" tabIndex={0} role="region" aria-label="报告正文">
        <MarkdownPreview>{report}</MarkdownPreview>
      </div>
    </AppDialog>}
    {preview && <FactoryCodePreview {...preview} onClose={() => setPreview(undefined)} />}
  </div>;
}

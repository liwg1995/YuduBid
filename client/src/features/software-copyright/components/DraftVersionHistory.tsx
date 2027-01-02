import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import AppDialog from '../../../shared/ui/AppDialog';
import './draftVersionHistory.css';
import { useEffect, useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import type { SoftwareCopyrightDraftSaveResult, SoftwareCopyrightDraftVersion, SoftwareCopyrightDraftVersionComparison } from '../types';

interface DraftVersionHistoryProps {
  draftKey: string;
  revision?: string;
  disabled?: boolean;
  onRestored: (result: SoftwareCopyrightDraftSaveResult) => void;
}

export function DraftVersionHistory({ draftKey, revision, disabled, onRestored }: DraftVersionHistoryProps) {
  const { showToast } = useToast();
  const [versions, setVersions] = useState<SoftwareCopyrightDraftVersion[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [comparison, setComparison] = useState<SoftwareCopyrightDraftVersionComparison | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(true);
  const [loadingComparison, setLoadingComparison] = useState(false);
  const [listError, setListError] = useState('');
  const [compareError, setCompareError] = useState('');
  const [listRevision, setListRevision] = useState(0);
  const [compareRevision, setCompareRevision] = useState(0);
  const loading = loadingVersions || loadingComparison;
  const [restoreError, setRestoreError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const history = useCollectionPage(versions, {
    label: '草稿版本', compact: true, disabled: restoring,
    selection: { index: versions.findIndex(item => item.id === selectedId), onSelect: index => setSelectedId(versions[index].id) },
  });

  useEffect(() => {
    let active = true;
    setLoadingVersions(true); setListError('');
    setComparison(null);
    Promise.resolve().then(() => {
      const api = window.yibiao?.softwareCopyright;
      if (!api) throw new Error('版本历史服务尚未就绪，请重启客户端后重试');
      return api.listDraftVersions(draftKey);
    })
      .then((items) => {
        if (!active) return;
        setVersions(items || []);
        setSelectedId((current) => items?.some((item) => item.id === current) ? current : (items?.[0]?.id || ''));
      })
      .catch((error) => { if (active) { const message = error instanceof Error ? error.message : '读取草稿版本失败'; setListError(message); showToast(message, 'error'); } })
      .finally(() => active && setLoadingVersions(false));
    return () => { active = false; };
  }, [draftKey, revision, showToast, listRevision]);

  useEffect(() => {
    if (!selectedId || loadingVersions || listError) {
      setComparison(null); setLoadingComparison(false);
      return;
    }
    let active = true;
    setLoadingComparison(true); setCompareError('');
    setComparison(null);
    Promise.resolve().then(() => {
      const api = window.yibiao?.softwareCopyright;
      if (!api) throw new Error('版本比较服务尚未就绪，请重启客户端后重试');
      return api.compareDraftVersion({ key: draftKey, versionId: selectedId });
    })
      .then((result) => active && setComparison(result || null))
      .catch((error) => { if (active) { const message = error instanceof Error ? error.message : '比较草稿版本失败'; setCompareError(message); showToast(message, 'error'); } })
      .finally(() => active && setLoadingComparison(false));
    return () => { active = false; };
  }, [draftKey, selectedId, revision, showToast, compareRevision, loadingVersions, listError]);

  async function handleRestore() {
    if (!selectedId || disabled || loading || restoring || !comparison?.changed) return;
    setRestoreError('');
    setRestoring(true);
    try {
      const result = await window.yibiao?.softwareCopyright.restoreDraftVersion({ key: draftKey, versionId: selectedId });
      if (!result) throw new Error('版本恢复服务尚未就绪，请重启客户端后重试');
      onRestored(result);
      setConfirmOpen(false);
      showToast('历史版本已恢复，恢复前内容已自动备份', 'success');
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : '恢复草稿版本失败');
    } finally {
      setRestoring(false);
    }
  }

  if (listError) return <div className="software-copyright-version-empty" role="alert"><strong>版本历史读取失败</strong><span>{listError}</span><button type="button" className="secondary-action" onClick={() => setListRevision(value => value + 1)}>重试读取</button></div>;
  if (loading && !versions.length) return <div className="software-copyright-empty">正在读取版本历史...</div>;
  if (!versions.length) {
    return (
      <div className="software-copyright-version-empty">
        <strong>还没有历史版本</strong>
        <span>编辑并保存草稿后，系统会自动保留保存前内容；确认草稿时也会记录确认版本。</span>
      </div>
    );
  }

  return (
    <div className="software-copyright-version-workspace">
      <div className="yb-collection-stack">
        <aside className="software-copyright-version-list" aria-label="草稿版本列表" key={history.page}>
          {history.items.map((version, index) => (
            <button
              type="button"
              className={selectedId === version.id ? 'is-active' : ''}
              aria-pressed={selectedId === version.id}
              disabled={restoring}
              onClick={() => setSelectedId(version.id)}
              key={version.id}
            >
              <span>版本 {versions.length - history.offset - index}</span>
              <strong>{version.reason}</strong>
              <small>{new Date(version.createdAt).toLocaleString()} · <span className="yb-figure">{version.lineCount}</span> 行</small>
            </button>
          ))}
        </aside>
        {history.pagination}
      </div>
      <div className="software-copyright-version-detail" aria-busy={loading}>
        {comparison ? (
          <>
            <header>
              <div>
                <strong>{comparison.changed ? '与当前草稿存在差异' : '与当前草稿一致'}</strong>
                <span>新增 <b className="yb-figure" data-tone="success">{comparison.addedLineCount}</b> 行，删除 <b className="yb-figure" data-tone="danger">{comparison.removedLineCount}</b> 行</span>
              </div>
              <button
                type="button"
                className="secondary-action"
                disabled={disabled || loading || restoring || !comparison.changed}
                onClick={() => { setRestoreError(''); setConfirmOpen(true); }}
              >
                恢复此版本
              </button>
            </header>
            <div className="software-copyright-version-diff" aria-label="版本差异预览">
              {comparison.lines.length ? comparison.lines.map((line, index) => (
                <div className={`is-${line.type}`} key={`${line.type}-${line.oldLine || 0}-${line.newLine || 0}-${index}`}>
                  <span>{line.oldLine || ''}</span>
                  <span>{line.newLine || ''}</span>
                  <code>{line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '} {line.content || ' '}</code>
                </div>
              )) : <div className="software-copyright-version-same">内容完全一致</div>}
            </div>
            {comparison.truncated && <p className="software-copyright-version-note">差异较多，当前仅展示前 120 行新增和前 120 行删除内容。</p>}
          </>
        ) : compareError ? <div className="software-copyright-version-empty" role="alert"><strong>版本比较失败</strong><span>{compareError}</span><button type="button" className="secondary-action" onClick={() => setCompareRevision(value => value + 1)}>重试比较</button></div> : <div className="software-copyright-empty">{loading ? '正在比较版本…' : '请选择需要比较的版本。'}</div>}
      </div>

      <AppDialog open={confirmOpen} onOpenChange={setConfirmOpen} cardClassName="sc-dialog" preventClose={restoring}
        title="恢复此版本？" description="当前草稿会先自动备份。恢复后，请重新检查并确认草稿。"
        actions={<>
          <button type="button" className="sc-btn" disabled={restoring} onClick={() => setConfirmOpen(false)}>取消</button>
          <button type="button" className="primary-action" disabled={disabled || loading || restoring || !comparison?.changed} onClick={() => void handleRestore()}>
            {restoring ? '正在恢复…' : '确认恢复'}
          </button>
        </>}>
        {restoreError && <div className="sc-error" role="alert">{restoreError}</div>}
      </AppDialog>
    </div>
  );
}

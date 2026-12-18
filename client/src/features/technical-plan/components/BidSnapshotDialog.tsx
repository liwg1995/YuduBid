import { useEffect, useState } from 'react';
import { AppDialog, useToast } from '../../../shared/ui';
import type { TechnicalPlanProject } from '../types';

interface Snapshot {
  id: string;
  label: string;
  date: string;
  chapters: number;
}

export default function BidSnapshotDialog({
  project,
  close,
  onRestore,
}: {
  project: TechnicalPlanProject;
  close: () => void;
  onRestore: () => void;
}) {
  const { showToast } = useToast();
  const [rows, setRows] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState<Snapshot>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const request = (action: 'list' | 'create' | 'restore', id?: string) =>
    window.yibiao!.technicalPlan.projectSnapshots({
      workflowKind: project.workflowKind,
      projectId: project.id,
      action,
      id,
    });

  useEffect(() => {
    let current = true;
    request('list')
      .then((list) => {
        if (current) setRows(list);
      })
      .catch((reason) => {
        if (current) setError(reason.message);
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [project.id, project.workflowKind]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      setRows(await request(selected ? 'restore' : 'create', selected?.id));
      if (selected) {
        onRestore();
        showToast('项目已恢复，恢复前的状态已保存为新快照。', 'success');
        close();
      } else showToast('项目快照已保存', 'success');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '快照操作失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
      preventClose={busy}
      title={selected ? '确认恢复项目？' : '项目快照'}
      description={
        selected
          ? `将“${project.name}”恢复到 ${new Date(selected.date).toLocaleString('zh-CN')}。当前目录、正文、设置和任务进度会被替换，恢复前会自动保存当前版本。`
          : `“${project.name}”保留最近 5 份本地快照。生成、扩写和重置前会自动保存。快照包含图片引用，不含共享图片库和模型密钥。`
      }
      actions={
        <>
          <button
            className="secondary-action"
            disabled={busy}
            onClick={() => (selected ? setSelected(undefined) : close())}
          >
            {selected ? '返回列表' : '关闭'}
          </button>
          <button className="primary-action" disabled={busy} onClick={() => void submit()}>
            {busy ? '处理中…' : selected ? '确认恢复' : '保存当前快照'}
          </button>
        </>
      }
    >
      {error && <p role="alert">{error}</p>}
      {!selected && !busy && !error && !rows.length && <p>暂无项目快照。</p>}
      {!selected && (
        <div style={{ maxHeight: '46vh', overflow: 'auto' }}>
          {rows.map((row) => (
            <div
              key={row.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 0',
                borderBottom: '1px solid var(--yb-border)',
              }}
            >
              <div style={{ flex: 1 }}>
                <strong>{row.label}</strong>
                <br />
                <small>
                  {row.date && new Date(row.date).toLocaleString('zh-CN')} · {row.chapters} 节有正文
                </small>
              </div>
              <button
                className="secondary-action"
                disabled={busy || !row.date}
                onClick={() => {
                  setError('');
                  setSelected(row);
                }}
              >
                恢复
              </button>
            </div>
          ))}
        </div>
      )}
    </AppDialog>
  );
}

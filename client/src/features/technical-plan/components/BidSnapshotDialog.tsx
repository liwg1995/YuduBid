import { useEffect, useState } from 'react';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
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
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [rows, setRows] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState<Snapshot>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const request = (action: 'list' | 'create' | 'restore' | 'delete' | 'clear', id?: string) =>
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

  const removeSnapshots = async (row?: Snapshot) => {
    const target = row
      ? `快照“${row.label}”${row.date ? `（${new Date(row.date).toLocaleString('zh-CN')}）` : ''}`
      : `全部 ${rows.length} 份快照`;
    const accepted = await confirm({
      title: row ? '删除这份快照？' : '清空全部快照？',
      description: `将永久删除项目“${project.name}”的${target}。当前项目内容不受影响。此操作无法撤销。`,
      confirmLabel: row ? '确认删除' : '确认清空',
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError('');
    try {
      setRows(await request(row ? 'delete' : 'clear', row?.id));
      showToast(row ? '快照已删除' : '已清空本项目的全部快照', 'success');
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : '删除快照失败', 'error');
      // 批量删除中途遇到文件占用时，重新读取实际剩余的快照。
      try {
        setRows(await request('list'));
      } catch {
        setRows([]);
        setError('无法读取快照，请重新打开项目快照。');
      }
    } finally {
      setBusy(false);
    }
  };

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
          {!selected && rows.length > 0 && (
            <button
              className="danger-action"
              style={{ marginRight: 'auto' }}
              disabled={busy}
              onClick={() => void removeSnapshots()}
            >
              清空全部快照
            </button>
          )}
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
              <button
                className="danger-action"
                disabled={busy}
                onClick={() => void removeSnapshots(row)}
              >
                删除
              </button>
            </div>
          ))}
        </div>
      )}
    </AppDialog>
  );
}

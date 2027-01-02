import { useState } from 'react';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useSoftwareRead, useSoftwareTask } from '../hooks/useSoftwareTask';
import { getCodeMaterialRiskTips, softwareApi, workflow } from '../model/workflow';
import type { SoftwareCopyrightState, SoftwareCopyrightOptions } from '../types';

const exportItemRows: Array<{ key: keyof SoftwareCopyrightOptions['exportItems']; label: string }> = [
  { key: 'application', label: '申请表 TXT' },
  { key: 'manual', label: '操作手册 DOCX' },
  { key: 'code', label: '代码材料 DOCX + TXT' },
  { key: 'report', label: '生成报告' },
];

export default function SoftwareExportConfirmDialog({ state, ready, onClose }: {
  state: SoftwareCopyrightState; ready: boolean; onClose: () => void;
}) {
  const task = useSoftwareTask();
  const [items, setItems] = useState(state.options.exportItems);
  const { data, loading, error, retry } = useSoftwareRead(state.draftDir || 'manifest', async () => softwareApi().readCodeManifest());
  const tips = getCodeMaterialRiskTips(data || null, state.options.codeIncludedPaths, state.options.codeExcludedPaths);
  const { codeReviewed, confirmed, assetsReady, running } = workflow(state);
  const allowed = ready && confirmed && assetsReady && codeReviewed && data && !data.audit?.some(item => item.status === 'fail') && Object.values(items).some(Boolean);
  function submit() {
    if (!allowed || running) return;
    void task.run('正在启动导出', async () => {
      await softwareApi().exportFinal({ exportItems: items });
      onClose();
    });
  }
  return <AppDialog open onOpenChange={onClose} preventClose={task.busy} cardClassName="sc-dialog sc-export"
    title="导出正式资料" description={`${state.fields.softwareName} · ${state.fields.version} · 代码 ${state.fields.pageCount} 页`}
    actions={<>
      <button className="secondary-action" onClick={onClose} disabled={task.busy}>取消</button>
      <button className="primary-action" onClick={submit} disabled={!allowed || task.busy || running}>{task.pending || '确认导出'}</button>
    </>}>
    <div className="sc-dialog-body sc-stack">
      <div className="sc-grid">
        {exportItemRows.map(({ key, label }) => <label key={key} className="sc-check sc-check-line">
          <input type="checkbox" checked={items[key]} disabled={task.busy} onChange={event => setItems({ ...items, [key]: event.target.checked })} />{label}
        </label>)}
      </div>
      {loading ? <small role="status">正在核对代码清单…</small> :
        error ? <WorkspaceLoadError message={error} onRetry={retry} /> :
        !data ? <div role="alert" className="sc-error">代码提取清单缺失，请返回草稿重新抽取。</div> :
        !Object.values(items).some(Boolean) ? <small className="sc-warn" role="alert">请至少选择一项材料</small> :
        tips.length > 0 && <details><summary className="sc-warn">代码材料提醒（{tips.length}）</summary>
          <ul className="sc-tips">{tips.map(tip => <li key={tip}>{tip}</li>)}</ul></details>}
      <small>将按已确认的草稿生成所选文件和 ZIP 包。提交前请对照受理机构要求复核内容和排版。</small>
      {task.failure && <div className="sc-error" role="alert">{task.failure}</div>}
    </div>
  </AppDialog>;
}

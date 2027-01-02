import { CheckCircledIcon, ChevronRightIcon, ExclamationTriangleIcon } from '@radix-ui/react-icons';
import AppDialog from '../../../shared/ui/AppDialog';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import { useSoftwareRead } from '../hooks/useSoftwareTask';
import { softwareApi, workflow } from '../model/workflow';
import type { SoftwareCopyrightState, SoftwareCopyrightDraftValidationIssue, SoftwareCopyrightConsistencyCheck } from '../types';
import { MaterialConsistencyReview } from './MaterialConsistencyReview';

interface Props {
  state: SoftwareCopyrightState;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
  onFix: (target: string, field?: string) => void;
}

export default function DraftChecks({ state, busy, error, onClose, onConfirm, onFix }: Props) {
  const { codeReviewed, assetsReady, confirmed } = workflow(state);
  const { data, loading, error: loadError, retry } = useSoftwareRead('check', async () => softwareApi().validateDraft());
  const issues = data?.issues || [];
  const errors = issues.filter(issue => issue.severity === 'error').length;
  const ready = data?.valid && codeReviewed && assetsReady;
  function locate(issue: SoftwareCopyrightDraftValidationIssue) {
    if (issue.type === 'field' || issue.key === 'sourceLineCount') return onFix('fields', issue.key);
    if (issue.type === 'code' || issue.key === 'codeManifest') return onFix('code');
    if (issue.key === 'ai' || issue.key === 'image-placement' || (issue.key === 'manual' && issue.severity === 'warning')) return onFix('assets');
    onFix(issue.key || 'application');
  }
  function compare(check: SoftwareCopyrightConsistencyCheck) {
    onFix(check.target, check.id === 'source-line-count' ? 'sourceLineCount' : undefined);
  }
  return <AppDialog open onOpenChange={onClose} title="检查草稿" cardClassName="sc-dialog sc-review-dialog" preventClose={busy}
    description="核对登记信息和材料内容。确认后会保存一份快照，供复核和导出使用。"
    actions={<>
      <button className="secondary-action" disabled={busy} onClick={onClose}>返回草稿</button>
      {!confirmed && data && (ready ? <button className="primary-action" disabled={busy} onClick={onConfirm}>{busy ? '正在确认…' : '确认草稿'}</button>
        : !codeReviewed ? <button className="primary-action" onClick={() => onFix('code')}>核对代码</button>
        : !assetsReady ? <button className="primary-action" onClick={() => onFix('assets')}>核对配图</button>
        : <button className="primary-action" onClick={() => locate(issues.find(item => item.severity === 'error')!)}>处理首个问题</button>)}
    </>}>
    <div className="sc-dialog-body">
      {loading && <p role="status">正在核对各份材料…</p>}
      {loadError && <WorkspaceLoadError message={loadError} onRetry={retry} />}
      {error && <div className="sc-error" role="alert">{error}</div>}
      {data && <>
        <div className={`sc-row sc-summary ${errors ? 'sc-danger' : 'sc-success'}`}>{errors ? <ExclamationTriangleIcon /> : <CheckCircledIcon />}
          <strong>{errors ? `${errors} 项需要修改` : '草稿完整性检查通过'}</strong>
          {issues.length > errors && <small className="sc-warn">另有 {issues.length - errors} 项提醒</small>}
        </div>
        {!codeReviewed && <button className="sc-list-row" onClick={() => onFix('code')}>代码材料尚未核对<ChevronRightIcon /></button>}
        {!assetsReady && <button className="sc-list-row" onClick={() => onFix('assets')}>手册配图尚未核对<ChevronRightIcon /></button>}
        {issues.filter(issue => issue.type !== 'consistency').map((issue, index) => (
          <button className="sc-list-row" key={index} onClick={() => locate(issue)}>
            <span className={issue.severity === 'error' ? 'sc-danger' : 'sc-warn'}>{issue.severity === 'error' ? '待修改' : '提醒'}</span>
            <span className="sc-push">{issue.message}</span><ChevronRightIcon />
          </button>
        ))}
        <MaterialConsistencyReview checks={data.consistencyChecks} onNavigate={compare} />
      </>}
    </div>
  </AppDialog>;
}

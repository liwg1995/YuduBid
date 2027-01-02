import * as Popover from '@radix-ui/react-popover';
import { ArrowRightIcon, CheckIcon, Cross2Icon, DotsHorizontalIcon, FileTextIcon, MagnifyingGlassIcon, Pencil2Icon, ReaderIcon } from '@radix-ui/react-icons';
import type { ReactNode } from 'react';
import BusinessTaskProgress from '../../../shared/ui/BusinessTaskProgress';
import { taskInProgress } from '../model/patentWorkflow';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';

export function PatentMark({ kind = 'source' }: { kind?: 'source' | 'draft' | 'revision' | 'analysis' }) {
  const Icon = kind === 'draft' ? CheckIcon : kind === 'revision' ? Pencil2Icon : MagnifyingGlassIcon;
  return <div aria-hidden="true" className="pt-mark">
    {kind === 'analysis' ? <ReaderIcon /> : <FileTextIcon />}<span><Icon /></span>
  </div>;
}

export function PatentRouteHint() {
  return <p className="pt-route">选择资料<ArrowRightIcon />确认专利点<ArrowRightIcon />生成交底书</p>;
}

interface MenuAction { label: string; disabled?: boolean; danger?: boolean; onSelect: () => void }
export function PatentMenu({ label, items }: { label: string; items: MenuAction[] }) {
  return <Popover.Root>
    <Popover.Trigger className="pt-btn pt-icon" title={label} aria-label={label}><DotsHorizontalIcon /></Popover.Trigger>
    <Popover.Portal>
      <Popover.Content className="pt-menu" align="end" sideOffset={5} collisionPadding={8} aria-label={label}>
        {items.map(item => <Popover.Close key={item.label} asChild>
          <button type="button" className={item.danger ? 'pt-danger' : undefined} disabled={item.disabled} onClick={item.onSelect}>{item.label}</button>
        </Popover.Close>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function PatentNotice({ children, danger, dismiss }: { children: ReactNode; danger?: boolean; dismiss?: () => void }) {
  return <div className={`pt-notice${danger ? ' is-error' : ''}`} role={danger ? 'alert' : 'status'}>
    <div className="pt-push">{children}</div>
    {dismiss && <button type="button" className="pt-btn pt-icon" aria-label="关闭提示" onClick={dismiss}><Cross2Icon /></button>}
  </div>;
}

export function PatentProgress({ workspace: w }: WorkspaceProps) {
  const { state: { task }, word, paused } = w;
  const { exportProgress, exportingWord } = word;
  const mining = task?.type === 'patent-mining';
  const [label, action] = mining ? ['挖掘专利点', '继续挖掘'] : task?.type === 'patent-disclosure'
    ? ['生成交底书', ''] : task?.type === 'patent-prior-art' ? ['整理查新资料', ''] : ['生成修订版', ''];
  return <>
    {task && (taskInProgress(task) || paused) && <div className="pt-progress">
      <div className="pt-push">
        <BusinessTaskProgress label={label} percent={task.progress} status={paused ? 'paused' : 'active'} />
        <small role="status">{paused ? '继续时将重新发起本轮分析。' : task.message}</small>
      </div>
      {mining && <div className="pt-row">
        {paused ? <button className="primary-action" disabled={w.busy} onClick={() => void w.startMining()}>{action}</button>
          : <button className="secondary-action" disabled={task.status !== 'running'} onClick={() => void w.controlMining('pause')}>暂停</button>}
        <button className="pt-btn" disabled={task.status === 'stopping'} onClick={() => void w.controlMining('stop')}>停止</button>
      </div>}
      <button className="pt-btn" onClick={() => w.open('records')}>详情</button>
    </div>}
    {exportingWord && <div className="pt-progress"><div className="pt-push">
      <BusinessTaskProgress label="导出 Word" percent={exportProgress.progress} status="active" />
      <small role="status">{exportProgress.message}</small>
    </div></div>}
    {!exportingWord && exportProgress.message && <PatentNotice danger={!!exportProgress.error} dismiss={word.dismissExport}>
      {exportProgress.message}
      {word.exportFilePath && <button className="pt-link" onClick={() => void word.handleOpenExportLocation()}>打开文件位置</button>}
      {!!exportProgress.warnings.length && <details><summary>查看导出提示（{exportProgress.warnings.length}）</summary>
        {exportProgress.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</details>}
    </PatentNotice>}
  </>;
}

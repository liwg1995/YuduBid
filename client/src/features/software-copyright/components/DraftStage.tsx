import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { ArrowRightIcon, CheckIcon, ImageIcon, ResetIcon } from '@radix-ui/react-icons';
import { MarkdownEditor, MarkdownPreview, useAppDialog } from '../../../shared/ui';
import WorkspaceLoadError from '../../../shared/ui/WorkspaceLoadError';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { useSoftwareRead, useSoftwareTask } from '../hooks/useSoftwareTask';
import { draftLabel, softwareApi, workflow, type DraftView, type Tool } from '../model/workflow';
import type { SoftwareCopyrightDraftFile, SoftwareCopyrightDraftSaveResult, SoftwareCopyrightState } from '../types';
import { DraftVersionHistory } from './DraftVersionHistory';
import { ManualStructureEditor } from './ManualStructureEditor';
import SoftwareMenu from './SoftwareMenu';

export interface DraftHandle { beforeLeave: () => Promise<boolean> }
export interface DraftTarget { key: string; view: DraftView; focusTitle?: number }

// 申请表以逐行的登记文本保存。只为标准记录排版，手写 Markdown 仍按原文预览。
function ApplicationPreview({ content }: { content: string }) {
  const title = /^# ([^\r\n]+)\r?\n/.exec(content.trim());
  const details = content.trim().slice(title?.[0].length ?? 0).trim();
  const rows = details.split(/\r?\n(?=➤)/).map(line => /^➤([^：\r\n]+)：([\s\S]*)$/u.exec(line.trimEnd()));
  if (!rows.length || rows.some(row => !row)) return <MarkdownPreview>{content}</MarkdownPreview>;
  return <>
    {title && <h1>{title[1]}</h1>}
    <dl className="sc-application">
      {rows.map((row, index) => row && <div key={index}>
        <dt>{row[1]}</dt>
        <dd className={row[2].includes('待用户确认') ? 'sc-warning' : undefined}>{row[2] || '—'}</dd>
      </div>)}
    </dl>
  </>;
}

interface Props {
  state: SoftwareCopyrightState;
  cache: Map<string, SoftwareCopyrightDraftFile>;
  target: DraftTarget;
  disabled: boolean;
  onTarget: (target: DraftTarget) => void;
  onSaved: (state: SoftwareCopyrightState) => void;
  onTool: (tool: Tool) => void;
  onGenerate: () => void;
  onResult: () => void;
}

const DraftStage = forwardRef<DraftHandle, Props>(function DraftStage({
  state, cache, target, disabled, onTarget, onSaved, onTool, onGenerate, onResult,
}, ref) {
  const task = useSoftwareTask();
  const { confirm } = useAppDialog();
  const { confirmed, codeReviewed, assetsReady } = workflow(state);
  const split = Boolean(state.drafts.code2);
  const main = ['application', 'manual', 'code1', 'code2'].filter(key => state.drafts[key]);
  const extra = Object.keys(state.drafts).filter(key => !main.includes(key));
  const key = state.drafts[target.key] ? target.key : main[0] || extra[0];
  const path = state.drafts[key];
  const view = target.view === 'structure' && key !== 'manual' ? 'preview' : target.view;
  const [edit, setEdit] = useState<string>();
  const load = useSoftwareRead(cache.has(path) ? '' : path, () => softwareApi().readDraft(key));
  useEffect(() => {
    if (load.data && !cache.has(path)) cache.set(path, load.data);
  }, [cache, path, load.data]);
  const file = cache.get(path) || load.data;
  const content = edit ?? file?.content ?? '';
  const dirty = edit !== undefined && edit !== file?.content;
  const preview = useMemo(() => view === 'preview' ? unwrapMarkdownDocument(content) : '', [view, content]);
  const locked = task.busy || disabled;
  const modes: Array<{ value: DraftView; label: string }> = [
    { value: 'preview', label: '预览' }, { value: 'edit', label: '编辑' },
  ];
  if (key === 'manual') modes.push({ value: 'structure', label: '章节' });
  modes.push({ value: 'history', label: '历史' });

  function apply(result: SoftwareCopyrightDraftSaveResult) {
    const { state: next, ...saved } = result;
    cache.set(path, saved);
    setEdit(undefined);
    onSaved(next);
  }
  function save() {
    return task.run('正在保存草稿', async () => {
      apply(await softwareApi().saveDraft({ key, content }));
    }, '草稿已保存');
  }
  async function beforeLeave() {
    if (task.busy) return false;
    if (!dirty) return true;
    const ok = await confirm({
      title: '保存草稿修改？', description: `“${draftLabel(key, split)}”有未保存的内容。保存后会保留上一版，并重新核对材料。`,
      confirmLabel: '保存并继续', cancelLabel: '继续编辑',
    });
    return ok && save();
  }
  useImperativeHandle(ref, () => ({ beforeLeave }));

  async function select(next: string, mode: DraftView = 'preview') {
    if (next !== key || mode === 'history') {
      if (!await beforeLeave()) return;
      setEdit(undefined);
    }
    onTarget({ key: next, view: mode });
  }
  async function discard() {
    if (await confirm({ title: '放弃本次修改？', description: '当前草稿将恢复到上次保存的内容。', confirmLabel: '放弃修改', danger: true })) setEdit(undefined);
  }
  const next = !codeReviewed ? { label: '核对代码', action: () => onTool('code') }
    : !assetsReady ? { label: '核对配图', action: () => onTool('assets') }
    : !confirmed ? { label: '检查并确认草稿', action: () => onTool('check') }
    : { label: '复核导出', action: onResult };

  return <>
    <div className="sc-doc-bar sc-row sc-wrap">
      <div className="sc-row sc-wrap sc-doc-nav" role="group" aria-label="草稿材料">
        {main.map(item => <button type="button" className="sc-btn" key={item} aria-pressed={item === key}
          disabled={locked} onClick={() => void select(item)}>{draftLabel(item, split)}</button>)}
        {extra.length > 0 && <SoftwareMenu label="其他草稿" text={extra.includes(key) ? draftLabel(key) : '其他'}
          items={extra.map(item => ({ label: draftLabel(item), disabled: locked, onSelect: () => void select(item) }))} />}
      </div>
      <div className="sc-row sc-end">
        {key === 'manual' && <button className="sc-btn" onClick={() => onTool('assets')} disabled={locked}><ImageIcon />手册配图</button>}
        <WorkspaceViewControl label="草稿视图" value={view} options={modes.map(mode => ({ ...mode, disabled: locked }))} onChange={mode => void select(key, mode)} />
      </div>
    </div>
    {['code1', 'code2', 'codeManifest'].includes(key) && <small className="sc-doc-hint">
      这里的修改仅保存在草稿中。正式代码按“核对代码”中的源码分页导出。
    </small>}
    {key === 'application' && view === 'edit' && <small className="sc-doc-hint">
      请保留每项开头的“➤字段名：”，可在内容中换行。修改登记信息后，手动编辑过的字段会保留。
    </small>}
    {load.error && !file ? <WorkspaceLoadError title="读取草稿失败" message={load.error} onRetry={load.retry} />
      : !file ? <div className="sc-wait" role="status">正在读取{draftLabel(key, split)}…</div>
      : view === 'edit' ? <MarkdownEditor key={key} deferLayout className="sc-editor" ariaLabel={`编辑${draftLabel(key, split)}`}
        disabled={locked} value={content} onChange={setEdit} />
      : <div key={view + key} className="sc-scroll sc-doc-scroll">
        {view === 'history' ? <DraftVersionHistory draftKey={key} revision={file.updatedAt} disabled={locked}
          onRestored={result => { apply(result); onTarget({ key, view: 'preview' }); }} />
          : view === 'structure' ? <ManualStructureEditor markdown={content} disabled={locked} onChange={setEdit}
              expectedDocumentTitle={`${state.fields.softwareName.trim()} 操作手册`} focusDocumentTitleRequest={target.focusTitle}
              assets={state.options.screenshotMode === 'ai' ? state.aiIllustrations : state.options.screenshotMode === 'manual' ? state.manualScreenshots : []} />
          : <article className="sc-document markdown-viewer" aria-label={draftLabel(key, split)}>
            {!preview.trim() ? <p>草稿为空，点击“编辑”添加内容。</p>
              : key === 'application' ? <ApplicationPreview content={preview} /> : <MarkdownPreview>{preview}</MarkdownPreview>}
          </article>}
      </div>}
    <footer className="sc-bar">
      <small className="sc-push sc-row" role="status">
        {task.pending || (dirty ? <span className="sc-warn">未保存</span> : file && <span className="sc-row sc-success"><CheckIcon />{confirmed ? '已确认' : '已保存'}</span>)}
        {file && <span><span className="yb-figure">{content.length.toLocaleString()}</span> 字</span>}</small>
      {dirty ? <>
        <button className="sc-btn" disabled={locked} onClick={() => void discard()}><ResetIcon />放弃修改</button>
        <button className="primary-action" disabled={locked} onClick={() => void save()}>保存草稿</button>
      </> : <>
        <SoftwareMenu label="草稿工具" text="工具" items={[
          { label: '核对代码', onSelect: () => onTool('code'), disabled: locked },
          { label: '手册配图', onSelect: () => onTool('assets'), disabled: locked },
          { label: '检查草稿', onSelect: () => onTool('check'), disabled: locked },
          { label: '重新生成草稿', onSelect: onGenerate, disabled: locked },
        ]} />
        {next.label !== '检查并确认草稿' && <button className="sc-btn" disabled={locked} onClick={() => onTool('check')}>检查草稿</button>}
        <button className="primary-action" disabled={locked} onClick={next.action}>{next.label}<ArrowRightIcon /></button>
      </>}
    </footer>
  </>;
});
export default DraftStage;

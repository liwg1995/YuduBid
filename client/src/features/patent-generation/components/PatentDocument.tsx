import { useEffect, useState } from 'react';
import { ArrowRightIcon, CheckCircledIcon, ExclamationTriangleIcon, CopyIcon, DownloadIcon, Pencil2Icon, ReaderIcon, FileTextIcon } from '@radix-ui/react-icons';
import { useToast } from '../../../shared/ui/ToastProvider';
import MarkdownPreview from '../../../shared/ui/MarkdownPreview';
import MarkdownEditor from '../../../shared/ui/MarkdownEditor';
import WorkspaceLoading from '../../../shared/ui/WorkspaceLoading';
import { unwrapMarkdownDocument } from '../../../shared/utils/markdownDocument.mjs';
import { applicationLabels, hasUnrelatedAnalysis, patentApi } from '../model/patentWorkflow';
import type { PatentDisclosureDraftFile } from '../types';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';
import { getConfirmedFactSupplements, getUnresolvedMissingFacts } from '../factSupplements';
import { usePatentDraft } from '../hooks/usePatentDraft';
import { usePatentChanges } from '../hooks/usePatentChanges';
import { PatentMark, PatentMenu, PatentNotice } from './PatentElements';

export function PatentPreview({ content }: { content: string }) {
  return <article className="pt-reading"><MarkdownPreview>{unwrapMarkdownDocument(content)}</MarkdownPreview></article>;
}

export function PatentDocument({ workspace: w, file, onAdjust }: WorkspaceProps & { file?: PatentDisclosureDraftFile; onAdjust?: () => void }) {
  const { showToast } = useToast();
  const saved = file?.content ?? w.state.priorArtMarkdown;
  const [input, setInput] = useState<string>();
  const editing = input !== undefined;
  const dirty = editing && saved !== input;
  const { save, saving } = usePatentChanges(w, dirty, async () => {
    if (!input?.trim()) throw new Error('正文不能为空。');
    return file ? patentApi().saveDisclosureDraft({ id: file.id, content: input }) : patentApi().savePriorArtMarkdown(input);
  });
  const disabled = saving || w.busy;
  const warnings = file?.qualityWarnings ?? [];
  const version = file ? w.state.disclosureDrafts.length - w.state.disclosureDrafts.findIndex(item => item.id === file.id) : 0;
  useEffect(() => {
    w.setEditing(editing);
    return () => w.setEditing(false);
  }, [editing, w.setEditing]);

  async function finishEdit() {
    if (await save()) {
      setInput(undefined);
      showToast('已保存修改', 'success');
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(saved);
      showToast('已复制正文', 'success');
    } catch {
      showToast('无法访问剪贴板，请选中文本后手动复制。', 'error');
    }
  }

  return <section className="pt-doc">
    <header className="pt-doc-bar">
      <strong className="pt-push pt-ellipsis" title={file?.title}>{file ? <>技术交底书 · <span className="yb-figure" data-tone="accent">第 {version} 版</span></> : '查新分析'}</strong>
      {editing ? <>
        <small className="yb-figure" data-tone={dirty && !saving ? 'warning' : 'accent'} role="status">{saving ? '正在保存…' : dirty ? '有未保存的修改' : '编辑中'}</small>
        <button className="secondary-action" disabled={disabled} onClick={() => { w.setError(''); setInput(undefined); }}>取消</button>
        <button className="primary-action" disabled={disabled || !input.trim()} onClick={() => void finishEdit()}>保存并预览</button>
      </> : <>
        {file && <button className={`pt-btn${warnings.length ? ' pt-warn' : ''}`} onClick={() => w.open('quality')}>
          {warnings.length ? <ExclamationTriangleIcon /> : <CheckCircledIcon />}{warnings.length ? `${warnings.length} 项待核对` : '结构检查'}
        </button>}
        {onAdjust && <button className="pt-btn" disabled={disabled} onClick={onAdjust}><ReaderIcon />调整资料</button>}
        <button className="pt-btn" disabled={disabled} onClick={() => setInput(saved)}><Pencil2Icon />编辑</button>
        {file ? <>
          <button className="primary-action" disabled={disabled} onClick={() => void w.word.handleExportDisclosureWord(file)}>
            <DownloadIcon />{w.word.exportingWord ? '正在导出…' : '导出 Word'}
          </button>
          <PatentMenu label="交底书更多操作" items={[
            { label: '版本记录', onSelect: () => w.open('versions') },
            { label: '复制正文', onSelect: copy },
            { label: '重新生成', onSelect: w.generateDraft, disabled: disabled || w.paused || !w.point },
          ]} />
        </> : <>
          <button className="pt-btn pt-icon" title="复制正文" aria-label="复制正文" onClick={copy}><CopyIcon /></button>
          <button className="primary-action" onClick={() => w.navigate('patent-disclosure')}>去交底书<ArrowRightIcon /></button>
        </>}
      </>}
    </header>
    {!file && hasUnrelatedAnalysis(w.state) && <PatentNotice>这份分析属于其他专利点。调整资料并重新分析后，才能用于当前交底书。</PatentNotice>}
    {editing ? <MarkdownEditor deferLayout ariaLabel={file ? '技术交底书草稿' : '查新分析工作稿'} value={input} onChange={setInput} disabled={disabled} />
      : <div className="pt-scroll pt-doc-body" tabIndex={0} aria-label={file ? '交底书预览' : '查新分析预览'}><PatentPreview content={saved} /></div>}
  </section>;
}

export function DraftPreparation({ workspace: w, revision = false }: WorkspaceProps & { revision?: boolean }) {
  const { point, state } = w;
  const needsPoint = !point;
  const missing = point ? getUnresolvedMissingFacts(point).length : 0;
  const start = () => {
    if (needsPoint) w.navigate('patent-mining');
    else if (revision) w.navigate('patent-disclosure');
    else void w.generateDraft();
  };
  return <div className="pt-center">
    <section className="pt-start">
      <PatentMark kind={revision ? 'revision' : 'draft'} />
      <h2>{revision ? '先准备一份交底书' : needsPoint ? '先确认主专利点' : '准备生成技术交底书'}</h2>
      {needsPoint ? <p>{state.miningResult.length ? '从候选方案中选择要写进交底书的技术方案。' : '选择项目文件夹，挖掘并确认技术方案后，就可以生成交底书。'}</p>
        : revision ? <p>生成初稿后，在这里补充实施例或纠正内容，每次修订都会保留上一版。</p>
        : <>
          <div className="pt-selected">
            <div className="pt-row"><small className="pt-push"><span className="yb-indicator" data-tone="success">主专利点</span> · {applicationLabels[state.caseInfo.applicationType]}</small>
              <button className="pt-link" onClick={() => w.navigate('patent-mining')}>更换</button></div>
            <strong>{point.title}</strong>
            <small>{point.innovation}</small>
          </div>
          <div className="pt-summary">
            <div className="pt-row"><FileTextIcon /><span className="pt-push pt-ellipsis" title={state.caseInfo.caseName}>专利名称 · {state.caseInfo.caseName || point.title}</span>
              <button className="pt-link" disabled={w.busy} onClick={() => w.open('case')}>修改</button></div>
            {!!(missing || getConfirmedFactSupplements(point).length) && <div className="pt-row">
              {missing ? <ExclamationTriangleIcon className="pt-warn" /> : <CheckCircledIcon className="pt-success" />}
              <span className="pt-push">{missing
                ? <><b className="yb-figure" data-tone="warning">{missing} 项事实待补</b>，可稍后核对</>
                : <b className="yb-figure" data-tone="success">补充事实已确认</b>}</span>
              <button className="pt-link" disabled={w.busy} onClick={() => w.open({ facts: point.id })}>核对事实</button>
            </div>}
            <div className="pt-row"><ReaderIcon /><span className="pt-push">{hasUnrelatedAnalysis(state) ? '其他专利点的查新分析未纳入' : state.priorArtMarkdown ? '已纳入查新分析' : '查新分析（选做）'}</span>
              <button className="pt-link" onClick={() => w.navigate('patent-prior-art')}>{state.priorArtMarkdown ? '查看分析' : '补充资料'}</button></div>
          </div>
        </>}
      <button className="primary-action" onClick={start} disabled={w.busy || w.paused}>
        {needsPoint ? '去专利挖掘' : revision ? '去交底书' : w.pending === 'draft' ? '正在生成…' : '生成交底书'}<ArrowRightIcon />
      </button>
      {!!state.disclosureDrafts.length && <button className="pt-link" onClick={() => w.open('versions')}>查看历史版本</button>}
    </section>
  </div>;
}

export default function PatentDisclosure({ workspace: w }: WorkspaceProps) {
  const { file, error, retry } = usePatentDraft(w, w.draft);
  if (!w.draft) return <DraftPreparation workspace={w} />;
  if (error) return <div className="pt-center"><section className="pt-start">
    <p className="pt-error" role="alert">{error}</p>
    <div className="pt-row"><button className="secondary-action" onClick={retry}>重试</button>
      <button className="secondary-action" onClick={() => w.open('versions')}>版本记录</button>
      {w.point && <button disabled={w.busy} className="primary-action" onClick={() => void w.generateDraft()}>重新生成</button>}</div>
  </section></div>;
  if (!file) return <WorkspaceLoading title="正在读取交底书" />;
  return <PatentDocument workspace={w} file={file} key={file.id} />;
}

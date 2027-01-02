import { useRef, useState } from 'react';
import { ArrowRightIcon, CounterClockwiseClockIcon, PlusIcon } from '@radix-ui/react-icons';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { useAppDialog } from '../../../shared/ui/AppDialogProvider';
import { usePatentChanges } from '../hooks/usePatentChanges';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';
import { patentApi } from '../model/patentWorkflow';
import { DraftPreparation, PatentDocument } from './PatentDocument';
import type { PatentRevisionLog } from '../types';

const examples = [
  ['补充实施例', '请补充一个可复现的实施例，写清输入、处理步骤、输出结果及关键参数。'],
  ['纠正技术事实', '请依据以下材料纠正现有草稿中的技术事实，保留可核验的依据。'],
  ['强化保护点', '请梳理核心技术手段及其作用，突出与现有方案的区别，避免引入未经证实的效果。'],
];

export function PatentRevision({ workspace: w }: WorkspaceProps) {
  const { state, draft } = w;
  const input = useRef<HTMLTextAreaElement>(null);
  const [kind, setKind] = useState<PatentRevisionLog['kind']>(state.revisionKind || 'merge');
  const [text, setText] = useState(state.revisionInstruction || '');
  const dirty = text !== (state.revisionInstruction || '') || kind !== (state.revisionKind || 'merge');
  const { saving } = usePatentChanges(w, dirty, () => patentApi().saveWorkingNotes({
    caseId: state.caseId, revisionInstruction: text, revisionKind: kind,
  }));
  const disabled = w.busy || saving;
  if (!draft) return <DraftPreparation workspace={w} revision />;
  const version = state.disclosureDrafts.length - state.disclosureDrafts.indexOf(draft);
  return <div className="pt-center">
    <section className="pt-compose">
      <header className="pt-row pt-wrap">
        <h2 className="pt-push">想修改交底书的哪里？</h2>
        <button className="pt-btn" disabled={disabled} onClick={() => w.open('versions')}><CounterClockwiseClockIcon />版本记录</button>
      </header>
      <p>基于<b className="yb-figure" data-tone="accent">第 {version} 版</b>生成新版本，保留原稿。<button className="pt-link" onClick={() => w.navigate('patent-disclosure')}>查看原稿</button></p>
      <WorkspaceViewControl label="修订类型" value={kind} onChange={setKind} options={[
        { value: 'merge', label: '补充材料', disabled }, { value: 'correct', label: '纠正错误', disabled },
      ]} />
      <div className="pt-input-box">
        <textarea ref={input} aria-label="交底书修订要求" value={text} onChange={event => setText(event.target.value)} disabled={disabled}
          placeholder={kind === 'merge' ? '补充要纳入的材料、技术参数或实施例…' : '指出原文中的问题，写明应改成什么以及依据…'} />
        <div className="pt-row pt-wrap">
          {examples.map(([label, content]) => <button key={label} type="button" className="pt-btn" disabled={disabled} onClick={() => {
            if (!text.trim()) setKind(label === '纠正技术事实' ? 'correct' : 'merge');
            setText(text.trim() ? `${text.trimEnd()}\n\n${content}` : content);
            input.current?.focus();
          }}><PlusIcon />{label}</button>)}
        </div>
      </div>
      <div className="pt-row pt-end pt-wrap">
        <small role="status" className="pt-push yb-figure" data-tone={saving ? 'accent' : dirty ? 'warning' : 'success'}>{saving ? '正在保存…' : dirty ? '切换步骤时自动保存' : text ? '已保存修订要求' : ''}</small>
        <button className="primary-action" disabled={disabled || w.paused || !text.trim()} onClick={() => void w.revise(kind, text)}>
          {w.pending === 'revise' ? '正在修订…' : '生成修订版'}<ArrowRightIcon />
        </button>
      </div>
    </section>
  </div>;
}

function AnalysisInput({ workspace: w, onDone }: WorkspaceProps & { onDone: () => void }) {
  const { confirm } = useAppDialog();
  const { state, point } = w;
  const [sourceText, setText] = useState(state.priorArtSourceText || '');
  const dirty = sourceText !== (state.priorArtSourceText || '');
  const exceedsLimit = sourceText.trim().length > 80_000;
  const { save, saving } = usePatentChanges(w, dirty, () => patentApi().saveWorkingNotes({
    caseId: state.caseId, priorArtSourceText: sourceText,
  }));
  const disabled = w.busy || saving;
  async function analyze() {
    if (state.priorArtMarkdown && !await confirm({
      title: '更新查新分析？', description: '新结果将替换已有分析，已生成的交底书保持不变。', confirmLabel: '重新分析',
    })) return;
    if (await w.run('analysis', () => patentApi().generatePriorArtAnalysis({ sourceText }), '已生成查新分析')) onDone();
  }
  return <div className="pt-center">
    <section className="pt-compose">
      <h2>粘贴要对比的公开资料</h2>
      <p>根据你提供的专利、论文或检索结果分析技术差异。这里不会自动联网检索。</p>
      <div className="pt-input-box">
        <textarea aria-label="查新资料" value={sourceText} disabled={disabled} onChange={event => setText(event.target.value)}
          placeholder="粘贴标题、公开编号、摘要和关键技术内容，方便逐条核对来源…" />
        {exceedsLimit && <small className="pt-warn" role="status">本次仅分析前 80,000 字，完整资料会保留在本机。</small>}
        <div className="pt-row"><small className="pt-push pt-ellipsis" title={point?.title}>
          {point ? `对比对象 · ${point.title}` : '尚未选定专利点，将按案件信息整理'}
        </small><small className="yb-figure" data-tone={exceedsLimit ? 'warning' : 'neutral'}>{sourceText.length.toLocaleString()} 字</small></div>
      </div>
      <div className="pt-row pt-wrap pt-end">
        <small role="status" className="pt-push yb-figure" data-tone={saving ? 'accent' : dirty ? 'warning' : 'success'}>{saving ? '正在保存…' : dirty ? '切换步骤时自动保存' : sourceText ? '已保存资料' : ''}</small>
        {state.priorArtMarkdown && <button className="secondary-action" disabled={disabled} onClick={async () => { if (await save()) onDone(); }}>返回分析</button>}
        <button className="primary-action" disabled={disabled || w.paused || !sourceText.trim()} onClick={() => void analyze()}>
          {w.pending === 'analysis' ? '正在分析…' : state.priorArtMarkdown ? '重新分析' : '生成查新分析'}<ArrowRightIcon />
        </button>
      </div>
    </section>
  </div>;
}

export function PatentPriorArt({ workspace: w }: WorkspaceProps) {
  const [adjust, setAdjust] = useState(false);
  return adjust || !w.state.priorArtMarkdown ? <AnalysisInput workspace={w} onDone={() => setAdjust(false)} />
    : <PatentDocument workspace={w} onAdjust={() => setAdjust(true)} />;
}

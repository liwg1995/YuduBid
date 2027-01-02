import { useState } from 'react';
import { CheckCircledIcon, ChevronRightIcon, InfoCircledIcon } from '@radix-ui/react-icons';
import { getPaper } from '../hooks/useThesisTutorLifecycle';
import { auditThesisEvidence } from '../model/thesisTutorEvidenceAudit';
import { buildDataPreflight, buildDraftingPreflight, buildFinalReviewGate } from '../model/thesisTutorPreflightModel';
import { Sheet, Tabs, type ToolProps } from './ThesisTutorParts';

export function Preflight({ state, panel, open, close }: ToolProps) {
  const [group, setGroup] = useState(panel === 'format' || panel === 'review' ? '终稿检查' :
    panel === 'data' || panel === 'methodology' ? '数据预检' : '成稿预检');
  const dataPreflight = buildDataPreflight(state);
  const report = group === '终稿检查' ? buildFinalReviewGate({ ...state, dataPreflight }) :
    group === '数据预检' ? dataPreflight : buildDraftingPreflight({ ...state, activeChapter: getPaper(state, 'writing').chapter || null });
  return <Sheet title="写作检查" close={close} size="tt-library" actions={<>
    <button type="button" className="secondary-action" onClick={() =>
      open({ kind: 'profile', group: group === '数据预检' ? '研究与数据' : undefined })}>论文档案</button>
    <button type="button" className="primary-action" onClick={() => group === '终稿检查'
      ? open({ kind: 'library', collection: 'checkItems' }) : open({ kind: 'materials' })}>
      {group === '终稿检查' ? '检查清单' : '参考材料'}</button>
  </>}>
    <Tabs label="检查内容" labels={['数据预检', '成稿预检', '终稿检查']} selected={group} onSelect={setGroup} />
    <div className="tt-body" key={group}>
      <div className="tt-note">
        <strong>{report.label} · <span className="yb-figure tt-score" data-tone={report.tone === 'ready' ? 'success' : 'warning'}>{report.score}%</span></strong>
        <p>{report.summary}</p>
        {'mode' in report && <p className="tt-suggestion">{String(report.mode)}</p>}
        {'recommendation' in report && <p className="tt-suggestion">{String(report.recommendation)}</p>}
      </div>
      {report.items.map(item => <div key={item.label} className="tt-choice">
        {item.status === 'ready' ? <CheckCircledIcon className="tt-ok" /> : <InfoCircledIcon className="tt-attention" />}
        <span>{item.label} · <b className={item.status === 'ready' ? 'tt-ok' : 'tt-attention'}>
          {item.status === 'ready' ? '已具备' : item.status === 'missing' ? '待补充' : '需确认'}</b>
          <small>{item.detail}</small></span>
      </div>)}
    </div>
  </Sheet>;
}

const issues = { missing: '未找到条目', unverified: '待核验', 'no-locator': '缺少原文位置' };

export function EvidenceChecks({ state, panel, open, close }: ToolProps) {
  const audit = auditThesisEvidence(getPaper(state, panel).draft, state.references);
  return <Sheet title="证据核对" close={close}
    actions={<button type="button" className="secondary-action" onClick={() => open({ kind: 'library', collection: 'references' })}>打开文献库</button>}>
    <div className="tt-body">
      <p className="tt-note">{audit.markerCount ? <>找到 <span className="yb-figure">{audit.referencedCount}</span> 个证据编号，
        <span className="yb-figure" data-tone={audit.items.length ? 'warning' : 'success'}>{audit.items.length} 个待处理</span>。</> :
        '工作稿中还没有证据编号。可以在文献库打开已保存的条目，复制证据编号，再粘贴到对应段落。'}</p>
      {audit.items.map(item => <button type="button" key={item.id} className="tt-item" onClick={() =>
        open({ kind: 'library', collection: 'references', itemId: item.issue === 'missing' ? undefined : item.id })}>
        <span><strong>{item.title}</strong><small><span className="yb-indicator" data-tone="warning">{issues[item.issue]}</span> · {item.id}</small></span>
        <ChevronRightIcon />
      </button>)}
      <p>这里只检查文献编号、核验状态和原文位置。请对照原文确认每处引用。</p>
    </div>
  </Sheet>;
}

export function ThesisHelp({ close }: ToolProps) {
  return <Sheet title="论文导师使用说明" close={close}>
    <div className="tt-body tt-help">
      <h3>先选你现在要做的事</h3>
      <p>还没定题就从「开始与选题」制定计划。已经有论文可以直接选「修改与答辩」，添加论文或导师意见。各项任务都可以跳过。</p>
      <h3>写下要求，或从示例开始</h3>
      <p>在页面上方选择具体任务。点击「填入示例」后改成自己的情况，再点右下角的主按钮生成。也可以直接手动撰写。各任务的要求和工作稿会分别自动保存。</p>
      <h3>准备材料</h3>
      <p>论文档案和参考材料在各任务间共用。生成时会参考其他任务的部分成果。如需使用完整原稿，可在参考材料中选择「从工作稿添加」。</p>
      <p>逐章写作时，可以在资料库中选择章节、核验文献、跟踪导师意见或更新检查清单。</p>
      <h3>核对后再提交</h3>
      <p>请使用真实文献和数据，逐项核验引用、图表和结论，遵守学校的学术规范。格式与查重仅提示重复表达等风险，正式结果以学校指定系统为准。</p>
      <h3>保留版本</h3>
      <p>在更多菜单中可以恢复历史版本。导出工作稿只包含当前正文。要保留档案、全部稿件和历史记录，请导出项目包或备份。</p>
    </div>
  </Sheet>;
}

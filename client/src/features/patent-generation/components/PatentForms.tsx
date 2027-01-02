import { useState } from 'react';
import AppDialog from '../../../shared/ui/AppDialog';
import type { WorkspaceProps } from '../hooks/usePatentWorkspace';
import type { PatentApplicationType, PatentClaimForm, PatentPoint } from '../types';
import { applicationLabels, patentApi } from '../model/patentWorkflow';
import { getConfirmedFactSupplements, getUnresolvedMissingFacts } from '../factSupplements';
import { confidenceLabels } from './PatentMining';

const claimFormOptions: Array<{ value: PatentClaimForm; label: string }> = [
  { value: 'method', label: '方法' },
  { value: 'system', label: '系统' },
  { value: 'device', label: '装置' },
  { value: 'storage-medium', label: '存储介质' },
];

export function CaseForm({ workspace: w }: WorkspaceProps) {
  const [info, setInfo] = useState(w.state.caseInfo);
  const [thinking, setThinking] = useState(false);
  const close = () => w.open();
  const locked = w.busy || thinking;

  function changeType(type: PatentApplicationType) {
    const defaults: PatentClaimForm[] = type === 'design' ? [] : type === 'utility-model' ? ['device'] : ['method', 'system'];
    setInfo({ ...info, applicationType: type, claimForms: defaults });
  }

  async function suggestTopic() {
    setThinking(true);
    await w.run('topic', async () => {
      const result = await patentApi().generateTechnicalTopic({ preview: true, caseName: info.caseName });
      setInfo(current => ({ ...current, topic: result.caseInfo.topic }));
    });
    setThinking(false);
  }

  async function save() {
    if (await w.run('case', () => patentApi().saveCaseInfo(info), '案件信息已保存')) close();
  }

  return <AppDialog open title="案件信息" cardClassName="pt-dialog pt-case" onOpenChange={close} preventClose={locked}
    description="用于后续专利挖掘和交底书生成，已生成的版本保持原样。"
    actions={<><button className="secondary-action" disabled={locked} onClick={close}>取消</button>
      <button className="primary-action" form="pt-case-edit" type="submit" disabled={locked || !info.caseName.trim() || (info.applicationType !== 'design' && !info.claimForms.length)}>
        {w.pending === 'case' ? '保存中…' : '保存'}
      </button></>}>
    <form id="pt-case-edit" className="pt-form patent-case-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="pt-field">
        <div className="pt-row patent-field-label"><label htmlFor="pt-case-name">专利名称</label>
          {w.point && <button type="button" className="pt-link pt-right" disabled={locked} onClick={() => setInfo({ ...info, caseName: w.point!.title })}>采用主专利点名称</button>}
        </div>
        <input id="pt-case-name" required value={info.caseName} onChange={event => setInfo({ ...info, caseName: event.target.value })} disabled={locked} />
      </div>
      <div className="pt-field">
        <div className="pt-row patent-field-label"><label htmlFor="pt-topic">技术主题</label>
          <button type="button" className="pt-link pt-right" disabled={locked} onClick={() => void suggestTopic()}>{thinking ? '正在提炼…' : 'AI 提炼'}</button>
        </div>
        <input id="pt-topic" value={info.topic} placeholder="留空则在挖掘时自动提炼" disabled={locked} onChange={event => setInfo({ ...info, topic: event.target.value })} />
      </div>
      <div className="pt-field">
        <div className="patent-field-label"><label htmlFor="pt-application-type">申请类型</label></div>
        <select id="pt-application-type" value={info.applicationType} disabled={locked} onChange={event => changeType(event.target.value as PatentApplicationType)}>
          {Object.entries(applicationLabels).map(([key, label]) => <option key={key} value={key}>{key === 'unknown' ? '待确认（按发明分析）' : label}</option>)}
        </select>
      </div>
      {info.applicationType !== 'design' && <fieldset disabled={locked} className="pt-checks">
        <legend>权利要求形态 <small>可多选</small></legend>
        <div className="pt-row pt-wrap">
          {claimFormOptions.map(({ value, label }) => <label key={value}>
            <input type="checkbox" checked={info.claimForms.includes(value)} onChange={event => setInfo({
              ...info, claimForms: event.target.checked ? [...info.claimForms, value] : info.claimForms.filter(item => item !== value),
            })} />{label}
          </label>)}
        </div>
        {!info.claimForms.length && <small className="pt-error">请至少选择一种形态。</small>}
      </fieldset>}
      <details className="pt-extra pt-contact" onToggle={event => {
        const form = event.currentTarget.closest('form');
        if (form && event.currentTarget.open) form.scrollTop = form.scrollHeight;
      }}>
        <summary>联系信息<span>选填</span></summary>
        <div className="pt-fields">
          {([['name', '联系人'], ['phone', '联系电话'], ['email', '联系邮箱']] as const).map(([key, label]) =>
            <div className="pt-field" key={key}><div className="patent-field-label"><label htmlFor={`pt-${key}`}>{label}</label></div>
              <input id={`pt-${key}`} value={info.contact[key]} disabled={locked}
                onChange={event => setInfo({ ...info, contact: { ...info.contact, [key]: event.target.value } })} />
            </div>)}
        </div>
      </details>
      {w.error && <div role="alert" className="pt-error">{w.error}</div>}
    </form>
  </AppDialog>;
}

export function FactsForm({ workspace: w, point }: WorkspaceProps & { point: PatentPoint }) {
  const [input, setInput] = useState<Record<string, string>>({});
  const missing = getUnresolvedMissingFacts(point);
  const confirmed = getConfirmedFactSupplements(point);
  const items = Array.from(new Set([...missing, ...confirmed.map(item => item.fact)]));
  const [focus, setFocus] = useState(items[0]);
  const fact = items.includes(focus) ? focus : items[0];
  const previous = (name: string) => point.factSupplements?.find(item => item.fact === name);
  const suggestion = previous(fact);
  const original = (name: string) => confirmed.find(item => item.fact === name)?.content || '';
  const value = input[fact] ?? original(fact);
  const changed = items.filter(name => input[name] !== undefined && input[name].trim() !== original(name).trim());
  const valid = changed.length > 0 && changed.every(name => input[name].trim());
  const close = () => w.open();

  async function save() {
    const supplements: NonNullable<PatentPoint['factSupplements']> = changed.map(name => ({
      fact: name, content: input[name].trim(), basis: previous(name)?.basis || '',
      confidence: previous(name)?.confidence || 'low', source: 'manual',
    }));
    if (await w.run('facts', () => patentApi().saveFactSupplements({ pointId: point.id, supplements }), '已保存核实的事实')) close();
  }

  return <AppDialog open title="核对事实" cardClassName="pt-dialog pt-facts" onOpenChange={close} preventClose={w.busy}
    description={point.title}
    actions={<><button className="secondary-action" disabled={w.busy} onClick={close}>{changed.length ? '取消' : '关闭'}</button>
      <button className="primary-action" disabled={!valid || w.busy} onClick={() => void save()}>
        {w.pending === 'facts' ? '正在保存…' : changed.length > 1 ? `确认并保存 ${changed.length} 项` : '确认并保存'}
      </button></>}>
    <div className="pt-stack">
      {items.length > 1 && <label className="pt-field">核对事项
        <select disabled={w.busy} value={fact} onChange={event => setFocus(event.target.value)}>
          {items.map((name, index) => <option value={name} key={name}>
            {index + 1}. {changed.includes(name) ? '已编辑' : original(name) ? '已确认' : '待补充'} · {name}
          </option>)}
        </select>
      </label>}
      <div className="pt-row pt-wrap"><strong className="pt-push">{fact}</strong>
        {!!missing.length && <button className="pt-link" disabled={w.busy} onClick={() => void w.suggestFacts(point.id)}>
          {w.pending === 'suggest' ? '正在生成建议…' : suggestion?.source === 'ai' ? '重新生成建议' : 'AI 给出建议'}
        </button>}
      </div>
      {suggestion?.source === 'ai' && <div className="pt-suggestion">
        <strong>AI 建议 · 需核实</strong><p>{suggestion.content}</p>
        <small>{suggestion.basis} · 可信度{confidenceLabels[suggestion.confidence]}</small>
      </div>}
      <label className="pt-field">已核实的情况
        <textarea rows={4} disabled={w.busy} value={value} placeholder="根据设计文档或实际实现填写。暂时不能确认的可以留空。"
          onChange={event => setInput({ ...input, [fact]: event.target.value })} />
      </label>
      <small>仅保存亲自核实的内容。未确认的建议不会作为事实写入交底书。</small>
      {!valid && changed.length > 0 && <div className="pt-error" role="alert">已确认的事实不能为空。</div>}
      {w.error && <div className="pt-error" role="alert">{w.error}</div>}
    </div>
  </AppDialog>;
}

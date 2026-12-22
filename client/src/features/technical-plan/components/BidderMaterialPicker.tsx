import { useEffect, useState } from 'react';
import { AppDialog } from '../../../shared/ui';
import { bidderMaterials, materialKinds, materialWarning, type BidderMaterial } from '../../../shared/utils/bidderMaterials.mjs';
import './bidderMaterialPicker.css';

interface Props {
  companyId: string;
  companyName: string;
  selected: BidderMaterial[];
  disabled: boolean;
  onChange: (materials: BidderMaterial[]) => void;
}

export default function BidderMaterialPicker({ companyId, companyName, selected, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<BidderMaterial[]>([]);
  const [pending, setPending] = useState<BidderMaterial[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(false);
    const load = async () => {
      const source = await window.yibiao?.credentialLibrary.load(companyId);
      if (!source) throw new Error();
      if (active) setChoices(bidderMaterials(companyId, source));
    };
    void load().catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, revision, companyId]);

  const invalid = selected.filter(item => materialWarning(item));
  const keyword = query.trim().toLowerCase();
  const filtered = choices.filter(item => [item.title, item.detail, materialKinds[item.kind]]
    .some(text => text.toLowerCase().includes(keyword)));
  const matches = (a: BidderMaterial, b: BidderMaterial) => a.key === b.key && a.title === b.title && a.detail === b.detail;
  const previous = pending.filter(item => !choices.some(choice => matches(choice, item)));
  const omit = (key: string) => pending.filter(item => item.key !== key);
  return (
    <div className="generation-settings-row bidder-material-row">
      <span>
        <strong>项目资信资料{selected.length ? ' · 已选 ' + selected.length + ' 项' : ''}</strong>
        <small>{selected.length ? selected.map(item => item.title).join('、') : '可选用企业资质、拟派人员、项目业绩和服务能力。'}</small>
        {invalid.map(item => <small role="alert" key={item.key}>{item.title} {materialWarning(item)}，请重新选择</small>)}
      </span>
      <button type="button" className="secondary-action" disabled={disabled} onClick={() => {
        setPending(selected); setQuery(''); setChoices([]); setOpen(true);
      }}>{selected.length ? '核对资料' : '选择资料'}</button>
      <AppDialog open={open} onOpenChange={setOpen} title="选择项目资信资料" kicker={'资信库 / ' + companyName}
        cardClassName="bidder-material-dialog"
        description="保存后，勾选的文字会随项目保留，并在生成全局事实和商务正文时提供给文本模型。请核对人员、有效期和履约情况。"
        actions={<>
          <button type="button" className="secondary-action" disabled={!pending.length} onClick={() => setPending([])}>清空选择</button>
          <button type="button" className="secondary-action" onClick={() => setOpen(false)}>取消</button>
          <button type="button" className="primary-action" disabled={disabled || loading || error || pending.some(item => !!materialWarning(item))}
            onClick={() => { onChange(pending); setOpen(false); }}>确认选择（{pending.length}）</button>
        </>}>
        <div className="bidder-material-search">
          <input type="search" aria-label="搜索资信资料" placeholder="搜索姓名、资质、业绩或关键词" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="bidder-material-list">
          {loading ? <p role="status">读取资信库…</p> : error ? <p role="alert">读取失败，请核对企业是否存在。<button type="button" className="secondary-action" onClick={() => setRevision(n => n + 1)}>重试</button></p> : <>
            {previous.length > 0 && <section><h4>已选快照 · 库中已更新或移除</h4>
              {previous.map(item => <label key={item.key}>
                <input type="checkbox" checked onChange={() => setPending(omit(item.key))} />
                <span>{item.title} {materialWarning(item)}<small>{item.detail}</small></span>
              </label>)}</section>}
            {!filtered.length && <p>{keyword ? '没有匹配的资料' : '暂无可选资料，可先在资信库中补充。'}</p>}
            {Object.entries(materialKinds).map(([kind, label]) => {
              const items = filtered.filter(item => item.kind === kind);
              if (!items.length) return null;
              return <section key={kind}><h4>{label} · {items.length}</h4>
                {items.map(item => {
                  const checked = pending.some(row => matches(row, item));
                  const warning = materialWarning(item);
                  return <label key={item.key}>
                    <input type="checkbox" disabled={!!warning && !checked} checked={checked}
                      onChange={() => setPending(checked ? omit(item.key) : [...omit(item.key), item])} />
                    <span>{item.title}{warning && <em> · {warning}</em>}<small>{item.detail}</small></span>
                  </label>;
                })}
              </section>;
            })}
          </>}
        </div>
      </AppDialog>
    </div>
  );
}

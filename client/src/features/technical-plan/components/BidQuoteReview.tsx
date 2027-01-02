import { neutralText } from '../../../shared/utils/neutralText.mjs';
import { useState } from 'react';
import type { BidDocumentReview } from '../../../shared/types/contracts/bidOutput';
import { calculateQuote, priceScope, type PriceGroup, type QuoteDraft, type QuoteLine } from '../../../shared/utils/bidQuote.mjs';

type Props = {
  groups: PriceGroup[];
  review: BidDocumentReview;
  drafts: QuoteDraft[];
  onChange: (drafts: QuoteDraft[]) => void;
};

const blankLine = (): QuoteLine => ({ label: '', quantity: '', unitPrice: '', amount: '' });
const newDraft = (key: string): QuoteDraft => ({
  key,
  round: 'line',
  digits: 2,
  truncate: false,
  total: '',
  upper: '',
  limit: '',
  lines: [],
});
const controls = [
  ['total', 'totals', '申报总价'],
  ['upper', 'uppers', '人民币大写'],
  ['limit', 'limits', '最高限价'],
] as const;
const columns = [
  ['label', '分项'],
  ['quantity', '数量'],
  ['unitPrice', '单价'],
  ['amount', '申报金额'],
] as const;

export default function BidQuoteReview({ groups, review, drafts, onChange }: Props) {
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const formKeys = review.priceForms.map((form) => priceScope(form.title)).filter(Boolean);
  const keys = [...new Set([...groups.map((group) => group.key), ...formKeys, ...drafts.map((group) => group.key)])];
  if (!keys.length) keys.push('未标注包号');
  const key = keys.includes(selected) ? selected : keys[0];
  const group = groups.find((item) => item.key === key);
  const draft = drafts.find((item) => item.key === key) || newDraft(key);
  const fromTemplate = !!group?.lines.length;
  const lines = fromTemplate ? group!.lines : draft.lines;
  const compare = (field: 'total' | 'upper' | 'limit', source: 'totals' | 'uppers' | 'limits', label: string) =>
    group?.[source].length ? group[source] : [{ label, value: draft[field] }];
  const result = calculateQuote({
    ...draft,
    lines,
    totals: compare(...controls[0]),
    uppers: compare(...controls[1]),
    limits: compare(...controls[2]),
  });
  function update(change: Partial<QuoteDraft>) {
    const next = { ...draft, ...change };
    onChange(drafts.includes(draft) ? drafts.map((row) => (row === draft ? next : row)) : [...drafts, next]);
  }
  function addGroup() {
    const next = name.trim();
    if (!next || keys.includes(next)) return;
    onChange([...drafts, newDraft(next)]);
    setSelected(next);
    setName('');
  }
  const hasValues = !!(group || lines.length || draft.total || draft.upper || draft.limit);
  return (
    <section className="bid-quote">
      <div className="bid-quote-heading">
        <strong>核对范围</strong>
        <small>单位为人民币元，含税与不含税金额分别核对</small>
      </div>
      {!!(review.pricing.length || review.priceForms.length) && <details>
        <summary>
          计价依据（{review.pricing.length} 条原文，{review.priceForms.length} 份表单）
        </summary>
        {review.priceForms.map((row) => (
          <p key={row.id}>
            {neutralText(row.title)} · {neutralText(row.source)}
          </p>
        ))}
        {review.pricing.map((row, i) => (
          <blockquote key={i}>
            {neutralText(row.text)}
            <small>
              {neutralText(row.source)} {neutralText(row.heading)}
            </small>
          </blockquote>
        ))}
        {!review.pricing.length && <p>未找到明确计价条款，请核对招标原件。</p>}
      </details>}
      <div className="bid-quote-group">
        <select aria-label="报价分组" value={key} onChange={(e) => setSelected(e.target.value)}>
          {keys.map((value) => (
            <option key={value} value={value}>{neutralText(value)}</option>
          ))}
        </select>
        <input
          aria-label="新增标段或包号"
          maxLength={100}
          placeholder="输入新标段或包号"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className="secondary-action"
          disabled={!name.trim() || keys.includes(name.trim()) || drafts.length >= 100}
          onClick={addGroup}
        >
          新增分组
        </button>
      </div>
      <div className="bid-quote-controls">
        <label>
          舍入环节{' '}
          <select value={draft.round} onChange={(e) => update({ round: e.target.value as QuoteDraft['round'] })}>
            <option value="line">逐项舍入后合计</option>
            <option value="total">先合计再舍入</option>
          </select>
        </label>
        <label>
          取舍方式
          <select value={draft.truncate ? 'cut' : 'half'} onChange={(e) => update({ truncate: e.target.value === 'cut' })}>
            <option value="half">四舍五入</option>
            <option value="cut">直接截尾</option>
          </select>
        </label>
        <label>
          保留小数{' '}
          <select value={draft.digits} onChange={(e) => update({ digits: Number(e.target.value) })}>
            {[0, 1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                {n} 位
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="bid-quote-heading bid-quote-items">
        <strong>分项明细</strong>
        {!fromTemplate && (
          <button
            type="button"
            className="secondary-action"
            disabled={lines.length >= 1000}
            onClick={() => update({ lines: [...lines, blankLine()] })}
          >
            添加核对分项
          </button>
        )}
      </div>
      {fromTemplate && <p>当前组使用模板分项。原表中已有的数字只读，手工分项不参与合计。</p>}
      {!!lines.length && (
        <div className="bid-quote-table">
          <table>
            <thead>
              <tr>
                {columns.map(([col, title]) => (
                  <th key={col}>{title}</th>
                ))}
                <th>复算值（元）</th>
                {!fromTemplate && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {lines.map((line, i) => (
                <tr key={i}>
                  {columns.map(([col, title]) => (
                    <td key={col}>
                      {fromTemplate ? (
                        neutralText(line[col]) || '待填'
                      ) : (
                        <input
                          aria-label={title + (i + 1)}
                          placeholder={col === 'label' ? '分项' + (i + 1) : '待填'}
                          maxLength={100}
                          value={line[col] || ''}
                          onChange={(e) =>
                            update({ lines: lines.map((row, j) => (i === j ? { ...row, [col]: e.target.value } : row)) })
                          }
                        />
                      )}
                    </td>
                  ))}
                  <td>{result.amounts[i] ?? '—'}</td>
                  {!fromTemplate && (
                    <td>
                      <button
                        type="button"
                        className="secondary-action"
                        onClick={() => update({ lines: lines.filter((_, j) => i !== j) })}
                      >
                        移除
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="bid-quote-controls">
        {controls.map(([field, source, title]) => (
          <div key={field}>
            {group?.[source].length ? (
              group[source].map((row) => (
                <p key={row.label}>
                  {neutralText(row.label)} · {neutralText(row.value) || '待填'}
                </p>
              ))
            ) : (
              <label className="business-bid-field">
                {title}
                <input
                  aria-label={title}
                  value={draft[field]}
                  placeholder="待填"
                  maxLength={150}
                  onChange={(e) => update({ [field]: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
      </div>
      <div className="bid-quote-result" role="status">
        <strong>复算合计　{result.total ? result.total + ' 元' : '待核对'}</strong>
        {result.upper && (
          <span>
            {result.total ? '合计大写' : '申报总价大写'}　{result.upper}
          </span>
        )}
        {!hasValues ? (
          <span>添加分项或导入商务模板后，可核对合计金额与限价。</span>
        ) : result.issues.length ? (
          <ul>
            {result.issues.map((msg, i) => (
              <li key={i}>{neutralText(msg)}</li>
            ))}
          </ul>
        ) : (
          <span>当前组已填金额一致，未超限。</span>
        )}
      </div>
    </section>
  );
}

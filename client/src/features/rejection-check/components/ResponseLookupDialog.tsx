import { useMemo, useState } from 'react';
import AppDialog from '../../../shared/ui/AppDialog';
import { lookupResponses } from '../responseLookup.mjs';
import './responseLookup.css';

const labels = { matched: '应答栏命中', mention: '仅见原文', unlocated: '未定位', review: '需核对' };

interface Props {
  tender: string;
  bid: string;
  custom: string;
  onClose: () => void;
}

export default function ResponseLookupDialog({ tender, bid, custom, onClose }: Props) {
  const [pendingOnly, setPendingOnly] = useState(false);
  const [extra, setExtra] = useState('');
  const [query, setQuery] = useState('');
  const rows = useMemo(() => lookupResponses(tender, bid, [custom, query].join('\n')), [tender, bid, custom, query]);
  const matched = rows.filter(row => row.status === 'matched').length;
  const visible = pendingOnly ? rows.filter(row => row.status !== 'matched') : rows;
  return (
    <AppDialog open onOpenChange={open => { if (!open) onClose(); }}
      cardClassName="response-lookup" title="应答速查" kicker="本地对照 · 不消耗 Token"
      description="从招标原文定位 ★、无效与废标条款及补充项，对照投标文件的应答栏。命中只说明有相同文字，仍需核对偏离情况和证明材料。">
      <form onSubmit={event => { event.preventDefault(); setQuery(extra.trim()); setPendingOnly(false); }}>
        <input aria-label="补充查找原文" value={extra} onChange={event => setExtra(event.target.value)} placeholder="粘贴一条原文，临时查找应答位置" />
        <button type="submit" className="secondary-action">查找</button>
      </form>
      <div className="response-lookup-summary">
        <strong role="status">应答栏命中 {matched} / {rows.length} 条</strong>
        <label><input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} />只看未命中项</label>
      </div>
      <div className="response-lookup-list">
        {!visible.length && <p>{rows.length ? '所有速查条款都在应答栏中找到了相同文字。' : '未识别到带 ★ 或明确的无效、废标条款。可在上方粘贴原文查找，或运行 AI 检查。'}</p>}
        {visible.map((row, index) => (
          <article key={index}>
            <header><strong data-status={row.status}>{labels[row.status]}</strong>
              <span>{[row.source, row.line && `投标文本第 ${row.line} 行`, row.location, row.deviation && `表中标注「${row.deviation}」`].filter(Boolean).join(' · ')}</span>
            </header>
            <div className="response-lookup-pair">
              <div><small>查找条款</small><p>{row.text}</p></div>
              <div><small>{row.status === 'mention' ? '文本位置' : row.status === 'unlocated' ? '查找结果' : '实际应答'}</small><p>{row.excerpt}</p></div>
            </div>
          </article>
        ))}
      </div>
    </AppDialog>
  );
}

import { ContentToolAction } from './ContentTools';
import { useState } from 'react';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
import type { ResponseMode, ResponseRow, ResponseWorkspace } from '../../../shared/types/contracts/tenderResponse';
import './tenderResponseTables.css';

type Props = { projectId?: string; disabled: boolean };
const pending = (row: ResponseRow) => row.status === '待核验';

export default function TenderResponseTables({ projectId, disabled }: Props) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [data, setData] = useState<ResponseWorkspace>();
  const [busy, setBusy] = useState<ResponseMode | 'read'>();
  const [tableIndex, setTableIndex] = useState(0);
  const [selected, setSelected] = useState(0);
  const [onlyPending, setOnlyPending] = useState(false);
  const [dirty, setDirty] = useState<number[]>([]);
  const table = data?.tables[tableIndex];
  const unverified = table?.rows.filter(pending) || [];
  const filtered = (onlyPending ? unverified : table?.rows) || [];
  const row = filtered.find(r => r.index === selected) || filtered[0];
  const chapter = data?.chapters.find(item => item.id === row?.chapterId);
  const quote = chapter?.excerpts[row?.pos];
  const locked = !!busy || disabled;

  async function open() {
    setBusy('read');
    try {
      const result = await window.yibiao!.export.inspectResponseTables(projectId);
      setData(result);
      setDirty([]);
      changeTable(0);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '无法读取招标原表', 'error');
    } finally {
      setBusy(undefined);
    }
  }

  function changeTable(index: number) {
    setTableIndex(index);
    setSelected(0);
    setOnlyPending(false);
  }

  async function close() {
    if (busy) return;
    if (dirty.length && !await confirm({ title: '放弃未保存的应答？', description: `有 ${dirty.length} 张表尚未保存。导出 Word 不会保存项目草稿。`, confirmLabel: '放弃修改', danger: true })) return;
    setData(undefined);
  }

  function edit(patch: Partial<NonNullable<typeof table>>) {
    if (!data || !table) return;
    setData({ ...data, tables: data.tables.map((item, i) => i === tableIndex ? { ...item, ...patch } : item) });
    if (!dirty.includes(tableIndex)) setDirty([...dirty, tableIndex]);
  }

  function editRow(patch: Partial<ResponseRow>) {
    if (!table || !row) return;
    const current = { ...row, ...patch, edited: true, reason: '人工编辑' };
    if (!current.chapterId || !current.answer.trim()) current.status = '待核验';
    edit({ rows: table.rows.map(item => item === row ? current : item) });
    if (onlyPending && !pending(current)) setSelected((filtered[filtered.indexOf(row) + 1] || filtered[0]).index);
  }

  function selectEvidence(chapterId: string, pos: number) {
    const excerpt = data?.chapters.find(item => item.id === chapterId)?.excerpts[pos];
    editRow({ chapterId, pos, status: '待核验', answer: !row.answer || row.answer === quote ? excerpt || '' : row.answer });
  }

  async function submit(mode: ResponseMode) {
    if (locked || !data || !table) return;
    setBusy(mode);
    try {
      const result = await window.yibiao!.export.submitResponseTable({
        projectId, fingerprint: data.fingerprint, tableIndex, rows: table.rows, kind: table.kind, mode,
      });
      if (result.canceled) return;
      if (!result.success) throw Error(result.message);
      if (mode === 'save') {
        setDirty(dirty.filter(i => i !== tableIndex));
        setData({ ...data, tables: data.tables.map(item => item === table ? { ...item, stale: false, rows: item.rows.map(r => ({ ...r, previous: undefined })) } : item) });
      }
      showToast(result.warnings?.length ? result.message : mode === 'body' ? '已导出正文和应答表，请在 Word 中全选并更新域。' : result.message, result.warnings?.length ? 'info' : 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '处理应答表失败', 'error');
    } finally {
      setBusy(undefined);
    }
  }

  return <>
    <ContentToolAction tool="response" disabled={locked} onClick={open}>点对点应答表</ContentToolAction>
    <AppDialog open={!!data || busy === 'read'} onOpenChange={next => { if (!next) void close(); }} preventClose={!!busy}
      title="点对点应答表" cardClassName="response-dialog"
      description="按招标原表逐条核对已保存正文。自动匹配结果仅供复核，缺少依据的条目保留待核验。"
      actions={table && <>
        <small>{busy ? busy === 'save' ? '正在保存…' : '正在导出 Word…' : '单表页码待排版。含正文导出后，请在 Word 中全选并更新域。'}</small>
        <button type="button" className="secondary-action" disabled={locked || !dirty.includes(tableIndex)} onClick={() => submit('save')}>保存当前表</button>
        <button type="button" className="secondary-action" disabled={locked} onClick={() => submit('table')}>仅导出此表</button>
        <button type="button" className="primary-action" disabled={locked || !data?.chapters.length} onClick={() => submit('body')}>导出正文及此表</button>
      </>}>
      {!data || !table ? <div className="response-empty" role="status">{busy ? '正在读取招标原表并匹配正文…' :
        '未识别到可应答的表格。请检查当前标段的招标文件，确认表格有“技术要求”“商务条款”或“评分标准”等表头和具体条目。'}</div> : <>
        <div className="response-fields">
          <label>招标原表 · {table.source}
            <select value={tableIndex} disabled={!!busy} onChange={e => changeTable(Number(e.target.value))}>
              {data.tables.map((t, i) => <option key={i} value={i}>{i + 1}. {t.title}（{t.rows.length} 条）{dirty.includes(i) && ' · 未保存'}</option>)}
            </select>
          </label>
          <label>导出类型
            <select value={table.kind} disabled={locked} onChange={e => edit({ kind: e.target.value })}>
              {data.kinds.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
        {(table.stale || data.warning || !data.chapters.length) && <div className="response-notice" role="status">
          {table.stale && '核查依据已变化，已重新匹配，旧草稿的应答与偏离结论未套用。'}
          {data.warning}{!data.chapters.length && '尚无已保存正文，只能导出单表。'}
        </div>}
        <div className="response-workspace">
          <section className="response-nav">
            <div><strong>全部 {table.rows.length} 条</strong>
              <label><input type="checkbox" checked={onlyPending} onChange={e => setOnlyPending(e.target.checked)} />仅待核验 {unverified.length}</label>
            </div>
            <div key={tableIndex} className="response-rows">
              {filtered.map(item => <button type="button" key={item.index} aria-pressed={item === row} onClick={() => setSelected(item.index)}>
                <span>{item.number || '第 ' + item.index + ' 行'}</span>
                <small data-status={item.status}>{item.status}</small>
                <strong>{item.requirement}</strong>
              </button>)}
            </div>
          </section>
          {!row ? <div className="response-empty">没有待核验条目</div> : <section className="response-detail" key={tableIndex + '-' + row.index}>
            <div><small>原表要求{row.number && ' · ' + row.number}</small><p>{row.requirement}</p></div>
            <div className="response-fields">
              <label>正文依据
                <select value={row.chapterId} disabled={locked} onChange={e => selectEvidence(e.target.value, e.target.value ? 0 : -1)}>
                  <option value="">未指定章节</option>
                  {data.chapters.map(c => <option key={c.id} value={c.id}>{c.id} {c.title}</option>)}
                </select>
              </label>
              <label>偏离情况
                <select value={row.status} disabled={locked || !quote || !row.answer.trim()} onChange={e => editRow({ status: e.target.value })}>
                  {data.statuses.map(name => <option key={name}>{name}</option>)}
                </select>
              </label>
            </div>
            {chapter && <label>证据原句 · {row.reason}
              <select value={row.pos} disabled={locked} onChange={e => selectEvidence(chapter.id, Number(e.target.value))}>
                {chapter.excerpts.map((s, i) => <option key={i} value={i}>{i + 1}. {s.slice(0, 65)}</option>)}
              </select>
            </label>}
            {(!quote || quote !== row.answer || quote.length > 65) && <div className="response-evidence">
              {quote ? <p>{quote}</p> : <small>{row.reason}。请选择章节和证据原句后再确认偏离情况。</small>}
            </div>}
            {row.previous && <details><summary>查看上次人工应答（未套用）</summary><p>{row.previous}</p></details>}
            <label>投标应答
              <textarea rows={4} maxLength={3000} placeholder="选择正文依据或填写应答内容" value={row.answer} disabled={locked}
                onChange={e => editRow({ answer: e.target.value, status: '待核验' })} />
            </label>
            {table.notes.length > 0 && <div><small>原表表注</small>{table.notes.map((n, i) => <p key={i}>{n}</p>)}</div>}
          </section>}
        </div>
      </>}
    </AppDialog>
  </>;
}

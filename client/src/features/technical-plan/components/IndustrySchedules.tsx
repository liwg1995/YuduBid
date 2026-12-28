import { ContentToolAction } from './ContentTools';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { scheduleReview } from './scheduleTotals.mjs';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import type { BackgroundTaskState } from '../types';
import type { ScheduleCell, ScheduleForm, ScheduleResult, ScheduleRow } from '../../../shared/types/contracts/industrySchedules';
import './industrySchedules.css';

type Props = { projectId: string; task?: BackgroundTaskState; disabled: boolean };
const busy = (task?: BackgroundTaskState) => !!task && ['running', 'pausing', 'stopping'].includes(task.status);
const keyFor = (form: ScheduleForm) => ({ id: form.id, revision: form.revision });
const message = (err: unknown) => err instanceof Error ? err.message : '操作失败，请重试。';
const status = (form: ScheduleForm) => form.stale ? '需复核' : form.suggestion ? '有建议' : form.confirmed ? '已确认' : form.revision ? '草稿' : '';
const cellsFor = (form: ScheduleForm, index: number): ScheduleCell[] => form.body[index]?.cells ||
  form.columns.map((_, col) => ({ text: '', span: 1, col }));

function spanRows(rows: ScheduleRow[], i: number, cell: ScheduleCell) {
  let n = 1;
  if (cell.merge === 'restart') {
    while (rows[i + n]?.cells.some(c => c.col === cell.col && c.merge === 'continue')) n++;
  }
  return n;
}

function ScheduleGrid({ form, rows, update, disabled }: {
  form: ScheduleForm; rows: string[][]; update: (next: string[][]) => void; disabled: boolean;
}) {
  const addable = rows.length < 1000;
  function remove(i: number) {
    update(rows.filter((_, index) => index !== i).map((row, index) =>
      form.serial && index >= form.seed.length ? [String(index + 1), ...row.slice(1)] : row));
  }
  const deletable = !form.suggestion && rows.length > Math.max(form.seed.length, 1);
  return <div className="schedule-table-wrap">
    <table aria-label={form.title} style={{ minWidth: form.columns.length * 102 }}>
      <colgroup>{form.columns.map((_, col) => <col key={col} style={{ width: !col && form.serial ? 46 : undefined }} />)}{deletable && <col style={{ width: 60 }} />}</colgroup>
      <thead>{form.header.map((row, i) => <tr key={i}>
        {row.cells.filter(c => c.merge !== 'continue').map(c =>
          <th key={c.col} colSpan={c.span} rowSpan={spanRows(form.header, i, c)}>{c.text}</th>)}
        {!i && deletable && <th rowSpan={form.header.length}>操作</th>}
      </tr>)}</thead>
      <tbody>{rows.map((values, i) => <tr key={i}>
        {cellsFor(form, i).filter(c => c.merge !== 'continue').map(c => {
          const j = c.col;
          const proposed = !!form.suggestion && values[j] && values[j] !== form.rows[i]?.[j];
          return <td key={j} colSpan={c.span} rowSpan={spanRows(form.body, i, c)} data-suggested={!!proposed}
            tabIndex={-1} data-cell={i + '-' + j}>
            {form.seed[i]?.[j] || (form.serial && !j) || form.suggestion ? (values[j] || <small>待填写</small>) :
              <textarea value={values[j]} disabled={disabled} rows={2} maxLength={2000} placeholder={/备注|补充说明/.test(form.columns[j]) ? '选填' : '待填写'}
                aria-label={`第 ${i + 1} 行 ${form.columns[j]}`} onChange={event => {
                  const text = event.target.value;
                  update(rows.map((row, r) => r === i ? row.map((v, col) => j === col ? text : v) : row));
                }} />}
          </td>;
        })}
        {deletable && <td>{i >= form.seed.length && <button type="button" disabled={disabled} onClick={() => remove(i)}>删除</button>}</td>}
      </tr>)}</tbody>
      {form.footer.length > 0 && <tfoot>{form.footer.map((row, i) => <tr key={i}>
        {row.cells.filter(c => c.merge !== 'continue').map(c => <td key={c.col} colSpan={c.span} rowSpan={spanRows(form.footer, i, c)}>{c.text}</td>)}
      </tr>)}</tfoot>}
    </table>
    {!form.suggestion && addable && <button type="button" className="schedule-add" disabled={disabled} onClick={() =>
      update([...rows, form.columns.map((_, j) => !j && form.serial ? String(rows.length + 1) : '')])}>＋ 新增一行</button>}
  </div>;
}

export default function IndustrySchedules({ projectId, task, disabled }: Props) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ScheduleResult>();
  const [id, setId] = useState('');
  const [editing, setEditing] = useState<string[][]>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const forms = data?.forms || [];
  const form = forms.find(item => item.id === id) || forms.find(item => item.suggestion) ||
    forms.find(item => item.id === data?.task?.stats?.scheduleId) || forms[0];
  const suggestion = form?.suggestion;
  const rows = suggestion?.rows || editing || form?.rows || [];
  const contentRef = useRef<HTMLDivElement>(null);
  const review = useMemo(() => form && scheduleReview(form, rows, data?.claims), [form, rows, data?.claims]);
  const issues = review?.issues || [];
  function locate(row: number, col: number) {
    // 合并格的续行不单独渲染，定位到实际可见的起始格。
    if (form) {
      const cell = form.body[row]?.cells.find(c => c.col <= col && col < c.col + c.span);
      if (cell) col = cell.col;
      while (row > 0 && form.body[row]?.cells.some(c => c.col === col && c.merge === 'continue')) row--;
    }
    const target = contentRef.current?.querySelector<HTMLElement>(`[data-cell="${row}-${col}"]`);
    if (!target) return;
    (target.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)') ?? target).focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center', inline: 'center' });
  }
  const citations = suggestion?.citations || form?.citations || [];
  const running = busy(task) ? task : busy(data?.task) ? data?.task : undefined;
  const locked = saving || !!running || disabled;
  const ready = forms.filter(t => t.confirmed && !t.suggestion && selected.has(t.id));
  const api = window.yibiao?.technicalPlan;

  const read = useCallback(async () => {
    if (!api) throw Error('请在桌面客户端中打开专项附表。');
    return api.industrySchedules({ projectId, action: 'inspect' });
  }, [api, projectId]);

  useEffect(() => {
    if (!open) return;
    let canceled = false;
    read().then(result => {
      if (canceled) return;
      setData(result);
      if (pending.current && !busy(result.task)) {
        pending.current = false;
        if (result.task?.status === 'error') showToast(result.task.error || '生成失败，草稿已保留。', 'error');
      }
    }).catch(error => {
      if (!canceled) { showToast(message(error), 'error'); setOpen(false); }
    });
    return () => { canceled = true; };
  }, [open, read, task?.status, task?.task_id, showToast]);

  function begin() {
    setSelected(new Set());
    setData(undefined);
    setEditing(undefined);
    setOpen(true);
  }

  async function leave(next?: string) {
    if (saving || (next && next === form?.id)) return;
    if (editing && !await confirm({ title: '放弃未保存的更改？', description: '当前附表有未保存的修改，可返回先保存草稿。', confirmLabel: '放弃更改', danger: true })) return;
    setEditing(undefined);
    if (next) setId(next);
    else setOpen(false);
  }

  async function change(action: 'save' | 'confirm' | 'generate' | 'adopt' | 'reject') {
    if (!api || !form || !data?.signature || locked) return;
    if (action === 'confirm' && !await confirm({ title: '确认「' + form.title + '」？',
      description: issues.length
        ? `还有 ${issues.length} 处提示，请核对明细、原表和正文。确认后将按当前数据导出，不会自动改写合计或正文。`
        : '请逐项核对数量、型号、人员投入、工期等承诺。确认后可将本表加入 Word 导出。', confirmLabel: '确认本表' })) return;
    if (action === 'generate' && !await confirm({ title: '生成「' + form.title + '」建议？',
      description: '将把当前表格、表注以及从当前标段、项目事实和正文筛出的相关片段发送给已配置的文本模型，可能消耗额度。只补空白字段，结果需人工核对。', confirmLabel: '开始生成' })) return;
    setSaving(true);
    try {
      const common = { projectId, ...keyFor(form), signature: data.signature };
      const result = await api.industrySchedules(action === 'save' || action === 'confirm' ? { ...common, action, rows } : { ...common, action });
      if (action === 'generate') {
        pending.current = true;
        setId(form.id);
        setData(await read());
        return;
      }
      setEditing(undefined);
      setData(result);
      const next = new Set(selected);
      if (action === 'confirm') next.add(form.id);
      else if (action !== 'reject') next.delete(form.id);
      setSelected(next);
      showToast({ save: '草稿已保存', confirm: '附表已确认并勾选', adopt: '已采纳为草稿，请核对后确认', reject: '已保留原表' }[action], 'success');
    } catch (error) { showToast(message(error), 'error'); }
    finally { setSaving(false); }
  }

  async function exportWord(withBody: boolean) {
    if (!data?.signature || !api || locked || !ready.length || editing) return;
    setSaving(true);
    try {
      const result = await api.industrySchedules({ projectId, action: 'export', selected: ready.map(keyFor), signature: data.signature, withBody });
      if (result.canceled) return;
      showToast(result.message || '附表已导出', result.warnings?.length ? 'info' : 'success');
    } catch (error) { showToast(message(error), 'error'); }
    finally { setSaving(false); }
  }

  async function stop() {
    if (!api || !running) return;
    try { await api.industrySchedules({ projectId, action: 'stop', taskId: running.task_id }); }
    catch (error) { showToast(message(error), 'error'); }
  }

  return <>
    <ContentToolAction tool="schedules" disabled={!busy(task) && disabled} onClick={begin}>{busy(task) ? '附表生成中' : '专项附表'}</ContentToolAction>
    <AppDialog open={open} onOpenChange={value => { if (!value) void leave(); }} title="行业专项附表" preventClose={saving}
      description="从招标原表或行业模板开始，逐表核对后勾选导出。附表独立保存，不改动章节正文。" cardClassName="schedule-dialog"
      actions={form && <>
        <small>{saving ? '正在处理…' : editing ? '请先保存或确认当前表' : `已选 ${ready.length} 张附表`}</small>
        {running ? <>
          <button className="secondary-action" type="button" disabled={running.status === 'stopping'} onClick={stop}>停止生成</button>
          <button className="primary-action" type="button" onClick={() => void leave()}>后台运行</button>
        </> : <>
          <button className="secondary-action" type="button" disabled={locked || !ready.length || !!editing} onClick={() => exportWord(false)}>仅导出附表</button>
          <button className="primary-action" type="button" disabled={locked || !ready.length || !!editing || !data?.hasBody} onClick={() => exportWord(true)}>导出正文及附表</button>
        </>}
      </>}>
      {!form ? <div role="status">正在识别专项附表…</div> : <div className="schedule-workspace">
        <nav aria-label="选择附表">
          {[...new Set(forms.map(t => t.group))].map(group => <section key={group}>
            <strong>{group}</strong>
            {forms.filter(t => t.group === group).map(t => <div key={t.id} data-current={t.id === form.id}>
              <input type="checkbox" aria-label={'导出' + t.title} title="确认后可勾选导出" disabled={locked || !t.confirmed || !!t.suggestion || (t.id === form.id && !!editing)}
                checked={ready.includes(t) && !(t.id === form.id && !!editing)} onChange={e => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(t.id); else next.delete(t.id);
                  setSelected(next);
                }} />
              <button type="button" disabled={saving || !!running} onClick={() => leave(t.id)} aria-pressed={t.id === form.id}>
                <span>{t.title}</span><small>{t.id === form.id && editing ? '未保存' : status(t)}</small>
              </button>
            </div>)}
          </section>)}
        </nav>
        <section className="schedule-editor">
          <header>
            <div><strong>{form.title}</strong><small>{form.source} · {rows.length} 行</small></div>
            {suggestion ? <>
              <button type="button" className="secondary-action" disabled={locked} onClick={() => change('reject')}>保留原表</button>
              <button type="button" className="primary-action" disabled={locked} onClick={() => change('adopt')}>采纳为草稿</button>
            </> : <>
              <button type="button" className="secondary-action" title={editing || form.stale ? '请先保存当前表' : '从项目资料中提取依据'} disabled={locked || !!editing || form.stale} onClick={() => change('generate')}>AI 补全</button>
              <button type="button" className="secondary-action" disabled={locked || (!editing && !form.stale)} onClick={() => change('save')}>保存草稿</button>
              <button type="button" className="primary-action" disabled={locked || (form.confirmed && !editing)} onClick={() => change('confirm')}>确认本表</button>
            </>}
          </header>
          {running && <TaskProgressSummary label="专项附表生成" detail={running.logs.at(-1)} percent={running.progress} status="active" />}
          {!running && !editing && !form.confirmed && data?.task?.status === 'error' && data.task.stats?.scheduleId === form.id && <p role="alert">{data.task.error || '生成中断，请重新补全。'}</p>}
          {form.stale && <p role="alert">项目资料已变化。请重新核对本表，保存草稿后可再次补全。</p>}
          {data?.warning && <small>{data.warning}</small>}
          <div key={form.id} ref={contentRef} className="schedule-content">
            <p>{suggestion ? '高亮字段为 AI 建议，采纳后可继续编辑。' : '可直接编辑空白字段。无此项请填“不适用”，备注可选填。'}</p>
            {review && (review.summary || issues.length > 0) && <div className="schedule-total-review">
              {review.summary && <strong className="schedule-summary">{review.summary}</strong>}
              {!!review.stages.length && <div className="schedule-stages">
                {review.stages.map(stage => <button type="button" key={stage.col} data-peak={stage.peak}
                  onClick={() => locate(stage.row, stage.col)}>{stage.message}</button>)}
              </div>}
              {!!issues.length && <div className="schedule-checks">
                <strong>{issues.length} 处待核对 · 保留原表和正文</strong>
                {issues.map((item, index) => <button key={index} type="button" onClick={() => locate(item.row, item.col)}>
                  {item.message} · 查看明细
                </button>)}
              </div>}
            </div>}
            <ScheduleGrid form={form} rows={rows} update={setEditing} disabled={locked} />
            {form.notes.map((n,i) => <p key={i}>{n}</p>)}
            {!!citations.length && !editing && <details open={!!suggestion}>
              <summary>填写依据 · {citations.length} 行</summary>
              {citations.map(c => <section key={c.row}>
                <strong>第 {c.row} 行</strong>
                {c.references.map(ref => <p key={ref.id}><small>{ref.label}</small>{ref.text}</p>)}
              </section>)}
            </details>}
          </div>
        </section>
      </div>}
    </AppDialog>
  </>;
}

import { neutralText } from '../../../shared/utils/neutralText.mjs';
import { useState } from 'react';
import { AppDialog, useAppDialog, useToast } from '../../../shared/ui';
import type { BusinessTable, BusinessTableBatch, CredentialLibrarySnapshot } from '../../../shared/types/contracts/credentialLibrary';
import { parseTablePaste, validateRows } from '../../../shared/utils/businessTable.mjs';
import { decimal } from '../../../shared/utils/bidQuote.mjs';

const titles = { employee: '人员', project: '项目业绩', certificate: '企业证书', equipment: '设备与材料', quote: '分项报价' };
const pageSize = 25;
type Option = { id: string; name: string; row: string[] };
type Props = {
  table: BusinessTable;
  batch?: BusinessTableBatch;
  companyId: string;
  disabled: boolean;
  onChange: (next: BusinessTableBatch | null) => void;
};

function credentialOptions(table: BusinessTable, data: CredentialLibrarySnapshot): Option[] {
  function fields(record: object) {
    return table.columns.map(({ key, label }) => {
      if (!key || !Object.hasOwn(record, key)) return '';
      const value = (record as Record<string, string>)[key] || '';
      // 原表明确指定元时，不推测库中带其他单位的金额应如何换算。
      if (key === 'contractAmount' && /元/.test(label) && decimal(value) == null) return '';
      return value;
    });
  }
  switch (table.kind) {
    case 'employee': return data.employees.map(item => ({ id: item.employeeId, name: [item.name, item.position, item.professionalTitle].filter(Boolean).join(' · '), row: fields(item) }));
    case 'project': return data.projects.map(item => ({ id: item.projectId, name: [item.projectName, item.customerName, item.contractAmount].filter(Boolean).join(' · '), row: fields(item) }));
    case 'certificate': return data.certificates.map(item => ({ id: item.certificateId, name: [item.name, item.number, item.validTo].filter(Boolean).join(' · '), row: fields(item) }));
    default: return [];
  }
}

function emptyCells(rows: string[][]) {
  return rows.reduce((n, row) => n + row.filter(v => !v.trim()).length, 0);
}

function summary(table: BusinessTable, count: number) {
  const extra = Math.max(count - table.capacity, 0);
  return ['原表可填 ' + table.capacity + ' 行', table.fixedUnit && '固定单位为' + table.fixedUnit,
    count && count + ' 条明细', extra && '新增 ' + extra + ' 行'].filter(Boolean).join(' · ');
}

export default function BusinessTableEditor({ table, batch, companyId, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const { confirm } = useAppDialog();
  const [rows, setRows] = useState<string[][]>([]);
  const [page, setPage] = useState(0);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const { showToast } = useToast();
  const title = ['表 ' + table.table, titles[table.kind] + '清单', table.scope, table.basis].filter(Boolean).join(' · ');
  const hasLibrary = ['employee', 'project', 'certificate'].includes(table.kind);
  const blank = () => table.columns.map(() => '');
  const start = page * pageSize;
  const empty = emptyCells(rows);
  const savedEmpty = emptyCells(batch?.rows || []);

  function append(next: string[][]) {
    const existing = rows.length && !rows[rows.length - 1].some(Boolean) ? rows.slice(0, -1) : rows;
    if (existing.length + next.length > 1000) throw new Error('每张表最多填写 1000 条明细。');
    setRows([...existing, ...next]);
    setPage(Math.floor(existing.length / pageSize));
  }

  async function loadOptions() {
    if (!window.yibiao?.credentialLibrary || !companyId) return;
    setLoading(true);
    try {
      const data = await window.yibiao.credentialLibrary.load(companyId);
      const records = credentialOptions(table, data);
      if (!records.length) showToast('所选企业暂无对应资料', 'info');
      else { setOptions(records); setChecked([]); }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '读取资信资料失败', 'error');
    } finally { setLoading(false); }
  }

  async function requestClose() {
    if (loading) return;
    const edited = JSON.stringify(rows) !== JSON.stringify(batch?.rows ?? [blank()]);
    if ((edited || (options && checked.length)) && !await confirm({
      title: '放弃本次清单修改？',
      description: '尚未应用的修改和勾选将丢失。可以继续编辑，核对后点击“应用清单”。',
      cancelLabel: '继续编辑', confirmLabel: '放弃修改', danger: true,
    })) return;
    setOpen(false);
  }

  function apply() {
    try {
      const [next] = validateRows([table], [{ id: table.id, rows }]);
      onChange(next);
      setOpen(false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '请核对清单内容', 'error');
    }
  }

  return (
    <div className="business-table-entry">
      <div><strong>{title}</strong><p>{table.reason || summary(table, batch?.rows.length ?? 0)}{!!savedEmpty && ' · 空白 ' + savedEmpty + ' 格，请核对'}</p></div>
      {!table.reason && <>
        {batch && <button type="button" className="secondary-action" disabled={disabled} onClick={async () => {
          if (await confirm({ title: '移除' + titles[table.kind] + '清单', description: '将恢复原表行数和之前的单项填写值。', confirmLabel: '移除清单' })) onChange(null);
        }}>移除清单</button>}
        <button type="button" className="secondary-action" disabled={disabled} onClick={() => {
          setRows(batch?.rows ?? [blank()]); setPage(0); setOptions(null); setOpen(true);
        }}>{batch ? '修改清单' : '批量填写'}</button>
      </>}
      <AppDialog open={open} onOpenChange={next => { if (!next) void requestClose(); }} title={title} cardClassName="business-table-dialog" preventClose={loading}
        description="可逐格填写，或按下方列顺序从 Excel 复制多列，在任意格粘贴并追加到表尾。请省略序号和固定单位。"
        actions={<>
          <button type="button" className="secondary-action" disabled={loading} onClick={requestClose}>取消</button>
          <button type="button" className="primary-action" disabled={loading || !!options} onClick={apply}>应用清单</button>
        </>}>
        {open && <div className="business-table-body">
          {hasLibrary && <div className="business-table-tools">
            <button type="button" className="secondary-action" disabled={!companyId || loading || !!options} onClick={loadOptions}>
              从资信库选取{titles[table.kind]}
            </button>
            <span>{companyId ? '只复制已选资料的文字。请核对有效期、单位和空白项。' : '请先在商务模板中选择企业。'}</span>
          </div>}
          {options && <>
            <div className="business-table-options">{options.map(item => (
              <label key={item.id}><input type="checkbox" checked={checked.includes(item.id)} onChange={event => {
                setChecked(event.target.checked ? [...checked, item.id] : checked.filter(id => id !== item.id));
              }} />{neutralText(item.name)}</label>
            ))}</div>
            <div className="business-table-tools">
              <button type="button" className="secondary-action" onClick={() => setOptions(null)}>收起</button>
              <button type="button" className="secondary-action" onClick={() => setChecked(checked.length === options.length ? [] : options.map(item => item.id))}>
                {checked.length === options.length ? '取消全选' : '全选'}
              </button>
              <button type="button" className="primary-action" disabled={!checked.length} onClick={() => {
                try { append(options.filter(item => checked.includes(item.id)).map(item => item.row)); setOptions(null); }
                catch (error) { showToast(error instanceof Error ? error.message : '加入清单失败', 'error'); }
              }}>加入清单（{checked.length}）</button>
            </div>
          </>}
          <div className="business-table-tools" aria-live="polite">
            <strong>{summary(table, rows.length)}</strong>
            {!!empty && <span>空白 {empty} 格</span>}
          </div>
          <div className="business-table-grid">
            <table aria-label="回填预览">
              <thead><tr><th>序</th>{table.columns.map(c => <th key={c.index}>{neutralText(c.label)}</th>)}<th>操作</th></tr></thead>
              <tbody>{rows.slice(start, start + pageSize).map((row, offset) => {
                const index = start + offset;
                return <tr key={index}>
                  <td>{index + 1}</td>
                  {row.map((value, j) => <td key={j}>
                    <input aria-label={'第 ' + (index + 1) + ' 条' + neutralText(table.columns[j].label)} value={neutralText(value)} maxLength={5000}
                      onChange={event => {
                        const copy = rows.slice();
                        copy[index] = row.slice(); copy[index][j] = event.target.value;
                        setRows(copy);
                      }}
                      onPaste={event => {
                        const pasted = event.clipboardData.getData('text/plain');
                        if (!/[\t\r\n]/.test(pasted)) return;
                        event.preventDefault();
                        try { append(parseTablePaste(table, pasted)); }
                        catch (error) { showToast(error instanceof Error ? error.message : '请核对粘贴内容', 'error'); }
                      }} />
                  </td>)}
                  <td><button type="button" className="secondary-action" aria-label={'删除第 ' + (index + 1) + ' 条'} onClick={() => {
                    const next = rows.filter((_, n) => index !== n);
                    setRows(next.length ? next : [blank()]);
                    if (page && next.length <= start) setPage(page - 1);
                  }}>删除</button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          <div className="business-table-tools">
            <button type="button" className="secondary-action" disabled={rows.length >= 1000} onClick={() => {
              setRows([...rows, blank()]); setPage(Math.floor(rows.length / pageSize));
            }}>添加一行</button>
            {rows.length > pageSize && <>
              <button type="button" className="secondary-action" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
              <span>{page + 1} / {Math.ceil(rows.length / pageSize)}</span>
              <button type="button" className="secondary-action" disabled={start + pageSize >= rows.length} onClick={() => setPage(page + 1)}>下一页</button>
            </>}
          </div>
          <small>应用后，这些行以清单为准。移除清单可恢复单项填写值。{table.kind === 'quote' && '请到“报价复算”核对合价和总价。'}</small>
        </div>}
      </AppDialog>
    </div>
  );
}

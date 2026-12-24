import { useEffect, useRef, useState } from 'react';
import type { OutlineItem } from '../../../shared/types/outline';
import type { TechnicalPlanProjectPayload } from '../types';
import { AppDialog, useToast } from '../../../shared/ui';
import FigureTools from './FigureTools';

interface Issue {
  smallVisio?: boolean;
  nodeId: string;
  title: string;
  index: number;
  alt: string;
  reason: string;
}
export function useFigureCheck(
  scope: TechnicalPlanProjectPayload,
  outline: OutlineItem[],
  disabled: boolean,
  save: (item: OutlineItem, content: string) => Promise<void>,
) {
  const { showToast } = useToast();
  const [issues, setIssues] = useState<Issue[]>([]);
  const singleColumn = useRef(false);
  const [allowSingle,setAllowSingle] = useState(false);
  const [notice,setNotice] = useState('');
  const [error, setError] = useState('');
  const resolve = useRef<((allow: boolean) => void) | null>(null);
  useEffect(
    () => () => {
      resolve.current?.(false);
      resolve.current = null;
    },
    [scope.workflowKind, scope.projectId],
  );
  function finish(allow: boolean) {
    resolve.current?.(allow);
    resolve.current = null;
    setIssues([]);
    setError('');
    setNotice('');
  }
  const check = (ids?: string[], printArea?: {width:number;height:number}, doubleColumn=false) => {
    singleColumn.current = false;
    setAllowSingle(doubleColumn);
    setNotice('');
    if (resolve.current) return Promise.resolve(false);
    return new Promise<boolean>((done) => {
      resolve.current = done;
      window
        .yibiao!.technicalPlan.figureAction({ ...scope, action: 'check', ids, printArea })
        .then((result) => {
          if (resolve.current !== done) return;
          if (result.scoringNotice) setNotice(result.scoringNotice);
          if (result.issues?.length || result.scoringNotice) setIssues(result.issues || []);
          else finish(true);
        })
        .catch(() => {
          if (resolve.current === done) setError('未能检查本地图片，请在导出后逐张核对。');
        });
    });
  };
  const items = new Map<string, OutlineItem>();
  function collect(rows: OutlineItem[]) {
    for (const row of rows) {
      items.set(row.id, row);
      if (row.children) collect(row.children);
    }
  }
  if (issues.length) collect(outline);
  const dialog = (
    <AppDialog
      open={!!issues.length || !!error || !!notice}
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
      title={notice ? '导出前检查 · 评分与配图' : '导出前检查 · 配图'}
      description={error || [notice && '全篇评分待核对项（最多列出五项） · '+notice,
        issues.length ? `有 ${issues.length} 处配图需要核对。保存修改后，请重新发起导出。` : '',
        allowSingle && issues.some(i=>i.smallVisio) ? '可将本次文档全文改为单栏，已保存的模板保持不变。' : ''].filter(Boolean).join('。')}
      actions={
        <>
          <button className="secondary-action" onClick={() => finish(false)}>
            返回正文
          </button>
          {allowSingle && issues.some(i=>i.smallVisio) &&
            <button className="secondary-action" onClick={()=>{singleColumn.current=true;finish(true);}}>本次改用单栏</button>}
          <button className="primary-action" onClick={() => finish(true)}>
            继续导出
          </button>
        </>
      }
    >
      <div style={{ maxHeight: '48vh', overflow: 'auto' }}>
        {issues.map((issue) => {
          const item = items.get(issue.nodeId);
          return (
            <div
              key={issue.nodeId + '-' + issue.index + issue.reason}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 0',
                borderBottom: '1px solid var(--yb-border)',
              }}
            >
              <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>
                  {issue.title} · 第 {issue.index + 1} 张图
                </strong>
                <div>{issue.alt}</div>
                <small>{issue.reason}</small>
              </div>
              {item && (
                <FigureTools
                  {...scope}
                  nodeId={item.id}
                  content={item.content || ''}
                  disabled={disabled}
                  initialIndex={issue.index}
                  save={async (content) => {
                    await save(item, content);
                    finish(false);
                    showToast('配图已保存，请重新导出。', 'success');
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </AppDialog>
  );
  return { check, dialog, singleColumn };
}

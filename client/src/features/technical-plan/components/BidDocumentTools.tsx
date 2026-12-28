import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type {
  BidDocumentReview,
  BidOutputCheck,
  BidOutputIssue,
  BlindChoice,
  ChapterPointer,
} from '../../../shared/types/contracts/bidOutput';
import { useToast } from '../../../shared/ui/ToastProvider';
import BusinessTemplateFields from './BusinessTemplateFields';
import './bidDocumentTools.css';

const manual: BlindChoice = { id: 'manual', target: 'unspecified', anonymous: false, mono: false };
const enabled = (row: BlindChoice) => row.anonymous || row.mono;
function choicesFor(review: BidDocumentReview) {
  return [...review.rules, manual].map(
    ({ id, target, anonymous, mono }) =>
      review.choices.find((item) => item.id === id) || {
        id,
        target,
        anonymous: !review.confirmed && anonymous,
        mono: !review.confirmed && mono,
      },
  );
}

export type BidDocumentTool = 'blind' | 'business';

export function BidDocumentTools({ projectId, tool, onClose }: { projectId: string; tool: BidDocumentTool; onClose: () => void }) {
  const { showToast } = useToast();
  const business = tool === 'business';
  const [review, setReview] = useState<BidDocumentReview>();
  const [choices, setChoices] = useState<BlindChoice[]>([]);
  const [terms, setTerms] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const flush = useRef<(() => Promise<boolean>) | null>(null);

  function populate(result: BidDocumentReview) {
    setReview(result);
    setChoices(choicesFor(result));
    setTerms(result.terms.join('\n'));
    setError('');
  }
  useEffect(() => {
    let active = true;
    window.yibiao?.export
      .reviewBidDocument({ projectId, action: 'load' })
      .then((result) => {
        if (active) populate(result);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  async function leave() {
    if (busy) return;
    if (flush.current && !(await flush.current())) return;
    onClose();
  }
  const activeChoices = choices.filter(enabled);
  const missingScope = activeChoices.some((row) => row.target === 'unspecified');
  const changed =
    review && (JSON.stringify(choicesFor(review)) !== JSON.stringify(choices) || terms !== review.terms.join('\n'));
  async function save() {
    if (!review || !window.yibiao || missingScope) return;
    setBusy(true);
    try {
      const result = await window.yibiao.export.reviewBidDocument({
        projectId,
        action: 'confirm',
        token: review.token,
        choices: activeChoices,
        terms: terms
          .split('\n')
          .map((word) => word.trim())
          .filter(Boolean),
      });
      populate(result);
      showToast('暗标核对已保存，后续正文生成和 Word 导出按确认范围执行', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存暗标要求失败', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) void leave();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="detail-help-modal" />
        <Dialog.Content className="detail-help-card bid-tools-dialog" data-tool={tool}>
          <header className="detail-help-head">
            <div>
              <Dialog.Title>{business ? '报价与商务模板' : '核对暗标要求'}</Dialog.Title>
              <Dialog.Description>
                {review?.lot || '当前项目'} · {business ? '手工复算的金额只保存在本项目，不写回模板或正文。' : '确认后仅对所选正文生效。签章、报价和原表保持不变。'}
              </Dialog.Description>
            </div>
            <Dialog.Close className="detail-help-close" aria-label="关闭" disabled={busy}>
              ×
            </Dialog.Close>
          </header>
          {error || !review ? (
            <div className="bid-tools-scroll" role={error ? 'alert' : 'status'}>{error || '正在读取项目依据…'}</div>
          ) : business ? (
            <BusinessTemplateFields
              projectKey={'technical-plan:' + projectId}
              review={review}
              onRegisterSave={(fn) => { flush.current = fn; }}
            />
          ) : (
            <>
              <div className="bid-tools-scroll bid-blind-body">
                {!review.rules.length && <p>未找到明确的暗标条款。如原文件有要求，可在下方补充。</p>}
                {choices.map((row, i) => {
                  const rule = review.rules[i];
                  function change(value: Partial<BlindChoice>) {
                    setChoices((rows) => rows.map((item) => (item.id === row.id ? { ...item, ...value } : item)));
                  }
                  return (
                    <section className="bid-rule" key={row.id}>
                      {rule ? (
                        <>
                          <small>
                            {rule.source}　{rule.heading}
                          </small>
                          <p>{rule.quote}</p>
                        </>
                      ) : (
                        <strong>{review.rules.length ? '补充要求' : '适用要求'}</strong>
                      )}
                      <div className="bid-tool-line">
                        <label>
                          适用范围{' '}
                          <select
                            aria-label={'适用范围' + (i + 1)}
                            value={row.target}
                            onChange={(e) => change({ target: e.target.value as BlindChoice['target'] })}
                          >
                            <option value="unspecified">请选择范围</option>
                            <option value="technical">技术正文</option>
                            <option value="business">商务正文</option>
                            <option value="all">全部可撰写正文</option>
                          </select>
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={row.anonymous}
                            onChange={(e) => change({ anonymous: e.target.checked })}
                          />{' '}
                          匿名
                        </label>
                        <label>
                          <input type="checkbox" checked={row.mono} onChange={(e) => change({ mono: e.target.checked })} />{' '}
                          黑白灰度
                        </label>
                      </div>
                    </section>
                  );
                })}
                <label className="business-bid-field">
                  <span>匿名核对词 <small>选填，仅在本地检查</small></span>
                  <textarea
                    rows={3}
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    placeholder="每行填写一个企业名、人名或标识"
                  />
                </label>
                {!!activeChoices.length && <small>请用基础、优化或自定义格式导出。图中文字、标志和印章需人工核验。更改标段或生成范围后请重新核对。</small>}
                {review.confirmed && !changed && (
                  <details>
                    <summary>已确认 · 当前适用 {review.targets.length} 节</summary>
                    {review.targets.map((item) => (
                      <p key={item.id}>
                        {item.title}　{item.anonymous && '匿名 '}
                        {item.mono && '黑白灰度'}
                      </p>
                    ))}
                    {!review.targets.length && (
                      <p>{activeChoices.length ? '当前目录没有匹配的可撰写正文，请核对用途和范围。' : '已确认无需限制。'}</p>
                    )}
                  </details>
                )}
              </div>
              <footer className="detail-help-actions bid-tool-line">
                <span>
                  {missingScope
                    ? '请为勾选项指定适用范围'
                    : changed
                      ? '尚未保存，关闭将放弃本次修改'
                      : review.confirmed
                        ? '范围已确认'
                        : review.rules.length ? '请对照原文逐条确认' : '未启用暗标限制'}
                </span>
                <button type="button" className="primary-action" disabled={busy || missingScope} onClick={() => void save()}>
                  {activeChoices.length ? '确认暗标范围' : '确认无需限制'}
                </button>
              </footer>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type Locate = (chapter: ChapterPointer) => void;
export function IssueRows({ issues, locate }: { issues: BidOutputIssue[]; locate: Locate }) {
  const byChapter = new Map<string, BidOutputIssue[]>();
  for (const issue of issues) {
    if (!byChapter.has(issue.id)) byChapter.set(issue.id, []);
    byChapter.get(issue.id)!.push(issue);
  }
  return (
    <div className="bid-output-issues">
      {[...byChapter].map(([id, rows]) => (
        <section className="bid-rule" key={id}>
          {id ? <button type="button" className="detail-help-link" onClick={() => locate(rows[0])}>
            {id}　{rows[0].title} · 定位正文
          </button> : <strong>{rows[0].title}</strong>}
          {rows.map((row, i) => (
            <div key={i}>
              <p>
                <strong>{row.blocking ? '需修复' : '请核对'} · {row.stage}</strong>
                　{row.detail}
              </p>
              {row.source && <details>
                <summary>查看依据 · {row.source}</summary>
                <p>{row.quote || '请对照已确认的整册目录及本次导出范围核实。'}</p>
              </details>}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function BidOutputDialog({
  report,
  locate,
  close,
  review,
}: {
  report: BidOutputCheck;
  locate: Locate;
  close: (ok: boolean) => void;
  review: () => void;
}) {
  const blocked = report.issues.some((issue) => issue.blocking);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close(false);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="detail-help-modal" />
        <Dialog.Content className="detail-help-card bid-output-dialog">
          <header className="detail-help-head">
            <div>
              <Dialog.Title>导出前检查</Dialog.Title>
              <Dialog.Description>
                {blocked ? '请修复下列问题后重新导出。' : '请核对以下提示，再决定是否继续导出。'}
              </Dialog.Description>
            </div>
          </header>
          <div className="bid-tools-scroll">
            {report.formSummary && <p>整册表单 · {report.formSummary}。本次仅检查导出正文，另存的商务文件请单独核对。</p>}
            {report.pending && (
              <p>
                检测到可能的暗标要求，当前尚未确认，导出时不会自动应用。
                <button
                  type="button"
                  className="detail-help-link"
                  onClick={() => {
                    close(false);
                    review();
                  }}
                >
                  核对暗标要求
                </button>
              </p>
            )}
            <IssueRows
              issues={report.issues}
              locate={(item) => {
                close(false);
                locate(item);
              }}
            />
          </div>
          <footer className="detail-help-actions bid-tool-line">
            <Dialog.Close type="button" className="secondary-action">
              返回检查
            </Dialog.Close>
            {!blocked && (
              <button type="button" className="primary-action" onClick={() => close(true)}>
                继续导出
              </button>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

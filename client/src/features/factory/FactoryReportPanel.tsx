import { useState } from 'react';
import type { FactoryReportDetail, FactoryReportSummary } from '../../shared/types/factory';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useToast } from '../../shared/ui/ToastProvider';

interface ReportActions {
  create: () => Promise<string>;
  get: (id: string) => Promise<FactoryReportDetail>;
  exportWord: (id: string) => Promise<boolean>;
  exportBundle: (id: string) => Promise<boolean>;
  refresh: () => Promise<void>;
}

function date(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

export default function FactoryReportPanel({ reports, canCreate, actions }: {
  reports: FactoryReportSummary[];
  canCreate: boolean;
  actions: ReportActions;
}) {
  const { showToast } = useToast();
  const [preview, setPreview] = useState<FactoryReportDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = reports.find((report) => report.id === preview?.id);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(message.replace(/^Error invoking remote method '[^']+': Error: /, ''), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="factory-panel">
      <div className="factory-preview-header">
        <h3>测试执行报告</h3>
        <button type="button" disabled={busy || !canCreate} onClick={() => void run(async () => {
          const id = await actions.create();
          await actions.refresh();
          setPreview(await actions.get(id));
        })}>生成报告快照</button>
      </div>
      {reports.length === 0 && <p>{canCreate ? '生成后可预览报告、导出 Word，并保留当时的台账结果。' : '需求追踪表识别到用例后，可生成报告。'}</p>}
      {reports.length > 0 && (
        <div className="factory-case-workspace">
          <ul className="factory-case-list" aria-label="报告快照">
            {reports.map((report, index) => (
              <li key={report.id}>
                <button type="button" aria-current={selected?.id === report.id ? 'true' : undefined} disabled={busy}
                  onClick={() => void run(async () => setPreview(await actions.get(report.id)))}>
                  <span><strong>报告 {reports.length - index}</strong><br /><small>{date(report.at)}</small></span>
                  <small>Word {report.exports.length} · ZIP {report.bundleExports?.length || 0}</small>
                </button>
              </li>
            ))}
          </ul>
          <div className="factory-case-record">
            {selected && preview ? (
              <>
                <div className="factory-preview-header">
                  <p>通过 {selected.counts.passed} · 失败 {selected.counts.failed} · 阻塞 {selected.counts.blocked} · 未执行 {selected.counts['not-run']}</p>
                  <div className="factory-actions">
                    <button type="button" disabled={busy} onClick={() => void run(async () => {
                      if (await actions.exportWord(selected.id)) {
                        showToast('测试执行报告已导出', 'success');
                        await actions.refresh();
                      }
                    })}>导出报告 Word</button>
                    <button type="button" className="factory-primary" disabled={busy} onClick={() => void run(async () => {
                      if (await actions.exportBundle(selected.id)) {
                        showToast('测试交付包已导出', 'success');
                        await actions.refresh();
                      }
                    })}>导出交付包 ZIP</button>
                  </div>
                </div>
                <details className="factory-report-preview" open>
                  <summary>报告预览</summary>
                  <MarkdownRenderer allowRawHtml={false} enableMermaid={false} components={{ img: ({ alt }) => <span>{alt}</span> }}>
                    {preview.content}
                  </MarkdownRenderer>
                </details>
                {Boolean(selected.bundleExports?.length) && (
                  <details className="factory-report-preview">
                    <summary>交付包导出记录 · {selected.bundleExports?.length} 次</summary>
                    <ul className="factory-history">
                      {selected.bundleExports?.map((item, index) => (
                        <li key={index}>
                          <strong>{item.fileName}</strong> · {date(item.at)}
                          <div>{item.fileCount} 个文件，含 {item.evidenceCount} 份证据</div>
                          <div>SHA-256 <code className="factory-bundle-digest">{item.sha256}</code></div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {selected.exports.length > 0 && (
                  <details className="factory-report-preview">
                    <summary>报告导出记录</summary>
                    <ul>
                      {selected.exports.map((item, index) => <li key={index}>{item.fileName} · {date(item.at)}</li>)}
                    </ul>
                  </details>
                )}
              </>
            ) : <p>选择一份报告快照查看内容。</p>}
          </div>
        </div>
      )}
    </section>
  );
}

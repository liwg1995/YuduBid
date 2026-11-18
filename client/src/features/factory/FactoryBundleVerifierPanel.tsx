import { useState, type FormEvent } from 'react';
import type { FactoryBundleVerification } from '../../shared/types/factory';
import { useToast } from '../../shared/ui/ToastProvider';

const pageSize = 30;

function date(value: string) {
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

export default function FactoryBundleVerifierPanel({ verify }: {
  verify: (expected: string) => Promise<FactoryBundleVerification | null>;
}) {
  const { showToast } = useToast();
  const [expected, setExpected] = useState('');
  const [result, setResult] = useState<FactoryBundleVerification | null>(null);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const issueCount = result?.issues.length || 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const next = await verify(expected);
      if (next) {
        setResult(next);
        setPage(0);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showToast(message.replace(/^Error invoking remote method '[^']+': Error: /, ''), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="factory-verifier">
      <form className="factory-panel factory-form" onSubmit={submit}>
        <h2>交付包校验</h2>
        <p>核对压缩包中的版本清单、文件大小和摘要。选择的 ZIP 将在本机读取。</p>
        <label>
          交付方提供的 SHA-256（可选）
          <input value={expected} onChange={(event) => setExpected(event.target.value)}
            maxLength={80} spellCheck={false} autoComplete="off" disabled={busy} placeholder="粘贴 64 位 SHA-256 校验值" />
        </label>
        <button className="factory-primary" disabled={busy}>{busy ? '校验中…' : '选择 ZIP 并校验'}</button>
      </form>
      {result && (
        <section className="factory-panel" aria-live="polite">
          <div className="factory-preview-header">
            <h2>{result.fileName}</h2>
            <strong>{result.valid ? '校验通过' : '发现校验问题'}</strong>
          </div>
          <p>包内交付文件 {result.fileCount} 项 · 与清单一致 {result.matchedCount} 项{issueCount > 0 && ' · 问题 ' + issueCount + ' 项'}</p>
          <dl className="factory-verifier-metadata">
            <dt>实际整包 SHA-256</dt><dd><code className="factory-bundle-digest">{result.sha256}</code></dd>
            <dt>交付方摘要比对</dt><dd>{result.digestMatches === undefined ? '未提供对照值' : result.digestMatches ? '一致' : '不一致'}</dd>
            {result.manifest && (
              <>
                <dt>交付任务</dt><dd>{result.manifest.title}</dd>
                <dt>打包时间</dt><dd>{date(result.manifest.exportedAt)}</dd>
                <dt>测试方案版本</dt><dd><code>{result.manifest.draftId}</code></dd>
                <dt>执行报告快照</dt><dd><code>{result.manifest.reportId}</code> · {date(result.manifest.reportAt)}</dd>
                <dt>用例执行情况</dt>
                <dd>通过 {result.manifest.counts.passed} · 失败 {result.manifest.counts.failed} · 阻塞 {result.manifest.counts.blocked} · 未执行 {result.manifest.counts['not-run']}</dd>
              </>
            )}
          </dl>
          {issueCount > 0 && (
            <>
              <h3>问题明细</h3>
              <ol className="factory-history" start={page * pageSize + 1}>
                {result.issues.slice(page * pageSize, (page + 1) * pageSize).map((issue, index) => (
                  <li key={page * pageSize + index}><strong>{issue.path}</strong><p>{issue.message}</p></li>
                ))}
              </ol>
              {issueCount > pageSize && (
                <div className="factory-actions">
                  <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
                  <span>第 {page + 1} / {Math.ceil(issueCount / pageSize)} 页</span>
                  <button type="button" disabled={(page + 1) * pageSize >= issueCount}
                    onClick={() => setPage(page + 1)}>下一页</button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

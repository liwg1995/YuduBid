import { useEffect, useMemo, useRef, useState } from 'react';
import '../duplicateCheck.css';
import './modernDuplicateCheck.css';
import './duplicateDesign.css';
import DuplicateAnalysisFeedback from '../components/DuplicateAnalysisFeedback';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { handleTabListKeyDown } from '../../../shared/utils/keyboardTabs';
import { FloatingToolbar, isLibreOfficeRequiredMessage, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, useAppDialog, useDocumentParseNotice, useToast } from '../../../shared/ui';
import type { FloatingToolbarGroup } from '../../../shared/ui';
import type { DuplicateAnalysisStatus, DuplicateAnalysisTabId, DuplicateCheckStep, DuplicateCheckTaskState, DuplicateCheckWorkspaceState, DuplicateContentAnalysisState, DuplicateImageAnalysisState, DuplicateMetadataAnalysisState, DuplicateOutlineAnalysisState, LocalFileSelection } from '../../../shared/types';

const guideItems = [
  '元数据中的账号、作者和编辑时间可提供复核线索，需结合文件内容判断。',
  '可选上传招标文件，多份投标文件都引用了招标文件中的内容，不算重复。',
  '图片基于哈希校验，只能识别同一张图片，截图、压缩等相似图片筛不出来。',
];

const dimensions = [
  { title: '元数据', text: '检查设备、账号、编辑时间、作者等隐藏信息。' },
  { title: '目录', text: '比对章节结构和标题顺序，识别模板化复制。' },
  { title: '正文', text: '筛查段落、表格和关键描述的重复内容。' },
  { title: '图片', text: '对原图做哈希校验，定位完全一致的图片。' },
];

const analysisTabs: Array<{
  id: DuplicateAnalysisTabId;
  label: string;
}> = [
  { id: 'metadata', label: '元数据' },
  { id: 'outline', label: '目录' },
  { id: 'content', label: '正文' },
  { id: 'image', label: '图片' },
];

const defaultAnalysisTab: DuplicateAnalysisTabId = 'metadata';
function sameFile(a: LocalFileSelection, b: LocalFileSelection) {
  return a.id === b.id || a.file_path === b.file_path;
}

function selectionKey(tender: LocalFileSelection | null, bids: LocalFileSelection[]) {
  return JSON.stringify([tender?.id, ...bids.map(file => file.id)]);
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('zh-CN', { hour12: false });
}

function FilePill({ file, code, onRemove, disabled = false }: { file: LocalFileSelection; code?: string; onRemove: () => void; disabled?: boolean }) {
  return (
    <article className="duplicate-file-pill">
      <div className="duplicate-file-icon">{file.extension.replace('.', '').slice(0, 4).toUpperCase() || 'DOC'}</div>
      <div className="duplicate-file-info">
        <strong title={file.display_name || file.file_name}>{code && code + ' · '}{file.display_name || file.file_name}</strong>
        <span>{formatFileSize(file.size)} · {formatDate(file.modified_at)}</span>
      </div>
      <button type="button" onClick={onRemove} aria-label={`删除 ${file.file_name}`} disabled={disabled}>删除</button>
    </article>
  );
}

function ModernFileRow({ file, code, onRemove, disabled = false }: { file: LocalFileSelection; code: string; onRemove: () => void; disabled?: boolean }) {
  return <div className="modern-duplicate-file-row">
    <span className="modern-duplicate-file-code">{code}</span>
    <div><strong title={file.display_name || file.file_name}>{file.display_name || file.file_name}</strong><small>{formatFileSize(file.size)} · {formatDate(file.modified_at)}</small></div>
    <button type="button" onClick={onRemove} disabled={disabled} aria-label={`移除 ${file.file_name}`}>移除</button>
  </div>;
}

function statusLabel(status: DuplicateAnalysisStatus) {
  if (status === 'running') return '分析中';
  if (status === 'success') return '已完成';
  if (status === 'error') return '未完成';
  return '待分析';
}

function progressText(progress?: { completed: number; total: number }) {
  if (!progress?.total) return '等待处理';
  return `${progress.completed}/${progress.total}`;
}

function fileIndexLabel(index: number) {
  let value = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

function buildFileLabelMap(files: LocalFileSelection[]) {
  return new Map(files.map((file, index) => [file.id, fileIndexLabel(index)]));
}

function DuplicateSentenceText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (text.length <= 600) return <>{text}</>;
  return <>
    {expanded ? text : text.slice(0, 600) + '…'}
    <button type="button" className="duplicate-sentence-copy" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起' : '展开全文'}
    </button>
  </>;
}

function formatImageLocationSentence(value: string) {
  return value.length > 72 ? `${value.slice(0, 72)}...` : value;
}

function createDuplicateCheckSignature(files: LocalFileSelection[]) {
  const source = files
    .map((file) => `${file.file_path}|${file.size}|${file.modified_at}`)
    .join('\n');
  const bytes = new TextEncoder().encode(source);
  const words = new Uint32Array(80);
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const bitLength = bytes.length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) words[index] = view.getUint32(offset + index * 4, false);
    for (let index = 16; index < 80; index += 1) {
      words[index] = rotateLeft(words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let index = 0; index < 80; index += 1) {
      let f = 0;
      let k = 0;
      if (index < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (index < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (index < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = (rotateLeft(a, 5) + f + e + k + words[index]) >>> 0;
      e = d;
      d = c;
      c = rotateLeft(b, 30);
      b = a;
      a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4].map((value) => value.toString(16).padStart(8, '0')).join('');
}

function rotateLeft(value: number, bits: number) {
  return (value << bits) | (value >>> (32 - bits));
}

function DuplicateFileCodeBar({ files }: { files: LocalFileSelection[] }) {
  return (
    <div className="duplicate-file-codebar" aria-label="投标文件编号">
      {files.map((file, index) => (
        <span key={file.id} title={file.display_name || file.file_name}>
          <strong>{fileIndexLabel(index)}</strong>{file.display_name || file.file_name}
        </span>
      ))}
    </div>
  );
}

function PaginationControls({ page, pageSize, total, onPageChange }: { page: number; pageSize: number; total: number; onPageChange: (page: number) => void }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages === 1) return <div className="duplicate-pagination">共 {total} 条</div>;
  return (
    <div className="duplicate-pagination">
      <span>第 {Math.min(page, totalPages)} / {totalPages} 页，共 {total} 条</span>
      <div>
        <button type="button" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={page <= 1}>上一页</button>
        <button type="button" onClick={() => onPageChange(Math.min(totalPages, page + 1))} disabled={page >= totalPages}>下一页</button>
      </div>
    </div>
  );
}

function DuplicateMetadataPane({ analysis, bidFiles }: { analysis?: DuplicateMetadataAnalysisState; bidFiles: LocalFileSelection[] }) {
  const isRunning = analysis?.status === 'running';
  const isDone = analysis?.status === 'success' || analysis?.status === 'error';
  const rows = analysis?.rows || [];
  const files = analysis?.files?.length ? analysis.files : bidFiles.map((file) => ({ file_id: file.id, file_name: file.file_name, status: 'pending' as const, metadata: [] }));

  return (
    <div className="duplicate-metadata-panel">
      <div className="duplicate-metadata-status-grid">
        {([{ label: '正文提取', value: analysis?.contentExtraction }, { label: '元数据提取', value: analysis?.metadataExtraction }]).map(({ label, value }) => <article key={label}>
          {value?.total ? <TaskProgressSummary label={label} detail={progressText(value)} percent={value.completed / value.total * 100} status={value.status === 'error' ? 'exception' : value.status === 'success' ? 'success' : value.status === 'running' ? 'active' : 'normal'} /> : <><span>{label}</span><small>{statusLabel(value?.status || 'pending')}</small></>}
        </article>)}
      </div>

      {!analysis && (
        <div className="duplicate-analysis-empty">
          <strong>等待启动元数据分析</strong>
          <p>首次进入查重结果后，会自动并发执行正文内容提取和投标文件元数据提取。</p>
        </div>
      )}

      {analysis && analysis.status !== 'error' && !rows.length && (
        <div className="duplicate-analysis-empty">
          <strong>{isRunning ? '正在提取元数据' : analysis.status === 'pending' ? '等待元数据提取' : '暂无可对比元数据'}</strong>
          <p>{isRunning ? '文件较多时可能需要一些时间。' : analysis.status === 'pending' ? '任务启动后会在这里展示文件属性。' : '请核对导入文件是否包含可读取的属性信息。'}</p>
        </div>
      )}

      {rows.length > 0 && <p className="duplicate-metadata-legend">红色表示多份文件取值相同，黄色表示日期为同一天；请结合原文复核。</p>}
      {rows.length > 0 && (
        <div className="duplicate-metadata-table-wrap">
          <table className="duplicate-metadata-table">
            <thead>
              <tr>
                <th>元数据项</th>
                {files.map((file, index) => {
                  const name = bidFiles.find(bid => bid.id === file.file_id)?.display_name || file.file_name;
                  return <th key={file.file_id} title={name}>{fileIndexLabel(index)} · {name}</th>;
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th>{row.label}</th>
                  {files.map((file) => {
                    const duplicated = row.duplicate_file_ids.includes(file.file_id);
                    const sameDay = row.same_day_file_ids?.includes(file.file_id);
                    return (
                      <td key={file.file_id} className={duplicated ? 'is-duplicate' : sameDay ? 'is-same-day' : undefined}>
                        {row.values[file.file_id] || '-'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {isDone && analysis?.contentFiles?.some((file) => file.status === 'error') && (
        <p className="duplicate-analysis-warning">部分文件正文提取失败，可重新选择文件后再分析。</p>
      )}
    </div>
  );
}

function DuplicateOutlinePane({ analysis, bidFiles }: { analysis?: DuplicateOutlineAnalysisState; bidFiles: LocalFileSelection[] }) {
  const { showToast } = useToast();
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const labelMap = useMemo(() => buildFileLabelMap(bidFiles), [bidFiles]);
  const duplicateGroups = analysis?.duplicateGroups || [];
  const totalPages = Math.max(1, Math.ceil(duplicateGroups.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageItems = duplicateGroups.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [duplicateGroups.length]);

  function getOutlineGroupText(group: DuplicateOutlineAnalysisState['duplicateGroups'][number]) {
    const firstPath = group.file_ids.map((fileId) => group.paths[fileId]?.[0]).find(Boolean);
    return group.type === 'duplicate' && firstPath ? firstPath : group.title || firstPath || '未识别目录';
  }

  async function handleCopyOutline(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制重复目录', 'success');
    } catch {
      showToast('复制重复目录失败', 'error');
    }
  }

  if (!analysis) {
    return <div className="duplicate-analysis-empty"><strong>等待目录分析</strong><p>元数据提取完成后会自动开始目录分析。</p></div>;
  }

  return (
    <div className="duplicate-match-panel">
      <DuplicateFileCodeBar files={bidFiles} />
      {duplicateGroups.length ? (
        <section className="duplicate-match-card">
          <div className="duplicate-match-card-head">
            <strong>重复目录</strong>
            {analysis.tenderMatchedItemCount > 0 && <span>已排除招标目录 {analysis.tenderMatchedItemCount} 项</span>}
          </div>
          <div className="duplicate-sentence-list duplicate-outline-list">
            {pageItems.map((group) => {
              const text = getOutlineGroupText(group);
              return (
                <article key={group.id}>
                  <div className="duplicate-sentence-content">
                    <p>
                      {text}
                      <button
                        type="button"
                        className="duplicate-sentence-copy"
                        onClick={() => void handleCopyOutline(text)}
                        aria-label="复制重复目录"
                      >
                        复制
                      </button>
                    </p>
                  </div>
                  <div className="duplicate-file-badges">
                    {group.file_ids.map((fileId) => {
                      const count = group.paths[fileId]?.length || group.item_ids[fileId]?.length || 1;
                      return (
                        <span key={fileId} title={bidFiles.find((file) => file.id === fileId)?.file_name || fileId}>
                          {labelMap.get(fileId) || '?'}{count > 1 ? ` x${count}` : ''}
                        </span>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
          <PaginationControls page={currentPage} pageSize={pageSize} total={duplicateGroups.length} onPageChange={setPage} />
        </section>
      ) : analysis.status !== 'success' || analysis.coverage?.comparable === false ? null : (
        <div className="duplicate-analysis-empty">
          <strong>未发现重复目录</strong>
        </div>
      )}
    </div>
  );
}

function DuplicateContentPane({ analysis, bidFiles }: { analysis?: DuplicateContentAnalysisState; bidFiles: LocalFileSelection[] }) {
  const { showToast } = useToast();
  const [page, setPage] = useState(1);
  const pageSize = 50;
  const labelMap = useMemo(() => buildFileLabelMap(bidFiles), [bidFiles]);
  const duplicateSentences = analysis?.duplicateSentences || [];
  const totalPages = Math.max(1, Math.ceil(duplicateSentences.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageItems = duplicateSentences.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [duplicateSentences.length]);

  async function handleCopySentence(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制重复句子', 'success');
    } catch {
      showToast('复制重复句子失败', 'error');
    }
  }

  if (!analysis) {
    return <div className="duplicate-analysis-empty"><strong>等待正文比对</strong><p>正文内容提取完成后会自动开始句子级比对。</p></div>;
  }

  return (
    <div className="duplicate-match-panel">
      <DuplicateFileCodeBar files={bidFiles} />
      {duplicateSentences.length ? (
        <section className="duplicate-match-card">
          <div className="duplicate-match-card-head">
            <strong>重复句子</strong>
            {analysis.tenderMatchedSentenceCount > 0 && <span>已排除招标引用 {analysis.tenderMatchedSentenceCount} 句</span>}
          </div>
          <div className="duplicate-sentence-list">
            {pageItems.map((item) => (
              <article key={item.id}>
                <div className="duplicate-sentence-content">
                  <p>
                    <DuplicateSentenceText text={item.sentence || item.normalized} />
                    <button
                      type="button"
                      className="duplicate-sentence-copy"
                      onClick={() => void handleCopySentence(item.sentence || item.normalized)}
                      aria-label="复制重复句子"
                    >
                      复制
                    </button>
                  </p>
                </div>
                <div className="duplicate-file-badges">
                  {item.file_ids.map((fileId) => (
                    <span key={fileId} title={bidFiles.find((file) => file.id === fileId)?.file_name || fileId}>
                      {labelMap.get(fileId) || '?'}{item.occurrences[fileId] > 1 ? ` x${item.occurrences[fileId]}` : ''}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
          <PaginationControls page={currentPage} pageSize={pageSize} total={duplicateSentences.length} onPageChange={setPage} />
        </section>
      ) : analysis.status !== 'success' || analysis.coverage?.comparable === false ? null : (
        <div className="duplicate-analysis-empty">
          <strong>未发现重复句子</strong>
        </div>
      )}
    </div>
  );
}

function DuplicateImagePane({ analysis, bidFiles }: { analysis?: DuplicateImageAnalysisState; bidFiles: LocalFileSelection[] }) {
  const { showToast } = useToast();
  const [page, setPage] = useState(1);
  const pageSize = 24;
  const labelMap = useMemo(() => buildFileLabelMap(bidFiles), [bidFiles]);
  const [viewTender, setViewTender] = useState(false);
  const excluded = analysis?.tenderImages || [];
  const viewingExcluded = viewTender && excluded.length > 0;
  const duplicateImages = viewingExcluded ? excluded : analysis?.duplicateImages || [];
  const totalPages = Math.max(1, Math.ceil(duplicateImages.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageItems = duplicateImages.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => setPage(1), [duplicateImages.length, viewingExcluded]);
  useEffect(() => setViewTender(false), [analysis?.started_at]);

  async function handleCopyImageLocation(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制定位线索', 'success');
    } catch {
      showToast('复制定位线索失败', 'error');
    }
  }

  if (!analysis) {
    return <div className="duplicate-analysis-empty"><strong>等待图片比对</strong><p>正文内容提取完成后会自动比对完全相同的图片。</p></div>;
  }

  return (
    <div className="duplicate-match-panel">
      <DuplicateFileCodeBar files={bidFiles} />
      {analysis.coverage && <div className="duplicate-image-summary">
        <span>投标图片 {analysis.totalImageCount} 张 · 已读取 {analysis.totalImageCount - (analysis.unreadableImageCount || 0)} 张 · 失败 {analysis.unreadableImageCount || 0} 张</span>
        {excluded.length > 0 && <button type="button" aria-pressed={viewingExcluded} onClick={() => setViewTender(!viewingExcluded)}>
          {viewingExcluded ? '返回重复图片' : '查看已排除的招标共有图片（' + excluded.length + '）'}
        </button>}
      </div>}
      {duplicateImages.length ? (
        <section className="duplicate-match-card">
          <div className="duplicate-match-card-head">
            <strong>{viewingExcluded ? '招标共有图片' : '重复图片'}</strong>
            <span>{viewingExcluded ? '已排除，不计入重复' : '共 ' + duplicateImages.length + ' 组'}</span>
          </div>
          <div className="duplicate-image-grid">
            {pageItems.map((item, index) => {
              const locationEntries = item.file_ids.flatMap((fileId) => {
                const location = item.locations?.[fileId]?.[0];
                return location ? [{ fileId, location }] : [];
              });
              return (
                <article key={item.id}>
                  <div className="duplicate-image-preview">
                    <img src={item.preview_url} alt={`重复图片 ${(currentPage - 1) * pageSize + index + 1}`} loading="lazy" />
                  </div>
                  <strong>{viewingExcluded ? '招标共有图片' : '重复图片'} {(currentPage - 1) * pageSize + index + 1}</strong>
                  <div className="duplicate-file-badges">
                    {item.file_ids.map((fileId) => (
                      <span key={fileId} title={bidFiles.find((file) => file.id === fileId)?.file_name || fileId}>
                        {labelMap.get(fileId) || '?'}{item.occurrences[fileId] > 1 ? ` x${item.occurrences[fileId]}` : ''}
                      </span>
                    ))}
                  </div>
                  {locationEntries.length > 0 && (
                    <div className="duplicate-image-locations">
                      {locationEntries.map((entry) => (
                        <div key={entry.fileId} className="duplicate-image-location">
                          <span>{labelMap.get(entry.fileId) || '?'}：{entry.location.directory || '未识别目录'}</span>
                          <p title={entry.location.previous_sentence || undefined}>前文：{entry.location.previous_sentence ? formatImageLocationSentence(entry.location.previous_sentence) : '未提取到图片前文'}</p>
                          <button type="button" onClick={() => void handleCopyImageLocation(entry.location.previous_sentence)} disabled={!entry.location.previous_sentence}>复制定位线索</button>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          <PaginationControls page={currentPage} pageSize={pageSize} total={duplicateImages.length} onPageChange={setPage} />
        </section>
      ) : analysis.status !== 'success' || analysis.coverage?.comparable === false ? null : (
        <div className="duplicate-analysis-empty">
          <strong>{excluded.length ? '排除招标共有图片后，未发现其他重复图片' : '未发现重复图片'}</strong>
        </div>
      )}
    </div>
  );
}

function DuplicateAnalysisPane({ activeTab, onTabChange, metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis, bidFiles, startingAnalysis, onRerun }: { activeTab: DuplicateAnalysisTabId; onTabChange: (tab: DuplicateAnalysisTabId) => void; metadataAnalysis?: DuplicateMetadataAnalysisState; outlineAnalysis?: DuplicateOutlineAnalysisState; contentAnalysis?: DuplicateContentAnalysisState; imageAnalysis?: DuplicateImageAnalysisState; bidFiles: LocalFileSelection[]; startingAnalysis: boolean; onRerun: () => void }) {
  const activeItem = analysisTabs.find((item) => item.id === activeTab) || analysisTabs[0];
  const metadataStatus = metadataAnalysis?.status || 'pending';
  const analysisRunning = startingAnalysis || metadataStatus === 'running' || outlineAnalysis?.status === 'running' || contentAnalysis?.status === 'running' || imageAnalysis?.status === 'running';

  const analyses = { metadata: metadataAnalysis, outline: outlineAnalysis, content: contentAnalysis, image: imageAnalysis };
  const activeAnalysis = analyses[activeTab];
  const failures = activeAnalysis?.coverage?.failures ?? (activeTab === 'metadata'
    ? [...(metadataAnalysis?.files || []), ...(metadataAnalysis?.contentFiles || [])]
    : activeTab === 'outline' ? outlineAnalysis?.files || [] : activeTab === 'image' ? imageAnalysis?.files || [] : metadataAnalysis?.contentFiles || []
  ).filter(file => file.status === 'error');
  const feedback = <DuplicateAnalysisFeedback key={activeTab} label={activeItem.label} status={activeAnalysis?.status || 'pending'}
    outcome={activeAnalysis?.coverage?.label} progress={activeAnalysis?.progress} message={activeAnalysis?.message}
    failures={failures.map(file => {
      const index = bidFiles.findIndex(bid => bid.id === file.file_id);
      return { ...file, file_name: index < 0 ? '招标文件 · ' + file.file_name : fileIndexLabel(index) + ' · ' + (bidFiles[index].display_name || file.file_name) };
    })} />;

  if (getStoredUiAppearance() === 'modern') {
    const result = activeItem.id === 'metadata'
      ? <DuplicateMetadataPane analysis={metadataAnalysis} bidFiles={bidFiles} />
      : activeItem.id === 'outline'
        ? <DuplicateOutlinePane analysis={outlineAnalysis} bidFiles={bidFiles} />
        : activeItem.id === 'content'
          ? <DuplicateContentPane analysis={contentAnalysis} bidFiles={bidFiles} />
          : <DuplicateImagePane analysis={imageAnalysis} bidFiles={bidFiles} />;
    return <div className="modern-duplicate-results">
      <header className="modern-duplicate-result-header"><div><h2>查重结果</h2><p>{bidFiles.length === 1 ? '当前只有一份投标文件，添加第二份后才能跨文件比对。' : '从四个维度查看投标文件之间的重复线索。'}</p></div><button type="button" onClick={onRerun} disabled={!bidFiles.length || analysisRunning}>{analysisRunning ? '分析进行中…' : '重新查重'}</button></header>
      <div className="modern-duplicate-result-workspace">
        <nav className="modern-duplicate-dimensions" role="tablist" aria-orientation="vertical" aria-label="查重维度" onKeyDown={handleTabListKeyDown}><div><span>检查维度</span></div>{analysisTabs.map((item) => {
          const analysis = analyses[item.id];
          const status = analysis?.coverage?.comparable === false && analysis.status === 'success' ? 'limited' : analysis?.status || 'pending';
          return <button type="button" role="tab" key={item.id} id={`modern-duplicate-tab-${item.id}`} aria-selected={activeTab === item.id} aria-controls="modern-duplicate-panel" tabIndex={activeTab === item.id ? 0 : -1} className={`modern-duplicate-dimension${activeTab === item.id ? ' is-active' : ''}`} onClick={() => onTabChange(item.id)}><strong>{item.label}</strong><small className={`is-${status}`}>{analysis?.coverage?.label || statusLabel(analysis?.status || 'pending')}</small></button>;
        })}</nav>
        <section className="modern-duplicate-result-detail" role="tabpanel" id="modern-duplicate-panel" aria-labelledby={`modern-duplicate-tab-${activeItem.id}`}><div className="modern-duplicate-detail-head"><h3>{activeItem.label}查重</h3><p>{dimensions.find((dimension) => dimension.title === activeItem.label)?.text}</p></div><div className="modern-duplicate-detail-content">{feedback}{result}</div></section>
      </div>
    </div>;
  }

  return (
    <section className="duplicate-analysis-panel">
      <div className="duplicate-page-title duplicate-analysis-title">
        <div>
          <span className="section-kicker">STEP 02</span>
          <h2>查重结果</h2>
        </div>
        <button type="button" className="secondary-action" onClick={onRerun} disabled={!bidFiles.length || analysisRunning}>
          {analysisRunning ? '分析中...' : '重新查重'}
        </button>
      </div>

      <div className="duplicate-analysis-tabs" role="tablist" aria-label="标书查重维度" onKeyDown={handleTabListKeyDown}>
        {analysisTabs.map((item) => {
          const isActive = item.id === activeTab;
          const status = analyses[item.id]?.status || 'pending';
          const limited = analyses[item.id]?.coverage?.comparable === false && status === 'success';
          return (
            <button
              type="button"
              className={`duplicate-analysis-tab${isActive ? ' is-active' : ''} is-${limited ? 'limited' : status}`}
              role="tab"
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              aria-controls={`duplicate-analysis-panel-${item.id}`}
              id={`duplicate-analysis-tab-${item.id}`}
              key={item.id}
              onClick={() => onTabChange(item.id)}
            >
              <span className="duplicate-analysis-tab-main">
                <strong>{item.label}</strong>
                <em>{analyses[item.id]?.coverage?.label || statusLabel(status)}</em>
              </span>

            </button>
          );
        })}
      </div>

      <div
        className="duplicate-analysis-content"
        role="tabpanel"
        id={`duplicate-analysis-panel-${activeItem.id}`}
        aria-labelledby={`duplicate-analysis-tab-${activeItem.id}`}
      >
        {feedback}
        {activeItem.id === 'metadata' ? (
          <DuplicateMetadataPane analysis={metadataAnalysis} bidFiles={bidFiles} />
        ) : activeItem.id === 'outline' ? (
          <DuplicateOutlinePane analysis={outlineAnalysis} bidFiles={bidFiles} />
        ) : activeItem.id === 'content' ? (
          <DuplicateContentPane analysis={contentAnalysis} bidFiles={bidFiles} />
        ) : activeItem.id === 'image' ? (
          <DuplicateImagePane analysis={imageAnalysis} bidFiles={bidFiles} />
        ) : (
          <>
            <span className="section-kicker">{activeItem.label}</span>
            <h3>{activeItem.label}查重结果区域</h3>
            <p>这里先保留内容骨架，后续接入查重任务后展示分析日志、重复项列表和处理结果。</p>
          </>
        )}
      </div>
    </section>
  );
}

function DuplicateCheckPage() {
  const [tenderFile, setTenderFile] = useState<LocalFileSelection | null>(null);
  const [bidFiles, setBidFiles] = useState<LocalFileSelection[]>([]);
  const [step, setStep] = useState<DuplicateCheckStep>('upload');
  const [activeAnalysisTab, setActiveAnalysisTab] = useState<DuplicateAnalysisTabId>(defaultAnalysisTab);
  const [metadataAnalysis, setMetadataAnalysis] = useState<DuplicateMetadataAnalysisState | undefined>();
  const [outlineAnalysis, setOutlineAnalysis] = useState<DuplicateOutlineAnalysisState | undefined>();
  const [contentAnalysis, setContentAnalysis] = useState<DuplicateContentAnalysisState | undefined>();
  const [imageAnalysis, setImageAnalysis] = useState<DuplicateImageAnalysisState | undefined>();
  const [analysisTask, setAnalysisTask] = useState<DuplicateCheckTaskState | undefined>();
  const [startingAnalysis, setStartingAnalysis] = useState(false);
  const startingAnalysisRef = useRef(false);
  const [busy, setBusy] = useState<'tender' | 'bid' | 'files' | 'reset' | 'export' | null>(null);
  const operationRef = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [operationError, setOperationError] = useState('');
  const startedMetadataSignatureRef = useRef<string | null>(null);
  const selectedFilesRef = useRef('');
  const [sourceWarning, setSourceWarning] = useState('');
  const hydratedRef = useRef(false);
  const taskEventVersionRef = useRef(0);
  const documentParseNoticeIdsRef = useRef(new Set<string>());
  const { showToast } = useToast();
  const { showDocumentParseNotice } = useDocumentParseNotice();
  const { confirm } = useAppDialog();

  function applyDuplicateCheckState(state: DuplicateCheckWorkspaceState) {
    selectedFilesRef.current = selectionKey(state.tenderFile, state.bidFiles);
    setSourceWarning(state.sourceWarning || '');
    setTenderFile(state.tenderFile || null);
    setBidFiles(Array.isArray(state.bidFiles) ? state.bidFiles : []);
    setStep(state.step === 'analysis' ? 'analysis' : 'upload');
    setActiveAnalysisTab(analysisTabs.some((item) => item.id === state.activeAnalysisTab) ? state.activeAnalysisTab as DuplicateAnalysisTabId : defaultAnalysisTab);
    setMetadataAnalysis(state.metadataAnalysis);
    setOutlineAnalysis(state.outlineAnalysis);
    setContentAnalysis(state.contentAnalysis);
    setImageAnalysis(state.imageAnalysis);
    setAnalysisTask(state.analysisTask);
  }

  const totalSize = useMemo(() => bidFiles.reduce((sum, file) => sum + file.size, tenderFile?.size || 0), [bidFiles, tenderFile]);
  const isAnalysisRunning = startingAnalysis
    || analysisTask?.status === 'running'
    || metadataAnalysis?.status === 'running'
    || outlineAnalysis?.status === 'running'
    || contentAnalysis?.status === 'running'
    || imageAnalysis?.status === 'running';
  const canGoNext = bidFiles.length > 0 && busy === null && loaded && !loadError;
  const hasResults = [metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis].some(item => item && item.status !== 'pending');
  const fileActionsDisabled = busy !== null || isAnalysisRunning;
  const exportDisabled = fileActionsDisabled || !hasResults || Boolean(sourceWarning);
  const nextLabel = hasResults ? '查看结果' : bidFiles.length === 1 ? '查看单份分析' : '开始查重';
  const exportLabel = busy === 'export' ? '导出中…' : '导出 Excel';

  useEffect(() => {
    if (!loaded || !hasResults || isAnalysisRunning) return;
    let canceled = false;
    const checkSources = async () => {
      try {
        const state = await window.yibiao?.duplicateCheck.loadState();
        if (state && !canceled && !startingAnalysisRef.current && selectionKey(state.tenderFile, state.bidFiles) === selectedFilesRef.current) {
          setSourceWarning(state.sourceWarning || '');
        }
      } catch {
        if (!canceled) setSourceWarning('暂时无法核对源文件，请重新查重。');
      }
    };
    if (step === 'analysis') void checkSources();
    window.addEventListener('focus', checkSources);
    return () => { canceled = true; window.removeEventListener('focus', checkSources); };
  }, [loaded, hasResults, isAnalysisRunning, step]);

  useEffect(() => {
    let canceled = false;
    setLoaded(false); setLoadError('');

    const loadLatestState = async () => {
      try {
        while (!canceled) {
          const eventVersion = taskEventVersionRef.current;
          const state = await window.yibiao?.duplicateCheck.loadState();
          if (canceled) return;
          if (eventVersion !== taskEventVersionRef.current) continue;
          if (state) applyDuplicateCheckState(state);
          hydratedRef.current = true; setLoaded(true);
          return;
        }
      } catch (error) {
        if (canceled) return;
        const message = error instanceof Error ? error.message : '读取标书查重缓存失败';
        setLoadError(message); setLoaded(true);
        showToast(message, 'error');
      }
    };
    void loadLatestState();

    return () => {
      canceled = true;
    };
  }, [showToast, loadRevision]);

  useEffect(() => {
    if (!hydratedRef.current) return;

    void window.yibiao?.duplicateCheck.saveUiState({ step, activeAnalysisTab })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : '保存标书查重页面状态失败', 'error');
      });
  }, [activeAnalysisTab, showToast, step]);

  useEffect(() => {
    const unsubscribe = window.yibiao?.tasks?.onTaskEvent<unknown, unknown, DuplicateCheckWorkspaceState>((event) => {
      if (!event?.duplicateCheck) return;
      taskEventVersionRef.current += 1;
      const { tenderFile: tender, bidFiles: bids } = event.duplicateCheck;
      if (selectionKey(tender, bids) !== selectedFilesRef.current) return;
      // Main 启动时会根据磁盘修正属性，同一批文件的签名可能因此改变。
      setSourceWarning('');
      setTenderFile(tender);
      setBidFiles(bids);
      startingAnalysisRef.current = false; setStartingAnalysis(false);
      event.duplicateCheck.metadataAnalysis?.contentFiles?.forEach((file) => {
        const noticeId = `content:${file.file_id}`;
        if (file.status === 'error'
          && isLibreOfficeRequiredMessage(file.error)
          && !documentParseNoticeIdsRef.current.has(noticeId)) {
          documentParseNoticeIdsRef.current.add(noticeId);
          showDocumentParseNotice(file.error);
        }
      });
      setMetadataAnalysis(event.duplicateCheck.metadataAnalysis);
      setOutlineAnalysis(event.duplicateCheck.outlineAnalysis);
      setContentAnalysis(event.duplicateCheck.contentAnalysis);
      setImageAnalysis(event.duplicateCheck.imageAnalysis);
      setAnalysisTask(event.duplicateCheck.analysisTask);
    });
    window.yibiao?.tasks?.getActiveTasks().catch((error) => {
      console.warn('获取标书查重后台任务状态失败', error);
    });
    return () => unsubscribe?.();
  }, []);

  const currentAnalysisSignature = useMemo(() => {
    const files: LocalFileSelection[] = tenderFile ? [tenderFile, ...bidFiles] : bidFiles;
    return createDuplicateCheckSignature(files);
  }, [bidFiles, tenderFile]);

  const startDuplicateAnalysis = (force = false) => {
    if (startingAnalysisRef.current || isAnalysisRunning || operationRef.current || !loaded || loadError) return;
    if (!bidFiles.length) {
      showToast('请先上传至少一份投标文件', 'info');
      return;
    }
    if (force) {
      startedMetadataSignatureRef.current = null;
    }
    startedMetadataSignatureRef.current = currentAnalysisSignature;
    startingAnalysisRef.current = true; setStartingAnalysis(true); setOperationError('');
    void window.yibiao?.tasks?.startDuplicateAnalysis({ tenderFile, bidFiles, force })
      .then(() => {
        showToast(force ? '标书查重重新分析任务已在后台启动' : '标书查重分析任务已在后台启动', 'success');
      })
      .catch((error) => {
        startedMetadataSignatureRef.current = null;
        startingAnalysisRef.current = false; setStartingAnalysis(false);
        const message = error instanceof Error ? error.message : '启动查重分析失败';
        setOperationError(message);
        if (isLibreOfficeRequiredMessage(message)) {
          showDocumentParseNotice(message);
          return;
        }
        showToast(message, 'error');
      });
  };

  useEffect(() => {
    if (!loaded || loadError || isAnalysisRunning || step !== 'analysis' || !bidFiles.length || analysisTask?.status === 'error') return;
    if ([metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis].some(item => item?.signature === currentAnalysisSignature && item.status === 'error')) return;
    if (metadataAnalysis?.status === 'success'
      && metadataAnalysis.signature
      && outlineAnalysis?.status === 'success'
      && contentAnalysis?.status === 'success'
      && imageAnalysis?.status === 'success') return;
    if (startedMetadataSignatureRef.current === currentAnalysisSignature) return;
    startDuplicateAnalysis(false);
  }, [loaded, loadError, isAnalysisRunning, analysisTask?.status, bidFiles, contentAnalysis?.status, currentAnalysisSignature, imageAnalysis?.status, metadataAnalysis?.signature, metadataAnalysis?.status, outlineAnalysis?.status, showToast, step, tenderFile]);

  const selectFiles = async (multiple: boolean) => {
    const selector = window.yibiao?.file?.selectDuplicateCheckFiles;
    if (typeof selector !== 'function') {
      throw new Error('文件选择接口尚未加载，请重启应用后重试');
    }
    return selector({ multiple });
  };

  const persistSelectedFiles = async (nextTenderFile: LocalFileSelection | null, nextBidFiles: LocalFileSelection[], nextStep: DuplicateCheckStep = step) => {
    const saver = window.yibiao?.duplicateCheck?.saveFiles;
    if (typeof saver !== 'function') {
      throw new Error('标书查重缓存接口尚未加载，请重启应用后重试');
    }
    const state = await saver({ tenderFile: nextTenderFile, bidFiles: nextBidFiles, step: nextStep, activeAnalysisTab });
    applyDuplicateCheckState(state);
    setStartingAnalysis(false);
    startedMetadataSignatureRef.current = null;
    return state;
  };

  const uploadTenderFile = async () => {
    if (operationRef.current) return;
    if (isAnalysisRunning) {
      showToast('标书查重分析正在运行，请完成后再调整文件', 'info');
      return;
    }
    try {
      operationRef.current = true; setOperationError(''); setBusy('tender');
      const result = await selectFiles(false);
      if (!result?.success || !result.files?.length) {
        const message = result?.message || '未选择招标文件';
        if (message !== '已取消选择') setOperationError(message);
        if (isLibreOfficeRequiredMessage(message)) {
          showDocumentParseNotice(message);
          return;
        }
        showToast(message, message === '已取消选择' ? 'info' : 'error');
        return;
      }
      const [selected] = result.files;
      if (bidFiles.some(file => sameFile(file, selected))) {
        setOperationError('该文件已作为投标文件添加，请改选其他招标文件。');
        return;
      }
      await persistSelectedFiles(selected, bidFiles);
      showToast('招标文件已加入，暂不执行解析', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '选择招标文件失败';
      setOperationError(message);
      if (isLibreOfficeRequiredMessage(message)) {
        showDocumentParseNotice(message);
        return;
      }
      showToast(message, 'error');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  };

  const uploadBidFiles = async () => {
    if (operationRef.current) return;
    if (isAnalysisRunning) {
      showToast('标书查重分析正在运行，请完成后再调整文件', 'info');
      return;
    }
    try {
      operationRef.current = true; setOperationError(''); setBusy('bid');
      const result = await selectFiles(true);
      if (!result?.success || !result.files?.length) {
        const message = result?.message || '未选择投标文件';
        if (message !== '已取消选择') setOperationError(message);
        if (isLibreOfficeRequiredMessage(message)) {
          showDocumentParseNotice(message);
          return;
        }
        showToast(message, message === '已取消选择' ? 'info' : 'error');
        return;
      }

      const exists = new Set(bidFiles.map(file => file.id));
      let tenderSkipped = false;
      const nextFiles = result.files.filter(file => {
        if (tenderFile && sameFile(file, tenderFile)) { tenderSkipped = true; return false; }
        if (exists.has(file.id)) return false;
        exists.add(file.id);
        return true;
      });
      if (tenderSkipped) setOperationError('已跳过招标文件，同一文件不能用作投标文件。');
      else if (nextFiles.length < result.files.length) showToast('已跳过重复选择的投标文件', 'info');
      if (nextFiles.length > 0) {
        await persistSelectedFiles(tenderFile, [...bidFiles, ...nextFiles]);
        showToast('投标文件已加入，暂不执行解析', 'success');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '选择投标文件失败';
      setOperationError(message);
      if (isLibreOfficeRequiredMessage(message)) {
        showDocumentParseNotice(message);
        return;
      }
      showToast(message, 'error');
    } finally {
      operationRef.current = false; setBusy(null);
    }
  };

  const changeSelectedFiles = async (nextTenderFile: LocalFileSelection | null, nextBidFiles: LocalFileSelection[]) => {
    if (operationRef.current || isAnalysisRunning) return;
    operationRef.current = true; setBusy('files'); setOperationError('');
    try { await persistSelectedFiles(nextTenderFile, nextBidFiles); }
    catch (error) { const message = error instanceof Error ? error.message : '移除文件失败'; setOperationError(message); showToast(message, 'error'); }
    finally { operationRef.current = false; setBusy(null); }
  };

  const resetFiles = async () => {
    if (operationRef.current || isAnalysisRunning) return;
    operationRef.current = true;
    try {
      const fileCount = bidFiles.length + Number(Boolean(tenderFile));
      const results = [metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis].filter(item => item && item.status !== 'pending');
      const scope = results.length ? '及 ' + results.length + ' 项分析结果' : '';
      if (!await confirm({
        title: '重置查重工作区？', danger: true, confirmLabel: '重置工作区',
        description: '将移除已选的 ' + fileCount + ' 份文件' + scope + '。磁盘中的原文件会保留。',
      })) return;
      setBusy('reset'); setOperationError('');
      const result = await window.yibiao?.duplicateCheck.clear();
      if (result?.state) applyDuplicateCheckState(result.state);
      setStartingAnalysis(false); startedMetadataSignatureRef.current = null;
      showToast('已重置查重工作区', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '重置查重工作区失败';
      setOperationError(message); showToast(message, 'error');
    } finally { operationRef.current = false; setBusy(null); }
  };

  const switchStep = (nextStep: DuplicateCheckStep) => {
    setStep(nextStep);
  };

  const exportExcel = async () => {
    if (operationRef.current || exportDisabled) return;
    operationRef.current = true; setBusy('export'); setOperationError('');
    try {
      const result = await window.yibiao?.duplicateCheck.exportExcel();
      if (!result || result.canceled) return;
      if (!result.success) setOperationError(result.message || '导出失败');
      showToast(result.message || (result.success ? 'Excel 已导出' : '导出失败'), result.success ? 'success' : 'error');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出标书查重结果失败';
      setOperationError(message); showToast(message, 'error');
    } finally { operationRef.current = false; setBusy(null); }
  };

  const toolbarGroups: FloatingToolbarGroup[] = [
    { id: 'duplicate-check-reset', actions: [{
      id: 'reset', label: '重置', variant: 'danger', disabled: fileActionsDisabled || (!bidFiles.length && !tenderFile),
      tooltip: '清空当前查重工作区', onClick: resetFiles,
    }] },
    { id: 'duplicate-check-navigation', actions: step === 'analysis' ? [
      { id: 'previous-step', label: '返回选文件', icon: <ToolbarArrowLeftIcon />, onClick: () => switchStep('upload') },
      { id: 'export-excel', label: exportLabel, variant: 'primary', disabled: exportDisabled, tooltip: sourceWarning || '导出当前查重结果', onClick: exportExcel },
    ] : [
      { id: 'next-step', label: nextLabel, icon: <ToolbarArrowRightIcon />, variant: 'primary', disabled: !canGoNext,
        tooltip: canGoNext ? nextLabel : '请先上传投标文件', onClick: () => switchStep('analysis') },
    ] },
  ];

  if (!loaded || loadError) return <div className="duplicate-load-state" role={loadError ? 'alert' : 'status'}><strong>{loadError ? '查重工作区读取失败' : '正在读取查重工作区…'}</strong>{loadError && <><p>{loadError}</p><button type="button" className="secondary-action" onClick={() => setLoadRevision(value => value + 1)}>重新读取</button></>}</div>;
  const errorMessage = operationError || sourceWarning || (analysisTask?.status === 'error' ? analysisTask.error || '部分分析未完成，请查看各维度结果后重新查重。' : '');
  const operationNotice = busy === 'files' || busy === 'reset' ? <div className="duplicate-operation-status" role="status">{busy === 'files' ? '正在更新文件列表…' : '正在重置查重工作区…'}</div> : null;
  const errorNotice = errorMessage ? <div className="duplicate-operation-error" role="alert"><strong>{sourceWarning && !operationError ? '结果待更新' : '操作未完成'}</strong><span>{errorMessage}</span></div> : null;

  if (getStoredUiAppearance() === 'modern') {
    return <div className="modern-duplicate-page">
      {operationNotice}{errorNotice}
      <div className="modern-duplicate-stepbar" role="tablist" aria-label="标书查重步骤" onKeyDown={handleTabListKeyDown}>
        <button type="button" role="tab" id="modern-duplicate-step-upload" aria-selected={step === 'upload'} aria-controls="modern-duplicate-page-content" tabIndex={step === 'upload' ? 0 : -1} className={step === 'upload' ? 'is-active' : ''} onClick={() => switchStep('upload')}><span>01</span>选择标书</button>
        <button type="button" role="tab" id="modern-duplicate-step-analysis" aria-selected={step === 'analysis'} aria-controls="modern-duplicate-page-content" tabIndex={step === 'analysis' ? 0 : -1} className={step === 'analysis' ? 'is-active' : ''} onClick={() => canGoNext && switchStep('analysis')} disabled={!canGoNext}><span>02</span>查重结果</button>
        <strong role="status">{isAnalysisRunning ? '后台分析中' : step === 'analysis' ? analysisTask?.status === 'error' ? '分析未完成' : '分析工作区' : '准备分析文件'}</strong>
      </div>
      <div className="modern-duplicate-page-content" id="modern-duplicate-page-content" role="tabpanel" aria-labelledby={`modern-duplicate-step-${step}`}>
        {step === 'upload' ? <div className="modern-duplicate-upload">
          <header className="modern-duplicate-upload-header"><div><h2>选择标书</h2><p>上传需要比较的投标文件；招标文件可辅助排除共同引用内容。</p></div><div><strong>{bidFiles.length}</strong><span>份投标文件</span><small>合计 {formatFileSize(totalSize)}</small></div></header>
          <div className="modern-duplicate-upload-workspace">
            <div className="modern-duplicate-file-stage">
              <section className="modern-duplicate-file-section"><header><div><span>可选</span><h3>招标文件</h3><p>可选，仅保留一份。共同引用的目录、正文和相同原图将被排除。</p></div><button type="button" onClick={uploadTenderFile} disabled={fileActionsDisabled}>{busy === 'tender' ? '选择中…' : tenderFile ? '替换文件' : '添加文件'}</button></header><div>{tenderFile ? <ModernFileRow file={tenderFile} code="招" disabled={fileActionsDisabled} onRemove={() => { void changeSelectedFiles(null, bidFiles); }} /> : <p className="modern-duplicate-file-empty">尚未选择招标文件。可以直接添加投标文件。</p>}</div></section>
              <section className="modern-duplicate-file-section is-required"><header><div><span>必选</span><h3>投标文件</h3><p>单份可查看元数据，两份及以上可查重。</p></div><button type="button" onClick={uploadBidFiles} disabled={fileActionsDisabled}>{busy === 'bid' ? '选择中…' : '添加投标文件'}</button></header><div>{bidFiles.length ? bidFiles.map((file, index) => <ModernFileRow key={file.file_path} file={file} code={fileIndexLabel(index)} disabled={fileActionsDisabled} onRemove={() => { void changeSelectedFiles(tenderFile, bidFiles.filter((item) => item.file_path !== file.file_path)); }} />) : <p className="modern-duplicate-file-empty">还没有投标文件。添加后即可进入查重结果。</p>}</div></section>
            </div>
            <aside className="modern-duplicate-guide"><span>分析范围</span><h3>四个维度，一处查看</h3><div>{dimensions.map((item) => <section key={item.title}><strong>{item.title}</strong><p>{item.text}</p></section>)}</div><details><summary>使用说明</summary><ul>{guideItems.map((item) => <li key={item}>{item}</li>)}</ul></details></aside>
          </div>
        </div> : <DuplicateAnalysisPane activeTab={activeAnalysisTab} onTabChange={setActiveAnalysisTab} metadataAnalysis={metadataAnalysis} outlineAnalysis={outlineAnalysis} contentAnalysis={contentAnalysis} imageAnalysis={imageAnalysis} bidFiles={bidFiles} startingAnalysis={startingAnalysis || analysisTask?.status === 'running'} onRerun={() => startDuplicateAnalysis(true)} />}
      </div>
      <footer className="modern-duplicate-footer">
        <button type="button" className="is-danger" onClick={resetFiles} disabled={fileActionsDisabled || (!bidFiles.length && !tenderFile)}>重置</button>
        {step === 'analysis' ? <div>
          <button type="button" onClick={() => switchStep('upload')}>返回选文件</button>
          <button type="button" className="is-primary" onClick={() => void exportExcel()} disabled={exportDisabled} title={sourceWarning || undefined}>{exportLabel}</button>
        </div> : <button type="button" className="is-primary" onClick={() => switchStep('analysis')} disabled={!canGoNext}>{nextLabel} →</button>}
      </footer>
    </div>;
  }

  return (
    <div className="duplicate-check-page">
      {operationNotice}{errorNotice}
      <div className="duplicate-classic-body">{step === 'upload' ? (
        <>
          <section className="duplicate-upload-board">
            <div className="duplicate-page-title">
              <div>
                <span className="section-kicker">STEP 01</span>
                <h2>选择标书</h2>
              </div>
              <div className="duplicate-upload-summary">
                <span>{tenderFile ? '1 份招标文件' : '未上传招标文件'}</span>
                <strong>{bidFiles.length} 份投标文件</strong>
                <small>{formatFileSize(totalSize)}</small>
              </div>
            </div>

            <div className="duplicate-upload-stack">
              <article className="duplicate-upload-row">
                <div className="duplicate-upload-label">
                  <span>01</span>
                  <strong>招标文件</strong>
                  <small>可选，仅一份</small>
                </div>
                <div className="duplicate-upload-content">
                  {tenderFile ? (
                    <FilePill file={tenderFile} disabled={fileActionsDisabled} onRemove={() => {
                      void changeSelectedFiles(null, bidFiles);
                    }} />
                  ) : (
                    <div className="duplicate-empty-upload" />
                  )}
                </div>
                <button type="button" className="primary-action duplicate-upload-button" onClick={uploadTenderFile} disabled={fileActionsDisabled}>
                  {busy === 'tender' ? '选择中...' : tenderFile ? '替换' : '上传'}
                </button>
              </article>

              <article className="duplicate-upload-row bid-row">
                <div className="duplicate-upload-label">
                  <span>02</span>
                  <strong>投标文件</strong>
                  <small>单份查看属性，多份查重</small>
                </div>
                <div className="duplicate-upload-content">
                  {bidFiles.length ? (
                    <div className="duplicate-file-list">
                      {bidFiles.map((file, index) => (
                        <FilePill code={fileIndexLabel(index)} key={file.file_path} file={file} disabled={fileActionsDisabled} onRemove={() => {
                          void changeSelectedFiles(tenderFile, bidFiles.filter((item) => item.file_path !== file.file_path));
                        }} />
                      ))}
                    </div>
                  ) : (
                    <div className="duplicate-empty-upload" />
                  )}
                </div>
                <button type="button" className="primary-action duplicate-upload-button" onClick={uploadBidFiles} disabled={fileActionsDisabled}>
                  {busy === 'bid' ? '选择中...' : '上传'}
                </button>
              </article>
            </div>
          </section>

          <section className="duplicate-guide-panel">
            <div className="duplicate-guide-head">
              <div>
                <strong>多维度筛查重复项</strong>
              </div>
            </div>

            <div className="duplicate-dimension-grid">
              {dimensions.map((item) => (
                <article key={item.title}>
                  <strong>{item.title}</strong>
                  <p>{item.text}</p>
                </article>
              ))}
            </div>

            <ul className="duplicate-guide-list">
              {guideItems.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </section>
        </>
      ) : (
        <DuplicateAnalysisPane activeTab={activeAnalysisTab} onTabChange={setActiveAnalysisTab} metadataAnalysis={metadataAnalysis} outlineAnalysis={outlineAnalysis} contentAnalysis={contentAnalysis} imageAnalysis={imageAnalysis} bidFiles={bidFiles} startingAnalysis={startingAnalysis || analysisTask?.status === 'running'} onRerun={() => startDuplicateAnalysis(true)} />
      )}

      </div>
      <FloatingToolbar groups={toolbarGroups} label="标书查重工具条" />
    </div>
  );
}

export default DuplicateCheckPage;

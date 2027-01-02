import BidImageViewer from '../../../shared/ui/BidImageViewer';
import { BidMark } from '../../../shared/ui/BidVisuals';
import { useEffect, useMemo, useRef, useState } from 'react';
import '../duplicateCheck.css';
import './modernDuplicateCheck.css';
import './duplicateDesign.css';
import DuplicateFileGroup, { fileIndexLabel, formatFileSize, type FileRole } from '../components/DuplicateFileGroup';
import DuplicateAnalysisFeedback from '../components/DuplicateAnalysisFeedback';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { handleTabListKeyDown } from '../../../shared/utils/keyboardTabs';
import { FloatingToolbar, isLibreOfficeRequiredMessage, ToolbarArrowLeftIcon, ToolbarArrowRightIcon, useAppDialog, useDocumentParseNotice, useToast } from '../../../shared/ui';
import type { FloatingToolbarGroup } from '../../../shared/ui';
import type { DuplicateAnalysisStatus, DuplicateAnalysisTabId, DuplicateCheckStep, DuplicateCheckTaskState, DuplicateCheckWorkspaceState, DuplicateContentAnalysisState, DuplicateImageAnalysisState, DuplicateMetadataAnalysisState, DuplicateOutlineAnalysisState, LocalFileSelection } from '../../../shared/types';

const guideItems = [
  '元数据中的账号、作者和编辑时间可提供复核线索，需结合文件内容判断。',
  '可一次选择或分批添加招标书、技术要求和补遗等文件，排除投标文件共同引用的目录、正文和原图。',
  'Excel 招标文件在本地读取可见工作表，公式取已保存的结果。仅 XLSX 支持比对工作表内嵌原图。',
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

function tenderDocuments(state: DuplicateCheckWorkspaceState) {
  return state.tenderFile ? [state.tenderFile, ...(state.tenderAttachments || [])] : [];
}

function selectionKey(state: DuplicateCheckWorkspaceState) {
  return JSON.stringify([tenderDocuments(state).map(file => file.id), state.bidFiles.map(file => file.id)]);
}

function statusLabel(status: DuplicateAnalysisStatus) {
  if (status === 'running') return '分析中';
  if (status === 'success') return '已完成';
  if (status === 'error') return '未完成';
  if (status === 'stopped') return '已取消';
  return '待分析';
}

function progressText(progress?: { completed: number; total: number }) {
  if (!progress?.total) return '等待处理';
  return `${progress.completed}/${progress.total}`;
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

function createDuplicateCheckSignature(files: LocalFileSelection[], tenderCount: number) {
  const hasWorkbook = files.slice(0, tenderCount).some(file => /\.xlsx?$/i.test(file.file_path));
  const source = (hasWorkbook ? 'excel=cells-v1\n' : '') + (tenderCount > 1 ? 'tenders=' + tenderCount + '\n' : '') + files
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

function ExcludedReferences({ entries, files, title }: {
  entries?: DuplicateContentAnalysisState['exclusions']; files: LocalFileSelection[]; title: string;
}) {
  const [visible, setVisible] = useState(20);
  if (!entries?.length) return null;
  const labels = new Map(files.map((file, index) => [file.id, fileIndexLabel(index)]));
  return <details className="duplicate-match-card duplicate-public-fields" onToggle={e => { if (!e.currentTarget.open) setVisible(20); }}>
    <summary>{title} · 已排除 {entries.length} 项</summary>
    {entries.slice(0, visible).map(item => <p key={item.text}>
      {item.text}<small>{item.reason} · 投标文件 {item.file_ids.map(id => labels.get(id) || id).join('、')}</small>
      {item.sources?.length ? <small>来源　{item.sources.join('、')}</small> : null}
    </p>)}
    {visible < entries.length && <button type="button" className="secondary-action" onClick={() => setVisible(n => n + 20)}>查看更多</button>}
  </details>;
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
      <ExcludedReferences entries={analysis.exclusions} files={bidFiles} title="招标目录引用" />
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
      <ExcludedReferences entries={analysis.publicFields} files={bidFiles} title="招标公共字段" />
      <ExcludedReferences entries={analysis.exclusions} files={bidFiles} title="招标正文引用" />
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
  const [previewIndex, setPreviewIndex] = useState(-1);
  const pageSize = 24;
  const labelMap = useMemo(() => buildFileLabelMap(bidFiles), [bidFiles]);
  const [viewTender, setViewTender] = useState(false);
  const excluded = analysis?.tenderImages || [];
  const viewingExcluded = viewTender && excluded.length > 0;
  const duplicateImages = viewingExcluded ? excluded : analysis?.duplicateImages || [];
  const totalPages = Math.max(1, Math.ceil(duplicateImages.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const imageLabel = viewingExcluded ? '招标共有图片' : '重复图片';
  const preview = duplicateImages[previewIndex];
  const pageItems = duplicateImages.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  useEffect(() => {
    setPage(1);
    setPreviewIndex(-1);
  }, [analysis?.started_at, duplicateImages.length, viewingExcluded]);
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
                  <button type="button" className="duplicate-image-preview" title="放大查看"
                    onClick={() => setPreviewIndex((currentPage - 1) * pageSize + index)}>
                    <img src={item.preview_url} alt={`${imageLabel} ${(currentPage - 1) * pageSize + index + 1}`} loading="lazy" />
                  </button>
                  <strong>{imageLabel} {(currentPage - 1) * pageSize + index + 1}</strong>
                  <div className="duplicate-file-badges">
                    {item.file_ids.map((fileId) => (
                      <span key={fileId} title={bidFiles.find((file) => file.id === fileId)?.file_name || fileId}>
                        {labelMap.get(fileId) || '?'}{item.occurrences[fileId] > 1 ? ` x${item.occurrences[fileId]}` : ''}
                      </span>
                    ))}
                  </div>
                  {viewingExcluded && item.sources?.length ? <small>来源　{item.sources.join('、')}</small> : null}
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
          {preview && <BidImageViewer
            title={`${imageLabel} ${previewIndex + 1}`}
            src={preview.preview_url}
            gallery={{ index: previewIndex, total: duplicateImages.length, onChange: setPreviewIndex }}
            onClose={() => setPreviewIndex(-1)}
          />}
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

function DuplicateAnalysisPane({ activeTab, onTabChange, metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis, tenders, bidFiles, taskStatus, startingAnalysis, onCancel, onRerun }: { activeTab: DuplicateAnalysisTabId; onTabChange: (tab: DuplicateAnalysisTabId) => void; metadataAnalysis?: DuplicateMetadataAnalysisState; outlineAnalysis?: DuplicateOutlineAnalysisState; contentAnalysis?: DuplicateContentAnalysisState; imageAnalysis?: DuplicateImageAnalysisState; tenders: LocalFileSelection[]; bidFiles: LocalFileSelection[]; taskStatus?: DuplicateCheckTaskState['status']; startingAnalysis: boolean; onCancel: () => void; onRerun: () => void }) {
  const activeItem = analysisTabs.find((item) => item.id === activeTab) || analysisTabs[0];
  const metadataStatus = metadataAnalysis?.status || 'pending';
  const analysisRunning = startingAnalysis || metadataStatus === 'running' || outlineAnalysis?.status === 'running' || contentAnalysis?.status === 'running' || imageAnalysis?.status === 'running';

  const action = analysisRunning ? (
    <button type="button" className="secondary-action" onClick={onCancel} disabled={taskStatus !== 'running'}>
      {taskStatus === 'stopping' ? '取消中…' : taskStatus === 'running' ? '取消查重' : '启动中…'}
    </button>
  ) : (
    <button type="button" className="secondary-action" onClick={onRerun} disabled={!bidFiles.length}>重新查重</button>
  );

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
      if (index >= 0) return { ...file, file_name: fileIndexLabel(index) + ' · ' + (bidFiles[index].display_name || file.file_name) };
      const source = tenders.findIndex(tender => tender.id === file.file_id);
      return source < 0 ? file : { ...file, file_name: '招' + (source + 1) + ' · ' + (tenders[source].display_name || file.file_name) };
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
      <header className="modern-duplicate-result-header"><div><h2><BidMark kind="duplicate" />查重结果</h2><p>{bidFiles.length === 1 ? '当前只有一份投标文件，添加第二份后才能跨文件比对。' : '从四个维度查看投标文件之间的重复线索。'}</p></div>{action}</header>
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
        {action}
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
  const [tenders, setTenders] = useState<LocalFileSelection[]>([]);
  const tenderFile = tenders[0] || null;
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
  const [busy, setBusy] = useState<FileRole | 'files' | 'reset' | 'export' | null>(null);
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
    selectedFilesRef.current = selectionKey(state);
    setSourceWarning(state.sourceWarning || '');
    setTenders(tenderDocuments(state));
    setBidFiles(Array.isArray(state.bidFiles) ? state.bidFiles : []);
    setStep(state.step === 'analysis' ? 'analysis' : 'upload');
    setActiveAnalysisTab(analysisTabs.some((item) => item.id === state.activeAnalysisTab) ? state.activeAnalysisTab as DuplicateAnalysisTabId : defaultAnalysisTab);
    setMetadataAnalysis(state.metadataAnalysis);
    setOutlineAnalysis(state.outlineAnalysis);
    setContentAnalysis(state.contentAnalysis);
    setImageAnalysis(state.imageAnalysis);
    setAnalysisTask(state.analysisTask);
  }

  const totalSize = useMemo(() => [...tenders, ...bidFiles].reduce((sum, file) => sum + file.size, 0), [bidFiles, tenders]);
  const isAnalysisRunning = startingAnalysis
    || analysisTask?.status === 'running' || analysisTask?.status === 'stopping'
    || metadataAnalysis?.status === 'running'
    || outlineAnalysis?.status === 'running'
    || contentAnalysis?.status === 'running'
    || imageAnalysis?.status === 'running';
  const canGoNext = bidFiles.length > 0 && busy === null && loaded && !loadError;
  const hasResults = [metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis].some(item => item && item.status !== 'pending');
  const fileActionsDisabled = busy !== null || isAnalysisRunning;
  const exportDisabled = analysisTask?.status === 'stopped' || fileActionsDisabled || !hasResults || Boolean(sourceWarning);
  const nextLabel = hasResults ? '查看结果' : bidFiles.length === 1 ? '查看单份分析' : '开始查重';
  const exportLabel = busy === 'export' ? '导出中…' : '导出 Excel';

  useEffect(() => {
    if (!loaded || !hasResults || isAnalysisRunning) return;
    let canceled = false;
    const checkSources = async () => {
      try {
        const state = await window.yibiao?.duplicateCheck.loadState();
        if (state && !canceled && !startingAnalysisRef.current && selectionKey(state) === selectedFilesRef.current) {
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
      const { bidFiles: bids } = event.duplicateCheck;
      if (selectionKey(event.duplicateCheck) !== selectedFilesRef.current) return;
      // Main 启动时会根据磁盘修正属性，同一批文件的签名可能因此改变。
      setSourceWarning('');
      setTenders(tenderDocuments(event.duplicateCheck));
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
    return createDuplicateCheckSignature([...tenders, ...bidFiles], tenders.length);
  }, [bidFiles, tenders]);

  const cancelAnalysis = async () => {
    if (analysisTask?.status !== 'running') return;
    try {
      await window.yibiao?.tasks.stopDuplicateAnalysis(analysisTask.task_id);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '取消查重失败，请重试。', 'error');
    }
  };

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
    void window.yibiao?.tasks?.startDuplicateAnalysis({ tenderFile, tenderAttachments: tenders.slice(1), bidFiles, force })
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
    if (!loaded || loadError || isAnalysisRunning || step !== 'analysis' || !bidFiles.length || analysisTask?.status === 'error' || analysisTask?.status === 'stopped') return;
    if ([metadataAnalysis, outlineAnalysis, contentAnalysis, imageAnalysis].some(item => item?.signature === currentAnalysisSignature && item.status === 'error')) return;
    if (metadataAnalysis?.status === 'success'
      && metadataAnalysis.signature
      && outlineAnalysis?.status === 'success'
      && contentAnalysis?.status === 'success'
      && imageAnalysis?.status === 'success') return;
    if (startedMetadataSignatureRef.current === currentAnalysisSignature) return;
    startDuplicateAnalysis(false);
  }, [loaded, loadError, isAnalysisRunning, analysisTask?.status, bidFiles, contentAnalysis?.status, currentAnalysisSignature, imageAnalysis?.status, metadataAnalysis?.signature, metadataAnalysis?.status, outlineAnalysis?.status, showToast, step, tenderFile]);

  const persistSelectedFiles = async (nextTenders: LocalFileSelection[], nextBidFiles: LocalFileSelection[], nextStep: DuplicateCheckStep = step) => {
    const saver = window.yibiao?.duplicateCheck?.saveFiles;
    if (typeof saver !== 'function') {
      throw new Error('标书查重缓存接口尚未加载，请重启应用后重试');
    }
    const state = await saver({ tenderFile: nextTenders[0] || null, tenderAttachments: nextTenders.slice(1), bidFiles: nextBidFiles, step: nextStep, activeAnalysisTab });
    applyDuplicateCheckState(state);
    setStartingAnalysis(false);
    startedMetadataSignatureRef.current = null;
    return state;
  };

  const addFiles = async (role: FileRole, droppedFiles?: File[]) => {
    if (operationRef.current || fileActionsDisabled) return;
    operationRef.current = true;
    setOperationError('');
    setBusy(role);
    try {
      const select = window.yibiao?.file?.selectDuplicateCheckFiles;
      if (!select) throw new Error('文件选择接口尚未加载，请重启应用后重试');
      const result = await select({ multiple: true, role, droppedFiles });
      if (!result.success) {
        if (result.message === '已取消选择') return;
        throw new Error(result.message);
      }

      const isTender = role === 'tender';
      const existing = isTender ? tenders : bidFiles;
      const other = isTender ? bidFiles : tenders;
      const next = [...existing];
      const skipped = [...(result.skipped || [])];
      for (const file of result.files || []) {
        if (other.some(item => sameFile(item, file))) {
          skipped.push(file.file_name + (isTender ? '（已作为投标文件）' : '（已作为招标文件）'));
        } else if (next.some(item => sameFile(item, file))) {
          skipped.push(file.file_name + '（已添加）');
        } else {
          next.push(file);
        }
      }
      const added = next.length - existing.length;
      if (added) await persistSelectedFiles(isTender ? next : tenders, isTender ? bidFiles : next);
      if (skipped.length) {
        const names = skipped.slice(0, 3).join('、') + (skipped.length > 3 ? '等' : '');
        showToast('新增 ' + added + ' 份，跳过 ' + skipped.length + ' 份。' + names, 'info');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '添加文件失败';
      setOperationError(message);
      showToast(message, 'error');
    } finally {
      operationRef.current = false;
      setBusy(null);
    }
  };

  const changeSelectedFiles = async (nextTenders: LocalFileSelection[], nextBidFiles: LocalFileSelection[]) => {
    if (operationRef.current || isAnalysisRunning) return;
    operationRef.current = true; setBusy('files'); setOperationError('');
    try { await persistSelectedFiles(nextTenders, nextBidFiles); }
    catch (error) { const message = error instanceof Error ? error.message : '移除文件失败'; setOperationError(message); showToast(message, 'error'); }
    finally { operationRef.current = false; setBusy(null); }
  };

  const resetFiles = async () => {
    if (operationRef.current || isAnalysisRunning) return;
    operationRef.current = true;
    try {
      const fileCount = bidFiles.length + tenders.length;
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
  const errorNotice = !errorMessage && analysisTask?.status === 'stopped'
    ? <div className="duplicate-operation-status" role="status">查重已取消。已完成的结果可查看，重新查重后可导出。</div>
    : errorMessage ? <div className="duplicate-operation-error" role="alert"><strong>{sourceWarning && !operationError ? '结果待更新' : '操作未完成'}</strong><span>{errorMessage}</span></div> : null;

  const modern = getStoredUiAppearance() === 'modern';
  const fileGroups = (['tender', 'bid'] as const).map(role => {
    const files = role === 'tender' ? tenders : bidFiles;
    return <DuplicateFileGroup key={role} role={role} modern={modern} files={files}
      extraction={metadataAnalysis?.contentFiles} disabled={fileActionsDisabled} choosing={busy === role}
      onAdd={addFiles} onRemove={id => {
        const remaining = files.filter(file => file.id !== id);
        void changeSelectedFiles(role === 'tender' ? remaining : tenders, role === 'bid' ? remaining : bidFiles);
      }} />;
  });

  if (modern) {
    return <div className="modern-duplicate-page">
      {operationNotice}{errorNotice}
      <div className="modern-duplicate-stepbar" role="tablist" aria-label="标书查重步骤" onKeyDown={handleTabListKeyDown}>
        <button type="button" role="tab" id="modern-duplicate-step-upload" aria-selected={step === 'upload'} aria-controls="modern-duplicate-page-content" tabIndex={step === 'upload' ? 0 : -1} className={step === 'upload' ? 'is-active' : ''} onClick={() => switchStep('upload')}><span>01</span>选择标书</button>
        <button type="button" role="tab" id="modern-duplicate-step-analysis" aria-selected={step === 'analysis'} aria-controls="modern-duplicate-page-content" tabIndex={step === 'analysis' ? 0 : -1} className={step === 'analysis' ? 'is-active' : ''} onClick={() => canGoNext && switchStep('analysis')} disabled={!canGoNext}><span>02</span>查重结果</button>
        <strong role="status">{isAnalysisRunning ? '后台分析中' : analysisTask?.status === 'stopped' ? '已取消' : step === 'analysis' ? analysisTask?.status === 'error' ? '分析未完成' : '分析工作区' : '准备分析文件'}</strong>
      </div>
      <div className="modern-duplicate-page-content" id="modern-duplicate-page-content" role="tabpanel" aria-labelledby={`modern-duplicate-step-${step}`}>
        {step === 'upload' ? <div className="modern-duplicate-upload">
          <header className="modern-duplicate-upload-header">
            <div><h2><BidMark kind="duplicate" />选择标书</h2><p>可多选或分批拖入文件。招标文件用于排除共同引用。</p></div>
            <div><strong>{tenders.length}</strong><span>份招标文件</span><strong>{bidFiles.length}</strong><span>份投标文件</span><small>合计 {formatFileSize(totalSize)}</small></div>
          </header>
          <div className="modern-duplicate-upload-workspace">
            <div className="modern-duplicate-file-stage">{fileGroups}</div>
            <aside className="modern-duplicate-guide"><span>分析范围</span><h3>四个维度，一处查看</h3><div>{dimensions.map((item) => <section key={item.title}><strong>{item.title}</strong><p>{item.text}</p></section>)}</div><details><summary>使用说明</summary><ul>{guideItems.map((item) => <li key={item}>{item}</li>)}</ul></details></aside>
          </div>
        </div> : <DuplicateAnalysisPane activeTab={activeAnalysisTab} onTabChange={setActiveAnalysisTab} metadataAnalysis={metadataAnalysis} outlineAnalysis={outlineAnalysis} contentAnalysis={contentAnalysis} imageAnalysis={imageAnalysis} tenders={tenders} bidFiles={bidFiles} startingAnalysis={isAnalysisRunning} taskStatus={analysisTask?.status} onCancel={cancelAnalysis} onRerun={() => startDuplicateAnalysis(true)} />}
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
                <strong>{tenders.length} 份招标文件</strong>
                <strong>{bidFiles.length} 份投标文件</strong>
                <small>{formatFileSize(totalSize)}</small>
              </div>
            </div>

            <div className="duplicate-upload-stack">{fileGroups}</div>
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
        <DuplicateAnalysisPane activeTab={activeAnalysisTab} onTabChange={setActiveAnalysisTab} metadataAnalysis={metadataAnalysis} outlineAnalysis={outlineAnalysis} contentAnalysis={contentAnalysis} imageAnalysis={imageAnalysis} tenders={tenders} bidFiles={bidFiles} startingAnalysis={isAnalysisRunning} taskStatus={analysisTask?.status} onCancel={cancelAnalysis} onRerun={() => startDuplicateAnalysis(true)} />
      )}

      </div>
      <FloatingToolbar groups={toolbarGroups} label="标书查重工具条" />
    </div>
  );
}

export default DuplicateCheckPage;

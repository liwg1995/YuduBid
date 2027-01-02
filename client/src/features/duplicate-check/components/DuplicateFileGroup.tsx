import { BidFileTarget } from '../../../shared/ui/BidVisuals';
import { useEffect, useRef, useState } from 'react';
import type { DuplicateMetadataAnalysisState, LocalFileSelection } from '../../../shared/types';

export type FileRole = 'tender' | 'bid';

interface Props {
  role: FileRole;
  modern: boolean;
  files: LocalFileSelection[];
  extraction?: DuplicateMetadataAnalysisState['contentFiles'];
  disabled: boolean;
  choosing: boolean;
  onAdd: (role: FileRole, droppedFiles?: File[]) => void;
  onRemove: (id: string) => void;
}

export function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function fileIndexLabel(index: number) {
  let value = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

export default function DuplicateFileGroup({ role, modern, files, extraction, disabled, choosing, onAdd, onRemove }: Props) {
  const [dragging, setDragging] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const previousCount = useRef(files.length);
  const tender = role === 'tender';
  const title = tender ? '招标文件' : '投标文件';
  const hint = tender ? '可同时添加招标书、技术要求、澄清和补遗文件。' : '单份可查看元数据，两份及以上可查重。';
  const status = new Map(extraction?.map(item => [item.file_id, item]));

  useEffect(() => {
    if (files.length > previousCount.current && list.current) list.current.scrollTop = list.current.scrollHeight;
    previousCount.current = files.length;
  }, [files.length]);

  const button = <button type="button" className={modern ? undefined : 'primary-action duplicate-upload-button'}
    onClick={() => onAdd(role)} disabled={disabled}>{choosing ? '选择中…' : '添加' + title}</button>;
  const rows = files.map((file, index) => {
    const code = tender ? '招' + (index + 1) : fileIndexLabel(index);
    const name = file.display_name || file.file_name;
    const result = status.get(file.id);
    const meta = <>{formatFileSize(file.size)} · {formatDate(file.modified_at)}
      {result?.status === 'error' && <em className="duplicate-read-error" title={result.error}> · 读取失败</em>}
      {result?.status === 'success' && ' · 已读取'}
    </>;
    const remove = <button type="button" onClick={() => onRemove(file.id)} disabled={disabled}
      aria-label={`移除 ${code} ${name}`}>移除</button>;
    if (modern) return <div key={file.id} className="modern-duplicate-file-row">
      <span className="modern-duplicate-file-code">{code}</span>
      <div><strong title={file.file_path}>{name}</strong><small>{meta}</small></div>
      {remove}
    </div>;
    return <article key={file.id} className="duplicate-file-pill">
      <div className="duplicate-file-icon">{file.extension.replace('.', '').slice(0, 4).toUpperCase()}</div>
      <div className="duplicate-file-info">
        <strong title={file.file_path}>{code} · {name}</strong>
        <span>{meta}</span>
      </div>
      {remove}
    </article>;
  });
  const className = modern ? 'modern-duplicate-file-section' : 'duplicate-upload-row';
  return <section className={className + (dragging ? ' is-dragging-files' : '')} data-file-role={role} aria-label={title}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
      setDragging(!disabled);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
    }}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      if (!disabled && event.dataTransfer.files.length) onAdd(role, Array.from(event.dataTransfer.files));
    }}>
    {modern ? <header>
      <div><h3>{title}<span>{tender ? '可选' : '必选'}</span></h3><p>{hint}</p></div>
      {button}
    </header> : <div className="duplicate-upload-label">
      <span>{tender ? '01' : '02'}</span><strong>{title}</strong>
      <small>{tender ? '可选，支持多份' : '单份查看属性，多份查重'}</small>
    </div>}
    <div className="duplicate-upload-content">
      {files.length ? <div className="duplicate-file-list" ref={list}>{rows}</div> :
        <BidFileTarget label={`选择或拖入${title}`} disabled={disabled} onSelect={() => onAdd(role)}>
          支持多选 · Word、WPS、PDF{tender && '、Excel（.xls / .xlsx）'} 和 Markdown
        </BidFileTarget>}
    </div>
    {!modern && button}
  </section>;
}

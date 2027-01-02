import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import BidImageViewer from '../../../shared/ui/BidImageViewer';
import { useToast } from '../../../shared/ui';

export interface CredentialImageItemView {
  id: string;
  name: string;
  url: string;
  customName?: string;
  draft?: boolean;
}

interface CredentialImageFieldProps {
  title: string;
  hint?: string;
  images: CredentialImageItemView[];
  disabled?: boolean;
  editableNames?: boolean;
  onFiles: (files: File[]) => void;
  onRemove: (image: CredentialImageItemView) => void;
  onCustomNameChange?: (image: CredentialImageItemView, value: string) => void;
}

/** 资信图片多选、拖拽、预览和删除控件。 */
function CredentialImageField({
  title,
  hint,
  images,
  disabled = false,
  editableNames = false,
  onFiles,
  onRemove,
  onCustomNameChange,
}: CredentialImageFieldProps) {
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [expanded, setExpanded] = useState(images.length > 0);
  const gridId = useId();
  const [unreadable, setUnreadable] = useState<Set<string>>(() => new Set());
  useEffect(() => setExpanded(images.length > 0), [images.length]);
  const [previewId, setPreviewId] = useState<string>();
  const availableImages = images.filter(image => !unreadable.has(image.id));
  const previewIndex = availableImages.findIndex(image => image.id === previewId);
  const preview = availableImages[previewIndex];

  /** 接收文件选择器或拖拽得到的图片。 */
  const acceptFiles = (files: File[]) => {
    const imageFiles = files.filter((file) => /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name));
    if (imageFiles.length !== files.length) {
      showToast(`已跳过 ${files.length - imageFiles.length} 个不支持的文件，仅支持 PNG、JPG、WebP、BMP 和 GIF 图片`, 'info');
    }
    if (imageFiles.length) {
      setExpanded(true);
      onFiles(imageFiles);
    }
  };

  /** 接收拖入控件的多张图片。 */
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!disabled) acceptFiles(Array.from(event.dataTransfer.files));
  };

  return (
    <section
      className={'credential-image-field' + (dragOver ? ' is-drag-over' : '')}
      onDragEnter={(event) => {
        if (disabled || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragOver(true);
      }}
      onDragOver={(event) => {
        if (!disabled) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      <div className="credential-image-field-head">
        <button type="button" className="credential-image-toggle" aria-expanded={expanded}
          aria-controls={gridId} onClick={() => setExpanded(!expanded)}>
          <strong>{title}</strong>
        </button>
        <span>{images.length} 张</span>
        {!expanded && <button type="button" className="credential-image-pick" aria-label={'为' + title + '添加图片'}
          disabled={disabled} onClick={() => inputRef.current?.click()}>添加</button>}
      </div>
      {expanded && hint && <small className="credential-image-hint">{hint}</small>}
      <div id={gridId} className="credential-image-grid" hidden={!expanded}>
        {images.map((image) => (
          <article className="credential-image-item" key={image.id}>
            <button type="button" className="credential-image-preview" disabled={unreadable.has(image.id)}
              onClick={() => setPreviewId(image.id)} aria-label={'预览 ' + image.name}>
              {unreadable.has(image.id) ? <strong>图片无法预览</strong> : <>
                <img src={image.url} alt={image.customName || image.name} onError={() => {
                  setUnreadable(current => new Set(current).add(image.id));
                  setExpanded(true);
                }} />
                {image.draft ? <span>待保存</span> : null}
              </>}
            </button>
            <div className="credential-image-item-meta">
              {editableNames ? (
                <input
                  value={image.customName || ''}
                  placeholder="证书名称"
                  aria-label={`${image.name}的证书名称`}
                  onChange={(event) => onCustomNameChange?.(image, event.target.value)}
                  disabled={disabled}
                />
              ) : (
                <span title={image.name}>{image.name}</span>
              )}
              <button type="button" className="text-button" aria-label={`移除 ${image.name}`} onClick={() => onRemove(image)} disabled={disabled}>移除</button>
            </div>
          </article>
        ))}

        <button type="button" className="credential-image-add" aria-label={`为${title}添加图片`} onClick={() => inputRef.current?.click()} disabled={disabled}>
          <span aria-hidden="true">+</span>
          <strong>添加图片</strong>
          <small>支持多选或拖入</small>
        </button>
      </div>

      <input
        ref={inputRef}
        className="credential-image-input"
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.bmp,.gif"
        multiple
        onChange={(event) => {
          acceptFiles(Array.from(event.target.files || []));
          event.target.value = '';
        }}
      />

      {preview && <BidImageViewer
        src={preview.url}
        title={preview.customName || preview.name}
        gallery={{ index: previewIndex, total: availableImages.length, onChange: index => setPreviewId(availableImages[index].id) }}
        onClose={() => setPreviewId(undefined)}
      />}
    </section>
  );
}

export default CredentialImageField;

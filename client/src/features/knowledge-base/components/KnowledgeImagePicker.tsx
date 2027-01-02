import { ChevronDownIcon, ImageIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons';
import KnowledgeImageThumbnail from './KnowledgeImageThumbnail';
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KnowledgeImage, KnowledgeImageFolder } from '../../../shared/types/contracts/knowledgeBase';
import { useKnowledgeImages } from '../hooks/useKnowledgeImages';
import '../imageKnowledgeBase.css';
import '../pages/imageLibraryDesign.css';

interface KnowledgeImagePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description?: string;
  onSelect: (image: KnowledgeImage) => void;
}

export default function KnowledgeImagePicker({
  open,
  onOpenChange,
  onSelect,
  description,
}: KnowledgeImagePickerProps) {
  const returnFocus = useRef<HTMLElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const [folders, setFolders] = useState<KnowledgeImageFolder[]>([]);
  const [folderId, setFolderId] = useState('');
  const [foldersLoading, setFoldersLoading] = useState(true);
  const [foldersError, setFoldersError] = useState('');
  const [query, setQuery] = useState('');

  const loadFolders = useCallback(async () => {
    setFoldersLoading(true);
    setFoldersError('');
    try {
      const next = await window.yibiao!.knowledgeImage.listFolders();
      setFolders(next);
      setFolderId((current) => (next.some((item) => item.id === current) ? current : next[0]?.id || ''));
    } catch (error) {
      setFoldersError(error instanceof Error ? error.message : '读取图片文件夹失败');
    } finally {
      setFoldersLoading(false);
    }
  }, []);
  useEffect(() => {
    if (open) {
      setQuery('');
      void loadFolders();
    }
  }, [open, loadFolders]);
  const { images, thumbnails, gallery, loading, error, reload } = useKnowledgeImages(
    folderId,
    query,
    open && !foldersLoading && !foldersError,
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="detail-help-modal knowledge-picker-overlay" />
        <Dialog.Content
          className="detail-help-card knowledge-image-picker"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            searchInput.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current?.focus({ preventScroll: true });
          }}
        >
          <header className="detail-help-head">
            <div>
              <Dialog.Title>插入图片知识库素材</Dialog.Title>
              <Dialog.Description>
                {description || '选择图片后会在当前光标位置插入本地 Markdown 引用。'}
              </Dialog.Description>
            </div>
            <Dialog.Close type="button" className="detail-help-close" aria-label="关闭图片选择器">
              ×
            </Dialog.Close>
          </header>
          <div className="knowledge-image-picker-body">
            <div className="knowledge-image-picker-filters">
              <label>
                <span>图片文件夹</span>
                <div>
                  <select
                    aria-label="图片文件夹"
                    disabled={foldersLoading || !folders.length || Boolean(foldersError)}
                    value={folderId}
                    onChange={(event) => {
                      setFolderId(event.target.value);
                      setQuery('');
                    }}
                  >
                    {!folders.length && <option value="">{foldersLoading ? '正在读取…' : '暂无文件夹'}</option>}
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon aria-hidden="true" />
                </div>
              </label>
              <label>
                <span>搜索图片</span>
                <div>
                  <MagnifyingGlassIcon aria-hidden="true" />
                  <input
                    ref={searchInput}
                    aria-label="搜索图片"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="输入名称、说明或标签"
                  />
                </div>
              </label>
            </div>
            {foldersLoading || loading ? (
              <div className="image-library-empty" role="status">
                正在读取图片…
              </div>
            ) : foldersError || error ? (
              <div className="image-library-empty" role="alert">
                <strong>读取图片库失败</strong>
                <p>{foldersError || error}</p>
                <button
                  className="secondary-action"
                  type="button"
                  onClick={() => void (foldersError ? loadFolders() : reload())}
                >
                  重新读取
                </button>
              </div>
            ) : !images.length ? (
              <div className="image-library-empty" role="status">
                <ImageIcon aria-hidden="true" />
                <strong>
                  {!folders.length ? '暂无图片文件夹' : query ? '没有匹配的图片' : '当前文件夹还没有图片'}
                </strong>
                {query && folders.length ? (
                  <button
                    className="secondary-action"
                    type="button"
                    onClick={() => {
                      setQuery('');
                      searchInput.current?.focus();
                    }}
                  >
                    清除搜索
                  </button>
                ) : (
                  <p>请在知识库的“图片素材”中导入图片。</p>
                )}
              </div>
            ) : (
              <div className="knowledge-image-picker-grid" key={gallery.page}>
                {gallery.items.map((image) => (
                  <button type="button" key={image.id} onClick={() => onSelect(image)} title={image.name}>
                    <KnowledgeImageThumbnail
                      name={image.name}
                      src={thumbnails[image.id]}
                      loading={!(image.id in thumbnails)}
                    />
                    <strong>{image.name}</strong>
                    <small>{image.tags.join(' · ') || image.description || '无标签'}</small>
                  </button>
                ))}
              </div>
            )}
            {!loading && !error && gallery.pagination}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

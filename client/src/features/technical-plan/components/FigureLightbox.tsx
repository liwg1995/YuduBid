import * as Dialog from '@radix-ui/react-dialog';
import { Cross2Icon, MinusIcon, PlusIcon } from '@radix-ui/react-icons';
import { useLayoutEffect, useRef, useState } from 'react';
import useDialogReturnFocus from '../../../shared/ui/useDialogReturnFocus';

export interface FigurePreview {
  src: string;
  title: string;
}

export default function FigureLightbox({ src, title, onClose }: FigurePreview & { onClose: () => void }) {
  const { focusProps } = useDialogReturnFocus();
  const [ratio, setRatio] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2;
    box.scrollTop = (box.scrollHeight - box.clientHeight) / 2;
  }, [zoom, ratio]);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="image-preview-modal figure-lightbox-backdrop" />
        <Dialog.Content
          className="image-preview-card figure-lightbox"
          aria-describedby={undefined}
          {...focusProps}
        >
          <header data-mac={window.yibiao?.platform === 'darwin' || undefined}>
            <Dialog.Title title={title}>{title}</Dialog.Title>
            <span className="figure-lightbox-scale" aria-live="polite" title="相对于适应窗口的比例">
              {ratio ? Math.round(zoom * 100) + '%' : '—'}
            </span>
            <button
              type="button"
              aria-label="缩小"
              title="缩小"
              disabled={!ratio || zoom <= 0.5}
              onClick={() => setZoom((value) => Math.max(0.5, value - 0.5))}
            >
              <MinusIcon />
            </button>
            <button
              type="button"
              aria-pressed={!!ratio && zoom === 1}
              onClick={() => setZoom(1)}
              disabled={!ratio}
              title="恢复完整图片"
            >
              适应窗口
            </button>
            <button
              type="button"
              aria-label="放大"
              title="放大"
              disabled={!ratio || zoom >= 4}
              onClick={() => setZoom((value) => Math.min(4, value + 0.5))}
            >
              <PlusIcon />
            </button>
            <Dialog.Close aria-label="关闭大图" title="关闭大图（Esc）">
              <Cross2Icon />
            </Dialog.Close>
          </header>
          <div
            ref={stage}
            className="figure-lightbox-stage"
            data-zoomed={zoom > 1 || undefined}
            onClick={(event) => {
              if (event.target === event.currentTarget) onClose();
            }}
            onPointerDown={(event) => {
              if (zoom <= 1 || event.button !== 0 || event.target === event.currentTarget) return;
              const box = event.currentTarget;
              drag.current = { x: event.clientX + box.scrollLeft, y: event.clientY + box.scrollTop };
              (event.target as HTMLElement).setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              event.currentTarget.scrollTo(drag.current.x - event.clientX, drag.current.y - event.clientY);
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          >
            {failed ? (
              <p role="alert">图片加载失败，请检查本地图片是否存在。</p>
            ) : (
              <img
                src={src}
                alt={title}
                draggable={false}
                onLoad={({ currentTarget }) => setRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)}
                onError={() => setFailed(true)}
                style={{ width: `min(${100 * zoom}cqw, ${100 * zoom * ratio}cqh)` }}
              />
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

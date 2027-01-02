import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeftIcon, ChevronRightIcon, Cross2Icon, MinusIcon, PlusIcon } from '@radix-ui/react-icons';
import { useLayoutEffect, useRef, useState } from 'react';
import useDialogReturnFocus from './useDialogReturnFocus';
import './bidImageViewer.css';

export interface FigurePreview {
  src: string;
  title: string;
}

interface ViewerProps extends FigurePreview {
  onClose: () => void;
  gallery?: { index: number; total: number; onChange: (index: number) => void };
}

export default function BidImageViewer({ src, title, gallery, onClose }: ViewerProps) {
  const { focusProps } = useDialogReturnFocus();
  const [ratio, setRatio] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const multiple = gallery && gallery.total > 1;
  const adjustZoom = (delta: number) => setZoom(value => Math.max(.5, Math.min(4, value + delta)));
  const move = (delta: number) => {
    if (!gallery) return;
    const next = gallery.index + delta;
    if (next >= 0 && next < gallery.total) gallery.onChange(next);
  };

  useLayoutEffect(() => {
    setRatio(0);
    setFailed(false);
    setZoom(1);
    drag.current = null;
  }, [src]);

  useLayoutEffect(() => {
    // 翻到首尾或缩放到边界时，浏览器会把禁用按钮的焦点移回 body。
    const box = stage.current;
    const active = document.activeElement;
    if (box && (active === document.body || (box.parentElement?.contains(active) && active?.matches(':disabled')))) {
      box.focus({ preventScroll: true });
    }
  }, [gallery?.index, zoom, ratio]);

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
          onKeyDown={event => {
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            if (multiple && event.key === 'ArrowLeft') move(-1);
            else if (multiple && event.key === 'ArrowRight') move(1);
            else if (ratio && (event.key === '+' || event.key === '=')) adjustZoom(.5);
            else if (ratio && event.key === '-') adjustZoom(-.5);
            else if (ratio && event.key === '0') setZoom(1);
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <header data-mac={window.yibiao?.platform === 'darwin' || undefined}>
            <Dialog.Title title={title}>{title}</Dialog.Title>
            {gallery && multiple && <div className="bid-image-pager">
              <button type="button" aria-label="上一张" title="上一张（←）" disabled={gallery.index === 0} onClick={() => move(-1)}><ChevronLeftIcon /></button>
              <span aria-live="polite">{gallery.index + 1} / {gallery.total}</span>
              <button type="button" aria-label="下一张" title="下一张（→）" disabled={gallery.index === gallery.total - 1} onClick={() => move(1)}><ChevronRightIcon /></button>
            </div>}
            <span className="figure-lightbox-scale" aria-live="polite" title="相对于适应窗口的比例">
              {ratio ? Math.round(zoom * 100) + '%' : '—'}
            </span>
            <button
              type="button"
              aria-label="缩小"
              title="缩小（-）"
              disabled={!ratio || zoom <= 0.5}
              onClick={() => adjustZoom(-.5)}
            >
              <MinusIcon />
            </button>
            <button
              type="button"
              aria-pressed={!!ratio && zoom === 1}
              onClick={() => setZoom(1)}
              disabled={!ratio}
              title="恢复完整图片（0）"
            >
              适应窗口
            </button>
            <button
              type="button"
              aria-label="放大"
              title="放大（+）"
              disabled={!ratio || zoom >= 4}
              onClick={() => adjustZoom(.5)}
            >
              <PlusIcon />
            </button>
            <Dialog.Close aria-label="关闭大图" title="关闭大图（Esc）">
              <Cross2Icon />
            </Dialog.Close>
          </header>
          <div
            ref={stage}
            tabIndex={-1}
            role="group"
            aria-label="图片预览"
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
                key={src}
                src={src}
                title={zoom > 1 ? '拖动查看细节，双击适应窗口' : '双击放大'}
                onDoubleClick={() => setZoom(value => value > 1 ? 1 : 2)}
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

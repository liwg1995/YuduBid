import { useCallback, useEffect, useRef, useState } from 'react';
import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import type { KnowledgeImage } from '../../../shared/types/contracts/knowledgeBase';

/** 切换分类或搜索后，只接收当前查询的结果；单张缩略图失败不隐藏其余素材。 */
export function useKnowledgeImages(folderId: string, query: string, enabled = true) {
  const scope = JSON.stringify([folderId, query]);
  const request = useRef(0);
  const [loaded, setLoaded] = useState<{ items: KnowledgeImage[]; data: Record<string, string> }>();
  const [state, setState] = useState({ scope: '', images: [] as KnowledgeImage[], loading: false, error: '' });
  const reload = useCallback(async () => {
    const id = ++request.current;
    if (!enabled || !folderId) {
      setState({ scope, images: [], loading: false, error: '' });
      return;
    }
    setState(prev => ({ scope, images: prev.scope === scope ? prev.images : [], loading: true, error: '' }));
    try {
      const images = await window.yibiao!.knowledgeImage.list(folderId, query);
      if (id !== request.current) return;
      setState({ scope, images, loading: false, error: '' });
    } catch (error) {
      if (id === request.current) setState({ scope, images: [], loading: false, error: error instanceof Error ? error.message : '读取图片失败' });
    }
  }, [enabled, folderId, query, scope]);
  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), query ? 180 : 0);
    return () => { window.clearTimeout(timer); request.current += 1; };
  }, [reload, query]);
  const current = enabled && state.scope === scope ? state : {
    images: [], loading: enabled && Boolean(folderId), error: '',
  };
  const gallery = useCollectionPage(current.images, { label: '图片素材', resetKey: scope, pageSize: 12 });
  const { items } = gallery;
  useEffect(() => {
    if (!items.length) return;
    let active = true;
    void Promise.all(items.map(async (image) => {
      try { return [image.id, await window.yibiao!.knowledgeImage.getThumbnailDataUrl(image.id)] as const; }
      catch { return [image.id, ''] as const; }
    })).then(entries => {
      if (active) setLoaded({ items, data: Object.fromEntries(entries) });
    });
    return () => { active = false; };
  }, [items]);
  const thumbnails = loaded?.items === items ? loaded.data : {};
  return { images: current.images, loading: current.loading, error: current.error, thumbnails, gallery, reload };
}

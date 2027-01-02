import { VisioKindPicker } from './VisioSettingsFields';
import type { VisioSettings } from '../../../shared/utils/visioCatalog.mjs';
import VisioStudio from './VisioStudio';
import KnowledgeImagePicker from '../../knowledge-base/components/KnowledgeImagePicker';
import VersionComparison from './VersionComparison';
import { Pencil2Icon, ImageIcon } from '@radix-ui/react-icons';
import type { ContentGenerationOptions, PlanExpansionPreviewBlock } from '../../../shared/types/contracts/technicalPlan';
import BidImageViewer, { type FigurePreview } from '../../../shared/ui/BidImageViewer';
import FigureOptions from './FigureOptions';
import FigureDrawProgress from './FigureDrawProgress';
import FigureSourcePicker from './FigureSourcePicker';
import { isSoftwareKind, softwareTemplate } from '../../../shared/utils/softwareFigures.mjs';
import FigureStudio, { isDirected } from './FigureStudio';
import { figureBlocks, replaceFigure, flowTable, vectorDefaults } from '../../../shared/utils/figureDocument.mjs';
import { allowReplacement, isLocalFigure } from './figureSync';
import type { FigureDraft, FigureRequest, FigureResponse } from '../../../shared/types/figure';
import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { AppDialog, useToast, useAppDialog } from '../../../shared/ui';
import type { TechnicalPlanProjectPayload } from '../types';
import './figureTools.css';
import './figureStudio.css';

type OriginalPicture = FigurePreview & { imageKey?: string };
function embeddedPictures(blocks: PlanExpansionPreviewBlock[]): OriginalPicture[] {
  return blocks.flatMap((block) =>
    block.type === 'table'
      ? block.rows.flatMap((row) => row.cells.flatMap((cell) => embeddedPictures(cell.blocks)))
      : block.parts.flatMap((part) =>
          part.type === 'image' ? [{ src: part.src, title: part.alt || '原稿图片', imageKey: part.imageKey }] : [],
        ),
  );
}

interface Props extends TechnicalPlanProjectPayload {
  /** 其它报告复用绘图工作区时，由调用方绑定自己的项目、存储和正文校验。 */
  figureAction?: (payload: FigureRequest) => Promise<FigureResponse>;
  initialIndex?: number;
  chapterTitle?: string;
  sourceBlocks?: PlanExpansionPreviewBlock[];
  defaults?: Pick<ContentGenerationOptions, 'visio' | 'figureTheme' | 'figureStyle' | 'vectorAppearance' | 'useSvgImages' | 'useVisioImages'>;
  nodeId: string;
  content: string;
  disabled: boolean;
  save: (next: string) => Promise<void> | void;
}

export default function FigureTools({
  projectId,
  workflowKind,
  nodeId,
  content,
  disabled,
  save,
  initialIndex,
  sourceBlocks,
  chapterTitle,
  defaults,
  figureAction,
}: Props) {
  const { showToast, dismissToast } = useToast();
  const requestFigure = useCallback((payload: TechnicalPlanProjectPayload & FigureRequest) =>
    figureAction ? figureAction(payload) : window.yibiao!.technicalPlan.figureAction(payload), [figureAction]);
  const hasVersions = !figureAction && workflowKind !== 'existing-plan-expansion';
  const errorToast = useRef<number | undefined>(undefined);
  const dismissError = useCallback(() => {
    if (errorToast.current !== undefined) dismissToast(errorToast.current);
    errorToast.current = undefined;
  }, [dismissToast]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) return dismissError;
  }, [open, dismissError]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState('auto');
  const vector = vectorDefaults(defaults);
  const [direction, setDirection] = useState('');
  const [lightbox, setLightbox] = useState<FigurePreview | null>(null);
  const originals = useMemo(() => embeddedPictures(sourceBlocks || []), [sourceBlocks]);
  const [versions, setVersions] = useState<Array<{ content: string; version_id: number; saved_at: string }>>(
    [],
  );
  const [version, setVersion] = useState('');
  const [draft, setDraft] = useState('');
  const [origin, setOrigin] = useState('');
  const [changed, setChanged] = useState(false);
  const [caption, setCaption] = useState('');
  const { confirm } = useAppDialog();
  const [studio, setStudio] = useState<FigureDraft>();
  const [historyDrafts, setHistoryDrafts] = useState<FigureResponse['history']>([]);
  const [fresh, setFresh] = useState<Record<string, FigureDraft>>({});
  const [sources, setSources] = useState<number[]>([]);
  const [notices, setNotices] = useState<string[]>([]);
  const paragraphs = useMemo(
    () =>
      origin
        .split(/\n\s*\n/)
        .map((t) => t.trim())
        .filter((t) => t && !/^(?:<!--|!\[|\*图|\|\s*连线)/.test(t)),
    [origin],
  );
  const figures = useMemo(() => figureBlocks(draft), [draft]);
  // 正文配图使用非负序号；负序号只指向原稿内的图片，不与新增位置共用。
  const selected = figures[index];
  const embedded = originals[-1 - index];
  const picture: FigurePreview | undefined = selected ? { src: selected.url, title: selected.title } : embedded;
  const [linked, setLinked] = useState<{ key: string; draft?: FigureDraft; reason?: string }>();
  const key = embedded?.imageKey;
  useEffect(() => {
    if (!open || !key) return;
    let cancelled = false;
    setLinked(undefined);
    requestFigure({
        projectId,
        workflowKind,
        nodeId,
        expected: origin,
        action: 'draft',
        originalKey: key,
      })
      .then(({ draft, unavailable }) => {
        if (!cancelled) setLinked({ key, draft, reason: unavailable });
      })
      .catch((error) => {
        if (!cancelled) setLinked({ key, reason: error instanceof Error ? error.message : '无法读取原图稿' });
      });
    return () => {
      cancelled = true;
    };
  }, [open, key, projectId, workflowKind, nodeId, origin, requestFigure]);
  const source = key && linked?.key === key ? linked : undefined;
  const history = versions.find((row) => String(row.version_id) === version);
  const slot = key || selected?.originalKey;
  const scope = { projectId, workflowKind, nodeId, expected: origin };
  const isVisio = selected?.url.startsWith('yibiao-asset://generated-images/visio-');
  const [targetFormat,setTargetFormat] = useState<'svg'|'visio'>();
  const [visioKind,setVisioKind] = useState<VisioSettings['type']>('auto');
  const drawVisio = targetFormat ? targetFormat==='visio' : selected ? isVisio : defaults?.useVisioImages && !defaults.useSvgImages;
  const [visioSources,setVisioSources] = useState<Record<string, FigureResponse['figure']>>({});
  useEffect(()=>{
    setTargetFormat(undefined);
    setVisioKind('auto');
    setKind('auto');
  },[selected?.url,index,open]);
  const local = !!selected && isLocalFigure(selected.url);
  const [parents, setParents] = useState<Record<string, string>>({});
  const savedUrl = local
    ? origin.includes('(' + selected.url + ')')
      ? selected.url
      : parents[selected.url]
    : undefined;
  const originalKey = savedUrl ? undefined : key || selected?.originalKey;
  const preview = useCallback(
    (data: FigureDraft) =>
      requestFigure({
        projectId,
        workflowKind,
        nodeId,
        expected: origin,
        action: 'preview',
        draft: data,
        originalKey,
        url: savedUrl,
      }),
    [projectId, workflowKind, nodeId, origin, savedUrl, originalKey, requestFigure],
  );
  const busyAction = async (fn: () => Promise<void>) => {
    dismissError();
    setBusy(true);
    try {
      await fn();
    } catch (error) {
      errorToast.current = showToast(error instanceof Error ? error.message : '配图操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    void busyAction(async () => {
      setOrigin(content);
      setParents({});
      setVisioSources({});
      setFresh({});
      setSources([]);
      setStudio(undefined);
      setNotices([]);
      setKind('auto');
      setDraft(content);
      setVersion('');
      setDirection('');
      setChanged(false);
      const available = figureBlocks(content);
      const firstSvg = available.findIndex(({ url }) => isLocalFigure(url));
      setLinked(undefined);
      setIndex(initialIndex ?? (firstSvg >= 0 ? firstSvg : available.length || !originals.length ? 0 : -1));
      setCaption('');
      setLightbox(null);
      if (hasVersions)
        setVersions(
          (await requestFigure({ ...scope, action: 'history' })).versions || [],
        );
      if (import.meta.env.DEV)
        console.debug('[配图管理]', { embedded: originals.length, figures: available.length, firstSvg });
      setOpen(true);
    });
  const getDraft = async () => {
    const stored = savedUrl
      ? await requestFigure({ ...scope, action: 'draft', url: savedUrl })
      : undefined;
    setHistoryDrafts(stored?.history || []);
    const res = fresh[selected.url] || stored?.draft;
    if (!res) throw Error('暂时无法读取此图稿');
    return res;
  };
  const editFigure = () =>
    void busyAction(async () => {
      if (local) setStudio(await getDraft());
      else if (source?.draft) {
        setHistoryDrafts([]);
        setStudio(source.draft);
      }
    });
  const createFigure = (newKind: string) => {
    setHistoryDrafts([]);
    setStudio({
      title:
        (chapterTitle || '')
          .replace(/[<>*&|\[\]`\r\n]/g, '')
          .trim()
          .slice(0, 32) || '新建配图',
      kind: newKind,
      theme: vector.figureTheme,
      style: vector.figureStyle,
      ...(isSoftwareKind(newKind)
        ? softwareTemplate(newKind)
        : {
            items: ['一', '二', '三'].map((n) => ({
              label: (newKind === 'roadmap' ? '阶段' : '节点') + n,
              detail: '填写说明',
            })),
          }),
    });
  };
  const accept = async (res: FigureResponse, keepTable = false, replaceOriginal?: string) => {
    const figure = res.figure;
    if (!figure) throw Error('未返回图片');
    const current = selected && fresh[selected.url];
    const table = current?.paired ? flowTable(current.items) : res.originalTable;
    if (!keepTable && !(await allowReplacement(confirm, selected, figure, table))) return;
    setDraft(
      replaceFigure(
        draft,
        selected,
        keepTable ? { ...figure, paired: false } : figure,
        keepTable,
        replaceOriginal || selected?.originalKey,
      ),
    );
    if (!selected) setIndex(figures.length);
    if (savedUrl) setParents((prev) => ({ ...prev, [figure.url]: savedUrl }));
    if (figure.visioDraft) setVisioSources(prev=>({...prev,[figure.url]:figure}));
    if (figure.draft) setFresh((prev) => ({ ...prev, [figure.url]: figure.draft! }));
    setNotices(figure.notices || []);
    setChanged(true);
    setCaption('');
    setStudio(undefined);
    setLightbox(null);
  };
  const render = async (data: FigureDraft, keepTable = false) =>
    accept(
      await requestFigure({
        ...scope,
        action: 'render',
        draft: data,
        url: savedUrl,
        originalKey,
      }),
      keepTable,
      key,
    );
  const rename = () =>
    void busyAction(async () => {
      const title = caption.replace(/[\[\]*\r\n]/g, '').trim();
      if (!title) throw Error('请输入有效的图片标题');
      if (local) return render({ ...(await getDraft()), title }, true);
      const marker = selected.block.match(/^<!--.*?-->\s*/)?.[0] || '';
      const block = marker + '![' + title + '](' + selected.url + ')\n\n*图：' + title + '*';
      setDraft(draft.slice(0, selected.start) + block + draft.slice(selected.end));
      setChanged(true);
      setCaption('');
    });
  const remove = () =>
    void busyAction(async () => {
      const keep =
        !!selected.table &&
        !(await confirm({
          title: '一并移除逐线表？',
          description: '该图后有一份逐线说明表。保存章节修改后生效。',
          confirmLabel: '移除图片和表格',
          cancelLabel: '仅移除图片',
        }));
      setDraft(replaceFigure(draft, selected, undefined, keep));
      setChanged(true);
      const originalIndex = originals.findIndex(
        (img) => img.imageKey && img.imageKey === selected.originalKey,
      );
      setIndex(originalIndex >= 0 ? -1 - originalIndex : figures.length === 1 && originals.length ? -1 : 0);
      setNotices([]);
      setCaption('');
    });
  const draw = () =>
    void busyAction(async () => {
      setDrawing(true);
      let result: FigureResponse;
      try {
        result = await requestFigure({
          ...scope,
          action: 'draw',
          direction,
          originalKey: slot,
          source: slot ? [] : sources.map((i) => paragraphs[i]),
          ...(drawVisio ? {
            format:'vsdx',
            visioStyle:{...vector.visio,type:visioKind},
          } : {
            kind, url:savedUrl,
            paired:selected?.table && (kind === 'auto' || isDirected(kind)) ? true : undefined,
          }),
        });
      } finally {
        setDrawing(false);
      }
      await accept(result, false, slot);
    });
  const close = async () => {
    if (busy) return;
    if (figureAction && (studio || changed) && !await confirm({
      title: '放弃本次配图修改？', description: '已应用的图稿需要保存修改后才会写入章节。关闭会丢失本次修改。',
      confirmLabel: '放弃修改', cancelLabel: '继续编辑', danger: true,
    })) return;
    setOpen(false);
    setLightbox(null);
  };
  return (
    <>
      <button type="button" className="secondary-action" disabled={disabled || busy} onClick={start}>
        {figureAction && <ImageIcon aria-hidden />}
        {initialIndex !== undefined
          ? '检查与重绘'
          : figureAction ? 'SVG / Visio' : hasVersions ? '配图与版本' : '配图管理'}
      </button>
      <AppDialog
        open={open}
        onOpenChange={next => { if (!next) void close(); }}
        preventClose={busy}
        cardClassName={figureAction ? "bid-figure-dialog fr-figure-dialog" : "bid-figure-dialog"}
        title={
          studio
            ? picture
              ? '编辑图形'
              : '新建 SVG'
            : !hasVersions
              ? '章节配图管理'
              : '章节配图与版本'
        }
        description={
          studio
            ? picture
              ? studio.legacy
                ? '编辑原图中的文字和样式，保留原有布局与连线。'
                : '修改节点、连线与样式，预览后应用到本节。'
              : '手动新建 SVG。请将示例节点替换为本节内容，应用后再保存修改。'
            : figureAction
              ? '手动编辑在本地完成。生成或重绘会调用文本模型，应用后请保存到本节。'
              : '编辑图形在本地完成。生成或重绘配图会使用文本模型。'
        }
        actions={
          !studio && (
            <>
              <button className="secondary-action" disabled={busy} onClick={() => void close()}>
                取消
              </button>
              <button
                className="primary-action"
                disabled={disabled || busy || (!changed && !history)}
                onClick={() =>
                  void busyAction(async () => {
                    if (content !== origin) throw Error('正文已更新，请重新打开。');
                    await save(history?.content ?? draft);
                    setOpen(false);
                  })
                }
              >
                {history ? '恢复此版本' : '保存修改'}
              </button>
            </>
          )
        }
      >
        <div className="bid-figure-tools">
          {studio ? (
            <FigureStudio
              initial={studio}
              embedded={!!(key || selected?.originalKey)}
              history={historyDrafts}
              busy={busy}
              preview={preview}
              apply={(data) =>
                void busyAction(() =>
                  render(
                    data,
                    !!studio.legacy ||
                      (data.paired === studio.paired &&
                        JSON.stringify(data.items) === JSON.stringify(studio.items)),
                  ),
                )
              }
              cancel={() => setStudio(undefined)}
            />
          ) : (
            <>
              {!!versions.length && (
                <select aria-label="正文历史" value={version} onChange={(e) => setVersion(e.target.value)}>
                  <option value="">当前正文</option>
                  {versions.map((row) => (
                    <option key={row.version_id} value={row.version_id}>
                      {new Date(row.saved_at).toLocaleString()} · {row.content.length} 字符
                    </option>
                  ))}
                </select>
              )}
              {history ? (
                <VersionComparison key={version} before={history.content} after={origin} />
              ) : (
                <div className="figure-editor has-preview">
                  <div className="figure-editor-media">
                    <KnowledgeImagePicker
                      open={pickerOpen}
                      onOpenChange={setPickerOpen}
                      description="选择图片后追加到本节末尾。点击保存修改后写入正文。"
                      onSelect={(image) => {
                        const title =
                          image.name
                            .replace(/[\[\]*\r\n]/g, '')
                            .trim()
                            .slice(0, 80) || '方案配图';
                        setDraft(
                          [draft.trimEnd(), `![${title}](${image.asset_url})`, `*图：${title}*`]
                            .filter(Boolean)
                            .join('\n\n'),
                        );
                        setIndex(figures.length);
                        setCaption('');
                        setChanged(true);
                        setPickerOpen(false);
                      }}
                    />
                    <div className="figure-editor-picker">
                      <select
                        value={index}
                        aria-label="选择图片"
                        disabled={busy}
                        onChange={(e) => {
                          setIndex(Number(e.target.value));
                          setNotices([]);
                          setSources([]);
                          setDirection('');
                          setCaption('');
                          setLightbox(null);
                        }}
                      >
                        {originals.map((p, i) =>
                          figures.some((fig) => fig.originalKey && fig.originalKey === p.imageKey) ? null : (
                            <option key={'original' + i} value={-1 - i}>
                              {i + 1} · 原稿 · {p.title}
                            </option>
                          ),
                        )}
                        {figures.map((match, i) => (
                          <option key={i} value={i}>
                            {i + 1} ·{' '}
                            {match.originalKey ? '原稿修订' : isLocalFigure(match.url) ? 'SVG' : match.url.includes('/visio-') ? 'Visio' : '图片'} ·{' '}
                            {match.title}
                          </option>
                        ))}
                        <option value={figures.length}>在本节末尾新增配图</option>
                      </select>
                      <button
                        type="button"
                        className="secondary-action"
                        disabled={busy || disabled}
                        onClick={() => setPickerOpen(true)}
                      >
                        插入图片素材
                      </button>
                      {(local || !!source?.draft) && (
                        <button
                          type="button"
                          className="secondary-action figure-edit-action"
                          disabled={busy || disabled}
                          onClick={editFigure}
                        >
                          <Pencil2Icon />
                          编辑图形
                        </button>
                      )}
                      {picture && (
                        <button type="button" className="secondary-action" onClick={() => setLightbox(picture)}>
                          放大查看
                        </button>
                      )}
                    </div>
                    {lightbox && <BidImageViewer {...lightbox} onClose={() => setLightbox(null)} />}
                    {drawing && (
                      <FigureDrawProgress
                        kind={kind}
                        redraw={!!selected}
                        original={selected ? picture?.src : undefined}
                        source={sources.length ? '已选 ' + sources.length + ' 段' : '本节全文'}
                      />
                    )}
                    {picture ? (
                      <>
                        {!drawing && (
                          <button
                            type="button"
                            className="figure-editor-preview"
                            aria-label="查看完整配图"
                            onClick={() => setLightbox(picture)}
                          >
                            <img src={picture.src} alt={picture.title} />
                          </button>
                        )}
                        {embedded && (
                          <small role="status">
                            {source?.draft
                              ? '已匹配本地图稿。保存后在本节原位置显示，导入的 Word 文件保持不变。'
                              : source?.reason ||
                                (key ? '正在核对原稿图片和本地图稿…' : '没有可用的本地图稿，仅可查看原图。')}
                          </small>
                        )}
                        {selected && (
                          <div className="figure-editor-files">
                            {!local && !isVisio && (
                              <small>素材图片没有图稿。选择“在本节末尾新增配图”可手动新建 SVG。</small>
                            )}
                            {origin.includes('(' + selected.url + ')') &&
                              local &&
                              ['png', 'svg'].map((format) => (
                                <button
                                  key={format}
                                  className="secondary-action"
                                  disabled={busy}
                                  onClick={() =>
                                    void busyAction(async () => {
                                      const result = await requestFigure({
                                        ...scope,
                                        action: 'export',
                                        format,
                                        url: selected.url,
                                      });
                                      if (result.saved) showToast('图片已导出', 'success');
                                    })
                                  }
                                >
                                  导出 {format.toUpperCase()}
                                </button>
                              ))}
                            <button className="danger-action" disabled={busy} onClick={remove}>
                              {selected.originalKey ? '还原原稿图片' : '删除图片'}
                            </button>
                          </div>
                        )}
                      </>
                    ) : !drawing && (
                      <div className="figure-editor-preview figure-empty">
                        <ImageIcon aria-hidden="true" />
                        <strong>在本节末尾新增配图</strong>
                        <small>可手动新建 SVG 或 Visio，也可根据本节内容生成。</small>
                      </div>
                    )}
                    {!selected && (
                      <div className="figure-create">
                        <div>
                          <strong>{figureAction ? '手动绘图' : '手动新建 SVG'}</strong>
                          <small>选择图型后从示例开始，保留已有图片。</small>
                        </div>
                        <FigureOptions
                          manual
                          label="选择新建图型"
                          triggerText="新建 SVG"
                          value=""
                          onChange={(value) => {
                            setIndex(figures.length);
                            createFigure(value);
                          }}
                          disabled={busy || disabled}
                        />
                        {figureAction && !embedded && <VisioStudio requestFigure={requestFigure} scope={scope}
                          defaults={vector.visio} chapterTitle={chapterTitle || ''} disabled={busy || disabled}
                          onApply={res => accept(res, true)} />}
                      </div>
                    )}
                  </div>
                  <div className="figure-editor-settings">
                    {figureAction && <strong className="fr-draw-heading">根据正文绘图</strong>}
                    {(embedded || selected?.originalKey) && (
                      <div className="figure-original-info">
                        <strong>{picture?.title}</strong>
                        <small>
                          {selected?.originalKey
                            ? '原稿图片的修订版。保存后替换原图，可还原。'
                            : '按原稿本节正文重绘，保存后在原位置替换。'}
                        </small>
                      </div>
                    )}
                    {(isVisio || (!figureAction && !selected && !embedded)) && (
                      <VisioStudio requestFigure={requestFigure} key={selected?.url || 'new'} scope={{...scope, originalKey:slot}} url={selected?.url}
                        source={visioSources[selected?.url]} defaults={vector.visio} chapterTitle={chapterTitle || ''}
                        disabled={busy || disabled} onApply={res=>accept(res,true)} />
                    )}
                    {selected && !selected.originalKey && !isVisio && (
                      <div className="figure-editor-title">
                        <label>
                          图片标题
                          <input
                            aria-label="图片标题"
                            disabled={busy || disabled}
                            value={caption}
                            placeholder={selected.title}
                            maxLength={local ? 32 : 80}
                            onChange={(e) => setCaption(e.target.value)}
                          />
                        </label>
                        <button className="secondary-action" disabled={busy || !caption.trim()} onClick={rename}>
                          应用标题
                        </button>
                      </div>
                    )}
                    <>
                        <div className="figure-redraw-settings">
                          <label>绘制格式
                            <select aria-label="绘制格式" value={drawVisio ? 'visio':'svg'} disabled={busy || disabled}
                              onChange={e=>setTargetFormat(e.target.value==='visio' ? 'visio':'svg')}>
                              <option value="svg">SVG</option>
                              <option value="visio">Visio</option>
                            </select>
                          </label>
                          <label>{drawVisio ? 'Visio 图型' : 'SVG 图型'}
                            {drawVisio
                              ? <VisioKindPicker value={visioKind} settings={vector.visio} onChange={setVisioKind} disabled={busy || disabled}/>
                              : <FigureOptions label="绘图类型" value={kind} onChange={setKind} disabled={busy || disabled} />}
                          </label>
                        </div>
                        {!slot && !!paragraphs.length && (
                          <FigureSourcePicker
                            paragraphs={paragraphs}
                            value={sources}
                            onChange={setSources}
                            disabled={busy || disabled}
                          />
                        )}
                        {!!notices.length && <small className="svg-status">{notices.join('。')}</small>}
                        <label className="figure-editor-direction">
                          绘图方向
                          <textarea
                            value={direction}
                            disabled={busy || disabled}
                            maxLength={4000}
                            placeholder="例如，突出数据采集、分析与交付步骤"
                            onChange={(e) => setDirection(e.target.value)}
                          />
                        </label>
                        <button className="secondary-action" disabled={busy || disabled} onClick={draw}>
                          {drawing ? (picture ? '重绘中…' : '生成中…') : slot ? (drawVisio ? '原位重绘为 Visio' : '原位重绘为 SVG') : selected ? drawVisio && !isVisio ? '重绘为 Visio' : !drawVisio && isVisio ? '重绘为 SVG' : '重新绘制' : '生成配图'}
                        </button>
                    </>
                    {slot && <small>如需保留原图并新增配图，请在左上角选择“在本节末尾新增配图”。</small>}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </AppDialog>
    </>
  );
}

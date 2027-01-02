import { useState } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ImageIcon, MagicWandIcon, PlusIcon } from '@radix-ui/react-icons';
import AppDialog from '../../../shared/ui/AppDialog';
import { useAppDialog } from '../../../shared/ui/AppDialogProvider';
import WorkspaceViewControl from '../../../shared/ui/WorkspaceViewControl';
import { useToast } from '../../../shared/ui/ToastProvider';
import { useSoftwareTask } from '../hooks/useSoftwareTask';
import { softwareApi } from '../model/workflow';
import type { SoftwareCopyrightState, SoftwareCopyrightAiIllustration, SoftwareCopyrightManualScreenshot } from '../types';

type Settings = SoftwareCopyrightState['aiIllustrationSettings'];
type Mode = SoftwareCopyrightState['options']['screenshotMode'];
const choices = [
  { value: 'skip', label: '不配图' }, { value: 'manual', label: '本地截图' }, { value: 'ai', label: 'AI 示意图' },
] as const;

interface Props {
  state: SoftwareCopyrightState;
  onUpdate: (state: SoftwareCopyrightState) => void;
  onClose: () => void;
}

export default function ManualAssetsDialog({ state, onUpdate, onClose }: Props) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const task = useSoftwareTask();
  const [preview, setPreview] = useState('');
  const [edit, setEdit] = useState<{ id: string; caption: string; placement: string }>();
  const [generate, setGenerate] = useState<Settings & { id?: string }>();
  const mode = state.options.screenshotMode;
  const ai = mode === 'ai';
  const assets = ai ? state.aiIllustrations : mode === 'manual' ? state.manualScreenshots : [];
  const image = assets.find(item => item.id === preview);
  const previous = state.manualAssetReview;
  const [reviewing, setReviewing] = useState(false);
  const [checks, setChecks] = useState(previous.checks);
  const [notes, setNotes] = useState(previous.notes);
  const { busy } = task;

  function apply(next: SoftwareCopyrightState) {
    onUpdate(next);
    setChecks(next.manualAssetReview.checks);
    setNotes(next.manualAssetReview.notes);
    setReviewing(false);
  }
  async function changeMode(screenshotMode: Mode) {
    if (busy || screenshotMode === mode) return;
    if (state.draftConfirmed && !await confirm({
      title: '更改手册配图方式？', description: '已有图片会保留，导出前需要重新确认草稿。', confirmLabel: '更改方式',
    })) return;
    await task.run('正在切换配图方式', async () => {
      apply(await softwareApi().saveOptions({ screenshotMode, useAiImages: screenshotMode === 'ai' }));
      setEdit(undefined);
    });
  }
  function importImages() {
    void task.run('正在导入截图', async () => {
      const result = await softwareApi().importManualScreenshots();
      if (!result.success) return;
      apply(result.state);
      showToast(result.message || '截图已导入', 'success');
    });
  }
  function move(index: number, direction: number) {
    const ids = assets.map(item => item.id);
    ids.splice(index + direction, 0, ...ids.splice(index, 1));
    void task.run('正在调整图片顺序', async () => {
      const api = softwareApi();
      apply(await (ai ? api.reorderAiIllustrations(ids) : api.reorderManualScreenshots(ids)));
    });
  }
  async function remove(item: SoftwareCopyrightManualScreenshot) {
    if (!await confirm({ title: '移除这张图片？', description: `将从当前手册中移除“${item.caption || item.name}”，原始截图不受影响。`, confirmLabel: '移除', danger: true })) return;
    await task.run('正在移除图片', async () => {
      const api = softwareApi();
      apply(await (ai ? api.removeAiIllustration(item.id) : api.removeManualScreenshot(item.id)));
    }, '已移除图片');
  }
  function saveCaption() {
    if (!edit) return;
    void task.run('正在保存图注', async () => {
      const api = softwareApi();
      apply(await (ai ? api.updateAiIllustration(edit) : api.updateManualScreenshot(edit)));
      setEdit(undefined);
    }, '图注和插图位置已保存');
  }
  function generatePrompt() {
    if (!generate) return;
    void task.run('正在生成提示词', async () => {
      const result = await softwareApi().generateAiIllustrationPrompt({ style: generate.style });
      setGenerate({ ...generate, prompt: result.prompt });
      onUpdate(result.state);
    });
  }
  function createImage() {
    if (!generate) return;
    const { id, prompt, style } = generate;
    void task.run(id ? '正在重新生成图片' : '正在生成示意图', async () => {
      const api = softwareApi();
      const result = await (id ? api.regenerateAiIllustration({ id, prompt, style }) : api.generateAiIllustration({ prompt, style }));
      if (!result.success) throw new Error(result.message || '未能生成示意图');
      apply(result.state);
      setGenerate(undefined);
      setPreview(id || result.state.aiIllustrations.at(-1)?.id || '');
    }, '图片已生成，请核对图中文字与实际功能');
  }
  function finish() {
    void task.run('正在保存图片核对结果', async () => {
      onUpdate(await softwareApi().saveManualAssetReview({ checks, notes }));
      onClose();
    }, '手册配图已核对');
  }
  const back = () => {
    if (busy) return;
    task.clearError();
    if (generate) setGenerate(undefined);
    else if (image) setPreview('');
    else if (edit) setEdit(undefined);
    else if (reviewing) setReviewing(false);
    else onClose();
  };
  const secondary = Boolean(generate || image || edit || reviewing);
  const title = generate ? generate.id ? '重新生成示意图' : '生成示意图' : image ? '查看图片' : edit ? '调整图注与位置' : reviewing ? '核对手册配图' : '手册配图';
  return <AppDialog open onOpenChange={back} preventClose={busy} cardClassName="sc-dialog sc-assets-dialog" title={title}
    description={image && !generate ? image.caption || image.name : generate ? '生成示意图会调用已配置的生图模型，请核对结果。' : !secondary ? '只导出当前方式下的图片。切换方式时，已添加的图片会保留。' : undefined}
    actions={<>
      <small className="sc-push" role="status">{task.pending || (!secondary && assets.length > 0 && (previous.confirmedAt ?
        <span className="sc-success">图片已核对</span> : <span className="sc-warn">请在确认草稿前核对图片</span>))}</small>
      <button className="secondary-action" disabled={busy} onClick={back}>{secondary ? '返回' : '关闭'}</button>
      {generate ? <>
        {!generate.id && <button className="sc-btn" disabled={busy} onClick={() => void task.run('正在保存提示词', async () => {
          onUpdate(await softwareApi().saveAiIllustrationSettings(generate)); setGenerate(undefined);
        }, '已保存提示词')}>保存提示词</button>}
        <button className="primary-action" disabled={busy || !generate.prompt.trim() || !state.imageModel.available} onClick={createImage}>
          {generate.id ? '重新生成' : '生成示意图'}
        </button>
      </> : image ? ai && <button className="primary-action" onClick={() => {
        const item = image as SoftwareCopyrightAiIllustration;
        setGenerate({ id: item.id, style: item.style, prompt: item.prompt });
      }}>调整后重绘</button> : edit ? <button className="primary-action" disabled={busy} onClick={saveCaption}>保存图注</button>
        : reviewing ? <button className="primary-action" disabled={busy || !checks.content || !checks.captionPlacement} onClick={finish}>确认配图</button>
        : assets.length > 0 && <button className="primary-action" disabled={busy} onClick={() => setReviewing(true)}>核对图片</button>}
    </>}>
    {task.failure && <div className="sc-error" role="alert">{task.failure}</div>}
    <div className="sc-dialog-body sc-stack" key={title}>
      {generate ? <>
        {!state.imageModel.available && <div role="status" className="sc-warn">{state.imageModel.message || '请先配置生图模型'}</div>}
        <div className="sc-row sc-wrap">
          <WorkspaceViewControl label="图片风格" value={generate.style} options={[
            { value: 'engineering_diagram', label: '工程示意图', disabled: busy },
            { value: 'realistic_photo', label: '实景效果图', disabled: busy },
          ]} onChange={style => setGenerate({ ...generate, style })} />
          <button className="sc-link sc-end" disabled={busy || !state.analysis} onClick={generatePrompt}><MagicWandIcon />根据项目生成提示词</button>
        </div>
        <label className="sc-field">生图提示词<textarea rows={6} maxLength={2000} value={generate.prompt} disabled={busy}
          placeholder="描述功能场景、关键步骤和需要标注的文字" onChange={event => setGenerate({ ...generate, prompt: event.target.value })} /></label>
      </> : image ? <img className="sc-image-large" alt={image.caption || image.name} src={image.assetUrl} /> : edit ? <>
        <label className="sc-field">图片说明<input value={edit.caption} disabled={busy} maxLength={120} onChange={event => setEdit({ ...edit, caption: event.target.value })} /></label>
        <label className="sc-field">插入位置<select value={edit.placement} disabled={busy} onChange={event => setEdit({ ...edit, placement: event.target.value })}>
          <option value="">文末附录</option>
          {state.manualPlaceholders.map(place => <option key={place} value={place}>{place}</option>)}
        </select></label>
        {!state.manualPlaceholders.length && <small>可以在手册正文中插入“【截图预留：名称】”来指定位置。</small>}
      </> : reviewing ? <>
        <label className="sc-check sc-check-line"><input type="checkbox" checked={checks.content}
          onChange={event => setChecks({ ...checks, content: event.target.checked })} />已逐张查看，确认图片符合实际功能，无错误文字、敏感信息或水印</label>
        <label className="sc-check sc-check-line"><input type="checkbox" checked={checks.captionPlacement}
          onChange={event => setChecks({ ...checks, captionPlacement: event.target.checked })} />已核对图注、顺序与插入位置</label>
        <label className="sc-field">核对备注（选填）<textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} maxLength={500} /></label>
      </> : <>
        <WorkspaceViewControl label="手册配图方式" value={mode} options={choices.map(choice => ({ ...choice, disabled: busy }))} onChange={changeMode} />
        {mode === 'skip' ? <p>手册只保留正文。需要图片时，可导入软件截图或生成示意图。</p> : <>
          <div className="sc-row sc-wrap">
            <small><span className="yb-figure">{assets.length}</span> / {ai ? 6 : 30} 张{!ai && ' · PNG 或 JPG，每张最多 15 MB'}</small>
            <button className="secondary-action sc-end" disabled={busy || assets.length >= (ai ? 6 : 30)}
              onClick={() => ai ? setGenerate(state.aiIllustrationSettings) : importImages()}><PlusIcon />{ai ? '新建示意图' : '导入截图'}</button>
          </div>
          {assets.map((item, index) => <div className="sc-list-row sc-asset" key={item.id}>
            <button className="sc-thumbnail" aria-label={`预览${item.name}`} onClick={() => setPreview(item.id)}>
              <img loading="lazy" decoding="async" alt={item.caption || item.name} src={item.assetUrl} />
            </button>
            <div className="sc-push"><strong>{item.caption || item.name}</strong>
              <small>{item.width} × {item.height} · {item.placement || '文末附录'}</small></div>
            <div className="sc-row">
              <button className="sc-btn" aria-label={`上移第 ${index + 1} 张`} disabled={busy || !index} onClick={() => move(index, -1)}><ArrowUpIcon /></button>
              <button className="sc-btn" aria-label={`下移第 ${index + 1} 张`} disabled={busy || index === assets.length - 1} onClick={() => move(index, 1)}><ArrowDownIcon /></button>
              <button className="sc-link" disabled={busy} onClick={() => setEdit({ id: item.id, caption: item.caption, placement: item.placement || '' })}><ImageIcon />图注与位置</button>
              <button className="sc-btn sc-danger" disabled={busy} onClick={() => void remove(item)}>移除</button>
            </div>
          </div>)}
        </>}
      </>}
    </div>
  </AppDialog>;
}

import {useToast} from '../../shared/ui/ToastProvider';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import type { FactoryDevelopmentPlan, FactoryRequirement } from '../../shared/types/factoryRequirements';
import MarkdownPreview from '../../shared/ui/MarkdownPreview';
import FactoryReviewEvidence from './FactoryReviewEvidence';
import FactoryModulePreviewButton, { hasModulePage } from './FactoryModulePreviewButton';

export default function FactoryDevelopmentBatchReview({ task, batch, note, setNote, locked, finalBatch }: {
  task: FactoryRequirement;
  batch?: FactoryDevelopmentPlan['batches'][number];
  note: string;
  setNote: (note: string) => void;
  locked: boolean;
  finalBatch: boolean;
}) {
  const {showToast}=useToast();
  const modules = task.developmentPlan?.modules.filter(item => batch?.moduleIds.includes(item.id)) || [];
  const pageModules = modules.filter(hasModulePage);
  const run = task.workspace?.runs.find(item => item.id === batch?.runId);
  const build = run?.script === 'build' ? run : undefined;
  const report = batch?.report?.trim();
  const failures = task.developmentCheckFailures || [];
  return <div className="factory-development-review">
    <section className="factory-development-review-overview" aria-label="本批概览">
      <header>
        <h3>{modules.length === 1 ? modules[0].name : '本批开发模块'}</h3>
        <span className="factory-development-status" data-state={failures.length ? 'failed' : 'review'}>{failures.length ? '检查未通过' : pageModules.length ? '待确认页面交互' : '完成待确认'}</span>
      </header>
      {pageModules.length > 0 && <ul className="factory-development-review-pages" aria-label="本批页面">
        {pageModules.map(module => <li key={module.id}>
          <span><strong>{module.name}</strong>{module.previewRoute && <small>{module.previewRoute}</small>}</span>
          <FactoryModulePreviewButton projectId={task.workspace?.id} locked={task.status === 'running'} module={module}/>
        </li>)}
      </ul>}
      {pageModules.length > 0 && <p>请打开预览，试一次主要操作，确认弹窗能关闭、结果会更新、出错后能重试。</p>}
      {modules.length > 1 && modules.some(module => !hasModulePage(module)) && <ul className="factory-development-review-modules">
        {modules.filter(module => !hasModulePage(module)).map(module => <li key={module.id}>{module.name}</li>)}
      </ul>}
      {!pageModules.length && batch?.previewId && <button type="button" onClick={()=>void window.yibiao!.factory.requirementPreviewOpen({id:task.id,previewId:batch.previewId!}).catch(error=>showToast(String(error),'error'))}>打开本批预览</button>}
      {batch?.previewError&&<p role="alert">预览生成失败 · {batch.previewError}</p>}
      {Boolean(batch?.verification?.length) && <ul className="factory-development-checks" aria-label="批次核验">
        {batch?.verification?.map(check => <li key={check.script}>
          <span data-state={check.status}>{check.status === 'passed' ? '通过' : '未通过'}</span>
          <code>npm run {check.script}</code>
          {check.regressionFile && <small>回归检查 · {check.regressionFile} 有改动</small>}
          {check.exitCode != null && check.exitCode !== 0 && <small>退出码 {check.exitCode}</small>}
        </li>)}
      </ul>}
      {build && <div className="factory-development-build-result">
        <strong data-result={build.status}>{build.status === 'passed' ? '构建通过' : '构建失败'}</strong>
        <code>npm run build</code>
        {build.exitCode != null && <small>退出码 {build.exitCode}</small>}
      </div>}
      {failures.length > 0 && <p role="alert">未通过的检查：{failures.map(script=>'npm run '+script).join('、')}。退回后可在已有成果上继续修复，并重新运行这些检查。</p>}
      {!build && !failures.length && !pageModules.length && <p>{report ? '本批报告已保存，可展开核对改动和验证结果。' : '可展开验证依据，查看本批执行记录。'}</p>}
    </section>
    <label className="factory-development-review-feedback">
      <strong>{pageModules.length ? '界面修改意见' : '本批修改意见'}（可选）</strong>
      <textarea aria-label="开发批次修改意见" maxLength={4000} value={note} disabled={locked}
        onChange={event => setNote(event.target.value)}
        placeholder={pageModules.length ? '写明页面和希望修改的地方，例如“我的成绩页的筛选栏需要更紧凑”' : '填写需要调整的内容'}/>
      {note.trim() && <small>点击「按意见开始修改」后，会按这些要求重新执行当前批次。</small>}
    </label>
    <div className="factory-development-review-sections">
      {report && <DeferredDetails summary="完成报告" className="factory-development-report">
        <div className="factory-review-document"><MarkdownPreview>{report}</MarkdownPreview></div>
      </DeferredDetails>}
      <DeferredDetails summary="验证依据 · 文档、预览、代码与检查">
        <FactoryReviewEvidence task={task} batchId={batch?.id}/>
      </DeferredDetails>
    </div>
    {!failures.length && !note.trim() && <p className="factory-development-review-next">{finalBatch ? '确认后，流程将进入后续验收。' : task.developmentPlan?.queuedModuleIds?.length?'确认后会启动队列中的下一模块。':'确认后，可继续选择下一批模块。'}</p>}
  </div>;
}

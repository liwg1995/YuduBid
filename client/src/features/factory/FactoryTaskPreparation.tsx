import { useEffect, useState } from 'react';
import type { FactoryTask } from '../../shared/types/factory';
import { loadFactoryModelConfig, factoryModelIssues } from './factoryPreparationChecks';

export default function FactoryTaskPreparation({ task }: { task: FactoryTask }) {
  const [check, setCheck] = useState<{ issues: string[]; model?: string }>();
  const [checking, setChecking] = useState(false);
  async function refresh() {
    setChecking(true);
    try {
      const config = await loadFactoryModelConfig();
      setCheck({ issues: factoryModelIssues(config), model: config.model_name });
    } catch { setCheck({ issues: ['无法读取模型配置，请重试检查'] }); }
    finally { setChecking(false); }
  }
  useEffect(() => { void refresh(); }, []);
  return <section className="factory-panel factory-preparation" aria-label="启动前检查">
    <div className="factory-preview-header"><h3>启动前检查</h3><button type="button" disabled={checking} onClick={() => void refresh()}>{checking ? '检查中…' : '重新检查配置'}</button></div>
    <dl>
      <div><dt>流程模板</dt><dd>{task.template.name} · v{task.template.version} · {task.template.stages.length} 个步骤</dd></div>
      {task.documentProfile && <div><dt>文档规范</dt><dd>{task.documentProfile.name} · v{task.documentProfile.version} · {task.documentProfile.sections.length} 个必备章节</dd></div>}
      <div><dt>交付要求</dt><dd>{task.brief.trim() ? '已填写，请核对下方范围与验收条件。' : '尚未填写'}</dd></div>
      <div><dt>参考资料</dt><dd>{task.importing ? '正在导入，请等待完成。' : task.materials.length ? `已导入 ${task.materials.length} 份资料。` : '尚未导入，可点击上方「导入资料」。也可以仅使用交付要求启动。'}</dd></div>
      <div><dt>文本模型</dt><dd role="status">{!check ? '正在读取本机配置…' : check.issues.length ? check.issues.join('；') + '。请在设置中完善后重新检查。' : `${check.model} · 基础配置已填写`}</dd></div>
    </dl>
    <p className="factory-field-hint">此检查只读取本机配置，不发送模型请求；服务是否可用以实际运行结果为准。启动后会按流程生成，并在人工确认步骤等待你审核。</p>
  </section>;
}

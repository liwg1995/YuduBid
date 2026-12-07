import { ArrowRightIcon, CheckCircledIcon, FileTextIcon, ReaderIcon, LayersIcon } from '@radix-ui/react-icons';
import { orderFactoryTemplates, factoryPhaseLabels } from './factoryTemplateOrder';
import type { FactoryTemplate } from '../../shared/types/factory';
import type { FactorySectionId } from '../../shared/types/navigation';

export const factoryGuides: Record<string, { title: string; description: string; materials: string; result: string }> = {
  'requirements-spec': { title: '编制需求规格说明', description: '把原始需求整理成可确认、可验证的规格，验收后作为设计依据。', materials: '原始需求、业务规则、访谈记录与约束条件', result: '需求规格说明书、独立评审意见，可导出 Word 并引用验收版本新建设计任务' },
  'software-design': {
    title: '编制软件设计说明',
    description: '把需求整理成可评审的设计，明确模块、接口、数据与异常处理。',
    materials: '需求说明、业务流程或现有设计资料',
    result: '软件设计说明、独立评审意见，可导出 Word',
  },
  'test-design': {
    title: '编制测试方案与用例',
    description: '从需求或设计出发，确定测试范围，形成可执行的测试用例。',
    materials: '需求说明、设计说明及验收条件',
    result: '测试方案、用例与需求追踪；记录执行结果后可生成执行报告',
  },
  proposal: {
    title: '编制通用方案',
    description: '适用于需要提纲确认、正文编写和成稿评审的其他交付文档。',
    materials: '交付要求、背景资料及参考文档',
    result: '方案正文、独立评审意见，可导出 Word',
  },
};

export function FactoryJourney() {
  return (
    <ol className="factory-journey" aria-label="文档交付流程">
      <li><FileTextIcon /><div><strong>1. 需求规格</strong><p>确认范围、需求编号与验收条件</p></div></li>
      <li><LayersIcon /><div><strong>2. 软件设计</strong><p>引用已验收规格，落实模块与接口</p></div></li>
      <li><ReaderIcon /><div><strong>3. 测试验证</strong><p>基于设计编制用例，记录执行结果</p></div></li>
      <li><CheckCircledIcon /><div><strong>4. 归档交付</strong><p>导出验收文档、报告及证据</p></div></li>
    </ol>
  );
}

export default function FactoryGuide({ section, templates, onStart, onTasks, onVerify }: {
  section: FactorySectionId;
  templates: FactoryTemplate[];
  onStart: (template?: FactoryTemplate) => void;
  onTasks: () => void;
  onVerify: () => void;
}) {
  if (section === 'factory-tasks') return (
    <section className="factory-start">
      <div className="factory-start-heading"><span className="factory-guide-icon"><FileTextIcon /></span>
        <div><h2>从一份交付文档开始</h2><p>选择要编制的内容，填写交付要求。创建后可以导入资料，再启动生成流程。</p></div>
      </div>
      <div className="factory-start-options">
        {orderFactoryTemplates(templates.filter((template) => template.builtIn)).map((template) => {
          const guide = factoryGuides[template.id];
          if (!guide) return null;
          return (
            <button type="button" key={template.id} className="factory-start-option" onClick={() => onStart(template)}>
              <div><small className="factory-phase-label">{factoryPhaseLabels[template.id]}</small><h3>{guide.title}</h3><p>{guide.description}</p>
                <small>准备资料 · {guide.materials}</small></div>
              <span className="factory-start-action">开始编制<ArrowRightIcon /></span>
            </button>
          );
        })}
      </div>
      <section className="factory-start-journey"><h3>创建后如何推进</h3><FactoryJourney /></section>
    </section>
  );

  const review = section === 'factory-review';
  return (
    <section className="factory-empty-workspace">
      <div className="factory-empty-intro">
        <span className="factory-guide-icon">{review ? <CheckCircledIcon /> : <ReaderIcon />}</span>
        <h2>{review ? '暂时没有需要你确认的内容' : '验收后的文档，在这里统一交付'}</h2>
        <p>{review
          ? '任务完成提纲或成稿后，会在这里等待复核。你可以查看产物，确认通过，或填写意见退回修改。'
          : '在任务中确认成稿后，文档会进入交付档案。你可以查看历史版本、导出 Word，并为测试任务整理执行报告和证据附件。'}</p>
        <div className="factory-actions">
          <button type="button" className="factory-primary" onClick={onTasks}>前往任务工作台<ArrowRightIcon /></button>
          {!review && <button type="button" onClick={onVerify}>校验已有交付包</button>}
        </div>
      </div>
      <div className="factory-empty-explainer">
        <h3>{review ? '哪些步骤需要确认' : '交付前需要完成'}</h3>
        <dl>
          <dt>{review ? '提纲确认' : '成稿验收'}</dt><dd>{review ? '核对内容范围和章节安排，通过后继续生成正文。' : '检查正文和评审意见，在任务中确认最终版本。'}</dd>
          <dt>{review ? '成稿验收' : '测试交付包'}</dt><dd>{review ? '结合评审意见检查成稿，确认后进入交付档案。' : '测试方案验收后生成追踪表，记录用例结果并创建报告快照，即可导出。'}</dd>
          <dt>{review ? '需要修改' : '包内校验'}</dt><dd>{review ? '选择退回步骤并填写意见。新版本生成后，可以对比本次修改。' : '打开已有交付 ZIP，检查清单、文件完整性和 SHA-256 摘要。'}</dd>
        </dl>
      </div>
    </section>
  );
}

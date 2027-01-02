import FactoryReferenceEvidencePanel from './FactoryReferenceEvidencePanel';
import type { FactoryDocumentProfile, FactoryDocumentQuality } from '../../shared/types/factory';

export default function FactoryDocumentQualityPanel({ profile, quality, pinned, canSuggest, onSuggest }: {
  profile?: FactoryDocumentProfile;
  quality?: FactoryDocumentQuality;
  pinned?: boolean;
  canSuggest: boolean;
  onSuggest: (text: string) => void;
}) {
  if (!profile) return null;
  const issues = quality?.findings || [];
  const skill = quality?.skillUsage;
  return <section className="factory-panel factory-document-quality" aria-label="文档规范与检查">
    <div className="factory-preview-header"><div><h3>{profile.name} · v{profile.version}</h3><p className="factory-field-hint">{pinned ? '任务创建时固定的规范版本。' : '历史任务按当前规范作参考检查。'}参照公开标准说明裁剪，不是符合性认证。</p></div>
      {quality && <span className="factory-field-hint">基础结构 {quality.checks.filter((item) => item.passed).length} / {quality.checks.length} 项 · 正文版本 {quality.outputId.slice(0, 8)}</span>}
    </div>
    {skill && <p className="factory-field-hint" title={skill.included.join('\n')}>生成此版正文时已加载 {skill.name} v{skill.revision}{skill.included.length > 0 && ` · ${skill.included.length} 份规范附件`}</p>}
    <details><summary>查看文档结构与编制规则</summary><ol>{profile.sections.map((item) => <li key={item.id}>{item.title}</li>)}</ol><ul>{profile.guidance.map((item) => <li key={item}>{item}</li>)}</ul><p className="factory-field-hint">参考依据：{profile.references.map((item) => <a key={item.url} href={item.url} target="_blank" rel="noreferrer">{item.title}</a>)}</p></details>
    {quality ? <>
      <p role="status">{quality.passed ? '基础章节检查通过，仍需核对内容与业务依据。' : '发现文档结构缺项，建议修订后再验收。'}</p>
      {quality.sourceTrace && <details><summary>来源编号核对 · {quality.sourceTrace.sources.length} 份已验收快照</summary>
        <p className="factory-field-hint">{quality.sourceTrace.scope}</p>
        {quality.sourceTrace.sources.map((source) => <div key={source.taskId + source.outputId}><h4>{source.title}</h4><p className="factory-field-hint">来源版本 {source.outputId.slice(0, 8)} · 当前正文版本 {quality.outputId.slice(0, 8)}</p><p>识别 {source.ids.length} 个编号，当前正文引用 {source.referenced.length} 个，未引用 {source.missing.length} 个。</p><FactoryReferenceEvidencePanel key={quality.outputId + source.outputId} source={source} /></div>)}
        {quality.sourceTrace.currentOnly.length > 0 && <p>仅当前正文出现：{quality.sourceTrace.currentOnly.join('、')}</p>}
      </details>}
      {issues.length > 0 && <ul className="factory-document-findings">{issues.map((item) => <li key={item.id}><strong>{item.severity === 'error' ? '缺项' : '人工核对'} · {item.message}</strong><p>{item.suggestion}</p></li>)}</ul>}
      {canSuggest && issues.length > 0 && <button type="button" onClick={() => onSuggest('请依据「' + profile.name + ' v' + profile.version + '」修订当前正文（版本 ' + quality.outputId + '）：\n' + issues.map((item, index) => (index + 1) + '. ' + item.message + ' ' + item.suggestion).join('\n') + '\n请保留已有需求/用例编号与正确内容，并在修订对照表中说明修改位置和未解决项。')}>将规范缺项填入返工意见</button>}
      <p className="factory-field-hint">{quality.scope}检查不会替你确认需求或自动判定测试通过。</p>
    </> : <p className="factory-field-hint">生成正式正文后，将按该正文版本检查章节结构和常见编号。</p>}
  </section>;
}

import { ProjectCreateMore } from '../../../shared/ui/ProjectCreateDialog';
import { AppDialog } from '../../../shared/ui';
import type { PresalesManualMaterialInput, PresalesProjectProfile, PresalesPresentationInput, PresalesDiagramInput } from '../types';
import PresalesMoreFields from './PresalesMoreFields';

interface FormProps<T> {
  value: T;
  disabled: boolean;
  onChange: (next: T) => void;
}

export const emptyProfile: PresalesProjectProfile = {
  projectName: '', customerName: '', industry: '', currentStage: '线索识别',
  opportunitySource: '', expectedValue: '', decisionDate: '', owner: '', keyBackground: '',
};

export function ProjectProfileForm({ value, disabled, onChange, mode = 'workbench' }: FormProps<PresalesProjectProfile> & {
  mode?: 'create' | 'edit' | 'workbench';
}) {
  const inDialog = mode !== 'workbench';
  const input = (key: keyof PresalesProjectProfile, label: string, placeholder = '', maxLength = 160) => (
    <label>
      <span>{label}{inDialog && key === 'projectName' && <span className="ps-required" aria-hidden="true"> *</span>}</span>
      <input type={key === 'decisionDate' ? 'date' : 'text'} name={key} required={inDialog && key === 'projectName'}
        value={value[key]} placeholder={placeholder} maxLength={maxLength}
        onChange={event => onChange({ ...value, [key]: event.target.value })} />
    </label>
  );
  const context = <>
    {input('industry', '所属行业', '例如，制造业、医疗、教育', 80)}
    {input('currentStage', '跟进阶段', '例如，需求调研', 80)}
  </>;
  const followUp = <>
    {input('owner', '负责人', '售前跟进人', 120)}
    {input('opportunitySource', '机会来源', '例如，拜访或伙伴推荐')}
    {input('expectedValue', '预估价值', '预算规模或合作价值', 120)}
    {input('decisionDate', '决策时间')}
  </>;
  const background = <label className="is-wide">
    <span>项目背景</span>
    <textarea name="keyBackground" value={value.keyBackground} maxLength={5000} placeholder="客户现状、主要需求和沟通结论"
      onChange={event => onChange({ ...value, keyBackground: event.target.value })} />
  </label>;
  if (mode === 'create') return <>
    {input('customerName', '客户名称', '客户单位或集团名称')}
    <ProjectCreateMore hint="行业、跟进信息和项目背景">
      {context}{followUp}{background}
    </ProjectCreateMore>
  </>;
  return <fieldset className="ps-fields" disabled={disabled} aria-label="项目资料">
    {input('projectName', '项目名称', inDialog ? '例如，滨江科创园智慧能源管理平台' : '项目或商机名称')}
    {input('customerName', '客户名称', '客户单位或集团名称')}
    {inDialog ? (
      <details className="ps-more" open={mode === 'edit'}>
        <summary>更多资料<small>行业、跟进信息和项目背景</small></summary>
        <div className="ps-fields">{context}{followUp}{background}</div>
      </details>
    ) : <>
      {context}{background}
      <PresalesMoreFields title="商机与跟进信息" values={[value.owner, value.opportunitySource, value.expectedValue, value.decisionDate]}>
        {followUp}
      </PresalesMoreFields>
    </>}
  </fieldset>;
}

export function MaterialEntryDialog({ open, value, disabled, onChange, onSave, onClose }: FormProps<PresalesManualMaterialInput> & {
  open: boolean; onSave: () => void; onClose: () => void;
}) {
  const field = (key: keyof PresalesManualMaterialInput, label: string, placeholder: string, wide = false) => (
    <label className={wide ? 'is-wide' : undefined}>
      <span>{label}</span>
      <textarea value={value[key]} maxLength={key === 'meetingNotes' ? 8000 : 5000} placeholder={placeholder} onChange={event => onChange({ ...value, [key]: event.target.value })} />
    </label>
  );
  return <AppDialog open={open} title="录入客户材料" description="可以记录一次沟通，也可以单独补充一条线索。"
    preventClose={disabled} onOpenChange={next => { if (!next) onClose(); }} cardClassName="ps-dialog"
    actions={<>
      <button type="button" className="secondary-action" disabled={disabled} onClick={onClose}>取消</button>
      <button type="submit" form="ps-note" className="primary-action" disabled={disabled || !Object.values(value).some(text => text.trim())}>
        {disabled ? '保存中…' : '保存材料'}
      </button>
    </>}>
    <form id="ps-note" className="ps-dialog-scroll" onSubmit={event => { event.preventDefault(); onSave(); }}>
      <fieldset className="ps-fields" disabled={disabled}>
        <label className="is-wide"><span>材料名称</span>
          <input value={value.title} maxLength={160} placeholder="留空时使用客户名称命名" onChange={event => onChange({ ...value, title: event.target.value })} />
        </label>
        {field('meetingNotes', '沟通纪要', '记录客户原话、需求或已有共识', true)}
        {field('openQuestions', '待确认问题', '下次沟通需要核实的事项', true)}
        <PresalesMoreFields title="背景与现状" values={[value.customerBackground, value.currentSituation]}>
          {field('customerBackground', '客户背景', '补充客户背景信息')}
          {field('currentSituation', '现有系统', '现有系统、流程和使用情况')}
        </PresalesMoreFields>
      </fieldset>
    </form>
  </AppDialog>;
}

export function DiagramForm({ value, disabled, onChange, options }: FormProps<PresalesDiagramInput> & { options: string[] }) {
  const selected = value.selectedDiagramTypes;
  return <fieldset className="ps-fields" disabled={disabled} aria-label="图表设置">
    <fieldset className="ps-diagrams is-wide">
      <legend>图表类型</legend>
      {options.map(type => <label key={type}>
        <input type="checkbox" checked={selected.includes(type)} onChange={event => onChange({
          ...value, selectedDiagramTypes: event.target.checked ? [...selected, type] : selected.filter(item => item !== type),
        })} />
        <span>{type}</span>
      </label>)}
    </fieldset>
    <label className="is-wide"><span>图表重点</span>
      <textarea value={value.diagramFocus} maxLength={5000} placeholder="例如，标明系统边界和关键数据流向"
        onChange={event => onChange({ ...value, diagramFocus: event.target.value })} />
    </label>
    <details className="ps-more"><summary>Mermaid 绘图要求</summary>
      <div className="ps-fields"><label className="is-wide"><span>样式与布局</span>
        <textarea value={value.styleRequirements} maxLength={2000} onChange={event => onChange({ ...value, styleRequirements: event.target.value })} />
      </label></div>
    </details>
  </fieldset>;
}

export function PresentationForm({ value, disabled, onChange, options }: FormProps<PresalesPresentationInput> & { options: string[] }) {
  return <fieldset className="ps-fields" disabled={disabled} aria-label="汇报设置">
    <label><span>汇报类型</span>
      <select value={value.presentationType} onChange={event => onChange({ ...value, presentationType: event.target.value })}>
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>
    <label><span>页数范围</span>
      <input value={value.pageCount} maxLength={80} placeholder="例如，10–12 页" onChange={event => onChange({ ...value, pageCount: event.target.value })} />
    </label>
    <label><span>目标听众</span>
      <textarea value={value.audience} maxLength={2000} placeholder="参会部门及决策人员" onChange={event => onChange({ ...value, audience: event.target.value })} />
    </label>
    <label><span>汇报目标</span>
      <textarea value={value.presentationGoal} maxLength={3000} placeholder="希望听众确认的事项或下一步行动"
        onChange={event => onChange({ ...value, presentationGoal: event.target.value })} />
    </label>
    <PresalesMoreFields title="强调内容" values={[value.emphasis]}>
      <label className="is-wide"><span>汇报重点</span>
        <textarea value={value.emphasis} maxLength={5000} placeholder="例如，建设路径、投入产出和风险控制"
          onChange={event => onChange({ ...value, emphasis: event.target.value })} />
      </label>
    </PresalesMoreFields>
  </fieldset>;
}

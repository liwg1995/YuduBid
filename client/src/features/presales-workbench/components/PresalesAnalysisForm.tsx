import type { PresalesAnalysisInput } from '../types';
import PresalesMoreFields from './PresalesMoreFields';

export default function PresalesAnalysisForm({ value, onChange, disabled = false }: { value: PresalesAnalysisInput; disabled?: boolean; onChange: (value: PresalesAnalysisInput) => void }) {
  return (
    <fieldset className="ps-fields" disabled={disabled} aria-label="客户分析">
      <label className="is-wide">
        <span>分析重点</span>
        <textarea maxLength={60000} value={value.rawNotes} onChange={event => onChange({ ...value, rawNotes: event.target.value })}
          placeholder="例如，判断客户最迫切的需求和预算风险" />
      </label>
      <PresalesMoreFields title="补充客户情况" values={[value.knownSystems, value.businessPainPoints, value.stakeholders, value.constraints]}>
        <label>
          <span>现有系统</span>
          <textarea maxLength={60000} value={value.knownSystems} onChange={event => onChange({ ...value, knownSystems: event.target.value })}
            placeholder="系统、接口和部署环境" />
        </label>
        <label>
          <span>业务痛点</span>
          <textarea maxLength={60000} value={value.businessPainPoints} onChange={event => onChange({ ...value, businessPainPoints: event.target.value })}
            placeholder="主要问题、影响和优先级" />
        </label>
        <label>
          <span>关键人员</span>
          <textarea maxLength={60000} value={value.stakeholders} onChange={event => onChange({ ...value, stakeholders: event.target.value })}
            placeholder="决策人、技术负责人及各方诉求" />
        </label>
        <label>
          <span>项目约束</span>
          <textarea maxLength={60000} value={value.constraints} onChange={event => onChange({ ...value, constraints: event.target.value })}
            placeholder="预算、周期或合规要求" />
        </label>
      </PresalesMoreFields>
    </fieldset>
  );
}

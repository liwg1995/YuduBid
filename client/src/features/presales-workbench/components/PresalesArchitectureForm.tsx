import type { PresalesArchitectureInput } from '../types';
import PresalesMoreFields from './PresalesMoreFields';

export default function PresalesArchitectureForm({ value, onChange, disabled = false }: { value: PresalesArchitectureInput; disabled?: boolean; onChange: (value: PresalesArchitectureInput) => void }) {
  return (
    <fieldset className="ps-fields" disabled={disabled} aria-label="方案架构">
      <label>
        <span>方案范围</span>
        <textarea maxLength={8000} value={value.solutionScope} onChange={event => onChange({ ...value, solutionScope: event.target.value })}
          placeholder="本期覆盖的业务、系统与边界" />
      </label>
      <label>
        <span>技术路线</span>
        <textarea maxLength={8000} value={value.architecturePreferences} onChange={event => onChange({ ...value, architecturePreferences: event.target.value })}
          placeholder="例如，微服务架构、私有化部署" />
      </label>
      <PresalesMoreFields title="集成与交付要求" values={[value.integrationNotes, value.nonFunctionalRequirements, value.deliveryConstraints]}>
        <label>
          <span>系统集成</span>
          <textarea maxLength={8000} value={value.integrationNotes} onChange={event => onChange({ ...value, integrationNotes: event.target.value })}
            placeholder="对接系统、接口和数据流向" />
        </label>
        <label>
          <span>非功能需求</span>
          <textarea maxLength={8000} value={value.nonFunctionalRequirements} onChange={event => onChange({ ...value, nonFunctionalRequirements: event.target.value })}
            placeholder="性能、安全和可用性要求" />
        </label>
        <label className="is-wide">
          <span>交付约束</span>
          <textarea maxLength={8000} value={value.deliveryConstraints} onChange={event => onChange({ ...value, deliveryConstraints: event.target.value })}
            placeholder="工期、资源和上线窗口" />
        </label>
      </PresalesMoreFields>
    </fieldset>
  );
}

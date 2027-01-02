import type { PresalesResearchInput } from '../types';
import PresalesMoreFields from './PresalesMoreFields';

export default function PresalesResearchForm({ value, onChange, disabled = false }: { value: PresalesResearchInput; disabled?: boolean; onChange: (value: PresalesResearchInput) => void }) {
  return (
    <fieldset className="ps-fields" disabled={disabled} aria-label="调研准备">
      <label className="is-wide">
        <span>会议目标</span>
        <textarea maxLength={3000} value={value.meetingGoal} onChange={event => onChange({ ...value, meetingGoal: event.target.value })}
          placeholder="例如，确认需求优先级和下一步资料清单" />
      </label>
      <label>
        <span>会议时长</span>
        <input maxLength={120} value={value.timeBox} onChange={event => onChange({ ...value, timeBox: event.target.value })}
          placeholder="例如，90 分钟" />
      </label>
      <PresalesMoreFields title="参会人员与客户问题" values={[value.attendeeInfo, value.knownQuestions]}>
        <label>
          <span>参会人员</span>
          <textarea maxLength={5000} value={value.attendeeInfo} onChange={event => onChange({ ...value, attendeeInfo: event.target.value })}
            placeholder="参会部门、人员及职责" />
        </label>
        <label>
          <span>已知客户问题</span>
          <textarea maxLength={5000} value={value.knownQuestions} onChange={event => onChange({ ...value, knownQuestions: event.target.value })}
            placeholder="客户提出的疑问或顾虑" />
        </label>
      </PresalesMoreFields>
    </fieldset>
  );
}

import { useState } from 'react';
import { useToast } from '../../../shared/ui/ToastProvider';
import { AppDialog } from '../../../shared/ui';
import {
  officialDocumentTypes, officialDocumentTypeNotes, officialDocumentTemplates,
  type OfficialDocumentPromptInput as Input, type OfficialDocumentType,
} from '../../../shared/prompts/officialDocument';

const relations = ['上行', '下行', '平行', '面向公众'];
const defaultRelation = (type: OfficialDocumentType) =>
  officialDocumentTemplates.find(item => item.documentType === type)?.audienceRelation
  || (type === '宣传稿' ? '面向公众' : type === '调研报告' ? '上行' : '下行');

type Props = {
  input: Input;
  disabled: boolean;
  invalidFacts: boolean;
  onChange: (input: Input) => void;
};

export default function OfficialDocumentInputForm({ input, disabled, invalidFacts, onChange }: Props) {
  const { showToast } = useToast();
  const speaker = input.documentType === '讲话稿';
  const publicText = input.documentType === '宣传稿' || input.audienceRelation === '面向公众';
  function changeType(documentType: OfficialDocumentType) {
    // 切换文种时只跟随默认行文关系，保留用户自行指定的关系。
    const audienceRelation = input.audienceRelation === defaultRelation(input.documentType)
      ? defaultRelation(documentType) : input.audienceRelation;
    onChange({ ...input, documentType, audienceRelation });
  }
  return <fieldset className="od-form" aria-label="起草要素" disabled={disabled}>
    <div className="od-form-row">
      <label className="od-field">文种
        <select value={input.documentType} onChange={e => changeType(e.target.value as OfficialDocumentType)}>
          {officialDocumentTypes.map(type => <option key={type}>{type}</option>)}
        </select>
      </label>
      <label className="od-field">行文关系
        <select value={input.audienceRelation} onChange={e => onChange({ ...input, audienceRelation: e.target.value })}>
          {relations.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="od-field">主题
        <input value={input.scenario} maxLength={2000} placeholder="例如，开展年度安全生产检查"
          onChange={e => onChange({ ...input, scenario: e.target.value })} />
      </label>
    </div>
    <div className="od-form-row od-pair">
      <label className="od-field">{speaker ? '讲话人' : publicText ? '发布单位' : '发文单位'}
        <input value={input.issuer} maxLength={500} placeholder={speaker ? '姓名或职务' : '填写单位全称'}
          onChange={e => onChange({ ...input, issuer: e.target.value })} />
      </label>
      <label className="od-field">{speaker ? '听众' : publicText ? '发布对象' : '主送机关'}
        <input value={input.recipient} maxLength={800} placeholder={speaker || publicText ? '面向哪些人' : '接收公文的单位，可填写多个'}
          onChange={e => onChange({ ...input, recipient: e.target.value })} />
      </label>
    </div>
    <div className="od-field od-facts">
      <div className="od-line">
        <label htmlFor="od-facts">材料要点 <small>必填</small></label>
        <span><b className="yb-figure" data-tone={input.facts.length >= 60000 ? 'warning' : 'neutral'}>{input.facts.length.toLocaleString()}</b> / 60,000</span>
      </div>
      <textarea id="od-facts" value={input.facts} maxLength={60000} required aria-invalid={invalidFacts}
        onPaste={event => {
          const field = event.currentTarget;
          const length = field.value.length - (field.selectionEnd - field.selectionStart);
          if (event.clipboardData.getData('text/plain').length + length > field.maxLength) {
            event.preventDefault();
            showToast('材料最多可填 60,000 个字符。本次未粘贴，请精简后重试。', 'info');
          }
        }}
        aria-describedby="od-facts-hint" placeholder="写下或粘贴背景、具体事项、责任单位和完成时限。可以分条填写。"
        onChange={e => onChange({ ...input, facts: e.target.value })} />
      <span id="od-facts-hint" role={invalidFacts ? 'alert' : undefined}>
        {invalidFacts ? '请至少填写一项事实或工作要求，才能生成草稿。'
          : input.facts.includes('〔') ? '请将〔 〕中的占位内容换成实际信息。' : officialDocumentTypeNotes[input.documentType]}
      </span>
    </div>
  </fieldset>;
}

export function WritingOptions({ input, close, apply }: {
  input: Input; close: () => void; apply: (next: Input) => void;
}) {
  const [options, setOptions] = useState(input);
  return <AppDialog open onOpenChange={close} title="写作要求" cardClassName="od-dialog"
    actions={<>
      <button type="button" className="secondary-action" onClick={close}>取消</button>
      <button type="button" className="primary-action" onClick={() => {
        apply({ ...input, length: options.length.trim() || '约 800 字', tone: options.tone.trim() || '庄重、平实、克制',
          specialRequirements: options.specialRequirements, needTitle: options.needTitle, needSignature: options.needSignature });
        close();
      }}>应用</button>
    </>}>
    <div className="od-dialog-fields">
      <div className="od-form-row od-pair">
        <label className="od-field">篇幅
          <input value={options.length} placeholder="约 800 字" maxLength={200}
            onChange={e => setOptions({ ...options, length: e.target.value })} />
        </label>
        <label className="od-field">语气
          <input value={options.tone} placeholder="庄重、平实、克制" maxLength={500}
            onChange={e => setOptions({ ...options, tone: e.target.value })} />
        </label>
      </div>
      <label className="od-field">补充要求
        <textarea rows={4} maxLength={2000} placeholder="例如，保留小标题，按责任部门分条说明" value={options.specialRequirements}
          onChange={e => setOptions({ ...options, specialRequirements: e.target.value })} />
      </label>
      <div className="od-checks">
        <label><input type="checkbox" checked={options.needTitle}
          onChange={e => setOptions({ ...options, needTitle: e.target.checked })} />生成标题</label>
        <label><input type="checkbox" checked={options.needSignature}
          onChange={e => setOptions({ ...options, needSignature: e.target.checked })} />添加落款和日期</label>
      </div>
    </div>
  </AppDialog>;
}

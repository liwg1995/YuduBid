import { CheckCircledIcon, FileTextIcon, GlobeIcon, InfoCircledIcon, LightningBoltIcon } from '@radix-ui/react-icons';
import type { FileParserConfig } from '../../../shared/types';

const methods = [
  {
    id: 'local', name: '本地解析', tag: '推荐', icon: <FileTextIcon className="pref-teal" />,
    description: '适合 Word 和带文字层的 PDF，文件在本机处理。',
    limits: '无限制', formats: 'PDF、JPEG、PNG、DOCX、DOC、WPS、OFD', token: '无需', speed: '快', quality: '高', scan: '不支持',
  },
  {
    id: 'mineru-accurate-api', name: 'MinerU 精准解析', tag: '在线', icon: <GlobeIcon className="pref-blue" />,
    description: '适合扫描件，或本地解析未能正确识别的文档。',
    limits: '200 MB / 200 页', formats: 'PDF、JPEG、PNG、DOCX', token: '需要', speed: '慢', quality: '高', scan: '支持',
  },
  {
    id: 'mineru-agent-api', name: 'MinerU-Agent 轻量解析', tag: '在线', icon: <LightningBoltIcon className="pref-gold" />,
    description: '适合小文件临时解析，按 IP 限制请求频率。',
    limits: '10 MB / 20 页', formats: 'PDF、JPEG、PNG、DOCX', token: '无需', speed: '中等', quality: '中', scan: '效果有限',
  },
] as const;
const fields = [
  ['scan', '扫描件'], ['speed', '解析速度'], ['quality', '解析质量'], ['token', 'Token'],
  ['limits', '大小和页数上限'], ['formats', '支持格式'],
] as const;

export default function FileParserPreferences({ value, onChange }: {
  value: FileParserConfig; onChange: (patch: Partial<FileParserConfig>) => void;
}) {
  return (
    <section className="settings-page-section pref-section">
      <div className="pref-methods" role="radiogroup" aria-label="文件解析方式">
        {methods.map(method => (
          <label key={method.id} className="pref-method">
            <input type="radio" name="file-parser" value={method.id} checked={value.provider === method.id}
              aria-label={method.name} onChange={() => onChange({ provider: method.id })} />
            <span className="pref-method-head">
              {method.icon}<b>{method.tag}</b>
              {value.provider === method.id ? <CheckCircledIcon /> : <i />}
            </span>
            <strong>{method.name}</strong>
            <span className="pref-hint">{method.description}</span>
          </label>
        ))}
      </div>
      {value.provider === 'mineru-accurate-api' && (
        <label className="pref-group-box pref-row pref-token">
          <span className="pref-copy"><span className="pref-label">MinerU Token</span><span className="pref-hint">仅精准解析 API 需要填写</span></span>
          <input type="password" placeholder="请输入 MinerU Token" autoComplete="off" value={value.mineru_token || ''}
            onChange={event => onChange({ mineru_token: event.target.value })} />
        </label>
      )}
      <div>
        <h2 className="pref-section-heading">解析能力对比</h2>
        <div className="pref-group-box pref-compare" tabIndex={0} role="region" aria-label="解析能力对比">
          <table>
            <thead><tr><th scope="col">对比项</th>{methods.map(m => <th scope="col" key={m.id} data-current={value.provider === m.id}>{m.name}</th>)}</tr></thead>
            <tbody>{fields.map(([field, title]) => <tr key={field}>
              <th scope="row">{title}</th>
              {methods.map(m => <td key={m.id} data-current={value.provider === m.id}>
                <span className={field === 'scan' ? (m.scan === '支持' ? 'pref-teal' : 'pref-gold') : undefined}>{m[field]}</span>
              </td>)}
            </tr>)}</tbody>
          </table>
        </div>
        <p className="pref-notice"><InfoCircledIcon />使用在线解析时，文件将发送给 MinerU。敏感文档建议选择本地解析。</p>
      </div>
    </section>
  );
}

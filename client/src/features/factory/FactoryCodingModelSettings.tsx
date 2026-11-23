import { useEffect, useState } from 'react';
import type { FactoryCodingModelConfig } from '../../shared/types/factoryProjects';
import { useToast } from '../../shared/ui/ToastProvider';
const api = () => window.yibiao!.factory;
export default function FactoryCodingModelSettings({ onDirty, expanded = false }: { onDirty: (value: boolean) => void; expanded?: boolean }) {
  const { showToast } = useToast();
  const [saved, setSaved] = useState<FactoryCodingModelConfig>();
  const [form, setForm] = useState<FactoryCodingModelConfig>();
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = Boolean(saved && form && (JSON.stringify(saved) !== JSON.stringify(form) || key || clearKey));
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  useEffect(() => { let disposed = false; void api().codingModelGet().then((value) => { if (!disposed) { setSaved(value); setForm(value); } }).catch((error) => showToast(String(error), 'error')); return () => { disposed = true; }; }, [showToast]);
  async function save() {
    if (!form || !saved) return;
    setBusy(true);
    try {
      const value = await api().codingModelSave({ ...form, expectedRevision: saved.revision, apiKey: key || undefined, clearApiKey: clearKey });
      setSaved(value); setForm(value); setKey(''); setClearKey(false); showToast('编程模型配置已保存，全局模型未改变。', 'success');
    } catch (error) { showToast(error instanceof Error ? error.message : String(error), 'error'); } finally { setBusy(false); }
  }
  if (!form) return <p className="factory-field-hint">正在读取编程模型配置…</p>;
  return <details open={expanded || undefined} className="factory-panel factory-coding-model-settings"><summary>编程文本模型 · {saved?.mode === 'custom' ? saved.modelName : '沿用全局模型'}{dirty ? ' · 有未保存修改' : ''}</summary>
    <div className="factory-coding-model-body"><p className="factory-field-hint">独立配置用于软件工程 SOP 的文本模型节点，不更改全局文本模型，也不修改CLI配置。已启动的自定义模型流程沿用其配置版本。</p>
    <label>模型来源<select aria-label="编程模型来源" value={form.mode} disabled={busy} onChange={(event) => setForm({ ...form, mode: event.target.value as 'global' | 'custom' })}><option value="global">沿用全局文本模型</option><option value="custom">独立配置编程模型</option></select></label>
    {form.mode === 'custom' && <div className="factory-coding-model-grid"><label>服务类型<select aria-label="编程模型服务类型" value={form.provider} disabled={busy} onChange={(event) => setForm({ ...form, provider: event.target.value as 'custom' | 'ollama' })}><option value="custom">OpenAI 兼容接口</option><option value="ollama">Ollama（可不填密钥）</option></select></label><label>模型名称<input aria-label="编程模型名称" value={form.modelName} disabled={busy} placeholder="服务商提供的编程模型标识" onChange={(event) => setForm({ ...form, modelName: event.target.value })} /></label><label>服务地址<input aria-label="编程模型服务地址" value={form.baseUrl} disabled={busy} placeholder="https://example.com/v1" onChange={(event) => setForm({ ...form, baseUrl: event.target.value })} /></label><label>API Key<input type="password" aria-label="编程模型密钥" autoComplete="new-password" value={key} disabled={busy} placeholder={saved?.hasApiKey ? '已保存；留空保留现有密钥' : '填写服务密钥'} onChange={(event) => setKey(event.target.value)} /></label><label>最大输出 Token<input aria-label="编程模型输出上限" type="number" min={256} max={131072} value={form.outputLimit} disabled={busy} onChange={(event) => setForm({ ...form, outputLimit: Number(event.target.value) })} /></label><label>请求模式<select aria-label="编程模型请求模式" value={form.requestMode} disabled={busy} onChange={(event) => setForm({ ...form, requestMode: event.target.value as 'normal' | 'stream' })}><option value="normal">普通请求</option><option value="stream">流式传输（完整返回后处理）</option></select></label><label><input type="checkbox" checked={clearKey} disabled={busy} onChange={(event) => setClearKey(event.target.checked)} />清除当前密钥（需同时改用无需密钥的服务或填写新密钥）</label></div>}
    <div className="factory-coding-model-footer"><p className="factory-field-hint">密钥由客户端主进程保存，界面不回显已有密钥。</p><div className="factory-coding-model-actions"><button disabled={busy || !dirty} onClick={() => void save()}>保存编程模型配置</button><button disabled={busy || dirty} onClick={() => { setBusy(true); void api().codingModelTest().then((value) => showToast(value.message, 'success')).catch((error) => showToast(String(error), 'error')).finally(() => setBusy(false)); }}>测试已保存的模型</button></div></div></div>
  </details>;
}

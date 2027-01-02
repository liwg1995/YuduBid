import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FactoryCodingModelConfig } from '../../shared/types/factoryProjects';
import { useToast } from '../../shared/ui/ToastProvider';
const api = () => window.yibiao!.factory;
export default function FactoryCodingModelSettings({ onDirty, onBusy, expanded = false, scope, onSaved }: { onBusy?: (value: boolean) => void;  onDirty: (value: boolean) => void; expanded?: boolean; scope?: string; onSaved?: () => void }) {
  const { showToast } = useToast();
  const [saved, setSaved] = useState<FactoryCodingModelConfig>();
  const [form, setForm] = useState<FactoryCodingModelConfig>();
  const [key, setKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [manual, setManual] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryNote, setDiscoveryNote] = useState('填写连接信息后，获取服务提供的模型。');
  const discoveryVersion = useRef(0);
  const dirty = Boolean(saved && form && (JSON.stringify(saved) !== JSON.stringify(form) || key || clearKey));
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  const [failure, setFailure] = useState('');
  const read = useCallback(() => api().codingModelGet(scope), [scope]);
  const load = useFactoryResourceLoad(read, value => {
    const initial = scope ? { ...value, mode: 'custom' as const } : value;
    setSaved(initial);
    setForm(initial);
    setKey('');
    setClearKey(false);
    setManual(false);
  });
  useEffect(() => { onBusy?.(busy); }, [busy, onBusy]);
  useEffect(() => () => onBusy?.(false), [onBusy]);
  useEffect(() => { setFailure(''); }, [form, key, clearKey]);
  useEffect(() => {
    discoveryVersion.current++; setModels([]); setQuery(''); setDiscovering(false);
    setDiscoveryNote('填写连接信息后，获取服务提供的模型。');
    return () => { discoveryVersion.current++; };
  }, [scope, form?.mode, form?.provider, form?.baseUrl, key, clearKey]);
  async function discover() {
    if (!form) return;
    const version = ++discoveryVersion.current;
    setDiscovering(true); setDiscoveryNote('正在获取模型列表…');
    try {
      const result = await api().codingModelList({ scope, provider: form.provider, baseUrl: form.baseUrl, apiKey: key || undefined, clearApiKey: clearKey });
      if (version !== discoveryVersion.current) return;
      setModels(result.models); setDiscoveryNote(result.message); setQuery('');
      if (!result.success || !result.models.length) {
        setManual(true);
        if (!result.success) showToast(result.message, 'error');
      } else if (result.models.length === 1) {
        setForm(current => current && !current.modelName.trim() ? { ...current, modelName: result.models[0] } : current);
      }
    } catch (error) {
      if (version !== discoveryVersion.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setDiscoveryNote(message); setManual(true); showToast(message, 'error');
    } finally { if (version === discoveryVersion.current) setDiscovering(false); }
  }
  async function save() {
    if (!form || !saved) return;
    setBusy(true);
    setFailure('');
    try {
      const value = await api().codingModelSave({ ...form, scope, expectedRevision: saved.revision, apiKey: key || undefined, clearApiKey: clearKey });
      setSaved(value); setForm(value); setKey(''); setClearKey(false); onSaved?.(); showToast(scope ? '模型配置已保存，请检测连接后在角色中选择。' : '编程模型配置已保存，全局模型未改变。', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setFailure(message);
      showToast(message, 'error');
    } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    setFailure('');
    try {
      const result = await api().codingModelTest(scope);
      if (!result.success) throw new Error(result.message);
      const current = await api().codingModelGet(scope); setSaved(current); setForm(current); onSaved?.(); showToast(result.message, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setFailure(message);
      showToast(message, 'error');
    } finally { setBusy(false); }
  }
  if (load.loading || load.error || !form) return <FactoryReadState label="编程模型配置" {...load}/>;
  const visibleModels = models.filter(model => model.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const content = <div className="factory-coding-model-body"><div className="factory-coding-model-fields">
    <div className="factory-model-identity">{scope ? <label>配置名称<input aria-label="模型配置名称" value={form.name || ''} maxLength={80} disabled={busy} placeholder="例如：日常编程" onChange={event => setForm({ ...form, name: event.target.value })}/></label> : <label>模型来源<select aria-label="编程模型来源" value={form.mode} disabled={busy} onChange={event => setForm({ ...form, mode: event.target.value as 'global' | 'custom' })}><option value="global">沿用全局文本模型</option><option value="custom">独立配置编程模型</option></select></label>}
      <p className="factory-field-hint">{scope ? '可供多个角色复用。已有流程保留原模型快照。' : '仅用于软件工厂，不更改全局文本模型。'}</p></div>
    {form.mode === 'custom' && <>
      <section className="factory-model-section"><header><h3>连接服务</h3><p>填写服务地址与密钥，再获取模型列表。</p></header>
        <div className="factory-model-connection"><label>服务类型<select aria-label="编程模型服务类型" value={form.provider} disabled={busy} onChange={event => setForm({ ...form, provider: event.target.value as 'custom' | 'ollama' })}><option value="custom">OpenAI 兼容接口</option><option value="ollama">Ollama</option></select></label><label>服务地址<input aria-label="编程模型服务地址" value={form.baseUrl} disabled={busy} placeholder="https://example.com/v1" onChange={event => setForm({ ...form, baseUrl: event.target.value })}/></label></div>
        <label>API Key<input type="password" aria-label="编程模型密钥" autoComplete="new-password" value={key} disabled={busy} placeholder={saved?.hasApiKey ? '已保存，留空保留现有密钥' : form.provider === 'ollama' ? '本地服务可留空' : '填写服务密钥'} onChange={event => { setKey(event.target.value); if (event.target.value) setClearKey(false); }}/></label>
        {saved?.hasApiKey && <label className="factory-model-clear-key"><input type="checkbox" checked={clearKey} disabled={busy} onChange={event => { setClearKey(event.target.checked); if (event.target.checked) setKey(''); }}/>清除已保存的密钥</label>}
      </section>
      <section className="factory-model-section"><header className="factory-model-discovery-heading"><div><h3>选择模型</h3><p role="status">{discoveryNote}</p></div><button type="button" disabled={busy || discovering || !form.baseUrl.trim()} onClick={() => void discover()}>{discovering ? '正在获取…' : models.length ? '刷新模型' : '获取模型'}</button></header>
        {models.length > 0 && <><input type="search" aria-label="搜索可用模型" placeholder={`搜索 ${models.length} 个可用模型`} value={query} onChange={event => setQuery(event.target.value)}/><div className="factory-model-options" role="group" aria-label="可用模型">{visibleModels.map(model => <button type="button" key={model} disabled={busy} aria-pressed={form.modelName === model} onClick={() => { setForm({ ...form, modelName: model }); setManual(false); }}><span>{model}</span>{form.modelName === model && <small>已选择</small>}</button>)}{!visibleModels.length && <p className="factory-field-hint">没有匹配的模型，试试其他关键词。</p>}</div></>}
        {form.modelName && !manual && <p className="factory-model-selected">当前模型 <strong>{form.modelName}</strong></p>}
        <button type="button" className="factory-model-manual-toggle" aria-expanded={manual} onClick={() => setManual(!manual)}>{manual ? '收起手动填写' : '手动填写模型名称'}</button>
        {manual && <label>模型名称<input aria-label="编程模型名称" value={form.modelName} disabled={busy} placeholder="填写服务商提供的模型标识" onChange={event => setForm({ ...form, modelName: event.target.value })}/></label>}
      </section>
      <details className="factory-model-advanced"><summary>高级参数<span>接口、输出上限与请求模式</span></summary><div className="factory-coding-model-grid"><label>接口类型<select aria-label="编程模型接口类型" disabled={busy} value={form.apiProtocol || 'auto'} onChange={event => setForm({ ...form, apiProtocol: event.target.value as 'auto' | 'chat' | 'responses' })}><option value="auto">自动兼容</option><option value="chat">Chat Completions</option><option value="responses">Responses API</option></select></label><label>最大输出 Token<input aria-label="编程模型输出上限" type="number" min={256} max={131072} value={form.outputLimit} disabled={busy} onChange={event => setForm({ ...form, outputLimit: Number(event.target.value) })}/></label><label>请求模式<select aria-label="编程模型请求模式" value={form.requestMode} disabled={busy} onChange={event => setForm({ ...form, requestMode: event.target.value as 'normal' | 'stream' })}><option value="normal">普通请求</option><option value="stream">流式传输（完整返回后处理）</option></select></label></div></details>
    </>}
    </div><div className="factory-coding-model-footer"><small role={failure ? 'alert' : 'status'} className="factory-field-hint">{failure || (dirty ? '配置有修改，保存后请重新检测连接。' : saved?.tested ? '连接检测通过，可供角色选择。' : '保存配置后，检测模型连接。')}{!failure && '密钥仅在本地保存。'}</small><div className="factory-coding-model-actions"><button type="button" disabled={busy || dirty || !saved?.revision} onClick={() => void test()}>{busy ? '正在处理…' : '测试已保存的模型'}</button><button type="button" className="factory-primary" disabled={busy || discovering || !dirty || form.mode === 'custom' && !form.modelName.trim()} onClick={() => void save()}>{scope ? '保存模型配置' : '保存编程模型配置'}</button></div></div></div>;
  return expanded ? <section className="factory-panel factory-coding-model-settings">{content}</section> : <details className="factory-panel factory-coding-model-settings"><summary>文本模型配置</summary>{content}</details>;
}

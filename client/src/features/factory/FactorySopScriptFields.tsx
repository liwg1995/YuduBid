import type { FactorySopNode, FactorySopScript } from '../../shared/types/factoryRequirements';

export default function FactorySopScriptFields({ node, busy, update }: {
  node: FactorySopNode; busy: boolean; update: (action: (node: FactorySopNode) => void) => void;
}) {
  const config = node.script!;
  const set = (changes: Partial<FactorySopScript>) => update(value => { value.script = { ...value.script!, ...changes }; });
  return <div className="factory-sop-script-fields">
    <p className="factory-field-hint">按主线运行脚本，退出码为 0 后继续。运行日志自动形成阶段报告，并交给后续独立评审。</p>
    <label>脚本来源<select aria-label="标准流程脚本来源" value={config.mode||'file'} disabled={busy} onChange={event => set({ mode: event.target.value as 'inline'|'file' })}><option value="inline">在 标准流程 中编写</option><option value="file">使用源码中的脚本文件</option></select></label>
    <label>运行器<select aria-label="脚本运行器" value={config.runner} disabled={busy} onChange={event => set({ runner: event.target.value as FactorySopScript['runner'] })}>
      <option value="node">Node.js（客户端内置）</option><option value="python">Python（本机已安装）</option><option value="shell">Bash（本机已安装）</option>
    </select></label>
    {config.mode==='inline'?<label>脚本内容<textarea aria-label="标准流程脚本内容" rows={8} maxLength={32000} value={config.code||''} disabled={busy} placeholder="编写检查、测试或构建脚本" onChange={event=>set({code:event.target.value})}/><small className="factory-field-hint">随 标准流程 版本保存，不需要模型。Python 与 Bash 需在本机安装；Node.js 使用客户端内置运行时。</small></label>:<label>脚本路径<input aria-label="标准流程脚本路径" value={config.file} disabled={busy} maxLength={240} placeholder="source/scripts/check.cjs" onChange={event => set({ file: event.target.value })}/>
      <small className="factory-field-hint">相对于任务工作区；执行时须已存在。可由开发步骤生成，或从已有项目带入。</small>
    </label>}
    <label>参数<textarea aria-label="标准流程脚本参数" value={config.args.join('\n')} disabled={busy} rows={3} placeholder={'每行一个参数，例如：\n--check\n含空格的路径'} onChange={event => set({ args: event.target.value ? event.target.value.split('\n') : [] })}/>
      <small className="factory-field-hint">每行作为一个完整参数传入，无需添加引号。</small>
    </label>
    <label>超时（秒）<input aria-label="标准流程脚本超时" type="number" min={1} max={1800} value={config.timeoutSeconds} disabled={busy} onChange={event => set({ timeoutSeconds: Number(event.target.value) })}/></label>
    <p className="factory-field-hint">工作目录为 source/，在本机执行，可修改本任务副本。请使用可信脚本；不会传入模型密钥。失败按执行次数上限重试，停止会终止脚本进程。</p>
  </div>;
}

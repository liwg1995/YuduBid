import type { FactoryRequirement } from '../../shared/types/factoryRequirements';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
const names:Record<string,string>={idle:'未启动',starting:'等待服务就绪',ready:'服务就绪',stopping:'正在停止',stopped:'已停止',failed:'启动失败或服务退出',interrupted:'上次执行中断'};
export default function FactoryDevelopmentPreview({task,preview,busy,act}:{task:FactoryRequirement;preview:NonNullable<FactoryRequirement['previews']>[number];busy:boolean;act:(action:()=>Promise<void>)=>Promise<void>}){
 const {confirm}=useAppDialog();const api=window.yibiao!.factory,input={id:task.id,previewId:preview.id},status=preview.status||'idle';
 const run=task.workspace?.runs.find(item=>item.id===preview.development?.runId);
 return <div className="factory-development-preview"><span><strong>{task.nodes.find(node=>node.id===preview.nodeId)?.name} · 开发服务</strong><small>{preview.entry} · {names[status]||status}{preview.development?.port?' · 本机端口 '+preview.development.port:''}</small>{preview.development?.error&&<small role="status">{preview.development.error}</small>}<small>待个人复核、流程完成或停止后可启动；复核前请停止服务。会话最长30分钟。</small></span><div className="factory-actions">
 <button disabled={busy||['starting','ready','stopping'].includes(status)} onClick={()=>void act(async()=>{if(await confirm({title:'启动开发服务？',description:'执行本任务源码中的npm脚本，运行期间锁定工作区。请确认依赖已安装，通用脚本须读取HOST/PORT环境变量。',confirmLabel:'启动服务'}))await api.developmentPreviewStart(input);})}>启动开发服务</button>
 <button disabled={busy||status!=='ready'} onClick={()=>void act(async()=>{await api.requirementPreviewOpen(input);})}>打开开发预览</button>
 <button disabled={busy||!['starting','ready'].includes(status)} onClick={()=>void act(async()=>{await api.developmentPreviewStop(input);})}>停止开发服务</button></div>
 {run&&<details><summary>查看服务日志</summary><pre className="factory-project-log">{run.output||run.error||'等待服务输出…'}</pre></details>}</div>;
}

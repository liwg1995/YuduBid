import {useState} from 'react';
import type {FactoryRecoveryProposal} from '../../shared/types/factoryProjects';
import {isFactoryOutputLimit} from './factoryWorkflowStatus';
export default function FactoryRecoveryDecision({proposal,busy,onContinue,onStop,repeatedStall=false}:{proposal:FactoryRecoveryProposal;busy:boolean;repeatedStall?:boolean;onContinue:(answer:string)=>void;onStop:()=>void}){
 const [note,setNote]=useState(''),[delegate,setDelegate]=useState(Boolean(proposal.routineDecisionsDelegated));
 // Old persisted tasks may contain only the original fetch error.
 const connection=proposal.failureKind==='connection'||!proposal.modelGenerated&&/fetch failed|failed to fetch|network request failed|AI 请求超时|连接模型服务超时/.test(proposal.reason);
 const policy=delegate?' 后续常规问题可自行判断并继续，无需逐次询问；仅缺少用户独有信息或超出原任务范围时再询问。':proposal.routineDecisionsDelegated?' 后续常规问题不要自行判断，请先询问我。':'';
 const stalled=proposal.failureKind==='stalled';
 const outputLimited=isFactoryOutputLimit(proposal);
 const title=outputLimited?'模型输出达到上限':stalled?'执行受阻，已保留进度':connection?'模型连接暂时不可用':proposal.modelGenerated?'遇到执行问题，待你判定':'任务已暂停，可直接重试';
 const requiresAnswer=Boolean(proposal.userQuestion);
 const guidance=outputLimited?'可从检查点分段继续本批':stalled?'自动调整后仍无有效进展':connection?'连接恢复后可继续原任务':proposal.modelGenerated?'模型建议，尚未执行':'尚未取得有效模型建议';
 const resume=outputLimited?'从当前批次检查点分段继续。先核对已有文件和回执，每次只做一处局部修改或追加一小段报告。':connection?'请重试模型连接并从保留进度继续当前任务，先核对既有执行结果，不重放已完成的命令。':proposal.modelGenerated?'同意按上述处理建议继续当前任务。':'请从保留进度重试当前任务，先核对已有文件和执行结果。';
 const evidence=proposal.evidence,failure=evidence?.lastFailure;
 const label=outputLimited?'分段继续当前批':connection?'重试连接并继续':stalled?(repeatedStall?'重新核验处理条件':'带失败证据继续'):proposal.modelGenerated?'按建议继续':'重试当前任务';
 return <section className="factory-recovery-decision" aria-label="执行问题处理建议"><header><strong>{title}</strong><span>{guidance}</span></header><p className="factory-field-hint">已有文件与进度已保留，重试仍使用原来的操作权限。</p>
 {connection?<><p>本次请求没有取得可用的模型响应，任务因此暂停。补充业务要求无法修复连接问题。</p><p>{proposal.failureKind==='connection'?proposal.analysis:'现有记录不足以确定具体网络原因。请检查网络、代理以及模型服务是否可用，再重试连接。'}</p><details><summary>技术信息</summary><p>{proposal.reason}{proposal.diagnosticCode?' · '+proposal.diagnosticCode:''}</p></details></>:<><div><h4>发生了什么</h4><p>{proposal.reason}</p></div><div><h4>原因分析</h4><p>{proposal.analysis}</p></div><div><h4>建议处理方案</h4><ol>{proposal.steps.map((step,index)=><li key={index}>{step}</li>)}</ol></div><div><h4>影响与限制</h4><p>{proposal.impact}</p></div></>}
 {repeatedStall&&<p role="status">本批已续跑过。系统会核验是否有可用的新处理策略、源码变化或补充线索，再决定是否继续。</p>}
 {evidence&&(failure||evidence.repeatedReads.length>0)&&<details><summary>本轮停滞证据</summary>{failure&&<><p>{failure.script?'npm run '+failure.script:failure.command||failure.path||failure.action}{failure.exitCode!=null?' · 退出码 '+failure.exitCode:''}</p>{failure.output&&<pre>{failure.output}</pre>}</>}{evidence.repeatedReads.length>0&&<ul>{evidence.repeatedReads.map(item=><li key={item.path}>{item.path} · 读取 {item.count} 次</li>)}</ul>}</details>}
 <label>{proposal.userQuestion||'补充要求（可选）'}<textarea aria-label={proposal.userQuestion||'执行问题处理补充要求'} required={requiresAnswer} rows={2} maxLength={800} disabled={busy} value={note} onChange={event=>setNote(event.target.value)} placeholder={connection?'无需补充要求即可重试连接':outputLimited?'留空即可分段继续当前批':repeatedStall?'填入要尝试的新方向或更具体的失败线索':'如需调整处理方向，可在此填写'}/></label><label className="factory-recovery-delegate"><input type="checkbox" disabled={busy} checked={delegate} onChange={event=>setDelegate(event.target.checked)}/>后续常规问题由模型自行处理，必要选择再向我确认</label><footer><button type="button" disabled={busy} onClick={onStop}>暂停，保留进度</button>{note.trim()&&!outputLimited&&!requiresAnswer&&<button type="button" disabled={busy} onClick={()=>onContinue('请按以下补充要求调整方案后继续：'+note.trim()+policy)}>按补充要求继续</button>}<button type="button" className="factory-primary" disabled={busy||requiresAnswer&&!note.trim()} onClick={()=>onContinue(resume+(note.trim()?' 补充要求：'+note.trim():'')+policy)}>{busy?'正在提交…':requiresAnswer?'答复并继续':label}</button></footer></section>;
}

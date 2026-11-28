import type {FactoryConversation} from '../../shared/types/factoryConversations';
export default function FactoryConversationFailure({session}:{session:FactoryConversation}){
 if(!session.error)return null;
 const raw=session.errorDetail||session.error;
 const reason=/模型服务未能为当前账号分配|matched user group has no available model instance/i.test(session.error)?'模型暂不可用，请切换模型或检查配置。':/额度或调用频率已受限/.test(session.error)?'模型额度或频率受限，请稍后重试。':/最近消息或引用过多|上下文.*超过|超出上下文容量/.test(session.error)?'上下文过长，未能继续。':/未返回.*正文/.test(session.error)?'模型未返回有效内容。':/Expected property name|Unexpected token|in JSON at position|JSON.*position/i.test(session.error)?'模型返回格式有误，请重试。':session.error.split('\n').find(line=>line.trim())||'执行未完成。';
 const short=reason.length>160?reason.slice(0,160)+'…':reason,detail=raw!==short?raw:undefined;
 return <section className="factory-chat-failure" role="alert"><p><strong>未完成</strong><span>{short}</span></p>{(detail||session.modelInfo)&&<details><summary>详情</summary>{session.modelInfo&&<small>{session.modelInfo.model}</small>}{detail&&<pre>{detail}</pre>}</details>}</section>;
}

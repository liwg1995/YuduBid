const { parseModelResponse } = require('../utils/aiGatewayResponse.cjs');
// Protocol adapter only: permissions, retries, cancellation and request logging stay in aiService.
function endpoint(base,protocol){return base.replace(/\/+$/,'').replace(/\/(?:chat\/completions|responses)$/,'')+(protocol==='responses'?'/responses':'/chat/completions');}
function requestBody(chat){
 const body={model:chat.model,store:false,input:chat.messages.map(message=>({role:message.role,content:typeof message.content==='string'?message.content:message.content.map(part=>{if(part.type==='text')return {type:message.role==='assistant'?'output_text':'input_text',text:part.text};if(part.type==='image_url')return {type:'input_image',image_url:part.image_url.url,detail:part.image_url.detail||'auto'};throw Error('Responses接口不支持此消息内容类型。');})}))};
 if(chat.stream)body.stream=true;if(chat.max_completion_tokens||chat.max_tokens)body.max_output_tokens=chat.max_completion_tokens||chat.max_tokens;
 if(chat.temperature!==undefined)body.temperature=chat.temperature;if(chat.reasoning_effort)body.reasoning={effort:chat.reasoning_effort};
 if(chat.response_format){const {type,json_schema}=chat.response_format;body.text={format:type==='json_schema'?{type,...json_schema}:{type}};}
 return body;
}
function suggestsResponses(status,detail){return [400,404,405,410,422].includes(status)&&/responses/i.test(detail)&&/(chat\/completions|chat completions|接口|endpoint|api)/i.test(detail)&&/(停用|不支持|改用|请使用|使用|deprecated|disabled|unsupported|not support|use|only)/i.test(detail);}
function outputText(data){return typeof data.output_text==='string'?data.output_text:(data.output||[]).filter(item=>item.type==='message').flatMap(item=>item.content||[]).filter(part=>part.type==='output_text').map(part=>part.text||'').join('');}
function checked(data,content,reasoningChars=0){
 if(data.error||['failed','cancelled'].includes(data.status))throw Error(data.error?.message||'Responses请求未完成。');
 const limited=data.status==='incomplete'&&data.incomplete_details?.reason==='max_output_tokens';
 if(data.status==='incomplete'&&!limited)throw Error('Responses请求未完成：'+(data.incomplete_details?.reason||'未知原因'));
 const usage=data.usage?{...data.usage,prompt_tokens:data.usage.input_tokens,completion_tokens:data.usage.output_tokens,prompt_tokens_details:data.usage.input_tokens_details,completion_tokens_details:data.usage.output_tokens_details}:undefined;
 return {data:{...data,usage},content:outputText(data)||content||'',reasoningChars,finishReason:limited?'length':'stop'};
}
async function readResponse(response,onChunk,onDelta){
 let raw='',pending='',content='',reasoning='',terminal;let streaming=(response.headers.get('content-type')||'').includes('text/event-stream');
 function consume(line){if(!line.startsWith('data:'))return;const payload=line.slice(5).trim();if(!payload||payload==='[DONE]')return;const event=JSON.parse(payload);
  if(event.type==='error'||event.type==='response.failed')throw Error(event.message||event.error?.message||event.response?.error?.message||'Responses流式请求失败。');
  if(event.type==='response.output_text.delta')content+=event.delta||'';
  if(event.type==='response.reasoning_summary_text.delta')reasoning+=event.delta||'';
  if(['response.completed','response.incomplete','response.cancelled'].includes(event.type))terminal=event.response;
  onDelta?.({content,reasoning});
 }
 function append(text){raw+=text;if(!streaming&&/^(?:event:|data:)/.test(raw.trimStart())){streaming=true;pending=raw;}else if(streaming)pending+=text;if(streaming){const lines=pending.split(/\r?\n/);pending=lines.pop();for(const line of lines)consume(line);}}
 if(response.body?.getReader){const reader=response.body.getReader(),decoder=new TextDecoder();try{while(true){const {done,value}=await reader.read();if(done)break;onChunk?.();append(decoder.decode(value,{stream:true}));}append(decoder.decode());}catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}}else{append(await response.text());onChunk?.();}
 if(!streaming){const result=checked(parseModelResponse(raw, response.status));onDelta?.({content:result.content,reasoning:''});return result;}
 if(pending)consume(pending);if(!terminal)throw Error('Responses流式连接提前结束，未收到完成事件，请重试。');const result=checked(terminal,content,reasoning.length);onDelta?.({content:result.content,reasoning});return {...result,streamed:!!content.trim()};
}
module.exports={endpoint,requestBody,suggestsResponses,readResponse};

// Return only known diagnostic codes and fixed text; never copy provider URLs or credentials.
function modelConnectionIssue(error){
 const known={
  ENOTFOUND:['dns','模型服务地址无法解析','请核对模型服务地址，并检查当前网络或代理的域名解析。'],
  EAI_AGAIN:['dns','模型服务地址暂时无法解析','域名解析暂时失败，请检查网络或代理后重试。'],
  ECONNREFUSED:['unreachable','模型服务未接受连接','请确认服务地址和端口正确、本地模型服务已启动，或远程服务可访问。'],
  ENETUNREACH:['unreachable','当前网络无法访问模型服务','请检查网络连接及代理设置。'],
  EHOSTUNREACH:['unreachable','当前网络无法访问模型服务','请检查网络连接及代理设置。'],
  ECONNRESET:['disconnected','模型服务连接中断','连接在请求过程中被断开，请稍后重试，并检查代理或服务状态。'],
  EPIPE:['disconnected','模型服务连接中断','连接在请求过程中被断开，请稍后重试。'],
  UND_ERR_SOCKET:['disconnected','模型服务连接中断','连接在请求过程中被断开，请稍后重试。'],
  ETIMEDOUT:['timeout','连接模型服务超时','模型服务未及时响应，请检查网络、代理或服务状态后重试。'],
  UND_ERR_CONNECT_TIMEOUT:['timeout','连接模型服务超时','未能在规定时间内建立连接，请检查网络、代理或服务状态。'],
  UND_ERR_HEADERS_TIMEOUT:['timeout','等待模型服务响应超时','已发起请求，但服务未及时返回响应，请稍后重试。'],
  FACTORY_FIRST_RESPONSE_TIMEOUT:['timeout','等待模型首包超时','模型服务在时限内没有返回数据。该次回复未执行，可从检查点继续。'],
  UND_ERR_BODY_TIMEOUT:['timeout','接收模型回复超时','服务回复中断或等待时间过长，请稍后重试。'],
  CERT_HAS_EXPIRED:['certificate','模型服务证书已过期','请联系服务提供方更新证书，或核对系统时间。'],
  DEPTH_ZERO_SELF_SIGNED_CERT:['certificate','模型服务证书验证失败','请核对服务地址及证书配置，不要关闭证书验证。'],
  UNABLE_TO_VERIFY_LEAF_SIGNATURE:['certificate','模型服务证书验证失败','请核对服务地址及证书链配置。'],
 };
 const seen=new Set(),queue=[error];let network=error?.connectionIssue?.code==='NETWORK_REQUEST_FAILED';
 while(queue.length){const item=queue.shift();if(!item||seen.has(item))continue;seen.add(item);const code=String(item.connectionIssue?.code||item.code||'').toUpperCase();if(known[code]){const [category,title,analysis]=known[code];return {code,category,title,analysis};}
  if(/fetch failed|network request failed|failed to fetch|networkerror|socket hang up|连接模型服务超时|AI 请求超时/i.test(item.message||''))network=true;
  if(item.cause)queue.push(item.cause);if(Array.isArray(item.errors))queue.push(...item.errors);
 }
 return network?{code:'NETWORK_REQUEST_FAILED',category:'network',title:'暂时无法连接模型服务',analysis:'本次请求没有取得可用的模型响应。现有记录不足以确定是网络、代理还是服务端异常，需要检查连接；补充业务要求无法修复连接问题。'}:undefined;
}
module.exports={modelConnectionIssue};

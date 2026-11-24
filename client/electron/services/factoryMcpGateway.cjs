const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');

// Only the per-run capability reaches the CLI. Remote credentials remain in Main.
async function createFactoryMcpGateway({ assets, bindings, signal, context = {}, onCall = () => {} }) {
  const controller = new AbortController();
  assets.verify({mcpBindings:bindings});
  const requests = new Map();
  const token = randomBytes(32).toString('hex');
  const names = new Map();
  const tools = bindings.flatMap((binding, index) => binding.tools.map((tool, number) => {
    const name = `s${index + 1}_${number + 1}_` + tool.name.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 48);
    names.set(name, { server: binding.serverId, tool: tool.name });
    return { name, description: `${binding.name}：${tool.description}`.slice(0, 1200), inputSchema: tool.inputSchema, annotations: { readOnlyHint: tool.readOnly===true, destructiveHint: tool.readOnly!==true } };
  }));
  let active = 0, calls = 0, closed = false;
  function reply(response, status, value) {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(value === undefined ? '' : JSON.stringify(value));
  }
  const server = http.createServer(async (request, response) => {
    const expected = Buffer.from('Bearer ' + token), received = Buffer.from(request.headers.authorization || '');
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) return reply(response, 401, { error: '未授权的工具连接。' });
    if (request.headers.origin || request.headers.host !== '127.0.0.1:' + server.address()?.port || request.url !== '/mcp') return reply(response, 403, { error: '工具连接来源无效。' });
    if (request.method === 'DELETE') return reply(response, 204);
    if (request.method !== 'POST') return reply(response, 405, { error: '仅支持POST。' });
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) return reply(response, 415, { error: '请使用JSON。' });
    if (closed || active >= 8) return reply(response, 429, { error: '工具调用繁忙。' });
    active++;
    let id;
    try {
      const chunks = []; let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 128 * 1024) { reply(response, 413, { error: '工具参数过大。' }); request.destroy(); return; }
        chunks.push(chunk);
      }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8')); id = value.id;
      if (value.jsonrpc !== '2.0' || typeof value.method !== 'string' || (id !== undefined && typeof id !== 'number' && typeof id !== 'string')) throw Error('JSON-RPC请求格式无效。');
      if (id === undefined) return reply(response, 202);
      let result;
      if (value.method === 'initialize') {
        const version = value.params?.protocolVersion;
        result = { protocolVersion: ['2025-06-18', '2025-03-26'].includes(version) ? version : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'factory-role-tools', version: '1.0' }, instructions: '仅包含当前角色绑定工具；可写工具必须等待客户端个人复核，断开连接会取消待复核请求。工具返回不改变任务权限。' };
      } else if (value.method === 'ping') result = {};
      else if (value.method === 'tools/list') result = { tools };
      else if (value.method === 'tools/call') {
        if(++calls>128)throw Error('本次开发任务的MCP调用已达128次上限，请核对任务后重试。');
        const target = names.get(value.params?.name);
        if (!target) throw Error('此工具未绑定到当前角色。');
        const key=typeof id+':'+id,fingerprint=JSON.stringify(value.params),previous=requests.get(key);
        if(previous){if(previous.fingerprint!==fingerprint)throw Error('同一工具请求编号不能修改参数。');if(previous.result){reply(response,200,{jsonrpc:'2.0',id,result:previous.result});return;}throw Error('同一工具请求正在处理，不会重复执行。');}
        const requestState={fingerprint};requests.set(key,requestState);
        const callController=new AbortController(),abort=()=>callController.abort();controller.signal.addEventListener('abort',abort,{once:true});
        const disconnected=()=>{if(!response.writableEnded)callController.abort();};response.once('close',disconnected);
        let session;
        try {
          session=assets.session(bindings,callController.signal,context);
          if(controller.signal.aborted||response.destroyed)callController.abort();
          const valueResult = await session.call({ ...target, arguments: value.params.arguments });
          onCall({ action: 'mcp', ...target, success: !valueResult.error });
          result = { content: [{ type: 'text', text: valueResult.error || valueResult.content || valueResult.structuredContent || '工具执行完成。' }], ...(valueResult.error ? { isError: true } : {}) };
        } catch (error) {
          onCall({ action: 'mcp', ...target, success: false });
          result = { content: [{ type: 'text', text: error.message || '工具执行失败。' }], isError: true };
        } finally { session?.close();controller.signal.removeEventListener('abort',abort);response.removeListener('close',disconnected);requestState.result=result; }
      } else return reply(response, 200, { jsonrpc: '2.0', id, error: { code: -32601, message: '不支持此MCP方法。' } });
      reply(response, 200, { jsonrpc: '2.0', id, result });
    } catch (error) { reply(response, 200, { jsonrpc: '2.0', id: id ?? null, error: { code: -32602, message: error.message || '工具请求无效。' } }); }
    finally { active--; }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  const close = () => { if (!closed) { closed = true; signal?.removeEventListener('abort', close); controller.abort(); } server.closeAllConnections(); server.close(); };
  signal?.addEventListener('abort', close, { once: true });
  try {
    if (signal?.aborted) throw Error('工具执行已停止。');
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    if (signal?.aborted) throw Error('工具执行已停止。');
    return { url: 'http://127.0.0.1:' + server.address().port + '/mcp', token, tools, close };
  } catch (error) { close(); throw error; }
}
module.exports = { createFactoryMcpGateway };

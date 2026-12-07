const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const providers = ['git', 'github', 'gitlab', 'gitcode', 'gitee', 'gitea'];
function remoteTarget(value) {
  if (typeof value !== 'string' || !value || /[\r\n\0]/.test(value) || value.startsWith('-')) throw Error('仓库远程地址无效。');
  if (path.isAbsolute(value)) return { url: fs.realpathSync(value), platform: 'git' };
  let url; const scp = value.match(/^[\w.-]+@([\w.-]+):(.+)$/);
  try { url = scp ? new URL('ssh://git@' + scp[1] + '/' + scp[2]) : new URL(value); } catch { throw Error('仅支持HTTP(S)、Git SSH或本地远程仓库地址。'); }
  if (!['https:', 'http:', 'ssh:'].includes(url.protocol) || url.password || (url.protocol !== 'ssh:' && url.username) || url.search || url.hash) throw Error('远程仓库请使用不含凭据的HTTP(S)或Git SSH地址。');
  let repository; try { repository = decodeURIComponent(url.pathname).replace(/^\/+|\/+$/g, '').replace(/\.git$/, ''); } catch { throw Error('仓库路径编码无效。'); }
  if (!validRepository(repository, 1)) throw Error('仓库路径无效。');
  const platform = ({ 'github.com': 'github', 'gitlab.com': 'gitlab', 'gitcode.com': 'gitcode', 'gitee.com': 'gitee' })[url.hostname] || 'git';
  return { url: scp ? value : url.href, platform, host: url.hostname, repository, webUrl: (url.protocol === 'ssh:' ? 'https://' + url.hostname : url.origin), github: platform === 'github' ? repository : undefined };
}
function validRepository(value, minimum = 2) { return typeof value === 'string' && value.split('/').length >= minimum && value.split('/').every(part => part !== '.' && part !== '..' && /^[\p{L}\p{N}_.-]+$/u.test(part)); }
function baseUrl(value) { let url; try { url = new URL(value); } catch { throw Error('仓库服务地址无效。'); } if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('服务地址需为不含凭据或查询参数的HTTP(S)地址。'); return url.href.replace(/\/+$/, ''); }
function normalizeConnection(input, remote) {
  if (!providers.includes(input.provider)) throw Error('请选择受支持的平台类型。');
  const target = remoteTarget(remote); if (input.provider === 'git') return { provider: 'git', repository: target.repository || '' };
  if (!target.host) throw Error('本地远程仓库仅支持Git推送。');
  const webUrl = baseUrl(input.webUrl || target.webUrl); const web = new URL(webUrl);
  if (web.hostname !== target.host) throw Error('服务地址必须与已核对的Git仓库属于同一主机。');
  const repository = input.repository || target.repository;
  if (!validRepository(repository)) throw Error('请填写owner/repo或group/subgroup/repo格式的路径。');
  const prefixed = [decodeURIComponent(web.pathname).replace(/^\/+|\/+$/g, ''), repository].filter(Boolean).join('/');
  if (repository !== target.repository && prefixed !== target.repository) throw Error('API仓库路径与Git远程仓库不一致。');
  if (input.provider !== 'gitlab' && repository.split('/').length !== 2) throw Error('该平台的仓库路径应为owner/repo。');
  const publicApi = { github: ['github.com', 'https://api.github.com'], gitcode: ['gitcode.com', 'https://api.gitcode.com/api/v5'] };
  const defaults = { github: '/api/v3', gitlab: '/api/v4', gitee: '/api/v5', gitcode: '/api/v5', gitea: '/api/v1' };
  const official = publicApi[input.provider]; const apiBaseUrl = official?.[0] === web.hostname ? official[1] : webUrl + defaults[input.provider];
  return { provider: input.provider, webUrl, apiBaseUrl, repository, requestLabel: input.provider === 'gitlab' ? 'MR' : 'PR' };
}
function createFactoryScmProviders({ app, safeStorage, fetchImpl = fetch }) {
  const root = path.join(app.getPath('userData'), 'workspace', 'factory-scm-connections');
  const file = id => { if (!/^[a-f\d-]{36}$/i.test(id)) throw Error('连接编号无效。'); return path.join(root, id + '.json'); };
  function storage() { return safeStorage === undefined ? require('electron').safeStorage : safeStorage; }
  function save(input, remote, previousId) {
    const config = { ...normalizeConnection(input, remote), ...(input.projectId ? { projectId: input.projectId } : {}) }; let token = input.token;
    if (token !== undefined && (typeof token !== 'string' || token.length > 8192 || /[\r\n\0]/.test(token))) throw Error('访问令牌格式无效。');
    if (config.provider !== 'git' && !token && previousId) { const old = resolve(previousId); if (old.provider === config.provider && old.apiBaseUrl === config.apiBaseUrl && old.repository === config.repository) token = old.token; }
    let encryptedToken;
    if (config.provider !== 'git') {
      if (!token) throw Error('请填写此平台的访问令牌。Git推送仍使用本机Git登录。');
      const secure = storage(); if (!secure?.isEncryptionAvailable?.() || (process.platform === 'linux' && secure.getSelectedStorageBackend?.() === 'basic_text')) throw Error('系统密钥服务不可用，无法安全保存访问令牌。');
      encryptedToken = secure.encryptString(token).toString('base64');
    }
    const id = randomUUID(); fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(file(id), JSON.stringify({ ...config, remote: remoteTarget(remote).url, savedAt: new Date().toISOString(), encryptedToken }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    return { id, ...config, hasToken: Boolean(encryptedToken) };
  }
  function list(remote) {
    const target = remote === undefined ? undefined : remoteTarget(remote).url;
    if (!fs.existsSync(root)) return [];
    const values = [];
    for (const name of fs.readdirSync(root)) {
      if (!/^[a-f\d-]{36}\.json$/i.test(name)) continue;
      try {
        const { encryptedToken, remote: storedRemote, archived, ...config } = JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
        if (archived || target !== undefined && storedRemote !== target) continue;
        const normalized = normalizeConnection(config, storedRemote);
        values.push({ id: name.slice(0, -5), ...normalized, projectId: config.projectId, remote: storedRemote, savedAt: typeof config.savedAt === 'string' ? config.savedAt : undefined, hasToken: Boolean(encryptedToken) });
      } catch { /* 单个损坏连接不阻止其他连接展示。 */ }
    }
    const unique = new Map();
    for (const value of values.sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''))) {
      const key = JSON.stringify([value.remote, value.provider, value.apiBaseUrl, value.repository]);
      if (!unique.has(key)) unique.set(key, value);
    }
    return [...unique.values()];
  }
  function retire(id,exceptId) {
    const original=JSON.parse(fs.readFileSync(file(id),'utf8'));
    const key=value=>JSON.stringify([value.remote,value.provider,value.apiBaseUrl,value.repository]);
    for(const name of fs.readdirSync(root).filter(name=>/^[a-f\d-]{36}\.json$/i.test(name))){if(name===exceptId+'.json')continue;const target=path.join(root,name);const value=JSON.parse(fs.readFileSync(target,'utf8'));if(key(value)!==key(original))continue;fs.writeFileSync(target+'.tmp',JSON.stringify({...value,archived:true}),'utf8');fs.renameSync(target+'.tmp',target);}
  }
  function reuse(id, remote) {
    const value = JSON.parse(fs.readFileSync(file(id), 'utf8'));
    if(value.archived)throw Error('连接已移出管理列表，请重新选择。');
    if (value.remote !== remoteTarget(remote).url) throw Error('该连接不属于当前Git远程仓库，请重新配置。');
    const config = normalizeConnection(value, remote);
    return { id, ...config, hasToken: Boolean(value.encryptedToken) };
  }
  function resolve(id) { const { encryptedToken, ...config } = JSON.parse(fs.readFileSync(file(id), 'utf8')); let token; if (encryptedToken) { const secure = storage(); if (!secure?.isEncryptionAvailable?.()) throw Error('系统密钥服务不可用，无法读取访问令牌。'); token = secure.decryptString(Buffer.from(encryptedToken, 'base64')); } return { ...config, token }; }
  async function request(config, relative, { method = 'GET', body, signal } = {}) {
    const url = new URL(config.apiBaseUrl + relative); const headers = { Accept: 'application/json', 'User-Agent': 'Personal-Software-Factory' };
    if (config.provider === 'gitee') url.searchParams.set('access_token', config.token);
    else headers[config.provider === 'gitlab' ? 'PRIVATE-TOKEN' : 'Authorization'] = config.provider === 'gitlab' ? config.token : (config.provider === 'gitea' ? 'token ' : 'Bearer ') + config.token;
    let payload; if (body) { if (config.provider === 'gitee') { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(Object.fromEntries(Object.entries(body).map(([k,v]) => [k, String(v)]))).toString(); } else { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); } }
    let response; try { response = await fetchImpl(url, { method, headers, body: payload, redirect: 'manual', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000) }); } catch (error) { if (signal?.aborted) throw Error('仓库请求已停止。'); throw Error('平台API连接失败，请检查服务地址、网络和证书。'); }
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw Error('平台API发生重定向，已停止，请直接配置最终服务地址。'); }
    if (!response.ok) { await response.body?.cancel(); throw Error('平台API返回HTTP ' + response.status + '，请核对访问令牌、权限及仓库路径。'); }
    if (!response.body) throw Error('平台API没有返回JSON响应体。');
    const reader = response.body.getReader(); let length = 0; const chunks = [];
    try { while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 2 * 1024 * 1024) throw Error('平台API响应超过2MB，已停止。'); chunks.push(Buffer.from(value)); } return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (error) { await reader.cancel().catch(() => {}); throw Error(length > 2 * 1024 * 1024 ? '平台API响应超过2MB，已停止。' : '平台API未返回有效完整JSON。'); }
  }
  const repositoryPath = config => config.provider === 'gitlab' ? '/projects/' + encodeURIComponent(config.repository) : '/repos/' + config.repository.split('/').map(encodeURIComponent).join('/');
  async function test(id, signal) { const config = resolve(id); if (config.provider === 'git') return { available: true, message: '通用Git仅推送分支，不调用平台API。' }; const repo = await request(config, repositoryPath(config), { signal }); if (!repo || typeof repo !== 'object' || Array.isArray(repo) || (!repo.id && !repo.full_name && !repo.path_with_namespace)) throw Error('未取得有效的仓库信息。'); return { available: true, message: '平台连接与仓库访问通过；实际创建权限在提交时验证。' }; }
  function matches(item, value, config) { const source = item.head?.repo?.full_path || item.head?.repo?.full_name; if (source && source.toLowerCase() !== config.repository.toLowerCase()) return false; if (item.source_project_id && item.target_project_id && item.source_project_id !== item.target_project_id) return false; return (item.source_branch || item.head?.ref) === value.branch && (item.target_branch || item.base?.ref) === value.baseBranch; }
  function validatedUrl(config, result) { const value = result.web_url || result.html_url; let url; try { url = new URL(value); } catch { throw Error('平台未返回有效的合并请求地址，请核对后重试。'); } const web = new URL(config.webUrl); const prefix = decodeURIComponent(web.pathname).replace(/\/$/, '') + '/' + config.repository + '/'; if (url.origin !== web.origin || url.username || url.password || !decodeURIComponent(url.pathname).startsWith(prefix) || !/(?:pulls?|merge_requests)\/\d+\/?$/.test(url.pathname) || url.search || url.hash) throw Error('平台返回的合并请求地址与仓库不符。'); return url.href; }
  async function create(id, value, signal) {
    const config = resolve(id); if (config.provider === 'git') throw Error('通用Git没有PR/MR接口，请选择对应平台。');
    const endpoint = repositoryPath(config) + (config.provider === 'gitlab' ? '/merge_requests' : '/pulls');
    const isGitLab = config.provider === 'gitlab';
    for (let page = 1; page <= 20; page++) {
      const query = new URLSearchParams({ state: isGitLab ? 'opened' : 'open', page: String(page), [config.provider === 'gitea' ? 'limit' : 'per_page']: '100', [isGitLab ? 'target_branch' : 'base']: value.baseBranch });
      if (isGitLab) query.set('source_branch', value.branch); else if (config.provider === 'github') query.set('head', config.repository.split('/')[0] + ':' + value.branch);
      const items = await request(config, endpoint + '?' + query, { signal }); if (!Array.isArray(items)) throw Error('平台未返回有效的合并请求列表。');
      const found = items.find(item => matches(item, value, config)); if (found) { const head = found.head?.sha || found.sha || found.diff_refs?.head_sha; if (head && value.commit && head !== value.commit) throw Error('现有合并请求的提交与交付预览不一致，请在平台核对后重试。'); return { url: validatedUrl(config, found), draft: Boolean(found.draft || found.work_in_progress) }; }
      if (items.length < 100) break; if (page === 20) throw Error('合并请求列表超过核对上限，请先在平台确认，避免重复创建。');
    }
    const title = isGitLab ? 'Draft: ' + value.title : value.title;
    const body = isGitLab ? { title, source_branch: value.branch, target_branch: value.baseBranch, description: value.body, remove_source_branch: false } : { title, head: value.branch, base: value.baseBranch, body: value.body, ...(config.provider !== 'gitea' ? { draft: true } : {}), ...(config.provider === 'gitcode' ? { inner_issue_nums: '' } : {}) };
    const result = await request(config, endpoint, { method: 'POST', body, signal });
    return { url: validatedUrl(config, result), draft: Boolean(result.draft || result.work_in_progress || (isGitLab && /^Draft:/i.test(result.title || ''))) };
  }
  async function status(id, value, signal) {
    const config = resolve(id);
    if (config.provider === 'git') throw Error('通用Git没有PR/MR状态接口。');
    const url = validatedUrl(config, { html_url: value.pullRequestUrl });
    const number = new URL(url).pathname.match(/\/(\d+)\/?$/)[1];
    const result = await request(config, repositoryPath(config) + (config.provider === 'gitlab' ? '/merge_requests/' : '/pulls/') + number, { signal });
    if (validatedUrl(config, result) !== url || !matches(result, value, config)) throw Error('平台返回的合并请求与交付分支不一致。');
    const state = result.merged === true || result.merged_at || result.state === 'merged' ? 'merged' : ['closed', 'close'].includes(result.state) ? 'closed' : ['open', 'opened'].includes(result.state) ? 'open' : undefined;
    if (!state) throw Error('平台返回了无法识别的合并请求状态。');
    const headCommit = result.head?.sha || result.sha || result.diff_refs?.head_sha;
    return { state, draft: Boolean(result.draft || result.work_in_progress || (config.provider === 'gitlab' && /^Draft:/i.test(result.title || ''))), ...(headCommit ? { headCommit, matchesPreview: headCommit === value.commit } : {}) };
  }
  return { save, resolve, list, retire, reuse, test, create, status };
}
module.exports = { providers, remoteTarget, normalizeConnection, createFactoryScmProviders };

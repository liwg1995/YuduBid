// 选图、模型取材与校验共用本节材料。保留 SQL 标识符、计量表达式和表格列边界。
const { figureBlocks } = require('../../src/shared/utils/figureDocument.mjs');
const { expansionText } = require('../../src/shared/utils/expansionText.mjs');

function drawingText(value) {
  let raw = String(value || '');
  for (const block of figureBlocks(raw).reverse()) {
    raw = raw.slice(0, block.start) + '\n' + raw.slice(block.tableEnd);
  }
  raw = raw.replace(/^ {0,3}(\x60{3,}|~{3,})[ \t]*(?:mermaid|html)\b[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*\r?$/gim, '\n')
    .replace(/(\d)\s*[*＊]\s*(?=\d)/g, '$1×')
    .replace(/^[ \t]*\|[ \t:|-]+\|[ \t]*$/gm, '')
    .replace(/^[ \t]*\||\|[ \t]*$/gm, '')
    .replace(/\|/g, ' ： ');
  return expansionText(raw, true).trim();
}

// 本节简写的编号条款可能在其他小节才列全适用条件。只取同编号且有相同主题词的限定句。
function withConditions(text, outline) {
  if (!outline?.length) return text;
  const ids = /(?<![A-Za-z0-9])(?:[A-Z]{1,5}-?\d{1,5})(?![A-Za-z0-9])/g;
  const mentions = new Map();
  const sections = s=>s.split(/[。；;\n]/);
  for (const line of sections(text)) {
    for (const id of line.match(ids) || []) {
      if (!mentions.has(id)) mentions.set(id, new Set());
      for (const word of line.matchAll(/(?=([\u4e00-\u9fff]{3}))/g)) mentions.get(id).add(word[1]);
    }
  }
  // 数量无上限的承诺常在摘要中省掉编号。仅补充同一故障、同一结果的资源前提。
  const availability = /任意数量[^。；\n]{0,12}宕机[^。；\n]{0,36}稳定/;
  const needsLimit = availability.test(text);
  if (!mentions.size && !needsLimit) return text;
  let condition;
  const notes = new Set();
  function visit(items) {
    for (const item of items || []) {
      if (notes.size >= 6 && (!needsLimit || condition)) break;
      const body = item.content || '';
      if (/前提|条件下|仅当|不含|除外/.test(body)) {
        for (const line of sections(drawingText(body))) {
          if (line.length > 220 || !/前提|条件下|仅当|不含|除外/.test(line) || text.includes(line)) continue;
          if (needsLimit && !condition && availability.test(line) && /满足.{0,12}资源/.test(line))
            condition = line.trim();
          if (notes.size >= 6) continue;
          const codes = line.match(ids) || [];
          if (codes.length !== 1 || !mentions.has(codes[0])) continue;
          if ([...mentions.get(codes[0])].some(word=>line.includes(word))) notes.add(line.trim());
          if (notes.size >= 6 && (!needsLimit || condition)) break;
        }
      }
      if (item.children) visit(item.children);
    }
  }
  visit(outline);
  if (condition) return text+'\n同一稳定性指标的适用前提（仅用于校核，不增加其他主题）\n'+[...new Set([condition,...notes])].join('\n');
  return notes.size ? text+'\n同编号条款的限定条件（仅用于校核本节同一指标，不增加其他主题）\n'+[...notes].join('\n') : text;
}

const compact = text => text.normalize('NFKC').replace(/\s/g, '');
const literal = text => text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');

// 仅使用同一句中有方向的谓词或同一表格行的收发列。参与方共同出现不代表存在调用。
function checkTrainingGate(draft, source) {
  if (!/问对[^。\n]{0,90}审核[^。\n]{0,70}(?:训练集|有监督数据|微调)/.test(source)) return;
  const rows = draft.items?.[0]?.from ? draft.items : draft.messages || draft.links;
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const [a,b,label] = Array.isArray(row) ? row : [row.from,row.to,row.label];
    if (/问对/.test(a) && /模型训练|训练集|微调/.test(b) &&
        !/审核|审定|审验/.test([a,b,label,row.detail].join('')))
      throw Error('正文中的问对需审核后才用于训练，请在该连线上明确审核前提。');
  }
}

function checkExchangeTable(draft, source) {
  if (draft.kind !== 'moduleExchange' && draft.type !== 'moduleExchange') return;
  const records = [];
  let header;
  for (const line of source.split(/\r?\n/)) {
    const cells = compact(line).replace(/\*\*/g,'').replace(/^\||\|$/g,'').split(/[|:]/);
    const from = cells.findIndex(s=>/^(?:发送方|发起方|源模块|调用方)$/.test(s));
    const to = cells.findIndex(s=>/^(?:接收方|承接方|目标模块|被调用方)$/.test(s));
    if (from>=0 && to>=0) {
      header = {from,to, count:cells.length, action:cells.findIndex(s=>/^(?:交互链路|交互名称|消息名称|交互事项|交互类型)$/.test(s))};
    } else if (header && header.count===cells.length) {
      const a=cells[header.from], b=cells[header.to];
      if (a && b && !/^[-:]+$/.test(a)) records.push({a,b,action:cells[header.action]});
    } else if (line.trim()) header=undefined;
  }
  const links = draft.links || draft.items.map(r=>[r.from,r.to,r.label]);
  const matches = (cell,name)=>cell===name || cell.split('、').includes(name);
  for (const [from,to,label] of links) {
    const rows = records.filter(r=>r.action && r.action.length>=3 && compact(label).includes(r.action));
    for (const action of new Set(rows.map(r=>r.action))) {
      if (!rows.some(r=>r.action===action && matches(r.a,compact(from)) && matches(r.b,compact(to))))
        throw Error('交互“'+action+'”的端点应与收发表同一行一致，请保留原名及方向。不要将部分接收方扩大为全部，也不要合并不同交接。');
    }
  }
}

function messageDirections(source, actors) {
  const names = [...new Set(actors.map(compact))].filter(Boolean).sort((a, b) => b.length - a.length);
  const found = new Set();
  const has = (a, b) => found.has(compact(a) + '\0' + compact(b));
  if (names.length < 2) return has;
  const actor = new RegExp(names.map(literal).join('|'), 'g');
  const add = (a, b) => found.add(a + '\0' + b);
  let table;
  for (const line of source.split(/\r?\n/)) {
    const text = compact(line).replace(/\*\*/g, '');
    // drawingText 将 Markdown 的列分隔符转换为全角冒号。
    const cells = text.replace(/^\||\|$/g, '').split(/[|:]/);
    const from = cells.findIndex(s => /^(?:发送方|发起方|源模块|调用方)$/.test(s));
    const to = cells.findIndex(s => /^(?:接收方|承接方|目标模块|被调用方)$/.test(s));
    if (from >= 0 && to >= 0) {
      table = { from, to, count: cells.length };
      continue;
    }
    if (table && cells.length === table.count) {
      const a = cells[table.from], b = cells[table.to];
      if (names.includes(a) && names.includes(b)) add(a, b);
      continue;
    }
    if (text) table = undefined;
    for (const part of text.split(/[。!?;,]/)) {
      if (/(?:禁止|不得|无需|不允许|不支持|不可|不向|未向|不能|并非|不由)/.test(part)) continue;
      const hits = [...part.matchAll(actor)];
      for (let i = 1; i < hits.length; i++) {
        const left = hits[i - 1], right = hits[i];
        const a = left[0], b = right[0];
        const gap = part.slice(left.index + a.length, right.index);
        const tail = part.slice(right.index + b.length);
        if (/^(?:←|<-)$/.test(gap) ||
            (/^从$/.test(gap) && /^(?:获取|接收|读取|提取|拉取)/.test(tail)) ||
            (/^(?:由|被)$/.test(gap) && /^(?:调用|访问|触发)/.test(tail))) {
          add(b, a);
        } else if (/^(?:→|->|向|发送到|发送至|调用|上报至|传输至|转发至|推送至|返回给|同步至|接入|请求|提交至|提交给|反馈至|移交给|回传至)$/.test(gap) ||
                   /^(?:将|把)[^不未]{1,24}(?:发送|提交|推送|返回|反馈|转发|回传|传输|移交)[至给到]$/.test(gap) ||
                   (/^为$/.test(gap) && /^提供/.test(tail))) {
          add(a, b);
        }
      }
    }
  }
  return has;
}

// 设备枚举不代表接线。逐句解析上下联、串接和并列邻居，两种格式共用同一份关系。
function physicalLinks(names, source) {
  const devices = [...new Set(names.map(compact))].sort((a,b) => b.length-a.length);
  const node = new RegExp(devices.map(name =>
    (/^[a-z\d]/i.test(name) ? '(?<![a-zA-Z0-9_-])' : '') + literal(name) +
    (/[a-z\d]$/i.test(name) ? '(?![a-zA-Z0-9_]|-(?!>))' : '')).join('|'), 'g');
  const pairs = new Map();
  const key = (a,b) => a + '\0' + b;
  function add(a,b,dir) {
    pairs.set(key(a,b), dir);
    pairs.set(key(b,a), -dir);
  }
  for (const line of source.split(/[。！？；;\n]/)) {
    const part = compact(line);
    const hits = [...part.matchAll(node)];
    let leaders = [], direction;
    for (let i=1; i<hits.length; i++) {
      const left=hits[i-1], right=hits[i], a=left[0], b=right[0];
      const gap = part.slice(left.index+a.length,right.index);
      const tail = part.slice(right.index+b.length);
      const denied = /(?:不允许|禁止|不得|取消|无需|不涉及|不支持|不包含|不采用)[^,]*$/.test(part.slice(0,left.index));
      if (!denied && /^(?:、|和|及|以及|与)$/.test(gap)) {
        if (gap==='与' && /^(?:相连|直连|互联|连接|对接)/.test(tail)) add(a,b,0);
        else if (direction !== undefined) {
          for (const name of leaders) add(name,b,direction);
        } else leaders.push(a);
        continue;
      }
      const verb = gap.match(/^(,|并|且|同时|并且)?(?:分别|均|通过光纤|直接|双链路)?(双上联|上联|下联|直连|连接|互联|相连|接入|对接|双归属|→|↔|->|—)(?:到|至|于|:)?$/);
      if (!verb || denied) {
        leaders = [];
        direction = undefined;
        continue;
      }
      if (direction === undefined) leaders.push(a);
      else if (!verb[1]) leaders = [a];
      direction = /上联|双归属/.test(verb[2]) ? 1 : verb[2] === '下联' ? -1 : 0;
      for (const name of leaders) add(name,b,direction);
    }
  }
  return (from,to,dir=0) => {
    const found = pairs.get(key(compact(from),compact(to)));
    return found !== undefined && (!dir || !found || dir === found);
  };
}

function checkNetwork(draft, source) {
  const links = draft.hub ? [
    ...draft.upstream.map(name => [draft.hub,name,1]),
    ...draft.downstream.map(name => [draft.hub,name,-1]),
  ] : draft.links;
  const linked = physicalLinks(links.flatMap(([a,b]) => [a,b]), source);
  const tiers = new Map(draft.tiers?.flatMap((tier,i) => tier.items.map(name => [name,i])));
  for (const [a,b,dir] of links) {
    const expected = draft.hub ? dir : draft.tiers ? Math.sign(tiers.get(a)-tiers.get(b)) : 0;
    if (!linked(a,b,expected)) throw Error('网络拓扑的设备、直接连接或上下联方向缺少正文依据，请逐条核对。');
  }
}

// 只核对可识别的量值，不把节点序号、图题编号或画布尺寸作为技术参数。
const quantity = /(?<![\d.])\d+(?:\.\d+)?(?:×\d+(?:\.\d+)?)*(?:%|[TGMK]i?B(?:ps|\/s)?|[TGMK]bps|QPS|ms|毫秒|秒|分钟|小时|万次|台|套|万元|千瓦|兆瓦)(?![A-Za-z])/g;
// 回到某一局部步骤、并发分支中的回退，都不等于整图可以首尾相连。
function hasCycleEvidence(source) {
  return /(?:返回至|回到|回流至?|重新进入|再次进入|反馈至|反馈到|反馈回|回写至|重走|重新执行)[^，。；\n]{1,22}|循环执行|持续改进|[—→][^。；\n]{1,25}[—→][^。；\n]{1,18}[”」]?(?:的)?闭环/.test(source);
}

// 保留项目原文明确命名的循环。其他自动闭环必须能找到回到起点的原句。
// 这里只决定是否采用带回边的版式，节点内容仍须经过正文复核。
function supportsReturn(items, source) {
  const first = compact(items[0].label);
  const text = compact(source);
  const stems = first.match(/[\u4e00-\u9fff]{2,}|[a-z0-9]+/gi) || [];
  for (const m of text.matchAll(/(?:回到|返回至?|回流至?|重新进入|再次进入|反馈至|反馈到|反馈回|回写至|重走|重新执行|反哺|重新启动)([^,。;!?\n]{1,18})/g)) {
    if (stems.some(s=>m[1].includes(s) || (s.length>=4 && m[1].includes(s.slice(0,3))))) return true;
  }
  return [...text.matchAll(/([^,。;!?“”「」]{3,100})[”」]?(?:的)?闭环/g)].some(m=>{
    const steps = m[1].split(/—+|→|->/);
    const start = steps.indexOf(first);
    return start>=0 && steps.length===items.length &&
      items.every((row,i)=>steps[(start+i)%steps.length]===compact(row.label));
  });
}

// 编号的主题归属以清单和明细相互印证。两处矛盾时不能由配图替正文选择归属。
function checkTopicAssignments(draft, source) {
  if (!source.includes('主题')) return;
  const topics = new Map();
  for (const [,name,codes] of source.matchAll(/([\u4e00-\u9fff]{2,14})主题[（(]([A-Z\d、，,\s-]+)[）)]/g)) {
    for (const code of codes.match(/[A-Z]{1,5}-?\d{1,5}/g) || []) topics.set(code,name);
  }
  if (!topics.size) return;
  const names = new Set(topics.values());
  const shown = JSON.stringify(draft);
  for (const row of source.split('\n')) {
    const [code,,name] = row.trim().split(/\s+[：:]\s+/,3);
    const theme = topics.get(code);
    if (!theme || theme===name || !names.has(name)) continue;
    if (new RegExp('(?<![A-Za-z0-9])'+literal(code)+'(?![A-Za-z0-9])').test(shown) &&
        (shown.includes(theme) || shown.includes(name)))
      throw Error('正文主题清单与明细表对 '+code+' 的归属不一致，请避开该编号，改选无争议的条目。');
  }
}

function checkParameters(draft, source, material = source) {
  checkTopicAssignments(draft,source);
  if (/满足.{0,12}资源/.test(material) && /任意数量[^。；\n]{0,12}宕机[^。；\n]{0,36}稳定/.test(material)) {
    for (const row of draft.rows || draft.items || []) {
      const statement = JSON.stringify(row);
      if (/任意数量.{0,16}宕机.{0,36}稳定/.test(statement) && !/资源/.test(statement))
        throw Error('节点宕机不影响稳定性的承诺须在同一项注明满足业务资源的前提，或选取其他完整要点。');
    }
  }
  if (Array.isArray(draft.items) && draft.items.length >= 2 && draft.items[0]?.label) {
    const first = compact(draft.items[0].label);
    const last = compact(draft.items.at(-1).detail || '');
    if (first.length >= 2 && new RegExp('(?:闭环回|回到|返回|重新进入)(?:到|至)?'+literal(first)).test(last)
        && !supportsReturn(draft.items, source))
      throw Error('末项说明无依据地返回首项，请只写本步实际结果，不添加回到起点的描述。');
  }
  checkTrainingGate(draft,source);
  if (draft.kind === 'rack' && draft.items.some(row=>/数据卷|镜像仓库|虚拟机|命名空间|容器实例/.test(row.label) &&
      !/服务器|设备|一体机|存储柜|阵列/.test(row.label)))
    throw Error('机柜设备图只能展示实体设备，不能将逻辑卷、软件服务画作上架硬件。');
  // 多列流程的实际连线是纵向的。表格各行分别列举一条路径时，禁止按原表直接连列。
  if (draft.type === 'flow' && draft.rows?.length > 1) {
    const lines = source.split(/\n/).map(compact);
    const last = draft.rows.at(-1).items;
    if (last.length===1 && lines.some(line=>{
      const name = compact(last[0]);
      const pos = line.indexOf(name);
      return pos>=0 && /(?:作为|属于|是)(?:可选|辅助|独立)(?:功能|步骤|环节|能力|操作)/.test(line.slice(pos,pos+35));
    })) throw Error('可选或辅助功能不应成为流程的必经出口，请区分主流程和辅助能力。');
    const multi = draft.rows.filter(row=>row.items.length > 1);
    const clauses = source.split(/[。；;\n]/).map(compact);
    const ordered = multi.some(row=>clauses.some(line=>{
      if (!/依次|先后|按顺序|→|->/.test(line)) return false;
      const positions = row.items.map(name=>line.indexOf(compact(name)));
      return positions.every((pos,i)=>pos>=0 && (!i || pos>positions[i-1]));
    }));
    if (ordered)
      throw Error('正文依次执行的步骤不能放在同一行并发，请将其逐步拆成单节点行。');
    const owners = draft.rows.map(({items}) => !Array.isArray(items) || items.length < 2 ? -1 :
      lines.findIndex(line => items.every(name=>line.includes(compact(name)))));
    if (owners.every(i=>i>=0) && new Set(owners).size===owners.length &&
        owners.every(i=>/[→]|(?:、|；|->).*(?:、|；|->)/.test(lines[i])) &&
        !/按列|纵向|各列分别/.test(source))
      throw Error('原文逐行描述多条独立路径，流程图会按列向下连线。请选择其中一条逐步展开，或用无箭头的分组图。');
  }
  // 逻辑隔离和数据准入是不同要求。不能用“按需导入”代替原文的双重限制。
  if (/按密级(?:和|及|与)权限(?:规则)?[^。；\n]{0,32}导入[^。；\n]{0,18}副本/.test(source)) {
    const shown = compact(JSON.stringify(draft));
    // “从某侧导入”中该侧是来源，省略介词可能把它变成执行方。
    for (const [,origin] of source.matchAll(/(?:从|自)([\u4e00-\u9fff]{2,10}侧)导入(?:独立)?副本/g)) {
      const reversed = new RegExp('(?<!从|自|来源[:：]?)' + origin + '(?:按(?:照)?密级[、和与及]?权限(?:规则)?)?导入(?:独立)?副本');
      if (reversed.test(shown)) throw Error('图中导入方向不清，请保留正文中的“从' + origin + '导入”，不能将数据来源写成导入方。');
    }
    if (/导入[^"。；]{0,12}副本|副本[^"。；]{0,6}导入|验证数据(?:按需)?导入/.test(shown) &&
        (!shown.includes('密级') || !/权限|授权/.test(shown)))
      throw Error('验证数据副本导入须同时注明正文中的密级与权限规则，不能省略其中一项。');
  }
  const values = text => compact(text.replace(/[\r\n]+/g,';').replace(/(\d)\s+(?=\d)/g,'$1;')).replace(/(\d)[*xX](?=\d)/g,'$1×').match(quantity) || [];
  const known = new Set(values(source));
  // 相同量值也可能是不同边界。正文只有一种明确比较关系时，不能改成另一种或丢掉限定。
  const limits = new Map();
  function thresholds(text, apply) {
    const normalized = compact(text).replace(/不大于|不高于|不超过|至多|<=/g,'≤')
      .replace(/不小于|不低于|不少于|至少|>=/g,'≥').replace(/大于|高于/g,'>').replace(/小于|低于/g,'<');
    for (const m of normalized.matchAll(quantity)) {
      const before = normalized[m.index-1];
      const suffix = normalized.slice(m.index+m[0].length);
      const sign = /[<>≥≤]/.test(before || '') ? before : /^(?:以内|以下|内)/.test(suffix) ? '≤' : /^以上/.test(suffix) ? '≥' : '';
      apply(m[0],sign);
    }
  }
  thresholds(source,(key,sign)=>{
    if (!limits.has(key)) limits.set(key,new Set());
    limits.get(key).add(sign);
  });
  // “分”也可以是评分单位，不能在压缩标签时把分钟改成分。
  const normalizedSource = compact(source).replace(/(\d)[*xX](?=\d)/g,'$1×');
  // 服务时段不单独构成承诺。数字相同而服务期不同的，交给正文复核区分。
  const periods = new Map();
  for (const m of normalizedSource.matchAll(/(质保期|保修期|试运行期|运维期|服务期)[^。;，,：:\n]{0,12}?(\d{1,2}×\d{1,2})(?![\d×])/g)) {
    if (!periods.has(m[2])) periods.set(m[2],new Set());
    periods.get(m[2]).add(m[1]);
  }
  const labels = [];

  function visit(value) {
    if (typeof value === 'string' && periods.size) labels.push(compact(value).replace(/(\d)[*xX](?=\d)/g,'$1×'));
    if (typeof value === 'string' && /分钟/.test(normalizedSource)) {
      for (const [,n] of compact(value).matchAll(/(?<![.\d])(\d+(?:\.\d+)?)分(?!钟|配|类|组|区|支|析|片|段|别|辨)/g)) {
        if (known.has(n+'分钟') && !new RegExp('(?<![.\\d])'+literal(n)+'分(?!钟)').test(normalizedSource))
          throw Error('时长单位请保留完整的“分钟”，避免与评分混淆。');
      }
    }
    if (typeof value === 'string') {
      // “CPU≤10%”未说明是利用率还是性能损耗，不能仅凭数值一致放行。
      for (const [, metric, amount] of compact(value).matchAll(/(?<![A-Za-z])(?:容器)?(CPU|内存|网络吞吐)(?:≤|<=|不超过|不高于|不大于)([0-9.]+%)/gi)) {
        const prefix = literal(metric);
        if (new RegExp(prefix+'[^,。;]{0,8}(?:损耗|折损)[^,。;]{0,12}'+literal(amount),'i').test(normalizedSource) &&
            !new RegExp(prefix+'(?:≤|<=|不超过|不高于|不大于)'+literal(amount),'i').test(normalizedSource))
          throw Error('请补全“'+metric+'”的指标名称，注明性能损耗或吞吐折损，避免误读为使用率。');
      }
      const added = values(value).filter(item => !known.has(item));
      if (added.length) throw Error('图稿中的数值或单位缺少正文依据，请保留原始数值、乘号和单位。请去掉「'+
        added.slice(0,3).join('、')+'」及对应的量化承诺，只保留本节明确描述的能力。');
    }
    if (typeof value === 'string' && known.size) {
      thresholds(value,(key,sign)=>{
        const signs = limits.get(key);
        if (signs && !signs.has('') && !signs.has(sign)) throw Error('请保留 '+key+' 对应的比较关系 '+[...signs].join(' 或 ')+'，严格小于请写“小于”。');
      });
      if (/[零一二三四五六七八九十百千万两]+(?:分钟|秒|毫秒|小时|成)/.test(value) &&
          !source.includes(value) && !source.match(/[零一二三四五六七八九十百千万两]+(?:分钟|秒|毫秒|小时|成)/))
        throw Error('保留阿拉伯数字和单位，不得将时长或百分比改写为汉字。');
    }
    if (value && typeof value === 'object') Object.values(value).forEach(visit);
  }
  visit(draft);
  for (const [schedule, scopes] of periods) {
    if (scopes.size !== 1) continue;
    const [scope] = scopes;
    if (labels.some(text=>text.includes(schedule)) && !labels.some(text=>text.includes(scope)))
      throw Error('请在图中保留 '+schedule+' 的服务期限“'+scope+'”，或只写服务内容。');
  }
}

// 只在正文明确指定顺序时比较，避免把背景介绍中的首次提及当作步骤顺序。
function checkCycle(items, source) {
  // 单一明确命名的闭环允许旋转起点，不允许颠倒或把考核指标当成额外环节。
  const cycles = [...source.matchAll(/[“「]([^”」。；\n]{4,100})[”」]\s*(?:的)?闭环/g)]
    .map(m=>m[1].split(/(?:—+|→|->)/).map(s=>s.trim()))
    .filter(parts=>parts.length>=3 && parts.length<=6 && parts.every(s=>s && s.length<=8));
  if (cycles.length!==1) return;
  const steps = cycles[0], names = items.map(row=>row.label);
  if (steps.filter(step=>names.includes(step)).length < 2) return;
  const offset = steps.indexOf(names[0]);
  if (names.length !== steps.length || names.some((s,i)=>s!==steps[(offset+i)%steps.length]))
    throw Error('请只按原文闭环绘制 '+steps.join('、')+'，每步说明对应动作，不新增阶段。');
}

function checkSteps(labels, source, maxSteps = 10) {
  // 仅对有明确数量、名称可逐项对应的单一阶段清单核对完整性。
  // 分支、多个子流程或超出图型容量时仍只检查顺序。
  const text = compact(source);
  const names = labels.map(compact);
  const lists = [...text.matchAll(/(?:按照?|分为|包括|依次为):?([^。;!?,:]{1,100}?)([两二三四五六七八九十]|10|[2-9])个(?:阶段|步骤|环节)/g)];
  if (lists.length === 1) {
    const [, list, count] = lists[0];
    const steps = list.split(/、|以及|和|及|与/);
    const size = Number(count) || '零一二三四五六七八九十'.indexOf(count.replace('两','二'));
    if (steps.length === size && size <= maxSteps && new Set(steps).size === size &&
        steps.every(step => step.length >= 2 && step.length <= 8) &&
        steps.filter(step => names.includes(step)).length >= Math.max(2, size - 1) &&
        (names.length !== size || names.some((name, i) => name !== steps[i]))) {
      throw Error('流程步骤数量、名称或顺序与正文不一致，请依次只绘制：' + steps.join('、') + '。');
    }
  }
  for (const match of text.matchAll(/(?:依次|顺序为|步骤为)([^。;!?]+)/g)) {
    const line = match[1];
    const locations = names
      .filter(label => line.includes(label) && line.indexOf(label) === line.lastIndexOf(label))
      .map(label => line.indexOf(label));
    if (locations.some((position,i) => i && position < locations[i-1]))
      throw Error('流程步骤顺序与正文不一致，请按正文的先后顺序绘制。');
  }
}

function checkSchema(tables, source) {
  const identifiers = new Set(source.toLowerCase().match(/[a-z_][a-z0-9_]*/g));
  // 中文概念名可转换成英文标识符。正文已经给出物理表和字段名时必须沿用。
  if (!/(?:create\s+table|primary\s+key|主键[^。；\n]{0,30}\w+_\w+|\w+_\w+[^。；\n]{0,30}主键)/i.test(source)) return;
  for (const table of tables) {
    if ((/create\s+table/i.test(source) && !identifiers.has(table.name.toLowerCase())) ||
        table.columns.some(column => !identifiers.has(column.name.toLowerCase())))
      throw Error('ER 图的表名或字段名与正文不一致，请保留原有英文标识符。');
  }
}

module.exports = { supportsReturn, hasCycleEvidence, checkExchangeTable, drawingText, withConditions, messageDirections, physicalLinks, checkNetwork, checkParameters, checkSteps, checkCycle, checkSchema };

// 只给出选错文件的提示，不据此认定缺项、废标或通过。两端使用相同的本地判断。
const compact = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const plain = value => value.normalize('NFKC').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/<br\s*\/?>|[*_`\t ]/gi, '').replace(/<[^>\n]{1,200}>/g, '|');
const titleCore = title => compact(title).replace(/(?:建设方案|技术方案|投标文件|招标文件|采购项目|项目|方案|采购)+$/u, '');

function identity(text) {
  const cover = text.slice(0, 6000);
  const ids = new Map();
  for (const match of cover.matchAll(/(?:^|[|\n#、,(（])(?:采购项目|招标项目|项目|招标|采购)(?:编号|文号|代码)[:|]+([a-z\d][a-z\d./\-–—]{3,60})/gi)) {
    const code = compact(match[1]);
    if (code.length >= 5 && /\d/.test(code)) ids.set(code, match[1]);
  }
  const name = cover.match(/(?:^|[|\n#、,(（])(?:采购项目|招标项目|项目|标段)名称[:|]+([^|\n。；]{4,100})/u)?.[1]?.trim();
  const heading = cover.split('\n').slice(0, 8).map(line => line.replace(/^#+/, ''))
    .find(line => /^[\p{L}\p{N}、\-]{4,55}(?:工程|项目|平台|方案|系统|服务)$/u.test(line));
  return { ids, name: titleCore(name || heading || ''), explicit: Boolean(name) };
}

// 仅在明确的采购清单内取名称，避免把序号、单位或证明材料要求当成采购对象。
function purchaseNames(text) {
  const names = new Set();
  let column = -1;
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) { column = -1; continue; }
    const cells = line.split('|');
    const index = cells.findIndex(cell => /^(?:货物|设备|产品|标的|采购品目|采购内容|服务)名称$/.test(cell));
    if (index > 0) { column = index; continue; }
    if (column < 1 || !cells[column] || !cells.some(cell => /^\d+$/.test(cell))) continue;
    const name = compact(cells[column]);
    if (name.length >= 4 && name.length <= 48 && /\p{Script=Han}/u.test(name)) names.add(name);
  }
  return [...names];
}

// 用完整中文短语比较，避免“系统、支持、安全”等零散词造成虚假的高相关性。
// 限制集合大小，长文件的各部分按相同步长取样，投标正文仍完整扫描。
function overlap(tender, bid) {
  const width = 6;
  const samples = new Set();
  const stride = Math.max(1, Math.ceil(tender.length / 60000));
  for (const [part] of tender.matchAll(/[\p{Script=Han}]{6,}/gu)) {
    for (let i = 0; i + width <= part.length; i += stride) samples.add(part.slice(i, i + width));
  }
  const total = samples.size;
  for (const [part] of bid.matchAll(/[\p{Script=Han}]{6,}/gu)) {
    for (let i = 0; i + width <= part.length; i++) samples.delete(part.slice(i, i + width));
  }
  return { total, hits: total - samples.size };
}

export function reviewMismatch(tenderText, bidText) {
  if (!tenderText?.trim() || !bidText?.trim()) return '';
  const tender = plain(tenderText), bid = plain(bidText);
  const a = identity(tender), b = identity(bid);
  const bidBody = compact(bid);
  const sameId = [...a.ids.keys()].some(id => b.ids.has(id) || (!b.ids.size && bidBody.includes(id)));
  if (!sameId && a.ids.size === 1 && b.ids.size === 1) {
    return `项目编号不一致。招标文件为 ${[...a.ids.values()][0]}，投标文件为 ${[...b.ids.values()][0]}。`;
  }
  const sameName = a.name.length >= 5 && bidBody.includes(a.name);
  const differentNames = a.name.length >= 4 && b.name.length >= 4 &&
    !a.name.includes(b.name) && !b.name.includes(a.name) &&
    ![...a.name].some((_, i) => i + 4 <= a.name.length && b.name.includes(a.name.slice(i, i + 4)));
  const { total, hits } = overlap(tender, bid);
  const sparse = total >= 100 && hits / total < 0.006;
  if (!sameId && !sameName && differentNames && a.explicit && b.explicit && (total < 100 ? !hits : sparse)) {
    return '两份文件标注的项目名称不同，正文也缺少相同的具体要求。';
  }
  if (!sparse || bidBody.length < 300) return '';
  const names = purchaseNames(tender);
  if (names.some(name => bidBody.includes(name))) return '';
  if (names.length >= 3) {
    return `招标清单中提取的 ${names.length} 个采购名称均未在投标正文中完整出现，包括“${names.slice(0, 2).join('”、“')}”。两份正文的共同内容很少。`;
  }
  if (sameId || sameName) return '';
  if (differentNames || (total >= 300 && bidBody.length >= 600 && hits / total < 0.003)) {
    return `${differentNames ? '两份文件的项目标题不同。' : ''}招标文件中 ${total.toLocaleString('zh-CN')} 个不同的连续六字中文片段，仅 ${hits} 个出现在投标正文中。`;
  }
  return '';
}

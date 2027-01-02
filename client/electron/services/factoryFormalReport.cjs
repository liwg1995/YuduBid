// 交付目录中的静态阅读页。只链接本轮的固定文件，不执行脚本或加载网络资源。
const path = require('node:path');
const fs = require('node:fs/promises');
const {readJson, sha} = require('./factoryFormalBaseline.cjs');
const pages = {quality:'交付与审计.html', trace:'追踪矩阵.html'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
})[c]);
const list = items => items.map(esc).join('、') || '—';
const style = `
*{box-sizing:border-box}body{margin:0;background:#f5f7fb;color:#18243a;font:15px/1.65 system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(100% - 40px,1050px);margin:40px auto 70px}nav,header,.line{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
nav{border-bottom:1px solid #d4dcea;padding-bottom:13px;font-weight:600}header{padding:26px 0}a{color:#3949ad;text-underline-offset:4px}
h1,h2,p{margin:0}h1{font-size:29px;line-height:1.45}h2{font-size:18px;margin:26px 0 10px}
p,small{color:#52617b}small{font-size:13px}strong{color:#09654f}b,code{font-variant-numeric:tabular-nums}
aside{border-left:4px solid #cf8b2b;background:#fff5df;padding:13px 20px;color:#6d4108}
ul{padding-left:20px;margin:5px 0}li+li{margin-top:3px}section,details{background:white;border:1px solid #dbe1ed;border-radius:10px;overflow:hidden}
details{margin:12px 0}summary{cursor:pointer;padding:14px 18px;font-weight:600}details ul{padding:0 24px 15px 40px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#dbe1ed}
.grid a{background:white;display:flex;align-items:center;padding:16px;text-decoration:none;color:#1e2c47;gap:10px;font-weight:600}
.grid a:hover,summary:hover{background:#f0f2ff}code{font:600 13px ui-monospace,monospace;color:#4657b4;min-width:32px}
.grid small{margin-left:auto;font-weight:400}.line{padding:11px 17px;border-bottom:1px solid #e8ebf3}.line:last-child{border:0}
.cols{display:grid;grid-template-columns:1fr 1fr}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:10px 15px;vertical-align:top;text-align:left;border-top:1px solid #e5eaf1}th{background:#eff3f9}td:first-child{white-space:nowrap}footer{margin-top:24px}
@media(max-width:800px){.grid{grid-template-columns:1fr 1fr}}@media(max-width:550px){.grid,.cols{grid-template-columns:1fr}main{width:calc(100% - 24px);margin-top:16px}}
@media print{body{background:white}main{margin:0;width:100%}tr,li{break-inside:avoid}}`;
function page(baseline,key,head,body){
  const other=key==='quality'?'trace':'quality';
  return `<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>${esc(baseline.software_name)} · ${pages[key].slice(0,-5)}</title><style>${style}</style>
<main><nav><span>${esc(baseline.software_name)}　${esc(baseline.version)}</span>
<a href="${pages[other]}">${pages[other].slice(0,-5)} →</a></nav>
<header><div><h1>${pages[key].slice(0,-5)}</h1><p>${esc(baseline.baseline_id)}　${esc(baseline.document_date)}</p></div>${head}</header>
${body}</main></html>`;
}
function qualityPage(b,a,findings,headings=[]){
  const e=a.evidence;
  const docs=a.files.map(f=>`<a href="${encodeURIComponent(f.name)}"><code>${esc(f.code)}</code>${esc(f.name.slice(b.project_code.length+5,-5))}<small>${Math.ceil(f.bytes/1024)} KB</small></a>`).join('');
  const checks=a.checks.map(c=>`<div class="line"><a href="audits/${encodeURIComponent(c.key)}.json">${esc(c.name)}</a><strong>通过</strong></div>`).join('');
  const notes=a.warnings.map(w=>`<li>${esc(w)}</li>`).join('');
  const crosswalk=headings.length ? '<details><summary>需求规格说明 · 对照附录 J 核对章节名称</summary><table><thead><tr><th>章条</th><th>旧模板</th><th>标准标题</th><th>文档实读</th></tr></thead><tbody>' +
    headings.map(item=>'<tr>'+[item.clause,item.previous,item.expected,item.actual].map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('')+
    '</tbody></table></details>' : '';
  const clauses=findings.length?`<details><summary>需求规格说明 · ${findings.length} 项章节复核</summary><ul>${findings.map(f=>'<li>'+esc(f.message)+'</li>').join('')}</ul></details>`:'';
  return page(b,'quality',`<strong>${a.files.length} 份文档　${a.checks.length} 类自动检查通过</strong>`,`
${notes?'<aside><b>签发前请复核</b><ul>'+notes+'</ul></aside>':''}${clauses}${crosswalk}
<h2>Word 文档原件</h2><p>此处保留生成时的原件和内容审计记录。排版修复、目录页码及检查结果请在「正式文档」中打开终稿和逐页报告。</p><section class="grid">${docs}</section>
<h2>执行与追踪</h2>
<section><div class="line"><b>单元 ${b.unit_cases.length}　集成 ${b.integration_cases.length}　系统 ${b.system_cases.length}</b><span>已核验 ${e.verified}　其中失败 ${e.failed}　待执行 ${e.pending}</span></div>
<div class="line"><span>同一用例可覆盖多个方法，统计按编号去重。</span><a href="${pages.trace}">查看 ${a.traceLinks} 组关联 →</a></div></section>
${a.skill?.name ? '<details><summary>技能执行记录</summary><p>'+esc(a.skill.name)+' · v'+esc(a.skill.revision)+' · 核验 '+esc(a.skill.attachments)+' 个附件</p><p>生成脚本 '+esc(a.skill.generator)+'</p><p>本次任务 '+esc(a.skill.runId)+'</p><p>技能摘要 '+esc(a.skill.hash)+'</p></details>' : ''}
<h2>自动检查明细</h2><section class="cols">${checks}</section>
<footer><a href="factory-audit.json">审计原始数据</a>　<a href="screenshot-choices.json">配图与原始截图清单</a>　<a href="baseline.json">项目基线</a></footer>`);
}
function tracePage(b,a,t) {
  function table(title,headers,rows,open=false) {
    return `<details ${open?'open':''}><summary>${title}</summary><div class="scroll"><table><thead><tr>${headers.map(s=>'<th>'+s+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')}</tbody></table></div></details>`;
  }
  const sections=[
    ['业务用例 → 需求',t.SRS_internal_function_to_requirement],
    ['需求 → 设计', t.SDD_to_SRS.forward_SRS_to_SDD],
    ['设计 → 单元测试', t.UNIT_to_SDD.forward_SDD_to_UNIT],
    ['设计 → 集成测试', t.INTEGRATION_to_SDD.forward_SDD_to_INTEGRATION],
    ['需求 → 系统测试', t.SYSTEM_to_SRS.forward_SRS_to_SYSTEM],
  ];
  const cases=[...b.unit_cases,...b.integration_cases,...b.system_cases];
  const names=new Map([...b.functions,...b.classes,...b.classes.flatMap(c=>c.methods || []),...(b.interfaces || []),
    ...(b.design_decisions || []),...(b.data_entities || []),...(b.performance_metrics || []),...cases].map(c=>[c.id,c.name]));
  for(const r of b.requirements)names.set(r.id,r.name||names.get(r.function_id)||r.text);
  const matrices=sections.map(([title,links],i)=>{
    const rows=Object.entries(links).map(([id,targets])=>[esc(id),esc(names.get(id)),list(targets)]);
    return table(title+'　·　'+Object.values(links).flat().length+' 组',['上游编号','上游内容','下游编号'],rows,i===1||i===4);
  }).join('');
  return page(b,'trace',`<strong>${a.traceLinks} 组关联已核对</strong>`,`
<p>展开对应环节，用编号在 Word 中查找条目。系统测试直接验证需求，单元和集成测试验证设计。</p>
${matrices}${table('用例索引',['用例编号','验证内容','判定依据'],cases.map(c=>[esc(c.id),esc(c.name),esc(c.criterion)]))}
<footer><a href="traceability.json">下载双向矩阵数据</a></footer>`);
}
async function writeFormalReports(directory,report) {
  if(!report.passed)return {};
  const read=name=>readJson(path.join(directory,name));
  const [baseline,trace,srs]=await Promise.all(['baseline.json','traceability.json','srs-appendix-j-report.json'].map(read));
  const html={quality:qualityPage(baseline,report,srs.findings||[],srs.heading_crosswalk),trace:tracePage(baseline,report,trace)};
  const hashes={};
  for(const [key,text] of Object.entries(html)){
    await fs.writeFile(path.join(directory,pages[key]),text,{encoding:'utf8',flag:'wx'});
    hashes[key]=sha(text);
  }
  return hashes;
}
module.exports={writeFormalReports,pages};

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const AdmZip = require('adm-zip');
const { listBusinessForms, listMarkdownBusinessForms, reviewBusinessForms } = require('./businessFormExtraction.cjs');

const digest = data => createHash('sha256').update(data).digest('hex');
const label = title => String(title || '').replace(/^\s*(?:附件|附表)?\s*(?:[一二三四五六七八九十百\d]+[.．、：:\s]+)?/, '')
  .replace(/[（(](?:必交|必须提交|如有|如适用|选交|非必交|可选|无需提交)[）)]/g,'').replace(/\s+/g,'');
const pending = /【(?:待填[写报]?|待补[充齐]?|请填写)[^】]*】|\[(?:待填写|待补充)\]|\{\{[^{}\n]+\}\}|[_＿]{3,}/;
const signature = /签章|盖章|签字|签署|签名|加盖公章/;

// 只使用项目托管文件，永远不按草稿记录的外部路径读取原件。
function fileVersion(store) {
  const files = store.businessReviewFiles?.();
  if (!files) return [];
  return [files.session, files.prepared, files.metadata].map(file=>{
    try {
      const stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false});
      return stat && [stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].map(String);
    } catch { return 'unavailable'; }
  });
}

async function read(file) {
  try { return await fs.promises.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function eachTemplate(buffer, names, values, visit) {
  const {forms,paragraphs,tables} = reviewBusinessForms(buffer,title=>names.has(label(title)));
  if (!forms.length) return;
  const {locations} = require('./businessTemplateService.cjs').fillTemplate(buffer);
  for (const [key,places] of Object.entries(locations)) {
    for (const place of places) {
      if (/^页[眉脚]/.test(place.source)) continue;
      const table = /^表 (\d+) ·/.exec(place.source);
      const paragraph = /第 (\d+) 段$/.exec(place.source);
      const form = table ? tables[table[1]] : paragraph && paragraphs[paragraph[1]];
      if (!form) continue;
      if (String(values?.[key] ?? '').trim()) form.filled = true;
      else if (!place.signature && !place.optional && !place.spare) form.missing++;
    }
  }
  for (const form of forms) visit(form, {content:form.lines.join('\n'),filled:form.filled,missing:form.missing});
}

async function readTemplates(store, names) {
  const files = store.businessReviewFiles?.();
  const status = {forms:new Map(),warnings:[]};
  if (!files || !names.size) return status;
  function add(form, kind, extra) {
    const name = label(form.title);
    if (!name) return;
    if (!status.forms.has(name)) status.forms.set(name,[]);
    status.forms.get(name).push({kind, ...extra});
  }
  const [session, prepared, metadata] = await Promise.all([read(files.session),read(files.prepared),read(files.metadata)]);
  if (!session && !prepared) return status;
  const version = digest(store.readPrimaryTenderForSection?.() || '');
  if (session) {
    try {
      const zip = new AdmZip(session);
      const data = JSON.parse(zip.readAsText('session.json','utf8'));
      if (data.version !== version) status.warnings.push('已忽略与当前招标主文件或标段不一致的商务草稿。');
      else {
        if (data.source && data.selectedForms?.length) {
          const selected = new Set(data.selectedForms);
          const sources = data.source.markdown !== undefined ? listMarkdownBusinessForms(data.source.markdown)
            : listBusinessForms(zip.readFile('source.docx'));
          for (const form of sources) if (selected.has(form.id)) add(form,'selected');
        }
        const template = zip.readFile('template.docx');
        if (template) {
          eachTemplate(template,names,data.values,(form,fields)=>add(form,'template',fields));
        }
      }
    } catch { status.warnings.push('商务模板或草稿无法核实，请在生成设置中检查所选文件。'); }
  }
  if (prepared) {
    try {
      const stamp = JSON.parse(metadata?.toString('utf8') || 'null');
      if (stamp?.version !== version || stamp.hash !== digest(prepared)) {
        status.warnings.push('已忽略过期或已改动的商务合并文件，请按当前标段重新准备。');
      } else {
        eachTemplate(prepared,names,undefined,(form,fields)=>add(form,'prepared',fields));
      }
    } catch { status.warnings.push('已准备的商务部分无法核实，请重新准备后再检查。'); }
  }
  return status;
}

module.exports = { fileVersion, readTemplates, label, pending, signature };

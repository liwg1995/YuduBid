const fs = require('node:fs/promises');
const path = require('node:path');
const {sha} = require('./factoryFormalBaseline.cjs');

function esc(value) {
  return String(value).replace(/[<>&"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));
}

async function writePageReport(dir,report,reportName) {
  const hashes={};
  const docs=[];
  const {engine,files,pages}=report;
  const nav=[];
  const total=key=>files.reduce((n,f)=>n+f[key],0);
  for(const file of files) {
    const {code,name,headings,pageChecks}=file;
    const pdf='PDF/'+name.slice(0,-5)+'.pdf';
    hashes[name]=file.hash;
    hashes[pdf]=file.pdfHash;
    const link='PDF/'+encodeURIComponent(name.slice(0,-5))+'.pdf';
    nav.push(`<a href="#${code}">${code}</a>`);
    const thumbs=pageChecks.map(p=>`<a target="_blank" rel="noopener" href="${link}#page=${p.physicalPage}"><img loading="lazy" src="缩略图/${code}-${p.physicalPage}.jpg" alt="${code} 第 ${p.physicalPage} 页">
        第 ${p.physicalPage} 页 <small>页码 ${esc(p.pageNumber)}</small></a>`).join('');
    const toc=headings.map(h=>`<a href="${link}#page=${h.physicalPage}" target="_blank" rel="noopener">${esc(h.title)} <b>${h.page}</b></a>`).join('');
    docs.push(`<section id="${code}"><div class="row"><h2>${esc(name.slice(0,-5))}</h2>
      <a href="${encodeURIComponent(name)}">打开 Word</a><a href="${link}">打开 PDF</a></div>
      <p>${file.pages} 页　${headings.length} 项目录　${file.tableCount} 张编号表　${file.figureCount} 张图片</p>
      <details><summary>查看目录和调整记录</summary><p>${file.changes.map(esc).join('，')}</p><div class="toc">${toc}</div></details>
      <div class="grid">${thumbs}</div></section>`);
  }
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'">
  <title>逐页复核 · 软件工厂</title><style>
  body{font:15px/1.6 system-ui,sans-serif;background:#f4f6fb;color:#172942;margin:0}main{max-width:1152px;margin:auto;padding:24px}
  h1,h2{margin:0;line-height:1.35}h2{font-size:19px;flex:1;overflow-wrap:anywhere}a,summary{color:#4239b4;text-decoration:none;cursor:pointer}
  a:hover,summary:hover{text-decoration:underline}b,small{float:right;color:#516078}nav,.row{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
  nav{position:sticky;top:0;background:#f4f6fb;padding:12px 0;font-weight:600}
  section{scroll-margin-top:88px;background:white;border:1px solid #dce2ee;border-radius:12px;padding:24px;margin:10px 0 22px}
  .grid,.toc{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(165px,100%),1fr));gap:16px;margin-top:16px}
  .toc{grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr))}img{display:block;width:100%;height:235px;object-fit:contain;border:1px solid #dce2ee;margin-bottom:6px}
  </style><main><h1>逐页复核通过</h1><p>${engine==='wps'?'WPS':'Microsoft Word'} ${esc(files[0].passes.at(-1).version)}　${files.length} 份文档　${pages} 页　${total('tocChecked')} 项目录　${total('tableCount')} 张编号表　${total('figureCount')} 张图片</p>
  <p>已核对目录、分页、正文和图表。点击缩略图定位到 PDF 原页。修改正文、字体或更换软件后，分页可能变化。<a href="复核记录.json">查看检查数据</a></p>
  <nav>${nav.join('')}</nav>${docs.join('')}</main></html>`;
  for(const [name,content] of [[reportName,html],['复核记录.json',JSON.stringify(report,null,2)]]) {
    await fs.writeFile(path.join(dir,name),content,'utf8');
    hashes[name]=sha(content);
  }
  return hashes;
}
module.exports={writePageReport};

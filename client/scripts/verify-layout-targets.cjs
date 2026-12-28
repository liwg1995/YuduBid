const assert = require('node:assert/strict');
const { inspectWordLayout, selectLayoutRepairTargets } = require('../electron/services/contentLayoutRepair.cjs');

const tail = '由验收负责人逐一签收这批设备并提交清单。';
const image = '![图](a.png)';
const section = (id, text) => ({ item: {id,title:'交付计划'}, content:text+'\n\n'+image });
const sections = [section('1',tail),section('2','由培训负责人移交全部教材和签到记录。')];
const paragraph = text => ({ kind:'paragraph', lines:[{spans:[{text}]}], box:{y:10,width:400,height:90} });
const drawing = { kind:'paragraph', lines:[{drawings:[{}]}], box:{height:510} };
const table = block => ({ kind:'table', rows:[{cells:[{blocks:[block]}]}], box:block.box });
function inspect(last, next = drawing) {
  return inspectWordLayout({ pages:[
    { fragments:[paragraph('交付计划 交付计划')] },
    { fragments:[paragraph('验收步骤。'.repeat(36)),last], contentBox:{height:600,width:400} },
    { fragments:[next] },
  ] });
}
const audit = inspect(paragraph(tail));
const chosen = selectLayoutRepairTargets(audit, sections);
assert.deepEqual(chosen.map(row=>[row.item.id,row.layoutPage,row.layoutAnchor]), [['1',2,tail]]);
assert.equal(selectLayoutRepairTargets(audit, [...sections,section('3',tail)]).length,0);
assert.equal(selectLayoutRepairTargets(audit, [section('1',tail+'\n\n还有另一段。')]).length,0);
for (const sample of [
  inspect(table(paragraph(tail))), inspect(paragraph(tail),table(drawing)),
  inspect({...paragraph(tail),box:{width:160,y:5,height:90}}),
  inspect(paragraph(tail),{...drawing,props:[{localName:'pageBreakBefore'}]}),
  inspect({...paragraph(tail),props:[{localName:'sectPr'}]}),
  inspect(paragraph('找不到的短句')),
]) assert.equal(selectLayoutRepairTargets(sample,sections).length,0);
console.log('版式自检通过同名章节、重复段落、非相邻图片、表内段落、分栏与主动分页验证');

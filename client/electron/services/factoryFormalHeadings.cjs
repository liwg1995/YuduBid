// 仅在已验证的 3.23.0 运行副本中适配 SRS。保留私有原件对照和技能原有的附录 J 校验。
const fs = require('node:fs/promises');
const path = require('node:path');

async function adaptHeadings(cwd) {
  const scripts = path.join(cwd, 'scripts');
  const profile = JSON.parse(await fs.readFile(path.join(cwd, 'references', 'gjb438c_compliance_profile.json'), 'utf8'));
  const spec = profile.appendices.SRS;
  const titles = Object.fromEntries(spec.clauses_3.map(item => item.split(' ', 2)));
  titles['5'] = spec.chapters['5'];
  const variants = {
    '3.2': '系统能力需求', '3.3': '外部接口需求', '3.4': '内部接口需求',
    '3.5': '内部数据需求', '5': '需求可追溯性',
  };
  const mapping = ['3.2','3.3','3.4','3.5','5'].map(clause => {
    const previous = variants[clause];
    const expected = titles[clause];
    if (!/^(?:CSCI)?[\u4e00-\u9fff]+$/.test(expected)) throw Error('附录 J 标题规则不可用。');
    return {clause, previous, expected};
  });
  async function adapt(name, replacements) {
    const file = path.join(scripts, name);
    let source = await fs.readFile(file, 'utf8');
    for (const [before, after] of replacements) {
      const parts = source.split(before);
      if (parts.length !== 2) throw Error('无法定位 ' + name + ' 的需求规格说明章节规则，请复核文档技能版本。');
      source = parts.join(after);
    }
    await fs.writeFile(file, source, 'utf8');
  }
  // 在 Word 自动编号、书签和目录域之前统一标题，不能事后对 DOCX 全文替换。
  await adapt('generate_docs.py', [
    ["title(doc,'3.2 系统能力需求',2)", "title(doc,'3.2 "+titles['3.2']+"',2)"],
    ["'需求可追溯性' if code=='SRS'", "'"+titles['5']+"' if code=='SRS'"],
    ["title(doc,'6 注释');para(doc,value(d.get('glossary',[])) or '项目术语、缩略语与计量单位随需求评审补充。')",
      "title(doc,'6 注释')\n    glossary=value(d.get('glossary',[]))\n    if 'CSCI' not in glossary: para(doc,'CSCI 指计算机软件配置项。')\n    if isinstance(d.get('glossary'),list) and all(isinstance(term,str) for term in d['glossary']):\n        for term in d['glossary']: para(doc,term)\n    elif glossary: para(doc,glossary)"],
  ]);
  await adapt('srs_requirements.py', mapping.filter(item => ['3.3','3.4','3.5'].includes(item.clause)).map(({clause,previous,expected}) =>
    ["'"+clause+"': '"+previous+"'", "'"+clause+"': '"+expected+"'"]));
  // 无私有样本时，静态骨架使用附录 J。存在私有样本时保留其原有比对规则。
  await adapt('reference_parity_audit.py', [
    ['    missing=align_source(static,chapters)',
      "    if code=='SRS' and not profile:\n        static="+JSON.stringify(Object.values(spec.chapters))+"\n    missing=align_source(static,chapters)"],
  ]);
  // 3.2、5 原本已核对详细表格。补 3.3 至 3.5 的对象行，复用原审计按章节逐格比较。
  await fs.copyFile(path.join(__dirname,'factory_formal_srs.py'),path.join(scripts,'factory_formal_srs.py'));
  await adapt('srs_appendix_audit.py', [
    ['    # Match exact table cells under the intended headings, excluding placeholder rows.',
      '    from factory_formal_srs import object_tables\n    expected.update(object_tables(baseline))'],
    ['    return result(mode, findings, source_trace)\n\n\ndef result(',
      '    checks = '+JSON.stringify(mapping)+'\n'+
      '    for item in checks:\n'+
      "        clause = item['clause']\n"+
      "        item['actual'] = headings[clause].text if clause in headings else ''\n"+
      "        if item['actual'] != item['expected']:\n"+
      "            add('SRS.HEADING', 'J.' + clause, '标题未对应附录 J，要求使用「' + item['expected'] + '」')\n"+
      '    report = result(mode, findings, source_trace)\n'+
      "    report['heading_crosswalk'] = checks\n    return report\n\n\ndef result("],
  ]);
}

module.exports = { adaptHeadings };

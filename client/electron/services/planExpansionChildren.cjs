const { randomUUID } = require('node:crypto');
const { validateAdditions } = require('./planExpansion.cjs');
const { validateOverview } = require('./planOverview.cjs');
const { overviewWords } = require('../../src/shared/utils/planChapters.mjs');
const { expansionWords } = require('../../src/shared/utils/expansionText.mjs');
const { buildExpansionPlanPrompt, buildPlanExpansionPrompt } = require('../../src/shared/prompts/planExpansionPrompts.cjs');
const { tableMarkdown } = require('./planExpansionOptions.cjs');

// 每个子节响应单独存入断点；全组完成后调用方才提交目录和正文。
async function generateChildren({ item, level, existing, excluded, count, phase, scoped, aiService, signal,
  interrupt, report, direction, words, keep, tableRequirement, prefix, rebuild }) {
  const request = (messages, logTitle) => aiService.collectJsonResponse({
    messages, logTitle, temperature:0.2, signal,
    fail_on_truncated_output:true, progressLabel:logTitle,
    onExpansionModel:model=>{if(model) phase.model = model;},
    progressCallback:report,
  });
  if (!phase.plan) {
    if (keep) {
      if (!existing.length) throw new Error('没有可重写的自动子节，手动目录和含下级的目录已受保护。');
      phase.plan = { intro:item.content, children:existing.map(child=>({...child,content:''})) };
    } else {
      report(`规划 ${item.title} 的 ${count} 个下级目录`);
      const introWords = rebuild ? (words ? Math.max(100,Math.min(overviewWords,words-100*count)) : overviewWords) : undefined;
      let intro, titles, correction;
      for (let attempt=0; attempt<2; attempt++) {
        const result = await request(buildExpansionPlanPrompt({path:scoped.chapterPath, direction, count,
          source:[item.description,scoped.technicalRequirements].join('\n').slice(0,6000), excluded, introWords, correction}), '方案扩写-目录规划');
        titles = result?.titles;
        try {
          [intro] = validateAdditions({paragraphs:[result?.intro]});
          if (rebuild) validateOverview([intro],introWords,expansionWords(intro));
          break;
        } catch (error) {
          if (!rebuild || attempt) throw error;
          correction = error.message;
          if (interrupt()) return;
          report(correction + ' 正在重试一次。');
        }
      }
      if (!Array.isArray(titles) || titles.length !== count ||
        titles.some(title=>typeof title !== 'string' || !title.trim() || title.length > 100 || /[\x00-\x1f]|^\s*(?:#|\d+[.、])/.test(title))
        || new Set([...excluded,...titles.map(title=>title.trim())]).size !== new Set(excluded).size + count) {
        throw new Error('模型生成的目录标题重复或数量不符，未修改原目录。');
      }
      phase.plan = { intro:[prefix,intro].filter(Boolean).join('\n\n'), children:titles.map(title=>({
        id:'expansion-new-' + randomUUID(), title:title.trim(), expansionLevel:level+1, content:'',
        description:`结合“${item.title}”说明“${title.trim()}”的具体实施方法。`,
      })) };
    }
    report(`已保存 ${item.title} 的目录草稿。`);
  }
  const {intro,children} = phase.plan;
  const target = Math.max(100, Math.ceil((words - expansionWords(intro.slice(prefix.length))) / children.length));
  for (const [index,child] of children.entries()) {
    let rounds = 0;
    while (!child.content || (words > 0 && expansionWords(child.content) < target)) {
      if (interrupt()) return;
      if (rounds++ >= 8) throw new Error('子节尚未达到目标篇幅，请继续未完成章节。');
      report(`生成子节 ${index+1}/${children.length} · ${child.title}`);
      const result = await request(buildPlanExpansionPrompt({...child,added:true,description:''},direction,{
        ...scoped, chapterPath:scoped.chapterPath+' > '+child.title,
        siblings:children.filter(entry=>entry!==child).map(entry=>entry.title),
        direction:child.description, words:words ? Math.min(2500,Math.max(100,target-expansionWords(child.content))) : 600,
        tableRequirement,
      }), '方案扩写-子节正文');
      const unique = validateAdditions(result).filter(text=>!child.content.includes(text) && !intro.includes(text));
      if (!unique.length) throw new Error('子节正文重复，请调整扩写方向。');
      child.content = [child.content,...unique,tableMarkdown(result.tables,tableRequirement,report)].filter(Boolean).join('\n\n');
      phase.proseSaved = true;
      phase.proseFraction = (index+1)/children.length;
      report(`已保存子节草稿：${child.title}`);
    }
  }
  return phase.plan;
}
module.exports = { generateChildren };

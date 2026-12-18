const overviewStyle = '开头直接点明本节对象和要解决的问题，提炼整体思路，说明关键部分如何配合、达到什么效果。把相近内容合并归纳，保留有依据的关键事实。避免“本节主要介绍”“综上所述”等套话，不照抄目录，不逐项罗列模块、实施步骤或验收清单。';

const overviewLength = '概述优先一段，只有两层意思确需分开时才分段，最多两段。不要把目标、做法和验证各写一段。';

function overviewInstructions({words,table}) {
  return [
    '你是标书编写专家。只为当前标题撰写总结性的概述，直接返回正文，不输出标题、序号、列表或说明。',
    overviewStyle, overviewLength,
    '概述正文约 ' + words + ' 字，允许上下浮动 10%。段落之间用空行分隔。图表不计入目标字数。',
    table ? '按本节设置，在概述后另附一张有事实依据的 Markdown 表格，使用竖线和表头分隔行。' : '本节不要表格或表题。',
    '严禁输出图片、图题、图示代码、HTML 或图表引用。配图由系统按本节设置另行处理。',
    '以招标要求和已知全局事实为准。资料仅供参考，不得编造数据、业绩或承诺。篇幅和图表按上述设置执行。',
  ].join('\n');
}

function overviewRequest(chapter) {
  const topics = (chapter.children || []).map(item=>item.title).join('、');
  return (topics ? '下级主题供归纳使用，具体细节留给下级章节。下级主题为' + topics + '。' : '') +
    '用一段话说清本节主要内容和各部分的关系，确需分层时最多两段。';
}

module.exports = { overviewStyle, overviewLength, overviewInstructions, overviewRequest };

const { isMainThread, parentPort, Worker, workerData } = require('node:worker_threads');

async function parseNodes(text) {
  const [{ unified }, remarkParse, remarkGfm] = await Promise.all([
    import('unified'),
    import('remark-parse'),
    import('remark-gfm'),
  ]);
  return unified().use(remarkParse.default).use(remarkGfm.default).parse(text).children || [];
}

// 专利交底书以单篇长稿导出。首次加载解析器和构建整棵语法树都在后台完成。
// 分章节导出仍复用原进程已加载的解析器，避免逐章创建线程。
function parseWordMarkdown(text, background = false) {
  if (!background || !isMainThread) return parseNodes(text);
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { wordMarkdown: text } });
    let completed = false;
    worker.once('message', nodes => {
      completed = true;
      resolve(nodes);
    });
    worker.once('error', reject);
    worker.once('exit', () => {
      if (!completed) reject(new Error('交底书解析中断，请重新导出。'));
    });
  });
}

if (!isMainThread && typeof workerData?.wordMarkdown === 'string') {
  parseNodes(workerData.wordMarkdown).then(nodes => parentPort.postMessage(nodes));
}

module.exports = { parseWordMarkdown };

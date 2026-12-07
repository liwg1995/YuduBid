const fs = require('node:fs');
const path = require('node:path');
const { createFactoryConversationCli } = require('./factoryConversationCli.cjs');
function createFactorySopDocker({ app, projects }) {
  const runner = createFactoryConversationCli({ app, projects });
  function runNode(value, node, request) {
    const controller = new AbortController();
    const runId = projects.sop.startExternal({ id: value.projectId, owner: value.rootRequirementId || value.id, controller, request });
    const startedAt = Date.now(); const scriptEvidence = [];let mcpProfile;
    const promise = (async () => {
    try {
      const project = projects.get(value.projectId);
      if(value.mcpBindings?.length)mcpProfile=await require('./factoryDockerMcp.cjs').prepareFactoryDockerMcp({runtime:projects.cliMcp,id:runId,bindings:value.mcpBindings,context:{projectId:project.id,runId,projectName:project.name,requestLabel:request.split('\n')[0].slice(0,120)},signal:controller.signal,environment:process.env});
      const options = { permissions:value.permissions, mcpProfile, id: runId, workspace: project.root, writable: true, runtime: 'docker', dockerImageId: value.dockerImageId, dockerEndpoint: value.dockerEndpoint, model: value.model, signal: controller.signal };
      const result = await runner.run({ ...options, readOnlySource: ['clarify', 'design', 'review'].includes(node.id), prompt: request + '\n必须实际更新本节点产物：' + node.artifactOutputs[0].path + '。只执行当前角色职责；不发起后续节点。' });
      let content = result.content;
      if (node.id === 'test') {
        const report = node.artifactOutputs[0].path;
        const originalReport = projects.readFile({ id: project.id, file: report });
        if (originalReport.content.trim().length < 4) throw Error('测试节点未生成有效测试报告。');
        if (fs.statSync(path.join(project.root, report)).mtimeMs < startedAt) throw Error('测试节点未更新本轮测试报告。');
        const info = projects.get(project.id);
        const script = ['test:ci', 'test', 'test:unit'].find(name => info.scripts.some(item => item.name === name));
        if (!script) throw Error('当前Docker测试验证需要package.json中的test:ci、test或test:unit脚本，不能将未执行测试判为通过。');
        let tested;
        try { tested = await runner.run({ ...options, script, prompt: '' }); }
        catch (error) { scriptEvidence.push({ script, isolation: 'docker', status: 'failed', exitCode: error.exitCode ?? null, output: error.output || error.message, at: new Date().toISOString() }); throw error; }
        scriptEvidence.push({ script, isolation: 'docker', status: 'passed', exitCode: tested.exitCode, at: new Date().toISOString() });
        if (projects.get(project.id).packageHash !== info.packageHash) throw Error('测试过程中项目脚本发生变化，请核对后重试。');
        if (projects.readFile({ id: project.id, file: report }).hash !== originalReport.hash) throw Error('测试过程中节点报告发生变化，请核对后重试。');
        fs.appendFileSync(path.join(project.root, report), '\n\n## 执行验证记录\n环境：Docker；实际命令：npm run ' + script + '；退出码：' + tested.exitCode + '。\n\n```text\n' + tested.content.slice(-8000).replace(/```/g, '~~~') + '\n```\n', 'utf8');
        content += '\n实际npm脚本 ' + script + '，退出码 ' + tested.exitCode + '\n' + tested.content.slice(-8000);
      }
      return projects.sop.finishExternal({ id: project.id, runId, result: content, scriptEvidence });
    } catch (error) { return projects.sop.finishExternal({ id: value.projectId, runId, error: error.message || String(error), scriptEvidence }); }
    finally{mcpProfile?.cleanup();}
    })();
    return { runId, promise };
  }
  return { runNode, status: image => runner.status('codex', { runtime: 'docker', dockerImage: image }) };
}
module.exports = { createFactorySopDocker };

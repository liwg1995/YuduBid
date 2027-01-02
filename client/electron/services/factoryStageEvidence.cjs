const path = require('node:path');
const fs = require('node:fs');
const { excludedSourceEntry } = require('./factorySourceFingerprint.cjs');

function sourceKind(file) {
  if (typeof file !== 'string' || file.includes('\\') || file.includes('\0')) return;
  const relative = path.posix.normalize(file);
  if (!relative.startsWith('source/') || relative.split('/').some(part => excludedSourceEntry(part.toLowerCase())) ||
      /\.(?:md|txt|lock|log|sqlite3?|db|png|webp|jpe?g|gif|ico|woff2?|ttf|map)$/i.test(relative) ||
      /\/(?:package(?:-lock)?\.json|pnpm-lock\.yaml)$/i.test(relative)) return;
  return /(?:^|\/)(?:__tests__|tests?|specs?|e2e)\/|(?:^|[._/-])(?:test|spec|e2e)(?:[._-]|$)/i.test(relative) ? 'test' : 'implementation';
}

// JS、TS 等可用于任一端，优先看项目目录、入口和明确的单端批次。
function implementationLayer(file, batchLayer) {
  if (/\.(?:vue|svelte|jsx|tsx|html?|css|scss|less)$/i.test(file)) return 'frontend';
  if (!/\.(?:[cm]?[jt]s|py|go|java|kt|cs|php|rs|rb)$/i.test(file) || /\.(?:config|d)\.[cm]?[jt]s$/i.test(file)) return;
  // server/public/app.js 与 frontend/server/handler.ts 以更近的目录为准。
  for (const part of file.split('/').slice(1, -1).reverse()) {
    if (/^(?:frontend|client|web|public|static|renderer)$/i.test(part)) return 'frontend';
    if (/^(?:backend|server)$/i.test(part)) return 'backend';
  }
  if (/\/(?:server|backend)\.[^.]+$/i.test(file)) return 'backend';
  if (/\/(?:frontend|browser)\.[^.]+$/i.test(file) ||
      (batchLayer !== 'backend' && /^source\/client\.[cm]?[jt]s$/i.test(file))) return 'frontend';
  return batchLayer;
}

function changedFiles(run) {
  const files = new Set(run.writtenFiles);
  for (const event of run.events || []) {
    if (event.action !== 'command' && event.action !== 'run') continue;
    for (const change of event.fileChanges || []) if (change.after !== undefined) files.add(change.file);
  }
  return files;
}

// 只统计本轮仍然有效的开发节点写入；没有逐文件记录的旧任务仍需读取源码。
function reviewScope(task, project) {
  if (!task.workflow.nodes.some(item => item.id === 'implement')) return;
  const ids = new Set();
  const invalidRuns = new Set();
  const invalid = new Set(task.invalidatedArtifactIds);
  for (const item of task.artifacts) {
    if (item.nodeId !== 'implement') continue;
    if (invalid.has(item.id)) invalidRuns.add(item.runId);
    else ids.add(item.runId);
  }
  // 重试可能只补写报告，源码由同一批次先前中断的运行写入。
  const batches = new Set(task.attempts?.filter(item => item.batchId && ids.has(item.runId)).map(item => item.batchId));
  for (const attempt of task.attempts || []) {
    if (attempt.nodeId === 'implement' && batches.has(attempt.batchId) && !invalidRuns.has(attempt.runId)) ids.add(attempt.runId);
    // 测试修复触发自动重审时，原测试报告虽已失效，其新增的实现仍在当前源码中。
    if (task.autoReviewRound && task.autoReviewRound === task.round &&
        attempt.nodeId === 'test' && attempt.round === task.round - 1) ids.add(attempt.runId);
  }
  const modules = new Map(task.developmentPlan?.modules?.map(item => [item.id, item.layers]));
  const batchLayers = new Map();
  for (const batch of task.developmentPlan?.batches || []) {
    const layers = new Set((batch.moduleIds || []).flatMap(id => modules.get(id) || []));
    if (layers.size === 1 && (layers.has('frontend') || layers.has('backend'))) batchLayers.set(batch.id, [...layers][0]);
  }
  const runLayers = new Map(task.attempts?.map(item => [item.runId, batchLayers.get(item.batchId)]));
  const groups = { implementation: [], test: [], frontend: [], backend: [] };
  const seen = new Set();
  for (const run of project.runs) {
    if (!ids.has(run.id)) continue;
    for (const raw of changedFiles(run)) {
      const kind = sourceKind(raw);
      if (!kind) continue;
      const file = path.posix.normalize(raw);
      const group = kind === 'test' ? kind : implementationLayer(file, runLayers.get(run.id)) || kind;
      if (groups[group].length >= 80 || seen.has(file)) continue;
      const stat = fs.lstatSync(path.join(project.root, file), { throwIfNoEntry:false });
      if (!stat?.isFile() || !stat.size) continue;
      seen.add(file);
      groups[group].push(file);
    }
  }
  const { frontend, backend, test, implementation } = groups;
  // 有交互脚本时，读过样式表或 HTML 外壳不能替代核对实际交互。
  const scripts = frontend.filter(file => !/\.(?:html?|css|scss|less)$/i.test(file));
  const pages = frontend.filter(file => /\.html?$/i.test(file));
  const ui = scripts.length ? scripts : pages.length ? pages : frontend;
  const examples = [ui[0], backend[0]].filter(Boolean);
  const scope = { implementation:[...new Set([...examples, ...frontend, ...backend, ...implementation])].slice(0,80), test };
  if (ui.length && backend.length) scope.layers = { frontend:ui, backend };
  return scope;
}

function reviewIssues(scope, readPaths) {
  if (!scope) return [];
  const reads = new Set(readPaths.map(file => path.posix.normalize(file)));
  const issues = [];
  const required = scope.layers ? [[scope.layers.frontend, '前端实现源码'], [scope.layers.backend, '后端实现源码']]
    : [[scope.implementation, '实现源码']];
  for (const [candidates, label] of [...required, [scope.test, '测试用例']]) {
    if (!candidates.length) continue;
    if (!candidates.some(file => reads.has(file))) issues.push('给出通过或退回结论前请用 read 或 read_many 核对本次修改的' + label + '，例如 ' + candidates[0] + '。');
  }
  if (!scope.test.length && !scope.implementation.length && ![...reads].some(file => sourceKind(file))) {
    issues.push('请用 read 或 read_many 读取 source/ 下的实际代码，不能仅凭阶段文档批准或退回。');
  }
  return issues;
}

function finalScripts(deferred, scripts) {
  if (deferred.length) return deferred;
  const available = scripts.map(item => item.name);
  // 单元测试可能是唯一的测试入口，全量 test 缺失时不能只做构建或静态检查。
  const fallback = ['test', 'test:ci', 'test:all', 'test:unit', 'unit', 'e2e'].find(name => available.includes(name));
  return fallback ? [fallback] : [];
}

// 只核对新增的明确成功声明。历史记录与“下一阶段需通过”之类的计划不算作本轮执行。
function newScriptClaims(report, previous = '') {
  const old = new Set(previous.split(/\r?\n/).map(line => line.trim()));
  const claims = new Set();
  for (const line of report.split(/\r?\n/)) {
    if (old.has(line.trim())) continue;
    for (const part of line.split(/[。；;！]/)) {
      const text = part.replace(/[`*]/g, '');
      if (/未执行|未运行|未通过|尚未|待执行|计划|预计|待验证|留待|下一阶段|需通过|未实际/.test(text)) continue;
      for (const match of text.matchAll(/\bnpm[ \t]+(?:run[ \t]+(\w[\w.:-]*\b)|(?:test|t)\b)/g)) {
        const result = text.slice(match.index + match[0].length).split(/\bnpm\s/)[0].slice(0, 100);
        if (/^(?:\s|的|脚本|命令|本身)*(?:未获|被拒绝|被环境拒绝|已延期|被延后|延期|未实际运行)/.test(result)) continue;
        if (/(?:全部|执行|测试|检查|已)?通过|退出码\s*[:：=]?\s*0\b|\bpassed\b/i.test(result)) {
          claims.add(match[1] || 'test');
        }
      }
    }
  }
  return [...claims];
}

function currentChecks(runs, sourceHash) {
  const latest = new Map(runs.map(run => [run.script, run]));
  return [...latest.values()].filter(run => run.status === 'passed' && run.exitCode === 0 && sourceHash &&
    run.sourceHashBefore === sourceHash && run.sourceHashAfter === sourceHash && !emptyCheck(run));
}

function emptyCheck(run) {
  // node --test 不匹配任何用例时也会退出 0。只识别明确的空回执，不猜测未知测试框架。
  if (/^(?:lint|build|typecheck|format|dev|start|prepare)(?:[:.-]|$)/i.test(run.script)) return true;
  const command = (run.command || '').trim();
  if (/^(?:true|exit\s+0|(?:echo|printf)\s+[^;&|\n]+)$/i.test(command)) return true;
  const output = run.output || '';
  if (/^(?:#|ℹ) (?:fail|cancelled) [1-9]\d*\s*$/m.test(output)) return true;
  if (/^(?:#|ℹ) pass [1-9]\d*\s*$/m.test(output)) return false;
  return /^(?:#|ℹ) (?:tests|pass) 0\s*$/m.test(output) || /^No tests found, exiting with code 0\s*$/im.test(output);
}

function rejectsApproval(text) {
  return /^\s*(?:#{1,6}\s*)?(?:REJECT|(?:(?:评审)?结论|decision)\s*[:：]\s*(?:REJECT|changes|blocked))(?:\s|[。！,:：，(（]|$)/im.test(text.replace(/\*\*|`/g, ''));
}

function latest(task, nodeId) {
  return task.artifacts.findLast(item => item.nodeId === nodeId && !task.invalidatedArtifactIds?.includes(item.id));
}

function assertReviewed(task, hash) {
  if (!task.workflow.nodes.some(item => item.id === 'implement')) return;
  if (!hash || latest(task, 'review')?.sourceHash !== hash) throw Error('当前源码没有匹配的独立评审记录。请从「独立评审」重试，再执行测试。');
}

function assertTested(task, hash) {
  if (!task.workflow.nodes.some(item => item.id === 'implement')) return;
  assertReviewed(task, hash);
  const test = latest(task, 'test');
  if (test?.sourceHash !== hash || !test?.checkRunIds?.length) throw Error('当前源码缺少有效测试记录。请从「测试验证」重试。');
}

module.exports = { sourceKind, changedFiles, reviewScope, reviewIssues, finalScripts, currentChecks, newScriptClaims, rejectsApproval, assertReviewed, assertTested };

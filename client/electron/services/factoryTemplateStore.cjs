const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeCondition } = require('./factoryStageConditions.cjs');
const { builtInTemplates } = require('./factoryTemplates.cjs');

const builtIns = builtInTemplates.map((template) => ({ ...template, builtIn: true }));

function field(value, label, max, required = false) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new Error(label + (required ? '须填写，且' : '') + '不超过 ' + max + ' 字。');
  }
  return value.trim();
}

function applyStages(base, requested) {
  if (requested === undefined) return base.stages;
  if (!Array.isArray(requested)) throw new Error('请提交有效的流程步骤。');

  const required = base.stages.filter((stage) => !stage.optional);
  const fixed = new Map(required.map((stage) => [stage.id, stage]));
  const baseStages = new Map(base.stages.map((stage) => [stage.id, stage]));
  const preceding = new Map();
  let position = 0;
  let groupStart = 0;
  const stages = requested.map((entry, index) => {
    const id = entry?.id;
    if (typeof id !== 'string' || preceding.has(id)) throw new Error('流程步骤编号无效或重复。');
    const stage = fixed.get(id);
    if (stage) {
      if (required[position]?.id !== id) throw new Error('关键步骤的编号和顺序已固定。');
      if (entry.condition != null) throw new Error('执行条件仅适用于可选步骤。');
      if (entry.parallelWith != null) throw new Error('并行分支仅适用于相邻的可选步骤。');
      groupStart = index;
      position += 1;
      preceding.set(id, stage);
      return stage.review
        ? { ...stage, criteria: field(entry.text, '审核要求', 4000) }
        : { ...stage, instruction: field(entry.text, '步骤说明', 4000, true) };
    }
    if (!/^optional_[a-z0-9]{1,32}_[a-z0-9]{1,16}$/.test(id)) throw new Error('可选步骤编号无效。');
    const parallelWith = entry.parallelWith === undefined ? baseStages.get(id)?.parallelWith : entry.parallelWith;
    if (parallelWith != null) {
      const previousId = requested[index - 1]?.id;
      if (parallelWith !== previousId || !preceding.get(previousId)?.optional) {
        throw new Error('并行分支须与紧邻的前一个可选步骤并行。');
      }
    } else {
      groupStart = index;
    }
    const conditionSources = groupStart === index ? preceding : new Map([...preceding].slice(0, groupStart));
    const rule = entry.condition === undefined ? baseStages.get(id)?.condition : entry.condition;
    const optional = {
      id, optional: true,
      label: field(entry.label, '可选步骤名称', 40, true),
      instruction: field(entry.text, '步骤说明', 4000, true),
      condition: normalizeCondition(rule, conditionSources),
      ...(parallelWith != null && { parallelWith }),
    };
    preceding.set(id, optional);
    return optional;
  });
  if (position !== required.length || stages.at(-1)?.id !== 'final-review') {
    throw new Error('请保留全部关键步骤，可选步骤应放在成稿验收之前。');
  }
  return stages;
}

function applyFields(base, input) {
  return {
    name: field(input.name, '模板名称', 80, true),
    description: input.description === undefined ? base.description : field(input.description, '模板简介', 400),
    instructions: input.instructions === undefined ? base.instructions : field(input.instructions, '通用交付要求', 4000),
    stages: applyStages(base, input.stages),
  };
}

function templateOrigin(template) {
  if (template.originId) return template.originId;
  // 最初保存的模板副本未记录来源，步骤配置与内置版本一致。
  const builtIn = builtIns.find((item) => item.id === template.id || (
    item.stages.length === template.stages.length && item.stages.every((step, index) => {
      const saved = template.stages[index];
      return step.id === saved.id && step.label === saved.label && step.instruction === saved.instruction;
    })
  ));
  return builtIn?.id || template.id;
}

function createFactoryTemplateStore({ root, writeJson, now }) {
  const file = path.join(root, 'templates.json');
  function readSaved() {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : [];
  }
  function save(templates) {
    fs.mkdirSync(root, { recursive: true });
    writeJson(file, templates);
  }
  function list() {
    const latest = new Map();
    for (const template of readSaved()) {
      const current = latest.get(template.id);
      if (!current || current.version < template.version) latest.set(template.id, template);
    }
    return [...builtIns, ...latest.values()];
  }
  function versions(id, saved = readSaved()) {
    const builtIn = builtIns.find((item) => item.id === id);
    if (builtIn) return [builtIn];
    const matches = saved.filter((item) => item.id === id).sort((left, right) => right.version - left.version);
    if (!matches.length) throw new Error('流程模板不存在。');
    return matches;
  }
  function find(editions, version) {
    const template = version === undefined ? editions[0] : editions.find((item) => item.version === version);
    if (!template) throw new Error('指定的流程模板版本不存在。');
    return template;
  }
  function copy(input) {
    const saved = readSaved();
    const source = find(versions(input.sourceId, saved), input.sourceVersion);
    const template = {
      ...applyFields(source, input), id: randomUUID(), version: 1, originId: templateOrigin(source),
      publishedAt: now(),
    };
    save([...saved, template]);
    return template;
  }
  function publish(input) {
    const saved = readSaved();
    const history = versions(input.templateId, saved);
    const latest = history[0];
    if (latest.builtIn) throw new Error('请先复制内置模板再编辑。');
    if (latest.version !== input.expectedVersion) throw new Error('模板已发布新版本，请重新打开后编辑。');
    const base = find(history, input.baseVersion);
    const template = {
      ...latest, ...applyFields(base, input), version: latest.version + 1,
      originId: templateOrigin(latest), basedOnVersion: base.version, publishedAt: now(),
    };
    save([...saved, template]);
    return template;
  }

  return { list, versions, get: (id, version) => find(versions(id), version), copy, publish };
}

module.exports = { createFactoryTemplateStore, templateOrigin };

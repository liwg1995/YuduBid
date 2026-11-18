const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { builtInTemplates } = require('./factoryTemplates.cjs');

const builtIns = builtInTemplates.map((template) => ({ ...template, builtIn: true }));

function field(value, label, max, required = false) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new Error(label + (required ? '须填写，且' : '') + '不超过 ' + max + ' 字。');
  }
  return value.trim();
}

function applyFields(base, input) {
  let stages = base.stages;
  if (input.stages !== undefined) {
    if (!Array.isArray(input.stages) || input.stages.length !== base.stages.length) {
      throw new Error('请为模板中的每个步骤提交配置。');
    }
    stages = base.stages.map((stage, index) => {
      const entry = input.stages[index];
      if (entry?.id !== stage.id) throw new Error('流程步骤的编号和顺序已固定。');
      return stage.review
        ? { ...stage, criteria: field(entry.text, '审核要求', 4000) }
        : { ...stage, instruction: field(entry.text, '步骤说明', 4000, true) };
    });
  }
  return {
    name: field(input.name, '模板名称', 80, true),
    description: input.description === undefined ? base.description : field(input.description, '模板简介', 400),
    instructions: input.instructions === undefined ? base.instructions : field(input.instructions, '通用交付要求', 4000),
    stages,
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

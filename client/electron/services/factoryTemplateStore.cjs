const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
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
        ? { ...stage, criteria: field(entry.text, '复核要求', 4000) }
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
  function draftIdentity(target) {
    if (!target || !['copy', 'publish'].includes(target.mode) || !Number.isInteger(target.sourceVersion)) throw new Error('草稿来源无效。');
    if (target.draftId !== undefined && !/^[a-zA-Z0-9-]{1,80}$/.test(target.draftId)) throw new Error('草稿编号无效。');
    find(versions(target.sourceId), target.sourceVersion);
    return createHash('sha256').update(JSON.stringify([target.mode, target.sourceId, target.sourceVersion, ...(target.draftId ? [target.draftId] : [])])).digest('hex');
  }
  function loadDraft(target) {
    const key = draftIdentity(target);
    const draftFile = path.join(root, 'template-drafts', key + '.json');
    const record = fs.existsSync(draftFile) ? JSON.parse(fs.readFileSync(draftFile, 'utf-8')) : { target, revision: 0, data: null };
    const published = readSaved().filter((item) => item.draftOrigin?.key === key)
      .reduce((revision, item) => Math.max(revision, item.draftOrigin.revision), -1);
    return published >= record.revision ? { target, revision: published + 1, data: null } : record;
  }
  function saveDraft({ target, expectedRevision, data }) {
    const key = draftIdentity(target);
    const current = loadDraft(target);
    if (current.revision !== expectedRevision) throw new Error('草稿已被其他窗口更新，请重新打开后恢复，当前编辑内容仍保留在窗口中。');
    if (!data || !['name', 'description', 'instructions'].every((field) => typeof data[field] === 'string')
      || !Array.isArray(data.steps) || data.steps.some((step) => !step || typeof step.id !== 'string' || typeof step.label !== 'string')
      || JSON.stringify(data).length > 2_000_000) throw new Error('草稿内容无效或超过保存大小限制。');
    const record = { target, revision: current.revision + 1, updatedAt: now(), data };
    const directory = path.join(root, 'template-drafts');
    fs.mkdirSync(directory, { recursive: true });
    writeJson(path.join(directory, key + '.json'), record);
    return record;
  }
  function discardDraft({ target, expectedRevision }) {
    const key = draftIdentity(target);
    const current = loadDraft(target);
    if (current.revision !== expectedRevision) throw new Error('草稿已被其他窗口更新，请刷新目录后再放弃。');
    const record = { target, revision: current.revision + 1, updatedAt: now(), data: null };
    fs.mkdirSync(path.join(root, 'template-drafts'), { recursive: true });
    writeJson(path.join(root, 'template-drafts', key + '.json'), record);
    return record;
  }
  function listDrafts() {
    const directory = path.join(root, 'template-drafts');
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory).filter((file) => /^[a-f0-9]{64}\.json$/.test(file)).flatMap((file) => {
      const record = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf-8'));
      const latest = loadDraft(record.target);
      return latest.data ? [{ name: latest.data.name, target: latest.target, revision: latest.revision, updatedAt: latest.updatedAt }] : [];
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  function draftOrigin(input, target) {
    if (input.draftRevision === undefined) return undefined;
    const actual = input.draftTarget || target;
    if (actual.mode !== target.mode || actual.sourceId !== target.sourceId || actual.sourceVersion !== target.sourceVersion) throw new Error('发布来源与草稿不一致。');
    const key = draftIdentity(actual);
    if (loadDraft(actual).revision !== input.draftRevision) throw new Error('草稿已被其他窗口更新，请重新打开后再发布。');
    return { key, revision: input.draftRevision };
  }
  function copy(input) {
    const saved = readSaved();
    const source = find(versions(input.sourceId, saved), input.sourceVersion);
    const template = {
      ...applyFields(source, input), id: randomUUID(), version: 1, originId: templateOrigin(source),
      publishedAt: now(), draftOrigin: draftOrigin(input, { mode: 'copy', sourceId: source.id, sourceVersion: source.version }),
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
      draftOrigin: draftOrigin(input, { mode: 'publish', sourceId: base.id, sourceVersion: base.version }),
    };
    save([...saved, template]);
    return template;
  }

  return { list, versions, loadDraft, saveDraft, discardDraft, listDrafts, get: (id, version) => find(versions(id), version), copy, publish };
}

module.exports = { createFactoryTemplateStore, templateOrigin };

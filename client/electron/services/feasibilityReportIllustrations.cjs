const { chooseVector } = require('./contentVectorPolicy.cjs');
const { generateImageWithRetry } = require('./imageGenerationRetry.cjs');
const { illustrationPlanMessages } = require('./feasibilityReportPrompts.cjs');
const { vectorDefaults, figureMarkdown, illustrationBlocks, figureSource } = require('../../src/shared/utils/figureDocument.mjs');

function singleLine(value, maxLength = 100) { return String(value || '').replace(/[\[\]*<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxLength); }
function normalizeMermaidCode(value) { return String(value || '').replace(/^```(?:mermaid)?\s*/i, '').replace(/\s*```$/i, '').trim(); }
function normalizeIllustrationPlan(value) {
  const source = value && typeof value === 'object' ? value : {};
  const image = source.image && typeof source.image === 'object' ? source.image : {};
  const mermaid = source.mermaid && typeof source.mermaid === 'object' ? source.mermaid : {};
  const diagram = source.diagram && typeof source.diagram === 'object' ? source.diagram : {};
  const nodes = Array.isArray(diagram.nodes) ? diagram.nodes : [];
  const arrows = Array.isArray(diagram.arrows) ? diagram.arrows : [];
  return {
    image: {
      needed: Boolean(image.needed && image.prompt),
      style: image.style === 'realistic_photo' ? 'realistic_photo' : 'engineering_diagram',
      title: singleLine(image.title || '项目配图'),
      prompt: String(image.prompt || '').trim(),
    },
    mermaid: {
      needed: Boolean(mermaid.needed && mermaid.code),
      title: singleLine(mermaid.title || '项目流程'),
      code: normalizeMermaidCode(mermaid.code),
    },
    diagram: {
      needed: Boolean(diagram.needed && nodes.length >= 2),
      type: singleLine(diagram.type || 'architecture', 32),
      style: singleLine(diagram.style || 'document', 24),
      title: singleLine(diagram.title || '项目技术图谱'),
      subtitle: singleLine(diagram.subtitle, 120),
      nodes,
      arrows,
    },
  };
}

function appendAiImage(content, plan, generated) {
  if (!generated?.asset_url) return content;
  const title = singleLine(plan.title || generated.title || '项目配图');
  const caption = title.endsWith('图') || title.endsWith('示意图') ? title : `${title}示意图`;
  return `${String(content || '').trimEnd()}\n\n<!-- yibiao-illustration:ai -->\n![${caption}](${generated.asset_url})\n\n*图：${caption}*`;
}

function appendMermaid(content, plan) {
  if (!plan?.code) return content;
  const title = singleLine(plan.title || '项目流程');
  const caption = title.endsWith('图') ? title : `${title}图`;
  return `${String(content || '').trimEnd()}\n\n<!-- yibiao-illustration:mermaid -->\n\`\`\`mermaid\n${normalizeMermaidCode(plan.code)}\n\`\`\`\n\n*图：${caption}*`;
}

function appendTechnicalDiagram(content, plan, generated) {
  if (!generated?.asset_url) return content;
  const title = singleLine(plan.title || generated.title || '项目技术图谱');
  const caption = title.endsWith('图') || title.endsWith('图谱') ? title : `${title}图`;
  return `${String(content || '').trimEnd()}\n\n<!-- yibiao-illustration:diagram -->\n![${caption}](${generated.asset_url})\n\n*图：${caption}*`;
}

const labels = { svg: 'SVG', visio: 'Visio', ai: 'AI 生图', diagram: '技术图谱', mermaid: 'Mermaid' };
const formats = Object.keys(labels);
const byFormat = init => Object.fromEntries(formats.map(key => [key, init(key)]));

function existingFigures(content) {
  return illustrationBlocks(content).map(block => {
    if (block.mermaid) return 'mermaid';
    const type = block.block.match(/yibiao-illustration:(svg|visio|diagram|ai)\b/)?.[1];
    if (type) return type;
    if (block.url.includes('/visio-')) return 'visio';
    if (block.url.includes('/figure-')) return 'svg';
  }).filter(Boolean);
}

// 图稿的原始返回、路径及项目数据不写入任务日志。
function failureHint(error) {
  const status = Number(error?.status);
  if ([401, 403].includes(status)) return '请求未获授权，请核对所选模型及其密钥。';
  if (status === 404) return '服务地址或模型不存在，请核对配置。';
  if (status === 429) return '请求受限，请稍后重试。';
  if (status >= 500 && status <= 599) return '模型服务暂时不可用，请稍后重试。';
  if (error?.name === 'TimeoutError') return '模型请求超时，请稍后重试。';
  if (error?.stage === 'save' || error?.stage === 'download') return '图片未能保存到本地，请检查网络和存储空间。';
  if (error?.figureMismatch || error?.figureReason) return '图稿未通过正文或排版核对，可补充依据后重新绘图。';
  return '未取得有效图稿，请核对正文依据与模型配置。';
}

function createFeasibilityIllustrations({ aiService, technicalDiagramService, options, initial, allLeaves, isPauseRequested }) {
  const stats = byFormat(() => ({ planned: 0, attempted: 0, success: 0, failed: 0, skipped: 0 }));
  const warnings = [];
  const ai = options.useAiImages && options.maxAiImages > 0;
  const limits = {
    ai: ai && aiService.getImageModelAvailability?.()?.available ? options.maxAiImages : 0,
    diagram: options.useTechnicalDiagrams && technicalDiagramService?.generateDiagram && aiService.isSkillEnabled?.('technical-diagram') ? 6 : 0,
    mermaid: options.useMermaidImages ? 6 : 0,
    svg: options.useSvgImages ? 6 : 0,
    visio: options.useVisioImages ? 6 : 0,
  };
  if (ai && !limits.ai) warnings.push('生图模型不可用，已跳过 AI 生图。');
  if (options.useTechnicalDiagrams && !limits.diagram) warnings.push('技术图谱技能未启用，已跳过该方式。');
  const enabled = formats.filter(key => limits[key]);
  const appearance = vectorDefaults(options);
  const used = byFormat(() => 0);
  const seen = new Map();
  let planningFailed = 0;
  // 限额按整份报告计算，补写、暂停后继续和指定单节都要扣除保留的图。
  function account(item, content, change) {
    const types = existingFigures(content);
    for (const type of types) used[type] += change;
    if (types.some(type => type === 'svg' || type === 'visio')) {
      const key = figureSource(content);
      if (change > 0) seen.set(item.id, key);
      else seen.delete(item.id);
    }
  }
  for (const { item } of allLeaves) if (item.content) account(item, item.content, 1);
  const available = type => used[type] + stats[type].planned < limits[type];

  async function illustrate({ item, path, markdown, previous, save, log }) {
    if (!enabled.length) return;
    if (previous) account(item, previous, -1);
    const content = markdown;
    const prefix = '“' + item.title + '”';
    async function tryImage(type, generate) {
      if (isPauseRequested() || !available(type)) return false;
      const stat = stats[type];
      stat.planned++;
      stat.attempted++;
      log(prefix + '正在生成' + labels[type] + '配图。');
      try {
        const result = await generate();
        const vector = type === 'svg' || type === 'visio';
        const next = vector ? markdown + '\n\n' + figureMarkdown(result) : result;
        if (!next || next === markdown || (vector && !result?.url)) throw Error('配图未生成');
        save(next, vector ? [result.url] : undefined);
        markdown = next;
        stat.success++;
        return true;
      } catch (error) {
        stat.failed++;
        if ([401, 403, 404].includes(Number(error?.status))) limits[type] = 0;
        log(prefix + labels[type] + '配图失败，已保留正文。' + failureHint(error));
        return false;
      }
    }

    let vectorAdded = false;
    if ((limits.svg || limits.visio) && !isPauseRequested()) {
      const profile = chooseVector(item.title, content, undefined, 'auto', {
        item, parentChapters: path.slice(0, -1).map(title => ({ title })),
      });
      const preferred = limits[profile.format] ? profile.format : (limits.svg ? 'svg' : 'visio');
      const other = preferred === 'svg' ? 'visio' : 'svg';
      const type = available(preferred) || !available(other) ? preferred : other;
      const key = figureSource(content);
      if (!profile.needed || !available(type) || [...seen.values()].includes(key)) {
        stats[type].skipped++;
      } else {
        const params = { app: require('electron').app, aiService, title: item.title, content, outline: initial.outlineData.outline };
        const svg = async () => {
          const figures = require('./bidFigure.cjs');
          return figures.draw({
            ...params, nodeId: item.id, chapterPath: profile.path, theme: appearance.figureTheme,
            style: appearance.figureStyle, kind: 'auto',
            onProgress: ({ phase, attempt, total }) => {
              if (phase === '正在提取图稿' && attempt > 1) log(prefix + '正在调整 SVG 图稿（' + attempt + '/' + total + '）。');
            },
          });
        };
        if (type === 'visio') {
          vectorAdded = await tryImage('visio', () => require('./visioFigure.cjs').drawVisio({
            ...params, settings: appearance.visio, profile,
          }));
          if (!vectorAdded && limits.visio && available('svg') && !isPauseRequested()) {
            log(prefix + '改用已启用的 SVG 配图。');
            vectorAdded = await tryImage('svg', svg);
          }
        } else vectorAdded = await tryImage('svg', svg);
        if (vectorAdded) seen.set(item.id, key);
      }
    }
    // 已有矢量图时不再为同一节请求内容相近的流程图或技术图谱。
    const useAiImages = available('ai');
    const useMermaidImages = !vectorAdded && available('mermaid');
    const useTechnicalDiagrams = !vectorAdded && available('diagram');
    if (isPauseRequested() || !(useAiImages || useMermaidImages || useTechnicalDiagrams)) return;
    log(prefix + '正在编排配图。');
    let plan;
    try {
      const result = await aiService.collectJsonResponse({
        messages: illustrationPlanMessages({ projectInfo: initial.projectInfo, sectionPath: path, section: item, content,
          useAiImages, useMermaidImages, useTechnicalDiagrams }),
        temperature: 0.2, failureMessage: '模型返回的配图编排无效', normalizer: normalizeIllustrationPlan, max_retries: 1,
      });
      plan = normalizeIllustrationPlan(result);
    } catch (error) {
      planningFailed++;
      log(prefix + '配图编排失败，已保留正文和已有配图。' + failureHint(error));
      return;
    }
    if (useAiImages && plan.image.needed) await tryImage('ai', async () => {
      const generated = await generateImageWithRetry(aiService, {
        title: plan.image.title, logTitle: '可研配图-' + item.id + '-' + plan.image.title, prompt: plan.image.prompt, style: plan.image.style,
      }, { interrupted: isPauseRequested, onRetry: message => log(prefix + message) });
      return appendAiImage(markdown, plan.image, generated);
    });
    if (useTechnicalDiagrams && plan.diagram.needed) await tryImage('diagram', async () =>
      appendTechnicalDiagram(markdown, plan.diagram, await technicalDiagramService.generateDiagram(plan.diagram)));
    if (useMermaidImages && plan.mermaid.needed) await tryImage('mermaid', () => appendMermaid(markdown, plan.mermaid));
  }

  function summary() {
    const count = formats.reduce((sum, type) => sum + stats[type].success, 0);
    const failed = formats.reduce((sum, type) => sum + stats[type].failed, 0);
    return (count ? ' 已保存配图 ' + count + ' 张。' : '') +
      (failed || planningFailed ? ' 配图失败 ' + failed + ' 张，编排失败 ' + planningFailed + ' 节，已保留正文。' : '');
  }
  return { stats, illustrate, summary, description: (enabled.map(key => labels[key]).join('、') || '不配图') + '。' + warnings.join('') };
}

module.exports = { createFeasibilityIllustrations };

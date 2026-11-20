import type { AiConfig } from '../../shared/types/config';

export const factoryTaskExamples: Record<string, { title: string; brief: string }> = {
  'software-design': { title: '库存管理系统设计说明', brief: '系统范围：入库、出库、库存查询和盘点。\n使用角色：仓库管理员、业务审核人。\n交付内容：模块划分、关键流程、接口、数据结构与异常处理。\n验收重点：库存变更可追踪，重复提交不重复扣减，权限边界明确。\n待确认：部署规模和外部系统接口。' },
  'test-design': { title: '库存管理系统测试方案与用例', brief: '测试范围：入库、出库、库存查询和盘点。\n依据：需求说明和已确认的设计资料。\n覆盖重点：正常流程、权限校验、库存不足、并发扣减和重复提交。\n交付内容：测试范围、环境要求、用例步骤、预期结果和需求追踪。\n待确认：测试环境、数据规模和性能指标。' },
  proposal: { title: '库存管理系统实施方案', brief: '目标：完成库存管理系统建设与上线。\n范围：需求梳理、方案设计、实施部署、培训与验收。\n交付内容：实施步骤、阶段成果、责任分工、风险及验收条件。\n验收重点：业务流程可用，数据迁移可核对，异常情况可回退。\n待确认：项目周期、资源投入与对接范围。' },
};

export function factoryModelIssues(config: AiConfig): string[] {
  const issues: string[] = [];
  if (!config.model_name?.trim()) issues.push('尚未填写文本模型名称');
  if (config.text_model_provider !== 'ollama' && !config.api_key?.trim()) issues.push('尚未填写文本模型密钥');
  try {
    const url = new URL(config.base_url);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error();
  } catch { issues.push('文本模型服务地址无效'); }
  return issues;
}

export async function loadFactoryModelConfig() {
  if (!window.yibiao) throw new Error('请在桌面客户端中检查文本模型配置。');
  return window.yibiao.config.load();
}

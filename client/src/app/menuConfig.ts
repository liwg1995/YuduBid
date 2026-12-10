import { getStoredUiAppearance } from '../shared/uiAppearance';
import type { AppMenuGroup, AppMenuItem, SectionId } from '../shared/types/navigation';
import type { FeatureModuleId, FeatureModuleSettings } from '../shared/types';

export const configurableFeatureModules: Array<{ id: FeatureModuleId; label: string; description: string; modernOnly?: boolean }> = [
  { id: 'presales', label: '售前工作台', description: '客户材料分析、调研准备、方案架构、可研报告、图表和汇报材料' },
  { id: 'bid', label: '招投标', description: '方案生成、知识库、查重、暗标检查、废标项检查和投标机会' },
  { id: 'factory', label: '软件工厂', description: '开发对话、流程任务、成果复核和交付档案', modernOnly: true },
  { id: 'official-document', label: '公文写作', description: '智能起草、格式检查、润色改写和模板库' },
  { id: 'grant-application', label: '课题申报', description: '启动诊断、选题政策、申报书撰写、评审优化和答辩' },
  { id: 'project-management', label: '项目协作', description: '项目类型、项目管理和项目历史' },
  { id: 'thesis-tutor', label: '论文导师', description: '诊断、选题、综述、研究设计、图表、成稿和评审' },
  { id: 'copyright', label: '软件著作', description: '软著项目管理、源码筛选和申请材料生成' },
  { id: 'patent', label: '专利生成', description: '专利挖掘、交底书生成、查新分析和修订迭代' },
];

export const appMenuItems: AppMenuItem[] = [
  {
    id: 'technical-plan',
    label: '方案生成',
    description: '完整投标文件、技术文件与商务文件编制',
  },
  { id: 'existing-plan-expansion', label: '方案扩写', description: '导入 DOCX 原方案，保留原稿格式补充内容' },

  {
    id: 'bid-template-management',
    label: '模板管理',
    description: '管理招投标 Word 导出模板',
  },
  {
    id: 'knowledge-base',
    label: '知识库',
    description: '文档资料与图片素材',
  },
  {
    id: 'credential-library',
    label: '资信库',
    description: '企业资质、人员和项目业绩',
  },
  {
    id: 'duplicate-check',
    label: '标书查重',
    description: '相似度与重复表达检测',
  },
  { id: 'blind-check', label: '暗标检查', description: '匿名风险与文档结构检查' },
  {
    id: 'rejection-check',
    label: '废标项检查',
    description: '硬性条款与响应完整性',
  },
  {
    id: 'bid-opportunity',
    label: '投标机会',
    description: '机会发现与线索跟踪',
  },
];

const presalesMenuItems: AppMenuItem[] = [
  {
    id: 'presales-projects',
    label: '售前项目',
    description: '创建、检索和管理售前项目',
  },
  {
    id: 'presales-workbench',
    label: '售前工作台',
    description: '进入项目后的分析与交付',
  },
  {
    id: 'feasibility-report',
    label: '可研报告',
    description: '项目前期论证与可行性研究报告编制',
  },
];

const projectManagementMenuItems: AppMenuItem[] = [
  {
    id: 'project-types',
    label: '项目类型',
    description: '类型与分组字典管理',
  },
  {
    id: 'project-management',
    label: '项目管理',
    description: '计划、执行、汇报、复盘和合规',
  },
  {
    id: 'project-history',
    label: '项目历史',
    description: '项目列表、阶段产出和预览',
  },
];

const softwareCopyrightMenuItems: AppMenuItem[] = [
  {
    id: 'software-copyright',
    label: '软著项目',
    description: '创建、检索和管理软著项目',
  },
];

const officialDocumentMenuItems: AppMenuItem[] = [
  {
    id: 'official-document-drafting',
    label: '智能起草',
    description: '通知、请示、报告等公文材料',
  },
  {
    id: 'official-document-check',
    label: '格式检查',
    description: '文种、结构和降 AI 味检查',
  },
  {
    id: 'official-document-polish',
    label: '润色改写',
    description: '公文草稿优化与定向改写',
  },
  {
    id: 'official-document-templates',
    label: '模板库',
    description: '常用公文场景模板',
  },
];

const grantApplicationMenuItems: AppMenuItem[] = [
  {
    id: 'grant-projects',
    label: '课题项目',
    description: '创建、检索和管理课题申报项目',
  },
  {
    id: 'grant-diagnosis',
    label: '启动诊断',
    description: '级别、学科、材料和流程判断',
  },
  {
    id: 'grant-topic-policy',
    label: '选题与政策',
    description: '政策情报、选题评估和文献空白',
  },
  {
    id: 'grant-proposal',
    label: '申报书撰写',
    description: '框架、正文、前期基础和导出',
  },
  {
    id: 'grant-review-defense',
    label: '评审优化与答辩',
    description: '八维检测、成果汇编和答辩演练',
  },
];

const thesisTutorMenuItems: AppMenuItem[] = [
  {
    id: 'thesis-diagnosis',
    label: '启动诊断',
    description: '定位阶段与路径安排',
  },
  {
    id: 'thesis-topic',
    label: '选题与开题',
    description: '选题评估与开题框架',
  },
  {
    id: 'thesis-literature',
    label: '文献综述',
    description: '检索策略与综述组织',
  },
  {
    id: 'thesis-methodology',
    label: '研究设计',
    description: '方法、数据与技术路线',
  },
  {
    id: 'thesis-data',
    label: '数据与实证',
    description: '数据预检与分析路线',
  },
  {
    id: 'thesis-charts',
    label: '图表与模型图',
    description: '研究框架与技术路线图',
  },
  {
    id: 'thesis-drafting',
    label: '自动成稿',
    description: '基于材料生成论文初稿',
  },
  {
    id: 'thesis-writing',
    label: '逐章写作',
    description: '文献驱动正文与批注',
  },
  {
    id: 'thesis-review',
    label: '评审与答辩',
    description: '修改清单与答辩准备',
  },
  {
    id: 'thesis-format',
    label: '格式与查重',
    description: '引用、排版和降 AI 味',
  },
];

const patentMenuItems: AppMenuItem[] = [
  {
    id: 'patent-projects',
    label: '专利项目',
    description: '创建、检索和管理专利项目',
  },
  {
    id: 'patent-mining',
    label: '专利挖掘',
    description: '项目扫描与专利点分析',
  },
  {
    id: 'patent-disclosure',
    label: '交底书生成',
    description: '技术交底书撰写与导出',
  },
  {
    id: 'patent-prior-art',
    label: '查新增强',
    description: '可选，补充现有技术与区别点',
  },
  {
    id: 'patent-iteration',
    label: '修订新版本',
    description: '可选，补充、纠错和版本留档',
  },
];

const developerMenuItems: AppMenuItem[] = [
  {
    id: 'developer-test',
    label: '测试页',
    description: '开发者问题复现入口',
  },
];

export function isFeatureModuleEnabled(moduleSettings: FeatureModuleSettings | null | undefined, moduleId: FeatureModuleId) {
  return moduleSettings?.modules?.[moduleId]?.enabled !== false;
}

export function getSectionModuleId(sectionId: SectionId): FeatureModuleId | null {
  if (sectionId.startsWith('factory-')) return 'factory';
  return getFeatureModuleMenuGroups().find((group) => group.items.some((item) => item.id === sectionId))?.id ?? null;
}

function getFeatureModuleMenuGroups(): Array<AppMenuGroup & { id: FeatureModuleId }> {
  return [
    {
      id: 'presales',
      label: '售前工作台',
      items: presalesMenuItems,
    },
    {
      id: 'bid',
      label: '招投标',
      items: appMenuItems,
    },
    {
      id: 'official-document',
      label: '公文写作',
      items: officialDocumentMenuItems,
    },
    {
      id: 'grant-application',
      label: '课题申报',
      items: grantApplicationMenuItems,
    },
    {
      id: 'project-management',
      label: '项目协作',
      items: projectManagementMenuItems,
    },
    {
      id: 'thesis-tutor',
      label: '论文导师',
      items: thesisTutorMenuItems,
    },
    {
      id: 'copyright',
      label: '软件著作',
      items: softwareCopyrightMenuItems,
    },
    {
      id: 'patent',
      label: '专利生成',
      items: patentMenuItems,
    },
  ];
}

const factoryMenu: AppMenuGroup = {
  id: 'factory',
  label: '软件工厂',
  items: [
    { id: 'factory-chat', label: '开发对话', description: '澄清需求、迭代代码，按需整理为流程任务' },
    { id: 'factory-tasks', label: '流程任务', description: '提出需求，选择标准流程并查看交付进度' },
    { id: 'factory-review', label: '待我复核', description: '复核流程产物，通过或退回修改' },
    { id: 'factory-archive', label: '交付档案', description: '查看已验收成果与导出记录' },
    { id: 'factory-templates', label: '流程模板', description: '查看内置流程与自定义交付要求' },
    { id: 'factory-resources', label: '资源与配置', description: '管理角色、技能、MCP、仓库和执行器' },
  ],
};

export function getAppMenuGroups(developerMode: boolean, moduleSettings?: FeatureModuleSettings | null, includeFactory = false): AppMenuGroup[] {
  const groups: AppMenuGroup[] = [
    {
      id: 'workspace',
      label: '工作台',
      items: [{
        id: 'home',
        label: '首页',
        description: '产品概览与能力统计',
      }],
    },
    ...getFeatureModuleMenuGroups().filter((group) => isFeatureModuleEnabled(moduleSettings, group.id)),
  ];

  if (includeFactory && isFeatureModuleEnabled(moduleSettings, 'factory')) {
    const bidIndex = groups.findIndex(group => group.id === 'bid');
    groups.splice(bidIndex >= 0 ? bidIndex + 1 : Math.min(2, groups.length), 0, factoryMenu);
  }

  if (!developerMode) {
    return groups;
  }

  return [
    ...groups,
    {
      id: 'developer',
      label: '开发调试',
      items: developerMenuItems,
    },
  ];
}

export function getAppMenuItems(developerMode: boolean, moduleSettings?: FeatureModuleSettings | null): AppMenuItem[] {
  return getAppMenuGroups(developerMode, moduleSettings).flatMap((group) => group.items);
}

export function getSectionOrder(developerMode: boolean, moduleSettings?: FeatureModuleSettings | null): SectionId[] {
  return getAppMenuItems(developerMode, moduleSettings).map((item) => item.id);
}

export function getSectionDescriptor(sectionId: SectionId, developerMode: boolean, moduleSettings?: FeatureModuleSettings | null, includeFactory = false): AppMenuItem {
  const documentLabels: Partial<Record<SectionId, string>> = {
    'factory-documents': '历史文档任务',
    'factory-document-templates': '文档模板',
    'factory-document-review': '文档复核',
    'factory-document-archive': '文档归档',
  };
  if (documentLabels[sectionId]) return { id: sectionId, label: documentLabels[sectionId]!, description: '软件工厂文档编制与归档' };
  if (sectionId === 'settings') {
    return { id: 'settings', label: '设置', description: '应用配置与功能管理' };
  }
  return getAppMenuGroups(developerMode, moduleSettings, includeFactory).flatMap((group) => group.items).find((item) => item.id === sectionId) || {
    id: sectionId,
    label: '当前工作区',
    description: '当前业务页面',
  };
}

export function isSectionVisible(sectionId: SectionId, developerMode: boolean, moduleSettings?: FeatureModuleSettings | null) {
  if (sectionId.startsWith('factory-')) {
    return getStoredUiAppearance() === 'modern' && isFeatureModuleEnabled(moduleSettings, 'factory');
  }
  if (sectionId === 'settings' || sectionId === 'home') {
    return true;
  }
  if (sectionId === 'developer-test') {
    return developerMode;
  }
  const moduleId = getSectionModuleId(sectionId);
  return moduleId ? isFeatureModuleEnabled(moduleSettings, moduleId) : true;
}

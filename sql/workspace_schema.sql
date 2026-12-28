-- 工作区 SQLite 目标完整数据结构（设计说明）
--
-- 说明：
-- 1. 本文件用于开源开发者阅读、评审和排查问题，展示 workspace/yibiao.sqlite 的目标完整表结构。
-- 2. 用户运行客户端时不需要手动执行本文件。
-- 3. 客户端运行时建表和升级以 Electron Main 侧 migration 代码为准。
-- 4. 当前运行代码已升级到 v45；可研报告项目使用独立 SQLite 工作区，并复用本目标结构中的 feasibility_report_* 表。
-- 5. 每次表结构调整后，需要同步更新本文件和 runtime migration 版本。
-- 6. 本文件不保存历史版本，每次更新都写入最新目标完整结构。

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

-- 目标完整结构版本。
-- 运行时代码应通过 PRAGMA user_version 判断是否需要自动升级。
PRAGMA user_version = 45;

-- ============================================================================
-- 技术方案 technical_plan_*（v1 已落地）
-- ============================================================================

-- 技术方案单例元数据。
-- 只保留一行 id = 1，用于保存当前步骤、招标文件 Markdown 元数据、模式配置和正文生成运行时 JSON。
-- 招标文件和原方案 Markdown 原文不进入 SQLite，保存到 userData/workspace/technical-plan/。
CREATE TABLE IF NOT EXISTS technical_plan_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  workflow_kind TEXT NOT NULL DEFAULT 'technical-plan',
  step TEXT NOT NULL DEFAULT 'document-analysis',
  tender_file_name TEXT,
  tender_markdown_path TEXT,
  tender_markdown_hash TEXT,
  tender_markdown_chars INTEGER NOT NULL DEFAULT 0,
  tender_parser_label TEXT,
  tender_imported_at TEXT,
  selected_bid_section_id TEXT,
  bid_sections_json TEXT,
  original_plan_file_name TEXT,
  original_plan_markdown_path TEXT,
  original_plan_markdown_hash TEXT,
  original_plan_markdown_chars INTEGER NOT NULL DEFAULT 0,
  original_plan_source_path TEXT,
  original_plan_source_ext TEXT,
  original_plan_parser_label TEXT,
  original_plan_imported_at TEXT,
  bid_analysis_mode TEXT NOT NULL DEFAULT 'key',
  outline_mode TEXT NOT NULL DEFAULT 'aligned',
  outline_project_name TEXT,
  outline_project_overview TEXT,
  content_generation_options_json TEXT,
  generation_settings_snapshot_json TEXT,
  content_generation_runtime_json TEXT,
  technical_volume_json TEXT,
  response_draft_json TEXT,
  blind_policy_json TEXT,
  word_recheck_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 技术方案后台任务状态。
CREATE TABLE IF NOT EXISTS technical_plan_tasks (
  type TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  logs_json TEXT,
  stats_json TEXT,
  error TEXT,
  pause_requested INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 技术方案招标文件解析项。
CREATE TABLE IF NOT EXISTS technical_plan_bid_items (
  item_id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  status TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  error TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_technical_plan_bid_items_order
ON technical_plan_bid_items(sort_order);

-- 技术方案选中的参考知识库文档。
CREATE TABLE IF NOT EXISTS technical_plan_reference_docs (
  document_id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_technical_plan_reference_docs_order
ON technical_plan_reference_docs(sort_order);

-- 技术方案目录树节点。
-- 目录结构和正文内容的权威来源。
CREATE TABLE IF NOT EXISTS technical_plan_outline_nodes (
  node_id TEXT PRIMARY KEY,
  chapter_key TEXT,
  parent_node_id TEXT,
  sort_order INTEGER NOT NULL,
  level INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  section_purpose TEXT,
  book_json TEXT,
  source_requirement_id TEXT,
  source_requirement_title TEXT,
  knowledge_item_ids_json TEXT,
  content TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (parent_node_id) REFERENCES technical_plan_outline_nodes(node_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_technical_plan_outline_parent_order
ON technical_plan_outline_nodes(parent_node_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_technical_plan_outline_level
ON technical_plan_outline_nodes(level);

-- 技术方案正文生成小节状态。
-- 不重复保存正文内容，正文内容在 technical_plan_outline_nodes.content。
CREATE TABLE IF NOT EXISTS technical_plan_content_sections (
  node_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  error TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES technical_plan_outline_nodes(node_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_technical_plan_content_sections_status
ON technical_plan_content_sections(status);

-- 技术方案正文编排计划。
CREATE TABLE IF NOT EXISTS technical_plan_content_plans (
  node_id TEXT PRIMARY KEY,
  plan_json TEXT NOT NULL,
  illustration_type TEXT NOT NULL DEFAULT 'none',
  updated_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES technical_plan_outline_nodes(node_id) ON DELETE CASCADE
);

-- 技术方案全局事实大项。
-- 用于在正文生成前统一约束人员资质、供货周期、金额数字、品牌型号等全文一致性事实。
CREATE TABLE IF NOT EXISTS technical_plan_global_fact_groups (
  group_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_technical_plan_global_fact_groups_order
ON technical_plan_global_fact_groups(sort_order);

-- ============================================================================
-- 标书查重 duplicate_check_*（v2 目标设计）
-- ============================================================================

-- 标书查重单例页面状态。
CREATE TABLE IF NOT EXISTS duplicate_check_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step TEXT NOT NULL DEFAULT 'upload',
  active_analysis_tab TEXT NOT NULL DEFAULT 'metadata',
  current_signature TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 标书查重当前文件选择。
-- role: tender / bid。招标文件可为空，投标文件至少一份才能开始分析。
CREATE TABLE IF NOT EXISTS duplicate_check_files (
  file_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  extension TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  modified_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_files_role_order
ON duplicate_check_files(role, sort_order);

-- 标书查重外层后台任务状态。
CREATE TABLE IF NOT EXISTS duplicate_check_tasks (
  type TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  logs_json TEXT,
  stats_json TEXT,
  error TEXT,
  payload_signature TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 标书查重四类分析子状态。
-- section: metadata / outline / content / image。
CREATE TABLE IF NOT EXISTS duplicate_check_analysis_sections (
  section TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  signature TEXT,
  stats_json TEXT,
  started_at TEXT,
  updated_at TEXT NOT NULL
);

-- 标书查重 Markdown 正文提取结果。
-- Markdown 原文保存到 userData/workspace/duplicate-check/contents/<fileId>.md。
CREATE TABLE IF NOT EXISTS duplicate_check_content_files (
  file_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  content_path TEXT,
  content_length INTEGER NOT NULL DEFAULT 0,
  parser_label TEXT,
  error TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_content_files_status
ON duplicate_check_content_files(status);

-- 标书查重元数据项。
CREATE TABLE IF NOT EXISTS duplicate_check_metadata_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id TEXT NOT NULL,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  value TEXT NOT NULL DEFAULT '',
  normalized TEXT,
  date_day TEXT,
  comparable INTEGER NOT NULL DEFAULT 0,
  date_comparable INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  UNIQUE(file_id, key)
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_metadata_file_order
ON duplicate_check_metadata_items(file_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_metadata_key
ON duplicate_check_metadata_items(key);

-- 标书查重目录提取项。
-- 业务目录项 ID 仅在单个文件内唯一，落库时 item_id / parent_item_id 使用 file_id::item_id 作用域 ID。
CREATE TABLE IF NOT EXISTS duplicate_check_outline_items (
  item_id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  parent_item_id TEXT,
  level INTEGER NOT NULL,
  number TEXT,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  path_titles_json TEXT NOT NULL,
  normalized_path TEXT NOT NULL,
  source TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  from_tender INTEGER NOT NULL DEFAULT 0,
  matched_tender_sentence TEXT,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  FOREIGN KEY (parent_item_id) REFERENCES duplicate_check_outline_items(item_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_outline_file_order
ON duplicate_check_outline_items(file_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_outline_normalized
ON duplicate_check_outline_items(normalized_title, normalized_path);

-- 标书查重目录重复/相似组。
CREATE TABLE IF NOT EXISTS duplicate_check_outline_groups (
  group_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  file_ids_json TEXT NOT NULL,
  item_ids_json TEXT NOT NULL,
  paths_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_outline_groups_order
ON duplicate_check_outline_groups(sort_order);

-- 标书查重目录两两相似度。
CREATE TABLE IF NOT EXISTS duplicate_check_outline_pairwise (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_a_id TEXT NOT NULL,
  file_b_id TEXT NOT NULL,
  score REAL NOT NULL DEFAULT 0,
  title_overlap REAL NOT NULL DEFAULT 0,
  path_overlap REAL NOT NULL DEFAULT 0,
  order_similarity REAL NOT NULL DEFAULT 0,
  shared_count INTEGER NOT NULL DEFAULT 0,
  risk TEXT NOT NULL DEFAULT 'none',
  FOREIGN KEY (file_a_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  FOREIGN KEY (file_b_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  UNIQUE(file_a_id, file_b_id)
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_outline_pairwise_score
ON duplicate_check_outline_pairwise(score DESC);

-- 标书查重正文重复句。
CREATE TABLE IF NOT EXISTS duplicate_check_content_duplicates (
  duplicate_id TEXT PRIMARY KEY,
  sentence TEXT NOT NULL,
  normalized TEXT NOT NULL,
  file_ids_json TEXT NOT NULL,
  first_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_content_duplicates_order
ON duplicate_check_content_duplicates(first_order);

-- 标书查重重复句在文件中的出现次数。
CREATE TABLE IF NOT EXISTS duplicate_check_content_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  duplicate_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (duplicate_id) REFERENCES duplicate_check_content_duplicates(duplicate_id) ON DELETE CASCADE,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  UNIQUE(duplicate_id, file_id)
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_content_occ_file
ON duplicate_check_content_occurrences(file_id);

-- 标书查重单文件图片统计。
CREATE TABLE IF NOT EXISTS duplicate_check_image_files (
  file_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  image_count INTEGER NOT NULL DEFAULT 0,
  unique_image_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE
);

-- 标书查重重复图片组。
CREATE TABLE IF NOT EXISTS duplicate_check_duplicate_images (
  image_id TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  preview_url TEXT NOT NULL,
  file_ids_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_duplicate_images_hash
ON duplicate_check_duplicate_images(hash);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_duplicate_images_order
ON duplicate_check_duplicate_images(sort_order);

-- 标书查重重复图片在文件中的出现次数和位置。
CREATE TABLE IF NOT EXISTS duplicate_check_image_occurrences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  image_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  locations_json TEXT,
  FOREIGN KEY (image_id) REFERENCES duplicate_check_duplicate_images(image_id) ON DELETE CASCADE,
  FOREIGN KEY (file_id) REFERENCES duplicate_check_files(file_id) ON DELETE CASCADE,
  UNIQUE(image_id, file_id)
);

CREATE INDEX IF NOT EXISTS idx_duplicate_check_image_occ_file
ON duplicate_check_image_occurrences(file_id);

-- ============================================================================
-- 废标项检查 rejection_check_*（v2 目标设计）
-- ============================================================================

-- 废标项检查单例页面状态。
CREATE TABLE IF NOT EXISTS rejection_check_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step TEXT NOT NULL DEFAULT 'documents',
  active_document_tab TEXT NOT NULL DEFAULT 'tender',
  active_result_tab TEXT NOT NULL DEFAULT 'analysis',
  active_check_result_tab TEXT NOT NULL DEFAULT 'rejection',
  custom_check_items TEXT NOT NULL DEFAULT '',
  check_options_json TEXT,
  submission_checklist_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 废标项检查招标/投标文档元数据。
-- Markdown 原文不进入 SQLite，保存到 userData/workspace/rejection-check/tender.md 或 bid.md。
CREATE TABLE IF NOT EXISTS rejection_check_documents (
  role TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  file_name TEXT NOT NULL,
  markdown_path TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  content_chars INTEGER NOT NULL DEFAULT 0,
  parser_label TEXT,
  source_project_id TEXT,
  source_project_name TEXT,
  source_workflow_kind TEXT,
  imported_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 废标项检查后台任务状态。
CREATE TABLE IF NOT EXISTS rejection_check_tasks (
  type TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  logs_json TEXT,
  stats_json TEXT,
  error TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 无效投标与废标项解析结果。
CREATE TABLE IF NOT EXISTS rejection_check_extraction (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  status TEXT NOT NULL DEFAULT 'idle',
  content TEXT NOT NULL DEFAULT '',
  source TEXT,
  tender_signature TEXT,
  error TEXT,
  updated_at TEXT
);

-- 三类检查结果状态。
-- result_type: rejection / typo / logic。
CREATE TABLE IF NOT EXISTS rejection_check_results (
  result_type TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  input_signature TEXT,
  active_finding_id TEXT,
  progress_message TEXT,
  compliance_matrix_json TEXT,
  scoring_matrix_json TEXT,
  resolution_map_json TEXT,
  pricing_checks_json TEXT,
  qualification_checks_json TEXT,
  fact_consistency_checks_json TEXT,
  review_scope_json TEXT,
  error TEXT,
  updated_at TEXT
);

-- 废标项检查风险结果。
CREATE TABLE IF NOT EXISTS rejection_check_risk_findings (
  finding_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  requirement TEXT NOT NULL,
  bid_evidence TEXT NOT NULL,
  risk_reason TEXT NOT NULL,
  suggestion TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rejection_check_risk_order
ON rejection_check_risk_findings(sort_order);

CREATE INDEX IF NOT EXISTS idx_rejection_check_risk_severity
ON rejection_check_risk_findings(severity);

-- 错别字检查结果。
CREATE TABLE IF NOT EXISTS rejection_check_typo_findings (
  finding_id TEXT PRIMARY KEY,
  wrong_text TEXT NOT NULL,
  correct_text TEXT NOT NULL,
  original_excerpt TEXT NOT NULL,
  reason TEXT NOT NULL,
  location_hint TEXT,
  start_offset INTEGER,
  source_file TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rejection_check_typo_order
ON rejection_check_typo_findings(sort_order);

-- 逻辑谬误检查结果。
CREATE TABLE IF NOT EXISTS rejection_check_logic_findings (
  finding_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  original_text TEXT NOT NULL,
  location_hint TEXT NOT NULL,
  fallacy_reason TEXT NOT NULL,
  suggestion TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rejection_check_logic_order
ON rejection_check_logic_findings(sort_order);

-- ============================================================================
-- 知识库 knowledge_*（v3 目标设计）
-- ============================================================================

-- 旧知识库数据迁移状态。
-- 旧数据来源是 userData/workspace/knowledge-base/index.json 和每文档结果 JSON。
-- 用户进入知识库页面后确认迁移；迁移成功并校验后删除旧 index.json 和每文档结果 JSON。
CREATE TABLE IF NOT EXISTS knowledge_migration_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  legacy_index_hash TEXT,
  status TEXT NOT NULL DEFAULT 'idle',
  migrated_folder_count INTEGER NOT NULL DEFAULT 0,
  migrated_document_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  cleanup_completed_at TEXT,
  error TEXT
);

-- 知识库文件夹。
CREATE TABLE IF NOT EXISTS knowledge_folders (
  folder_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_folders_order
ON knowledge_folders(sort_order, created_at);

-- 知识库文档元数据和处理状态。
-- 原始文件和 Markdown 原文仍保存在 knowledge-base/folders/<folderId>/documents/<documentId>/ 下。
CREATE TABLE IF NOT EXISTS knowledge_documents (
  document_id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  document_dir TEXT NOT NULL,
  source_path TEXT NOT NULL,
  markdown_path TEXT NOT NULL,
  markdown_hash TEXT,
  markdown_chars INTEGER NOT NULL DEFAULT 0,
  source_extension TEXT,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  error TEXT,
  item_count INTEGER NOT NULL DEFAULT 0,
  block_count INTEGER NOT NULL DEFAULT 0,
  filtered_block_count INTEGER NOT NULL DEFAULT 0,
  candidate_item_count INTEGER NOT NULL DEFAULT 0,
  discarded_block_count INTEGER NOT NULL DEFAULT 0,
  system_discarded_after_retry_count INTEGER NOT NULL DEFAULT 0,
  last_batch_size INTEGER,
  parser_label TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (folder_id) REFERENCES knowledge_folders(folder_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_folder_order
ON knowledge_documents(folder_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_knowledge_documents_status
ON knowledge_documents(status);

-- 知识库有效 block 和筛除 block。
-- is_filtered = 0 表示进入 AI 分析的有效 block；is_filtered = 1 表示程序筛除的 block。
CREATE TABLE IF NOT EXISTS knowledge_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  block_id TEXT NOT NULL,
  type TEXT NOT NULL,
  heading_path_json TEXT,
  content TEXT NOT NULL,
  content_chars INTEGER NOT NULL DEFAULT 0,
  is_filtered INTEGER NOT NULL DEFAULT 0,
  filter_reason TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE,
  UNIQUE(document_id, block_id, is_filtered)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_blocks_document_order
ON knowledge_blocks(document_id, is_filtered, sort_order);

CREATE INDEX IF NOT EXISTS idx_knowledge_blocks_block_id
ON knowledge_blocks(document_id, block_id);

-- 知识库候选条目。
-- 来源包括首轮提取、补充提取和补漏新增；当前实现可先用 source 记录 first/supplement/recovery。
CREATE TABLE IF NOT EXISTS knowledge_candidate_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  source TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE,
  UNIQUE(document_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_candidate_items_document_order
ON knowledge_candidate_items(document_id, sort_order);

-- 知识库最终条目。
-- item_id 仍保持单文档内 K000001 形式；跨文档引用由服务层返回 documentId::itemId。
CREATE TABLE IF NOT EXISTS knowledge_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  resume TEXT NOT NULL,
  content TEXT NOT NULL,
  source_file TEXT,
  content_chars INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE,
  UNIQUE(document_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_items_document_order
ON knowledge_items(document_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_knowledge_items_title
ON knowledge_items(title);

-- 最终条目引用的来源 block。
CREATE TABLE IF NOT EXISTS knowledge_item_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  block_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE,
  UNIQUE(document_id, item_id, block_id)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_item_blocks_item_order
ON knowledge_item_blocks(document_id, item_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_knowledge_item_blocks_block
ON knowledge_item_blocks(document_id, block_id);

-- AI 舍弃和系统重试后舍弃的 block 组。
-- source: ai / system。
CREATE TABLE IF NOT EXISTS knowledge_discarded_groups (
  group_id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT NOT NULL,
  block_ids_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_knowledge_discarded_document_order
ON knowledge_discarded_groups(document_id, source, sort_order);

-- 知识库分析报告。
CREATE TABLE IF NOT EXISTS knowledge_reports (
  document_id TEXT PRIMARY KEY,
  total_blocks INTEGER NOT NULL DEFAULT 0,
  filtered_blocks_count INTEGER NOT NULL DEFAULT 0,
  candidate_items_count INTEGER NOT NULL DEFAULT 0,
  final_items_count INTEGER NOT NULL DEFAULT 0,
  matched_blocks_count INTEGER NOT NULL DEFAULT 0,
  discarded_blocks_count INTEGER NOT NULL DEFAULT 0,
  system_discarded_after_retry_count INTEGER NOT NULL DEFAULT 0,
  new_items_from_recovery_count INTEGER NOT NULL DEFAULT 0,
  recovery_attempt_count INTEGER NOT NULL DEFAULT 0,
  batch_size INTEGER NOT NULL DEFAULT 20,
  coverage_rate REAL NOT NULL DEFAULT 0,
  matched_rate REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (document_id) REFERENCES knowledge_documents(document_id) ON DELETE CASCADE
);
-- 投标机会：本地监控方案、公告机会、匹配关系和状态历史。
CREATE TABLE IF NOT EXISTS opportunity_monitors (
  monitor_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  industry TEXT NOT NULL DEFAULT '',
  regions_json TEXT NOT NULL DEFAULT '[]',
  notice_types_json TEXT NOT NULL DEFAULT '[]',
  required_keywords_json TEXT NOT NULL DEFAULT '[]',
  optional_keywords_json TEXT NOT NULL DEFAULT '[]',
  excluded_keywords_json TEXT NOT NULL DEFAULT '[]',
  buyer_keywords_json TEXT NOT NULL DEFAULT '[]',
  budget_min REAL,
  budget_max REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bid_opportunities (
  opportunity_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  notice_type TEXT NOT NULL DEFAULT '其他',
  source_name TEXT NOT NULL DEFAULT '手工录入',
  source_url TEXT NOT NULL DEFAULT '',
  source_item_id TEXT NOT NULL DEFAULT '',
  project_cluster_id TEXT,
  announcement_stage TEXT NOT NULL DEFAULT 'other',
  cluster_confidence REAL,
  cluster_method TEXT NOT NULL DEFAULT '',
  project_code TEXT NOT NULL DEFAULT '',
  buyer TEXT NOT NULL DEFAULT '',
  region TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  publish_date TEXT,
  bid_deadline TEXT,
  expected_purchase_date TEXT,
  award_supplier TEXT NOT NULL DEFAULT '',
  award_amount REAL,
  termination_reason TEXT NOT NULL DEFAULT '',
  change_summary TEXT NOT NULL DEFAULT '',
  workflow_stage TEXT NOT NULL DEFAULT 'discovery',
  decision_outcome TEXT NOT NULL DEFAULT 'undecided',
  decision_reason TEXT NOT NULL DEFAULT '',
  decision_due_at TEXT,
  next_action TEXT NOT NULL DEFAULT '',
  next_action_due_at TEXT,
  tender_file_name TEXT NOT NULL DEFAULT '',
  tender_markdown_path TEXT,
  tender_markdown_hash TEXT NOT NULL DEFAULT '',
  tender_parser_label TEXT NOT NULL DEFAULT '',
  tender_imported_at TEXT,
  technical_plan_project_id TEXT,
  budget REAL,
  summary TEXT NOT NULL DEFAULT '',
  content_path TEXT,
  content_hash TEXT NOT NULL DEFAULT '',
  last_seen_at TEXT,
  source_kind TEXT NOT NULL DEFAULT 'manual',
  rule_score INTEGER NOT NULL DEFAULT 0,
  information_score INTEGER NOT NULL DEFAULT 0,
  qualification_status TEXT NOT NULL DEFAULT 'unknown',
  value_score INTEGER NOT NULL DEFAULT 0,
  feasibility_score INTEGER NOT NULL DEFAULT 0,
  recommendation TEXT NOT NULL DEFAULT '待判断',
  matched_keywords_json TEXT NOT NULL DEFAULT '[]',
  risk_flags_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new',
  owner TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  presales_project_id TEXT,
  deep_analysis_json TEXT,
  analysis_task_json TEXT,
  analysis_signature TEXT,
  analyzed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunity_project_clusters (
  cluster_id TEXT PRIMARY KEY,
  canonical_title TEXT NOT NULL,
  normalized_title TEXT NOT NULL DEFAULT '',
  buyer TEXT NOT NULL DEFAULT '',
  project_code TEXT NOT NULL DEFAULT '',
  current_stage TEXT NOT NULL DEFAULT 'other',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunity_monitor_matches (
  opportunity_id TEXT NOT NULL,
  monitor_id TEXT NOT NULL,
  matched_keywords_json TEXT NOT NULL DEFAULT '[]',
  match_score INTEGER NOT NULL DEFAULT 0,
  matched_at TEXT NOT NULL,
  PRIMARY KEY (opportunity_id, monitor_id),
  FOREIGN KEY (opportunity_id) REFERENCES bid_opportunities(opportunity_id) ON DELETE CASCADE,
  FOREIGN KEY (monitor_id) REFERENCES opportunity_monitors(monitor_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS opportunity_events (
  event_id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (opportunity_id) REFERENCES bid_opportunities(opportunity_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS opportunity_enterprise_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company_name TEXT NOT NULL DEFAULT '',
  industries_json TEXT NOT NULL DEFAULT '[]',
  service_regions_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  qualifications_json TEXT NOT NULL DEFAULT '[]',
  personnel_json TEXT NOT NULL DEFAULT '[]',
  performances_json TEXT NOT NULL DEFAULT '[]',
  advantages TEXT NOT NULL DEFAULT '',
  limitations TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunity_sources (
  source_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  adapter_type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  config_json TEXT NOT NULL DEFAULT '{}',
  health_status TEXT NOT NULL DEFAULT 'untested',
  last_run_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunity_scan_runs (
  run_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT '',
  fetched_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  finished_at TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (source_id) REFERENCES opportunity_sources(source_id) ON DELETE CASCADE
);

-- ============================================================================
-- 可研报告 feasibility_report_*（v17 已落地）
-- ============================================================================

-- 每个可研项目使用独立数据库，本表在项目数据库中只保留一行 id = 1。
CREATE TABLE IF NOT EXISTS feasibility_report_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step TEXT NOT NULL DEFAULT 'materials',
  project_info_json TEXT,
  analysis_markdown_path TEXT,
  analysis_markdown_hash TEXT,
  analysis_markdown_chars INTEGER NOT NULL DEFAULT 0,
  outline_template TEXT NOT NULL DEFAULT 'government',
  target_words INTEGER NOT NULL DEFAULT 30000,
  key_parameters_markdown_path TEXT,
  key_parameters_markdown_hash TEXT,
  key_parameters_markdown_chars INTEGER NOT NULL DEFAULT 0,
  outline_project_name TEXT,
  outline_project_overview TEXT,
  content_generation_options_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feasibility_report_sources (
  source_id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  markdown_path TEXT NOT NULL,
  markdown_chars INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  parser_label TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feasibility_report_sources_order
ON feasibility_report_sources(sort_order);

CREATE TABLE IF NOT EXISTS feasibility_report_reference_docs (
  document_id TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_feasibility_report_reference_docs_order
ON feasibility_report_reference_docs(sort_order);

CREATE TABLE IF NOT EXISTS feasibility_report_tasks (
  type TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  logs_json TEXT,
  stats_json TEXT,
  error TEXT,
  pause_requested INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 正文以 outline_nodes.content 为权威来源。
CREATE TABLE IF NOT EXISTS feasibility_report_outline_nodes (
  node_id TEXT PRIMARY KEY,
  parent_node_id TEXT,
  sort_order INTEGER NOT NULL,
  level INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  knowledge_item_ids_json TEXT,
  content TEXT NOT NULL DEFAULT '',
  content_source TEXT NOT NULL DEFAULT 'none',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (parent_node_id) REFERENCES feasibility_report_outline_nodes(node_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_feasibility_report_outline_parent_order
ON feasibility_report_outline_nodes(parent_node_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_feasibility_report_outline_level
ON feasibility_report_outline_nodes(level);

CREATE TABLE IF NOT EXISTS feasibility_report_content_sections (
  node_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'idle',
  error TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (node_id) REFERENCES feasibility_report_outline_nodes(node_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_feasibility_report_content_sections_status
ON feasibility_report_content_sections(status);

-- ============================================================================
-- 招投标 Word 导出模板 bid_export_templates（v18 已落地）
-- ============================================================================

CREATE TABLE IF NOT EXISTS bid_export_templates (
  template_id TEXT PRIMARY KEY,
  template_name TEXT NOT NULL,
  config_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bid_export_templates_updated
ON bid_export_templates(updated_at DESC);

-- ============================================================================
-- 本地图片知识库（v19 已落地）
-- ============================================================================

CREATE TABLE IF NOT EXISTS knowledge_image_folders (
  folder_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS knowledge_images (
  image_id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  file_path TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (folder_id) REFERENCES knowledge_image_folders(folder_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_knowledge_image_folders_order
ON knowledge_image_folders(sort_order, created_at);

CREATE INDEX IF NOT EXISTS idx_knowledge_images_folder_order
ON knowledge_images(folder_id, sort_order, created_at DESC);

-- 资信库基础表（v28）；v32 起按企业隔离。
CREATE TABLE IF NOT EXISTS credential_library_profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT,
      unified_social_credit_code TEXT,
      phone TEXT,
      email TEXT,
      legal_representative TEXT,
      registered_capital TEXT,
      operating_period_start TEXT,
      operating_period_end TEXT,
      address TEXT,
      business_scope TEXT,
      industry TEXT,
      company_type TEXT,
      insured_employee_count TEXT,
      company_intro TEXT,
      tax_certificate_date TEXT,
      tax_certificate_note TEXT,
      audit_report_date TEXT,
      audit_report_note TEXT,
      social_security_certificate_date TEXT,
      social_security_certificate_note TEXT,
      bank_account_name TEXT,
      bank_account_number TEXT,
      bank_name TEXT,
      bank_routing_number TEXT,
      watermark_enabled INTEGER NOT NULL DEFAULT 0,
      watermark_content TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credential_library_certificates (
      certificate_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'legacy',
      name TEXT,
      number TEXT,
      validity_mode TEXT,
      valid_from TEXT,
      valid_to TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credential_library_employees (
      employee_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'legacy',
      name TEXT,
      id_number TEXT,
      position TEXT,
      professional_title TEXT,
      gender TEXT,
      phone TEXT,
      id_validity_mode TEXT,
      id_valid_from TEXT,
      id_valid_to TEXT,
      education TEXT,
      school TEXT,
      major TEXT,
      introduction TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credential_library_projects (
      project_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'legacy',
      project_name TEXT,
      project_number TEXT,
      customer_name TEXT,
      project_type TEXT,
      project_manager TEXT,
      contract_amount TEXT,
      start_date TEXT,
      end_date TEXT,
      project_status TEXT,
      introduction TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credential_library_other_materials (
      material_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'legacy',
      name TEXT,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credential_library_images (
      image_id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL DEFAULT 'legacy',
      owner_type TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      original_name TEXT NOT NULL,
      relative_path TEXT NOT NULL,
      custom_name TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_credential_library_images_owner
    ON credential_library_images(owner_type, owner_id, field_key, sort_order, created_at);

-- v32：旧版资料迁入 company_id = 'legacy'，新增企业以独立 ID 保存。
CREATE TABLE IF NOT EXISTS credential_library_companies (
  company_id TEXT PRIMARY KEY,
  profile_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- company_id 列在运行时由 v32 迁移加入上述五张资料表。
CREATE INDEX IF NOT EXISTS idx_credential_library_certificates_company ON credential_library_certificates(company_id);
CREATE INDEX IF NOT EXISTS idx_credential_library_employees_company ON credential_library_employees(company_id);
CREATE INDEX IF NOT EXISTS idx_credential_library_projects_company ON credential_library_projects(company_id);
CREATE INDEX IF NOT EXISTS idx_credential_library_other_materials_company ON credential_library_other_materials(company_id);
CREATE INDEX IF NOT EXISTS idx_credential_library_images_company ON credential_library_images(company_id);


-- 完整暗标检查、复核、修复与预设（迁移 v33/v34）
CREATE TABLE blind_check_finding_groups (
      group_id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      rule_title TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      finding_count INTEGER NOT NULL DEFAULT 0,
      samples_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    , candidate INTEGER NOT NULL DEFAULT 0, items_json TEXT);

CREATE TABLE blind_check_fix_groups (
      group_id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      rule_title TEXT NOT NULL,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL,
      finding_count INTEGER NOT NULL DEFAULT 0,
      samples_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

CREATE TABLE blind_check_fix_results (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL DEFAULT 'idle',
      input_signature TEXT,
      fix_rules_json TEXT,
      output_path TEXT,
      source_bytes INTEGER NOT NULL DEFAULT 0,
      output_bytes INTEGER NOT NULL DEFAULT 0,
      fixes_json TEXT,
      notes_json TEXT,
      validation_json TEXT,
      before_summary_json TEXT,
      before_rule_counts_json TEXT,
      after_summary_json TEXT,
      after_stats_json TEXT,
      error TEXT,
      updated_at TEXT
    , items_json TEXT, new_groups_json TEXT, clauses_json TEXT, agent_json TEXT);

CREATE TABLE blind_check_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      step TEXT NOT NULL DEFAULT 'upload',
      preset_id TEXT NOT NULL DEFAULT 'builtin-general',
      preset_tab TEXT NOT NULL DEFAULT 'page',
      result_tab TEXT NOT NULL DEFAULT 'all',
      use_credential_words INTEGER NOT NULL DEFAULT 1,
      file_id TEXT,
      file_name TEXT,
      source_path TEXT,
      original_path TEXT,
      file_size INTEGER NOT NULL DEFAULT 0,
      file_modified_at TEXT,
      content_hash TEXT,
      imported_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    , credential_company_id TEXT NOT NULL DEFAULT '', fix_rules_json TEXT, fix_ai_enabled INTEGER NOT NULL DEFAULT 1, ai_review_enabled INTEGER NOT NULL DEFAULT 1);

CREATE TABLE blind_check_presets (
      preset_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      profile_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    , source_json TEXT);

CREATE TABLE blind_check_results (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL DEFAULT 'idle',
      input_signature TEXT,
      preset_name TEXT,
      summary_json TEXT,
      stats_json TEXT,
      rule_errors_json TEXT,
      error TEXT,
      updated_at TEXT
    );

CREATE TABLE blind_check_reviews (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      status TEXT NOT NULL DEFAULT 'idle',
      input_signature TEXT,
      tender_name TEXT,
      review_json TEXT,
      error TEXT,
      updated_at TEXT
    );

CREATE TABLE blind_check_task_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_domain TEXT NOT NULL, task_type TEXT NOT NULL, task_id TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE blind_check_tasks (
      type TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      status TEXT NOT NULL,
      progress INTEGER NOT NULL DEFAULT 0,
      stats_json TEXT,
      error TEXT,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

CREATE INDEX idx_blind_check_finding_groups_order
    ON blind_check_finding_groups(sort_order);

CREATE INDEX idx_blind_check_fix_groups_order
    ON blind_check_fix_groups(sort_order);

CREATE INDEX idx_blind_task_logs ON blind_check_task_logs(task_domain, task_type, id);

CREATE TABLE IF NOT EXISTS technical_plan_chapter_versions (
  version_id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL REFERENCES technical_plan_outline_nodes(node_id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  saved_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapter_versions ON technical_plan_chapter_versions(node_id, version_id);
CREATE TRIGGER IF NOT EXISTS snapshot_chapter_before_update BEFORE UPDATE OF content ON technical_plan_outline_nodes
WHEN OLD.content <> NEW.content AND length(trim(OLD.content)) > 0 AND
  (SELECT workflow_kind FROM technical_plan_meta WHERE id=1) = 'technical-plan'
BEGIN
  INSERT INTO technical_plan_chapter_versions(node_id,content,saved_at) VALUES(OLD.node_id,OLD.content,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
  DELETE FROM technical_plan_chapter_versions WHERE node_id=OLD.node_id AND version_id NOT IN
    (SELECT version_id FROM technical_plan_chapter_versions WHERE node_id=OLD.node_id ORDER BY version_id DESC LIMIT 5);
END;

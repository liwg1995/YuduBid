# 禹都AI解决方案助手 · 上游对照与修复记录

2026-12-28 · [易标 main 296e80b0](https://github.com/FB208/OpenBidKit_Yibiao/tree/296e80b0cf90b48f06f9c2a174e8df39643fe292/client) · 禹都AI解决方案助手 main 3bbc7b45 及工作区修改

对照 10 个模块、75 个检查点。首轮修复 9 项，第二轮复核并处理 22 项，P1 至 P3 纳入 4 项，保留已有方案 34 项，暂缓 2 项，不引入 4 项。两次核对所用的上游客户端源码树相同。早期设想见[优化计划](bid-upstream-plan.md)。

## 追加验收

| 位置 | 结果 | 适用范围 |
| --- | --- | --- |
| P1 综合质量报告、整本导出前检查 | 对照当前生效的整册目录，列出漏表、待填写、适用条件和依据。点击已定位的表单可回到正文，未选表单保留原文出处 | 技术卷单独导出不套用整册要求。完整报告区分已选、已填和已准备的商务文件，实际导出未合并时仍提示。签章与同名表交人工核对 |
| P2 专项附表 | 逐阶段合计并列出并列峰值，核实面积与长宽数量乘积，对照正文明确的峰值和总面积。单击差异可跳回明细 | 不改写原表和正文。未填与零分开，阶段缺项、合并关系或单位不明确时请人工核对 |
| P3 导出 Word | 按上次整本实际配置和当前已保存正文另存，保留原文件。重新打开项目、原模板变动后仍可复验，过期请求和覆盖既有文件会被拒绝 | 仅适用本项目完整目录。技术卷、评分应答表和锁定原稿扩写独立处理。原方案格式不能用来复验新增图表，需选择基础格式、优化排版或自定义模板 |
| Word 与 WPS | 两份合成文档的表格、章名、目录对应关系与修订标记均核对通过。Windows Word 更新目录前后均 6 页，章节位于第 3、4 页。macOS WPS 转 PDF 均 8 页，章节位于第 3、5 页 | 同一排版配置在两种软件中的分页不同。按最终交付软件核对目录和图表位置。未测试 Windows 版 WPS 或真实标书 |
| 长稿 | 约 20 万字、512 页的模拟稿全部检查。刻意大面积留白，共检出 509 条提示，列出前 24 条 | 文件上限 100 MB，内置分页限时 120 秒。分页不可用时仅检查结构，两个版本的检查范围不同时不计算差异 |

本轮执行 `npm run build`、`npm run verify:offline`、`npm run verify:form-integrity`、`npm run verify:industry-schedules`、`npm run verify:word-recheck` 等检查。守矩、启象桌面复测整册、表单、附表、交付与工作区。未连接在线模型。SQLite 从 44 升级到 45 的回归使用独立测试项目。排版记录保存在项目中，保留实际模板配置与摘要，不保存上轮正文副本。

## 第二轮验证

| 检查 | 本地验证结果 | 范围与限制 |
| --- | --- | --- |
| 正文与恢复 | 末节响应返回前暂停，恢复时该节累计发出 1 次请求，修复前为 2 次。扩写失败保留原稿并报告失败。定稿有冲突时保留引文供人工核对 | [正文流程测试](../client/scripts/verify-content-flow.cjs)使用固定响应，不会产生在线模型费用 |
| 本地进度 | 同一份 100 节模拟稿记录到的进度事件由 908 次降至 209 次，序列化数据由约 62.63 MB 降至 9.93 MB。两次均模拟 100 次正文请求 | 内存项目测量 JSON 的 UTF-8 字节数，不能折算为模型用量或真实项目耗时 |
| 暂停与强退 | SQLite 隔离项目的 10 万、30 万和 50 万字符样稿均恢复完整。最近单次运行用时 1.18、2.37、4.59 秒，子进程峰值 164、185、232 MiB | 耗时包含进程启动开销。下文保留首轮数据，不据此判定速度提升 |
| 任务调度 | 单路并发等待一级目录确认时，人工请求仍能完成。两路并发下，人工交互与批量任务轮流出队。待发请求取消后未送达服务 | [本机 HTTP 服务](../client/scripts/verify-bid-queue.cjs)模拟响应。暂停、取消、校验失败不按服务断连累计 |
| Word 图片 | 100 章重复插入 5 张 2400 × 1500 透明 PNG，读取 100 → 5 次。单次进程峰值 815 → 567 MiB，打包 6.16 → 6.19 秒 | 两次文件约 13.43 MB。收益主要来自重复读减少，未观察到导出提速或文档缩小。[替换原图再导出](../client/scripts/verify-bid-layout.cjs)逐项比对嵌入字节 |
| 双界面 | 12 组成册范围与模式静态渲染。守矩、启象桌面验证工作区、目录规划、分册、招标文件、质量核对、失败重试、商务交付及投标入口。补测启象录入金额后切换守矩暗黑窄窗的焦点与金额 | macOS 隔离 Electron 用户目录。Word 通过导出文件结构验证，未经 Windows Word 或 WPS 实际排版验收 |

本次在 `client/` 执行语法检查、`npm run build`、`npm run verify:offline`、`npm run verify:bid-planning`、`npm run verify:industry-schedules`、`npm run verify:bid-layout`、`npm run verify:bid-pages`、`npm run verify:bid-figures` 及下表相关回归脚本。构建有既有分块体积提示。所有业务样例均为合成数据，未调用在线模型。

生成后自然语言调整目录和图片编组继续暂缓。不新增整份空结果重跑、虚构事实、主动定价及模型缓存预热。

## 首轮验证

| 位置 | 修复后结果 | 范围与限制 |
| --- | --- | --- |
| 目录输入 | 800 个标题共 16,695 字符。原来三个请求各带 12,000 字符，均缺末章并切断第 577 个标题。现在一级概览含 575 个完整标题，包含首尾。两个无直接匹配的分支各带 57 个完整标题，均能看到末章 | 只计算原稿标题，合计 36,000 → 14,380 字符，约减少 60.1%。固定模型响应，不能据此推算真实费用或断言目录完全覆盖。另测命中分支时只取该标题及其下级 |
| 评分核对 | 8 个细项中，5 个关联有效，2 个错章，1 个所属章未保留。报告保留全部 8 项，错配编号不写入正文取材依据 | 以能唯一确定的一级章为准。核对报告记录生成时的状态，人工调序后仍需复核。正文是否实质响应要另查 |
| 正文与扩写 | 禁表时按原单元格转写普通表格，负号、小数和重复百分比保留。精简过程拒绝把 90 天变成 190 天 | 禁表转换只处理普通技术章新生成的顶层 Markdown 表格。数值检查仅覆盖自动精简，不能核实所有语义 |
| 施工进度 | 90 日历天的招标上限与 120 日历天的计划冲突时，指出行号及超出 30 天，草稿仍可保存 | 内置施工进度表按可确定的起止日与日历天检查。没有可靠上限时仍需人工核对 |
| 表格交付 | 两套预览的甲、乙均在第二列。Word XML 验证纵并起止、横纵组合、整行续格。另用 90 个合成表比对 1,757 个单元格。普通无纵并样例 500 个未触发预检 DOM 解析 | 预检与实际导出共用合并规则。未启用不受限 HTML 渲染。原件导出回归独立验证 |

## 首轮两套界面与性能

- 在 macOS 隔离 Electron 用户目录，使用合成项目实测守矩经典、极光、暗黑及启象的正文页和质量报告。1040 × 680、1440 × 900 CSS 像素下页面无整体溢出，正文工具和报告主要按钮可点击。两套界面分别验证 Enter 打开工具与 Esc 关闭、焦点回到触发按钮。
- 目录核对在 1040 × 680、设备像素比 1.75 下实测错章和未保留提示。关闭按钮位于可视区，核对列表无横向溢出。275 节工作区验证滚动、撤销、恢复正文、质量报告定位与返回。设备像素比由 Electron 调试接口模拟，本轮未在 Windows 原生桌面复跑。
- [恢复脚本](../client/scripts/verify-bid-resilience.cjs#L153)在临时 SQLite 中模拟暂停、强退、重启。10 万、30 万和 50 万字符的单次结果分别为 1.26、3.04 和 7.67 秒，子进程记录的内存峰值分别为 172、220 和 226 MiB。均完整恢复，无重复写作请求。这些数值含测试进程启动开销。
- 在 `client` 运行 `npm run build`、`npm run verify:bid-release`、`npm run verify:bid-planning`、`npm run verify:industry-schedules`、`node scripts/verify-word-rowspan.cjs` 和 `node scripts/verify-content-table-policy.cjs`。桌面覆盖招投标入口、整册、目录规划、工作区、局部重查、重试和实际 Word 导出。构建有既有分块体积提示。
- 上游只读源码。未运行上游程序，未接入真实项目及外部模型。本轮未实测 Windows Word 和 WPS 排版。首轮双端验证记录见[跟踪清单](bid-roadmap.md)。

## 对照表读法

首轮修复为已复现并修正的问题。二轮优化包括缺陷修复、性能改进和边界验证。追加验收为 P1 至 P3 的四项。保留表示已有可用方案。暂缓及不引入的差异均保留说明。最后一列含回归建议和适用限制，未执行的检查不计入上面的验证结果。源码行号按工作区记录。

## 01 招标解析

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 多文件导入与去重 | 保留 | [合并原稿并统计跳过项](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/technicalPlanStore.cjs#L2825) | [重复时提示具体文件](../client/electron/services/tenderCollection.cjs#L63)，同次移除再选回沿用原标识 | 验证同名异稿、重复原件和取消导入后，已保存的依据仍可定位 |
| PDF 商务表单来源 | 二轮优化 | [文字版 PDF 尝试转 Word](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/technicalPlanStore.cjs#L2774)，扫描件另行提示 | [Word 原表与主文件整理稿](../client/src/features/technical-plan/components/BusinessTemplateFields.tsx#L356)分开标示。PDF 只从主文件当前范围的解析内容重建。 | 多文件项目不混入附件，图片扫描件提示人工核对。保留另选 Word 原件的入口，未增加 OCR。 |
| 多标段识别 | 保留 | [分段判断单、多标段](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidSectionModeDetection.cjs#L31) | [标题识别及范围截取](../client/electron/services/bidSectionSelection.cjs#L123)与[分段提取](../client/electron/services/bidSectionExtractionTask.cjs#L96)并用 | 两个包共用通用条款，切换包号不能混入另一包的专属金额或人员要求 |
| 补遗冲突与范围 | 保留 | [多文件合并成解析全文](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/technicalPlanStore.cjs#L2825) | [按明确标段匹配补遗](../client/electron/services/bidSectionSelection.cjs#L31)，[同名条款差异列为候选冲突](../client/electron/services/tenderRequirements.cjs#L71) | 互换主文件与补遗的导入顺序，未确认时不能直接覆盖旧条款。正文提及“另见补遗”不应切断原文 |
| 删除及重新导入 | 保留 | [移除招标文件](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/technicalPlanStore.cjs#L2850) | [校验编辑会话并复用原件标识](../client/electron/services/tenderCollection.cjs#L294) | 快速关闭再打开弹窗，旧会话的清理请求不能撤销新会话 |
| 成册范围和评分必选项 | 二轮优化 | [按成册类型确定必选项](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidAnalysisTask.cjs#L181) | [界面与后台共用成册规则](../client/src/shared/utils/scoringRules.mjs#L2)，商务标不再因技术评分缺项被拦住。 | [两套界面 12 组组合](../client/scripts/verify-bid-analysis-scope.cjs#L1)覆盖三种范围与两种解析模式。技术、商务、整册关键项分别为 5、6、7，完整解析均为 18 项。 |
| 商务评分提取口径 | 二轮优化 | [区分评分项、证明材料及通用规则](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidAnalysisTask.cjs#L149) | [商务评分提示](../client/src/shared/prompts/bidBook.cjs#L11)要求来源、分值、扣分、证明材料和表后说明，区分通用规则与独立评分项。 | 仅使用原文，不把资格门槛写成得分项，不代拟报价与承诺。固定输入检查提示内容，真实提取质量仍需样稿验证。 |
| 分段和空结果重试 | 不引入 | [整项未找到时再跑一次](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidAnalysisTask.cjs#L290)，[预热后并发](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidAnalysisTask.cjs#L530) | [分段校验并在本地合并](../client/electron/services/bidAnalysisTask.cjs#L155)，[失败时保留原结果](../client/electron/services/bidAnalysisTask.cjs#L352) | 不默认新增整份重跑。用真缺项、截断、网络失败三种样例验证结果提示和请求次数 |
| 废标与辅助检查 | 保留 | [废标、错别字与逻辑检查共用原文前缀](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/rejectionCheckTask.cjs#L74) | [废标独立检查，错别字与逻辑按需共享初筛](../client/electron/services/rejectionCheckTask.cjs#L307) | 热缓存、只选一项及单项失败均不应重跑其他已完成项 |
| 暗标依据变更 | 保留 | [按投标范围副本哈希识别](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidAnalysisTask.cjs#L495) | [候选条款与章节策略](../client/electron/services/bidBlind.cjs#L56)结合[确认时效校验](../client/electron/services/bidBlind.cjs#L155) | 切包或替换补遗后旧确认失效。暗标技术卷与实名表单同册时分别检查 |
| 守矩与启象文件预览 | 保留 | [招标正文预览](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/DocumentAnalysisPage.tsx#L291) | [独立预览区域](../client/src/features/technical-plan/components/TenderFiles.tsx#L652)和[窄窗布局](../client/src/features/technical-plan/components/tenderFiles.css#L94) | 两套界面都检查长中文名、窄窗、键盘关闭和快速切换文件。预览不得串稿，取消和确认应始终可达 |

## 02 目录生成

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 原方案长目录 U11 | 首轮修复 | [把原方案放进任务工作区](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L1179) | [分层取样和按章查找](../client/electron/services/originalOutlineContext.cjs#L28)保留首尾和完整标题，跳过围栏代码。超出预算时写入取样数量 | [原稿测试](../client/scripts/verify-original-materials.cjs#L11)验证 800 个标题、末章唯一标记、中段分支及同级边界。长目录概览不保证逐条送入模型 |
| 评分细项归属 U12 | 首轮修复 | [核对目标标题、指定分支及层级](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L736) | [按确认后一级章核对细项归属](../client/electron/services/outlinePlanning.cjs#L95)，不将错配编号写入正文依据。层级核验仍需另行评估 | 交换培训与验收编号后两处均显示待核对，不能仅凭编号判为已覆盖 |
| 取消章与重新编号 U12 | 首轮修复 | [锁定已确认节点](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L621) | [确认时保留原始归属和新编号](../client/electron/services/outlinePlanning.cjs#L27)，未选章的细项保留在报告中并从审核缺项中排除 | 去掉首章后保留原始细项总数，剩余分支按新编号正确归属，排除章的要求不能带入其他章 |
| 无技术评分项 | 保留 | [按成册范围处理无评分项](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L1117) | [生成和审核均约束不得虚构评分](../client/electron/services/outlineGenerationTask.cjs#L278) | 区分材料确无评分项与任务解析失败，前者按明确要求展开，后者保留重试入口 |
| 整册与原表 U15 | 保留 | [原文件位置校验](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L453) | [按原文位置区分同名标题](../client/electron/services/bidBookOutline.cjs#L24)，[原表改名仍保留类型](../client/electron/services/bidBookOutline.cjs#L222) | 两份同名表分属不同附件，改名、调整范围后仍应指向各自原件。缺表核对归 U15 |
| 篇幅分配 | 保留 | [为每个技术分支分配末级数量](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L274) | [按权重及概述预算分配](../client/src/shared/utils/planChapters.mjs#L45)，允许人工修订数量 | 少量材料不为凑数拆章，调整一级章后重新统计普通末级和概述 |
| 并发与重试 | 保留 | [目录与模板任务并行收敛](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L1790) | [目录分支并发上限为三](../client/electron/services/outlineGenerationTask.cjs#L857)，[失败分支可重试](../client/electron/services/outlineGenerationTask.cjs#L890) | 并发配置 1、2、6 时峰值不超过 1、2、3。单章失败后重试不改已完成章 |
| 输出校验 | 保留 | [区分结构错误和执行异常](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L379) | [节点父级及标题校验](../client/electron/services/outlineGenerationTask.cjs#L598)和[语法修复](../client/electron/services/outlineGenerationTask.cjs#L811) | 非法 JSON、空标题及网络失败分别验证，失败不能覆盖旧目录或提前清空正文 |
| 生成中的局部修订 | 保留 | [审核反馈和修订约束](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L1092) | [保留本次目录或选择修订章](../client/src/features/technical-plan/components/OutlineQuestionDialog.tsx#L65) | 守矩与启象下审核意见过长仍可手选分支。关闭再打开能处理同一任务，旧答复不重复生效 |
| 生成后自然语言调整 U17 | 暂缓 | [针对最终目录提出新要求](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineAdjustmentTask.cjs#L32) | [已有人工排序](../client/src/features/technical-plan/pages/OutlineEditPage.tsx#L656)和[重新生成](../client/src/features/technical-plan/pages/OutlineEditPage.tsx#L962)，审核中修订有时机限制 | 沿用已有人工排序和审核中修订。验证排序取消不改稿，实际目录变更时清除旧正文与生成缓存 |

## 03 正文生成

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 按节选取写作依据 | 保留 | [单节指令](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/aiBatchRequesterTool.cjs#L76)组合章节路径、重点、参考摘录 | [生成请求](../client/electron/services/contentGenerationTask.cjs#L3101)按节选取事实、知识库及原稿 | 相邻两章各有独有参数，验证互不串用，原材料中的指令不执行 |
| 整篇字数分配 | 二轮优化 | [按权重分配](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/aiBatchRequesterTool.cjs#L123)保证各节整数目标之和等于本批预算 | [扣除已写正文及待写概述](../client/electron/services/contentGenerationTask.cjs#L2471)，[按关联条款分配](../client/electron/services/generationWordBudget.cjs#L21)剩余目标。 | 目标够分时各节整数之和等于本批预算，采样后重算。超出预算提示用户并保留原文。实际生成篇幅仍取决于模型。 |
| 已有底稿的处理 | 二轮优化 | [按底稿字数分流](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/aiBatchRequesterTool.cjs#L67)为新写、只整理、保留并扩写 | [参考材料按已分配篇幅处理](../client/electron/services/contentGenerationTask.cjs#L2401)。[定稿保护](../client/electron/services/contentGenerationTask.cjs#L4005)延伸到自动冲突修复和版式补写。 | 标有“定稿勿动”等的正文仍报告冲突，交由人工核对。取材关联不等同于全文照录。 |
| 还原覆盖与原图顺序 | 二轮优化 | [逐行校验](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/originalRangeRestorerTool.cjs#L252)并在[正文页](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/ContentEditPage.tsx#L1231)显示还原率 | [原方案取材详情](../client/src/features/technical-plan/components/OriginalMaterials.tsx#L85)列出所分配图片的引用情况及遗漏的原文行号。 | 核对已分配段落及跨章共用。按打开时的正文核对图片引用，不能据此判定文字逐行还原率。 |
| 局部扩写及原稿保护 | 保留 | [扩写指令](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/aiBatchRequesterTool.cjs#L108)要求保留底稿信息 | [独立扩写](../client/electron/services/planExpansionTask.cjs#L401)分批生成，重写先存[草稿](../client/electron/services/planExpansionTask.cjs#L503)，再替换目标 | 重写中途暂停、原章改变或任务失败时保留可导出的旧稿，恢复只处理原范围 |
| 禁表时的成稿检查 | 首轮修复 | [去表流程](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentRules/fixedFlows/tableCleanupRule.cjs#L3)豁免工程附表和报价清单 | 已修复选择「不要」时普通技术正文仍能写入模型生成的 Markdown 表。[写作策略](../client/electron/services/contentGenerationTask.cjs#L2752)同时处理历史编排和新回复 | 守矩与启象共用后台。未设置、允许表格、概述指定配表和商务报价章节不触发普通节转换 |
| 表格转文字时保留数值 | 首轮修复 | [转换校验](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationTableTools.cjs#L78)逐表检查是否遗漏数值 | 已用[本地逐行转换](../client/electron/services/contentGenerationTask.cjs#L262)保留表头和单元格原文，无额外模型请求。[扩写保护](../client/electron/services/contentGenerationTask.cjs#L1350)拒绝覆盖原表段落 | [回归](../client/scripts/verify-content-table-policy.cjs#L49)覆盖双表、负值、重复百分比和 Word 写入。限普通顶层 Markdown 表，列数不齐或空单元格时保留旧稿 |
| 缺失事实处理 | 不引入 | [生成设置](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/GenerationSettingsPage.tsx#L102)允许没有依据时虚构人员等 | [编制范围](../client/electron/services/bidScopeWorkflow.cjs#L9)约束商务承诺，[待填检查](../client/electron/services/contentGenerationTask.cjs#L2109)提示补齐 | 缺人员、业绩、证书时保留待核实状态，不能凭空生成具体身份或承诺 |

## 04 正文质量

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 仅复核变更内容 | 保留 | [台账复用](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationConsistencyTools.cjs#L277)按正文哈希识别变更 | [分组复核](../client/electron/services/consistencyReview.cjs#L96)复用通过项，超限单独列出 | 原样重开不重复请求。只改一节只送该节，公共依据改变须重新标记受影响项 |
| 段落和表格证据 | 二轮优化 | [分块抽取](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationConsistencyTools.cjs#L76)保留段落编号、表格及上下标表达 | [正文引文](../client/electron/services/bidQuality.cjs#L140)标注当前 Markdown 行号或表格行列。重复引文[不允许自动修复](../client/electron/services/consistencyReview.cjs#L170)。 | 报告与导出保留原句，重复处提示人工确认。核对表格第 3 行第 2 列，以及 10³ 和 103 的区别。 |
| 跨章同口径比较 | 二轮优化 | [审计规则](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentRules/fixedFlows/consistencyAuditRule.cjs#L24)要求区分对象、阶段和条件 | [按明确标段、阶段及设备分组](../client/electron/services/bidConsistency.cjs#L170)比较工期和性能指标。[旧项目本地重算](../client/electron/services/bidConsistencyTrace.cjs#L77)不增加模型重审。 | 同范围 30 天与 45 天仍提示。不同标段、阶段或设备分开核对。未标明的条件不自动推断。 |
| 局部修复与复核 | 保留 | [改动块](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationConsistencyTools.cjs#L119)只返回修改前后段落 | [局部修订](../client/electron/services/contentRevision.cjs#L179)要求能唯一定位，歧义留给用户，[按章复核](../client/src/features/technical-plan/components/BidQuality.tsx#L122)可预览 | 两套界面预览、取消、应用后均回到原章。引用重复或已过期时不得误改 |
| 精简后的数值与复核 | 首轮修复 | [收尾复查](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationConsistencyTools.cjs#L362)复用未变化台账 | [自动精简](../client/electron/services/contentGenerationTask.cjs#L1302)逐项核对数值、符号和常用单位。只有唯一定位且通过校验的段落能写入。[审计后补写](../client/electron/services/consistencyReview.cjs#L215)更新待复核范围 | [实际任务](../client/scripts/verify-changed-content.cjs#L211)拒绝 90 改为 190、负号丢失、工作日替代日历天及百分比缺失，成功精简只使相应章节的审计过期 |
| 页尾及分栏留白 | 二轮优化 | [版式检查](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationLayout.cjs#L75)从段落锚点映射到下一页或下一栏的图片 | [先校验分页，再定位图片前的唯一段落](../client/electron/services/contentLayoutRepair.cjs#L67)。标题重名时按正文定位，不能唯一定位就不补写。 | [同名章节、重复段落、非相邻图片、表内段落、分栏和主动换页](../client/scripts/verify-layout-targets.cjs#L1)均有回归。无法确认的版式交人工检查。 |

## 05 配图

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 图种与开关 | 保留 | [图种策略](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentImageKinds.cjs#L17)包含 SVG 兜底 | [图种约束](../client/electron/services/contentImagePolicy.cjs#L1)按选择限制可用类型，[启象](../client/src/features/technical-plan/pages/GenerationSettingsPage.tsx#L442)与[守矩](../client/src/features/technical-plan/pages/GenerationSettingsPage.tsx#L572)共用设置 | 关闭全部配图后两种界面均不产生绘图请求，失败重试也遵守选择 |
| 图片编组 | 暂缓 | [生成设置](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/GenerationSettingsPage.tsx#L1161)支持图文、三图、四图等组合 | [配图设置](../client/src/features/technical-plan/components/FigureSettings.tsx#L142)提供图种、比例等，未见同等编组选择 | 先验证多图是否真有需求。换排法不重新生图，窄窗预览仍可核对每张图和图注 |
| 图片存储 | 二轮优化 | [图片压缩](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/utils/imageCompression.cjs#L24)控制尺寸与 JPEG 质量 | [异步写入生成图](../client/electron/services/aiService.cjs#L403)，[投标文件导出](../client/electron/services/exportService.cjs#L2325)在单次文档内复用图片字节，最多 24 MiB、256 张。 | 保留原图和透明度。5 张图跨 100 章复用时只读 5 次。同路径替换后新导出会重新读取，不进行有损压缩。 |
| 图形可编辑性 | 保留 | [图形源码生成](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentGenerationImageTools.cjs#L104)区分绘制类型 | [图形编辑](../client/src/features/technical-plan/components/FigureStudio.tsx#L649)和 [Visio 嵌入](../client/electron/services/visioWord.cjs#L30)支持继续修改 | 验证保存重开和 Word 双击编辑，预览图与可编辑对象应一致 |
| 图片引用与顺序 | 二轮优化 | [原图结构比对](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L221)可核对保护基线 | [逐章核对原图地址、顺序、重复和新增图片](../client/electron/services/originalPlanImages.cjs#L37)，区分跨章共用。 | [原图核对样例](../client/scripts/verify-original-image-review.cjs#L1)比较实际引用及错序，未加入像素相似度识别，也不会自动删改图片。 |
| 暗标图像检查 | 保留 | [单节核验](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L128)检查源码与光栅图，跳过标记为原图的图块 | [成稿核验](../client/electron/services/bidWordChapters.cjs#L135)按章节查嵌入图并复用检查结果 | 原图和生成图都要抽测，无法读取时指出章节，同图多次引用避免重复解码 |

## 06 商务标

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 章节处理方式 | 保留 | [锁定目录](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L621)约束模板层级与顺序 | [整册目录](../client/electron/services/bidBookOutline.cjs#L164)区分撰写、原表、手填和应答 | 多附件同名表按来源定位，签章页不生成说明正文 |
| 整册缺表检查 | 追加验收 | [模板提取核对](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidTemplateExtractionTask.cjs#L26)检查缺项与处理方式变化 | [按标段和原文核对整册](../client/electron/services/bidFormIntegrity.cjs#L155)，[导出预检](../client/electron/services/bidOutput.cjs#L202)区分另存的商务文件。 | 核对未选必交表、条件免交、空白、同名、签章、草稿、准备文件与标段变更。缺失项可查看原文依据。 |
| 待办导航 | 二轮优化 | [原件审阅](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/components/BusinessFillReviewDialog.tsx#L140)聚焦字段并可转至下一待办 | [下一待填](../client/src/features/technical-plan/components/BusinessTemplateFields.tsx#L140)可用按钮或回车跳转，显示来源表格和行号。 | 两套界面验证已填字段跳过、循环跳转与当前输入保留。中文输入法选字期间不会跳走。 |
| 行级完整性 | 二轮优化 | [字段检查](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/businessAndRuleValidatorTool.cjs#L393)区分空值、图片和选项等 | [商务字段状态](../client/src/features/technical-plan/components/BusinessTemplateFields.tsx#L133)区分待填、签署、选填、不适用及空白备用项。 | 报价表全空保留首行待填。备用行有输入就参与核对，空白备用行不再影响有效合计。 |
| 计价与限价 | 保留 | [清单计算](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/boqPriceCalculatorTool.cjs#L200)使用定点值汇总金额 | [报价复算](../client/src/shared/utils/bidQuote.mjs#L76)按精度计算，[范围识别](../client/electron/services/businessTemplateService.cjs#L242)区分包件 | 同名不同包、小数、差一分、单位不明确分开测试，缺价保留待填 |
| 总价一致性 | 二轮优化 | [金额绑定](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentScheduler.cjs#L784)按计算结果更新关联内容 | [核对当前模板内同包、同税别的总价](../client/src/shared/utils/bidQuote.mjs#L147)，定位差额和两处来源。 | 核对一分钱差异及“第1包含税总价”分包识别。不跨独立文件推断关联关系，不反推税费或更改报价。 |
| 主动定价 | 不引入 | [报价参数](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/boqPriceCalculatorTool.cjs#L285)涉及下浮等定价选择 | [报价分组](../client/src/shared/utils/bidQuote.mjs#L187)以现有输入为基础 | 未提供报价与折扣时不给默认值，不自动调整报价以满足限价 |

## 07 工程附表

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 原表识别 | 保留 | [工程目录](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L874)单独处理工程附表 | [表型识别](../client/electron/services/industryScheduleForms.cjs#L26)支持招标原表及工程、信息化内置表型 | 保留表头合并、表尾说明与锁定值，评分表不可误入附表 |
| 工期跨度 | 首轮修复 | [里程碑验算](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L183)按最早开始和最晚结束含首尾计算 | [内置施工进度表](../client/electron/services/industrySchedules.cjs#L14)确认、导出前复核起止顺序、含首尾跨度和明确的日历天上限。原件、工作日和来源冲突留给人工核对 | [附表测试](../client/scripts/verify-industry-schedules.cjs#L62)核对超出 30 天、同日作业、跨标段及旧版已确认数据。错误内容可存为草稿 |
| 人员峰值 | 追加验收 | [阶段矩阵](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L72)求各阶段合计及峰值 | [计算各阶段合计与峰值](../client/src/features/technical-plan/components/scheduleTotals.mjs#L115)，保留并列的最高阶段。 | 核对明确的正文峰值。未填不作零值，存在未核清阶段时不报峰值。 |
| 用地面积 | 追加验收 | [面积计算](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L150)支持输入面积或按长宽数量计算 | [核对已填面积合计](../client/src/features/technical-plan/components/scheduleTotals.mjs#L176)，长、宽、数量明确时[逐行核实乘积](../client/src/features/technical-plan/components/scheduleTotals.mjs#L154)。 | 不强制补录长宽，明确同单位数值才比较，避免把亩、公顷与平方米相加。 |
| 合计行 | 二轮优化 | [数值列汇总](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L121)计算指定列 | [工程附表逐列核对](../client/src/features/technical-plan/components/scheduleTotals.mjs#L29)，[从差异跳回明细](../client/src/features/technical-plan/components/IndustrySchedules.tsx#L85)。 | 核对同单位的明确可加列。合并关系不清、缺值或单位混用时交人工核对，保留原表。 |
| 复核与导出 | 保留 | [独立计算工具](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L41)按表型计算，调用与否取决于任务 | [附表导出](../client/electron/services/industrySchedules.cjs#L124)逐表检查确认状态与版本 | 验算作为本地确认前检查，避免额外模型调用。签名过期或建议未处理时不应导出旧表 |

## 08 Word 导出

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| HTML 表格跨行 | 首轮修复 | [逻辑网格](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L54)按横纵合并占位 | [正文导出](../client/electron/services/exportService.cjs#L2743)已修复首格跨两行时次行右格被错误横并的问题。重叠或续格前缺列时标明章节、行列。[预览](../client/src/shared/utils/remarkSafeHtmlTables.ts#L38)保留行组，避免首行跨行时错位 | [专项验证](../client/scripts/verify-word-rowspan.cjs#L31)检查 Word XML 的纵并起止、混合合并、模板列宽与首列样式，另行回归原件导出 |
| 错列表格预检 | 首轮修复 | [宽度核对](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L90)定位逻辑列数不符的行 | [章节预检](../client/electron/services/bidOutput.cjs#L50)和导出已[共用网格](../client/electron/services/htmlTableLayout.cjs#L8)，识别纵并重叠及续格前缺列。普通表格不增加 DOM 解析 | [同例预检与导出](../client/scripts/verify-word-rowspan.cjs#L62)校验行列和章节，代码围栏与行内示例不误报。普通表格的缺列与有意留空仍需区分 |
| 目录和页码 | 保留 | [目录测量](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/technicalPlanToc.cjs#L16)迭代测量并处理失败 | [页码域](../client/electron/services/exportService.cjs#L1197)与[章节范围](../client/electron/services/bidWordChapters.cjs#L42)已有实现 | 跨页目录分别用 Word 更新域与 WPS 转 PDF 检查，测量失败不填猜测页码 |
| 版式复验 | 保留 | [留白测量](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/wordLayoutGapMeasurerTool.cjs#L30)可辅助返修 | [版式分析](../client/electron/services/contentLayoutRepair.cjs#L31)和[试排](../client/electron/services/contentGenerationTask.cjs#L3770)可定位修复对象 | 针对孤标题、长表和大图回归，限制重复试排，不以删除内容换页数 |
| 暗标成稿 | 保留 | [暗标图片检查](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L128)检查小节素材 | [成稿约束](../client/electron/services/bidWordChapters.cjs#L103)按书签范围复验身份信息、文字与图片颜色 | 技术卷匿名、商务卷署名同时测试。书签重复或乱序时停止错误套用 |
| 失败定位 | 保留 | [失败记录](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidDocumentExportFailure.cjs#L13)保存现场用于后续修复 | [问题入口](../client/src/features/technical-plan/pages/TechnicalPlanHome.tsx#L2244)已汇总并可定位问题 | 守矩、启象都验证长错误换行、章节跳转和返回位置。日志保留最少必要信息 |
| 同配置整本复验 | 追加验收 | [调整任务](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidDocumentAdjustmentTask.cjs#L108)按原配置重新转换整本 | [按上次排版另存](../client/electron/services/bidWordRecheck.cjs#L51)并[检查所有返回页](../client/electron/services/wordLayoutAudit.cjs#L133)，展示前后问题总数。 | 使用当前已保存正文与上次实际配置，不重复请求模型。换目录、标段或依据后重新选择排版。取消或选择同名文件时保留原稿。 |

## 09 任务调度

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 失败范围与重试 | 保留 | [后处理重试](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentScheduler.cjs#L343)可单独补转 Word | [范围确认](../client/src/features/technical-plan/components/ContentRetryDialog.tsx#L76)区分正文、配图和完整继续，[主进程](../client/electron/services/taskService.cjs#L493)再查任务状态 | 守矩和启象均可按章选择，失败列表变化后拒绝旧请求，补图不重写正文 |
| 后续阶段依赖 | 二轮优化 | [阶段依赖](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentScheduler.cjs#L162)识别变动后需重跑的任务 | [局部重试](../client/src/features/technical-plan/components/ContentRetryDialog.tsx#L64)明确本次处理范围和后续复核事项，正文重试后[更新过期审计记录](../client/electron/services/contentGenerationTask.cjs#L4683)。 | 只补所选正文或配图，成功后才替换。提示后续核对一致性、篇幅或分页，不把局部成功当成整篇通过。 |
| 待确认时释放资源 | 二轮优化 | [等待确认](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentScheduler.cjs#L1279)不占并发位，前置失败只隔离依赖步骤 | [缺失事实](../client/electron/services/contentGenerationTask.cjs#L2109)在发起正文请求前提示待填组名。等待目录确认期间可继续独立请求，保留项目写入保护。 | [单并发实测](../client/scripts/verify-bid-queue.cjs#L79)等待一级目录确认时，独立请求可完成。未确认不生成子目录，停止后旧答复失效。 |
| 暂停及重启 | 保留 | [恢复调度](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentScheduler.cjs#L110)保留待确认状态 | [恢复提示](../client/electron/services/taskService.cjs#L879)异常关闭后标为暂停，[断点](../client/electron/services/contentGenerationTask.cjs#L2583)记录范围 | 用户主动恢复后只补未完成项，不重复计费请求或覆盖已定稿章 |
| 连续服务失败停发 | 二轮优化 | [批量保护](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/utils/aiBatchGuard.cjs#L10)连续 10 次请求失败停止派发，暂停和校验错误另计 | [同一正文批次](../client/electron/services/contentBatchGuard.cjs#L19)在连续 10 次文本服务失败后停止新请求，保留完成结果。[扩写断点](../client/electron/services/contentGenerationTask.cjs#L3630)按实际写入更新。 | 验证断连、恢复、取消、校验错误及返回时暂停。恢复只补未完成项。扩写失败会标出失败章节并保留原稿。 |
| 交互请求排队 | 二轮优化 | [队列](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/utils/aiRequestQueue.cjs#L105)可优先调度主会话，同级先进先出 | [文本队列](../client/electron/services/aiService.cjs#L116)交替处理已排队的批量请求和单次交互。单次取材建议及单组单章复核可提前。 | 并发上限 2 时验证两类各自的顺序，批任务仍推进。取消项没有发给服务，优先级参数只在本地使用。 |
| 进度可读性 | 保留 | [正文进度](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/ContentEditPage.tsx#L575)显示阶段数量和失败数 | [任务计量](../client/src/features/technical-plan/components/TaskMeter.tsx#L73)解释剩余时间及计量依据，[正文工具](../client/src/features/technical-plan/pages/ContentEditPage.tsx#L1215)展示进行中任务 | 两套界面缩窄时优先保留阶段、剩余项和暂停入口，失败项可从键盘定位 |

## 10 性能与成本

| 检查点 | 处理 | 易标上游 | 本项目现状与差异 | 验收重点 |
| --- | --- | --- | --- | --- |
| 复用相同输入 | 保留 | [共用消息](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/utils/promptPrefixCache.cjs#L7)把公共信息和单项输入分开 | [正文提示](../client/src/shared/prompts/contentWriting.cjs#L101)分离写作规则与本节内容，[离线对照](../client/scripts/verify-content-input.cjs#L1)比较字符量 | 保留八节三阶段用例。输入字符变化只反映传输文本，实际费用以模型用量和服务商账单为准 |
| 主动预热模型缓存 | 不引入 | [预热](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/utils/promptPrefixCache.cjs#L18)额外调用一次模型并等待缓存写入 | [请求构造](../client/electron/services/contentGenerationTask.cjs#L3101)直接生成，服务商缓存规则不统一 | 默认不增加预热请求。验证单节无额外调用，服务商未返回命中数时显示未知 |
| 扩写时的跨章上下文 | 二轮优化 | [正文摘要](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/bodyDigestAndProseConverterTool.cjs#L20)从已写章节抽取要点、表头和图注 | [长目录扩写](../client/src/shared/prompts/contentWriting.cjs#L140)保留本节和上级要求，优先选取相邻章节及首尾标题，短目录维持完整。 | 800 节样例的目录部分含提示共 8,027 字符。必要要求超出预算也会保留，未据此推算实际服务费用。 |
| 用量和等待时间 | 二轮优化 | [用量归一](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/textTokenStatsStore.cjs#L33)区分输入及缓存命中 | [任务计量](../client/src/features/technical-plan/components/TaskMeter.tsx#L75)分开展示本地平均排队时间与流式首段等待，保留缓存命中和有效样本数。 | [本地计量回归](../client/scripts/verify-task-meter.cjs#L1)区分未报告和报告零值。核对取消、暂停恢复及多个任务独立计时。 |
| 高频进度消息 | 二轮优化 | [进度节流](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/progressReporter.cjs#L289)合并短时间更新，[内存推送](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/progressReporter.cjs#L401)避免重载工作区 | [合并临时进度](../client/electron/services/contentGenerationTask.cjs#L2423)，[按节推送变动](../client/electron/services/taskService.cjs#L730)。正文落盘、暂停和结束仍及时处理。 | [100 节固定样例](../client/scripts/verify-content-flow.cjs#L1)中，事件由 908 次降至 209 次。核对 10 万至 50 万字符中断恢复及末节暂停重入。 |
| 大稿内存与恢复 | 保留 | [分节文件](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/bodyDigestAndProseConverterTool.cjs#L27)按章读取已生成正文 | [恢复脚本](../client/scripts/verify-bid-resilience.cjs#L153)覆盖 10 万、30 万和 50 万字，记录峰值内存和耗时 | 沿用同一模拟输入，记录主进程和两套界面峰值，核对强退恢复时零漏节、零重复请求 |
| 输入超限与输出截断 | 保留 | [完整输出检查](https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/aiService.cjs#L1770)可拒收达到长度上限的回复 | [输入预检](../client/electron/services/aiService.cjs#L300)预留输出，[正文落盘](../client/electron/services/contentGenerationTask.cjs#L3119)拒收截断稿 | 超限不静默裁剪，截断后保留原稿并指出应调小的范围，复核超限节不能标为通过 |

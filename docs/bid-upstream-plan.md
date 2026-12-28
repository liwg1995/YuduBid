# 招投标方案生成优化计划

2026-12-28 · main 已实施 U0 至 U10。后续按成稿结果核对 75 项，首轮修复 9 项，第二轮处理 22 项，P1 至 P3 纳入 4 项，另有 34 项沿用现状、2 项暂缓、4 项不引入。下文保留原始建议，当前范围和验证结果以[十模块对照与修复记录](bid-upstream-audit.md)为准。

首轮对照 [禹都AI解决方案助手 main 0.13.0（3bbc7b45）](https://github.com/liwg1995/YuduBid/tree/3bbc7b451f5f58486662ea0cbf9b383b2e0d6cf5/client) 和 [易标 main（23d5540a）](https://github.com/FB208/OpenBidKit_Yibiao/tree/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client)。U0 至 U10 的本地改动尚未提交。[第二轮建议](#第二轮建议)按包含这些改动的工作区重新比对。

## 第二轮建议

2026-12-28 核对 [FB208/OpenBidKit_Yibiao 的 main](https://github.com/FB208/OpenBidKit_Yibiao/tree/296e80b0cf90b48f06f9c2a174e8df39643fe292/client)。[所查提交](https://github.com/FB208/OpenBidKit_Yibiao/commit/296e80b0cf90b48f06f9c2a174e8df39643fe292)仅更新 Star 历史，与上次比较的版本具有相同的 `client/` Git 树。下面保留修复前的复现记录和原始设想，未列入本轮修复的建议均不作为当前任务。只阅读了上游源码，本地验证使用合成输入。

### 首次复现的三项

| 编号 | 本项目修复前的表现 | 借鉴点与原建议 | 原建议验收方法 |
| --- | --- | --- | --- |
| U11 长原方案目录 | [自动生成目录](../client/electron/services/outlineGenerationTask.cjs#L1172-L1175)只取标题串前 12,000 字符。U2 的按章取材发生在目录确定后 | 参考上游的[原方案使用方式][reuse-mode]和[原文准备][reuse-source]。为全部标题建立本地索引，保存原层级和位置，提供“沿用原目录”和“保留一级目录并补缺”两种选项。分支只读取相关标题，额外建议由用户确认 | 用 800 个标题和末尾独有要求验证。每个标题可追溯到保留、合并或未采用的原因。末章能进入对应分支，其他分支不重复发送整份原稿 |
| U12 评分项归属 | [一级确认](../client/electron/services/outlinePlanning.cjs#L27-L46)会筛去归属于取消章节的细项。[目录报告](../client/electron/services/outlinePlanning.cjs#L74-L91)按末级编号关联，不能识别已关联但挂错章的情况 | 借鉴上游[按指定分支和层级检查标题][branch-check]。保留原始细项总数，单列用户排除项，区分未关联、章节不符、层级不符和已确认跨章响应。手动改目录后在本地重算 | 互换培训和验收的承接章，应提示两处待核对。取消一章后仍能看到对应条款和去向。用户确认跨章响应后消除提示。目录关联与正文证据分别显示 |
| U13 专项附表验算 | [附表确认](../client/electron/services/industrySchedules.cjs#L14-L42)已检查必填项、原表锁定值和结构。U9 报价复算未覆盖施工计划和人员投入 | 借鉴[阶段人数、面积及工期计算][schedule-math]。先做起止日、工期跨度和人员峰值，在确认前展示计算过程和依据。只比较同一标段、同一计时口径，不明确的工作日与日历天交人工判断 | 第 1 至 120 天对照总工期 90 日历天，应提示超出 30 天。两组并行作业按实际时间范围合并。校验不改动用户填写值 |

**本地复现记录**

- U11 通过实际的自由目录任务捕获模型请求，模型返回固定的两个一级章。800 个 Markdown 标题共 16,695 字符，一级与两次子目录请求各收到 576 个完整标题和第 577 个标题的一部分，均缺少最后一个标题中的“驻点交接清单样例”。任务仍正常完成。该结果只说明请求内容的范围。
- U12 直接调用 `planRoots`、`confirmPlan` 与 `planReport`。把两条细项的编号交叉写入对方章节，报告两条均有关联。取消培训章后，报告只返回验收项。此处检查的是生成时的目录报告，未运行正文语义复核。
- U13 在临时 SQLite 项目设置工期上限 90 日历天，向内置施工进度计划表填写第 1 至第 120 天、工期 120 日历天。`scheduleAction` 返回已确认。

### 后续四项

| 编号 | 增量能力 | 验收重点 |
| --- | --- | --- |
| U14 原文、图表保留 | 在[原方案取材](../client/electron/services/originalPlanMaterials.cjs#L146-L194)中区分“参考改写”和“原样保留”。借鉴上游[按来源位置重建和检查原图、表格][restore-lines]，由本地程序还原指定材料，生成后核对引用与顺序 | 一份指标表和两张图跨段分配时，漏图、错序、切断表格都能定位到来源。允许经确认的跨章复用。旧项目名称或冲突参数需先核对 |
| U15 整册与商务原表核对 | 对照已确认的整册目录和提取出的模板。借鉴[缺表及处理方式比对][template-check]、[逐字段检查][form-check]，将漏表、未填、明确不适用和签署待办分别列出 | 两个同名附件按来源位置区分。取消一张必交表、漏填一行或误用其他包号时能定位。不得自动补造金额、承诺或签署 |
| U16 导出失败后修复与复验 | 复用[章节预检](../client/electron/services/bidOutput.cjs#L134-L191)，借鉴[按原配置整本试导出][repair-check]。先为错列表格、丢失图片等给出可预览的修复或重新关联入口，用户确认后按原配置复验 | 出错章节可跳转，其他章节保持原样。过期建议失效，取消或复验失败保留原稿和已有导出文件 |
| U17 已生成目录按要求微调 | 借鉴[基于当前目录调整][outline-edit]与[锁定节点检查][keep-nodes]。允许在目录页提出“只细化运维章，保留招标规定的标题和顺序”，先看增删、移动及影响范围 | 保留未选分支、原表类型及固定层级。取消操作不改稿。正式应用目录变更前保存快照，再按现有规则清空旧正文及生成缓存 |

当前沿用已有目录、附表、正文和 Word 工作流。U11、U12 已复核长目录、错章与取消章。U13 核对施工进度、合计行、阶段人数峰值与临时用地面积。U14 处理已分配原图的引用、次序和定稿保护，未加入全文逐行还原。U15 核对模板字段、同包同税别总价和整册表单。U16 检查表格合并、补写位置及图片复用，支持按上次配置另存整本复验。U17 和图片编组暂缓。详见[首轮验证](bid-upstream-audit.md#首轮验证)及[追加验收](bid-upstream-audit.md#追加验收)。

[reuse-mode]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/src/features/technical-plan/pages/GenerationSettingsPage.tsx#L83-L98
[reuse-source]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L1179-L1201
[branch-check]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L736-L794
[schedule-math]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/appendixTableCalculatorTool.cjs#L64-L212
[restore-lines]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/originalRangeRestorerTool.cjs#L239-L295
[template-check]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidTemplateExtractionTask.cjs#L11-L56
[form-check]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/contentTools/businessAndRuleValidatorTool.cjs#L720-L763
[repair-check]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/bidDocumentAdjustmentTask.cjs#L103-L140
[outline-edit]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineAdjustmentTask.cjs#L32-L58
[keep-nodes]: https://github.com/FB208/OpenBidKit_Yibiao/blob/296e80b0cf90b48f06f9c2a174e8df39643fe292/client/electron/services/outlineGenerationTaskV2.cjs#L621-L671

## 第一阶段交付

| 功能 | 入口和当前行为 | 离线验收 |
| --- | --- | --- |
| U0 回归样例 | [补图重试](../client/scripts/verify-content-retry.cjs)返回完整的空问题列表，另测缺少字段时拒绝采用。产品复核规则保持不变 | 两次复核、失败保留旧稿、只补剩余图片及 Visio 指定图型均通过 |
| U1 局部修订 | 技术目录首次确认后，按设定并发细化，最多同时 3 章。审核有意见时列出推荐章节，用户能调整范围。失败可只重试失败章并完成剩余章 | [六章回归](../client/scripts/verify-outline-planning.cjs)中，单章修订的子目录请求 12 → 7，总请求 15 → 10。自由、对齐均通过。对齐一次通过仍为 8 次。模型并发设为 2 时峰值为 2 |
| U2 按章取材 | 在「全局事实」或「正文工具 → 原方案取材」查看来源、手动选章或共用。默认在本地匹配。点「请 AI 建议归属」才把当前片段与候选标题交给配置的模型，采用后需保存 | [12 万字符回归](../client/scripts/verify-original-materials.cjs)中，三处事实分别进入对应请求并在模拟正文写回。当前三章请求分别为 60,975、60,991、597 字符。表格、原图与图注、无标题、同名、跨章、标段、写作版本和商务报价隔离均有用例。整册中只给可自动撰写的技术章节分配原文 |
| U3 评分细项 | 「目录核对」展示生成时的细项、来源和末级章节。「评分应答清单」列出候选章，再按正文引文核验。无评分时使用已识别的技术和交付条款 | 5 条细则漏 1 条时显示 1 条未关联。当前依据与所存细项不符时停止引用，目录关联不会作为正文证据 |
| U4 篇幅建议 | 设置总字数和每节字数后，在一级确认窗口调整。总量上下限同时填写取中点，按每章两段各 500 字的概述预留，优先按可匹配的分值和细项数分配。生成后核对实际小节数和概述数 | 3 万字、3 个一级章、每节 1,000 字时建议普通小节 27 节。手动指定的节数会随局部修订保留，不强制补写 |

### U5 正文按变更范围复核

- 方案生成启用「全文一致性审计」后，普通续跑会复用已通过且依据相同的记录。单节重新生成和指定章节扩写只审所选范围。本地规则再比较各章的项目名称、关键岗位、期限、架构和性能，提示同一指标的不同表述，保留双方原句供人工核对。跨章差异本身不会触发自动改写。
- 手动改稿或应用全文调整后，打开「正文工具 → 检查与核对 → AI 复核变更章节」。确认前可查看复用、拟发送、分组及超限数量。确认后只更新审计记录。打开或刷新「综合质量报告 → 一致性」只做本地核对。
- [分组与任务](../client/electron/services/consistencyReview.cjs)根据当前模型配置预留输出空间。整节连同依据超过输入上限时跳过并提示，保留原文。项目、标段、写作版本、公共事实、关键解析、模型或章节路径变化后重新判断适用范围。失败、证据未核验、过期和未送审分开显示。自动局部修复后记录为已修复，仍可再次复核。审计后的字数和版式调整不触发额外的模型审计。补图重试只处理配图。
- [九章 SQLite 回归](../client/scripts/verify-changed-content.cjs)首次送审 9 节，关闭重开后原样续跑为 0 节。第 2 章由 30 天改成 45 天后只送审该章，报告同时定位第 9 章的 30 天。批量修改第 3、4 章后只复核这两章。两组任务在第一组完成后暂停，恢复仅请求第二组。2,048 Token 上限样例中两节分组、另一节超限。调至 8,192 后只处理该节。

### U6 减少正文重复输入

[正文提示词](../client/src/shared/prompts/contentWriting.cjs)先给出本阶段规则和共用资料，再给出本节选用的事实、原稿、知识库正文、评分和补遗要求。编排按已启用的图表能力提供字段。继续扩写保留完整目录，每个同级章节的分工只出现一次。企业快照按当前成册范围提供。相同的知识库正文在一次请求中只发送一份，引用记录保留所有已选来源。沿用任务启动时的文本模型，不发预热请求。

[八节回归](../client/scripts/verify-content-input.cjs)使用同一目录、项目概述、事实、知识库和固定响应。样例关闭配图及自动审计，三阶段各请求 8 次。按请求的 `messages[].content` 长度合计，不含传输协议和服务商内部包装。前置消息占比按同一阶段所有请求开头角色及内容完全相同的连续消息计算。

| 阶段 | U5 字符数 | U6 字符数 | 减少 | 相同前置消息占比 |
| --- | ---: | ---: | ---: | ---: |
| 正文编排 | 32,848 | 15,520 | 52.8% | 61.1% → 98.0% |
| 正文写作 | 15,120 | 11,088 | 26.7% | 41.5% → 79.2% |
| 继续扩写 | 19,552 | 14,944 | 23.6% | 43.2% → 90.4% |
| 合计 | 67,520 | 41,552 | 38.5% | 各阶段分别计算 |

- 输入变短和前置消息一致有利于控制重复输入。实际 Token、缓存命中、等待时间和费用仍需同一真实模型、同一脱敏项目验证。核对结果时保留原稿事实、补遗约束、引用、图表和评分证据，不能按字符降幅推算费用。
- 悬停正文工作台的 Token 统计，可查看当前任务的输入、输出、缓存命中及流式写作平均首段等待。总用时不含暂停。首段等待从开始请求到首次收到可见正文，排除排队、心跳和思考内容。未提供的数据标为未知，只有部分请求返回用量时展示已知下限。设置中的本机累计缓存统计也按此区分。
- 在 `client/` 运行 `npm run verify:content-input` 重放字符对比，运行 `npm run verify:task-meter` 用本机 HTTP 服务验证 Chat、Responses、非流式响应、任务固定模型与用量恢复。`npm run verify:plan-workspace` 覆盖守矩暗黑与启象两套正文工作台。未发送真实模型请求。

### U7 整册目录确认

在「方案生成」选择「完整投标文件」或「商务标」，完成招标解析后进入目录生成。打开[整册核对窗口](../client/src/features/technical-plan/components/BidBookDialog.tsx)，可以搜索标题、文件和处理方式。取消保留旧目录、事实和正文。应用时再核对当前项目和材料，成功后一次性替换目录、清空旧事实和正文缓存。

- [目录来源](../client/electron/services/bidBookOutline.cjs)采用当前标段原文中的格式章节及附件顺序。单文件显示解析文本行号，多文件只使用已确认写作依据中的标题路径和条款位置。“从文档识别”沿用导入时的目录编号。缺少明确格式时依据响应文件要求拟定，标出未定位到原文的条目。
- 原表填写、逐条应答、人工填写、仅保留标题各自保留处理方式。自动撰写只处理确认的技术内容，商务标排除技术正文。识别出的单独报价卷、中标后提交材料连同下级一起排除。确认后的结构不随字数补写扩充。空表单、应答和手填材料会在质量报告与导出前提醒核对。
- 在 `client/` 运行 `npm run verify:bid-book` 可验证旧数据库升级、双标段、多附件同名表、嵌套附表、独立报价、过期答复和手动换序。混合目录中只有一个技术小节被自动撰写，手填投标函保持原文。`npm run verify:bid-book-desktop` 验证守矩暗黑和启象浅色中的目录操作及手填保护。
- 识别依赖可读标题、条款和表格线索。扫描件、无层级或排版异常的原件需人工核对。此阶段不自动填写、合并或签署原表。已保存的旧目录不会自动改分类。需要新规则时重新生成并确认。

### U8 暗标范围

在「生成设置 → 内容范围」查看当前标段可能涉及匿名、署名和用色的条款。也可以在「方案生成 → 暗标与报价 → 暗标范围」打开[原文核对](../client/src/features/technical-plan/components/BidDocumentTools.tsx)。单文件显示解析文本行号，多文件只读启用的写作依据。条件不明时留给人工判断，可追加一条手工要求和本地核对词。勾选并确认后才生效。

- [适用章节](../client/electron/services/bidBlind.cjs)按用途、标题与上级范围判断。技术正文可单独匿名，商务正文可保留署名。签章分支、报价和整册保留的原表、手填材料均排除。确认记录绑定招标文件、标段、写作版本及生成范围。更换后需重新核对。
- 生成时为适用正文增加要求。导出时在副本内处理正文文字及表格用色，检查身份线索和嵌入图片的灰度，发现身份风险、彩色图片或无法确认灰度时停止写入。图片中的文字、徽标、印章、封面、页眉页脚和文件属性仍需人工检查。原格式注入无法可靠区分原稿章节，存在适用限制时须改选基础、优化或自定义格式。
- 验证覆盖标段切换、失效确认、签章页和手填保护。“禁止采用暗标”“无需匿名”“黑白或彩色均可”和范围混合的条款会保留原文供核对，不预选对应限制。模拟正文请求收到匿名和用色指令，本地核对词未进入提示词。已生成的正文不会因确认规则自动改写。

### U9 报价复算与商务模板

打开「暗标与报价 → 报价复算与商务模板」。可参考招标计价原文和整册已确认的报价表，导入 Word 或提取商务原表。按标段、包号选择分组。普通明细表的数量、单价、合价列需要唯一且未合并，已有数字保持只读。也可在每张表前写明标段和包号，用 `{{数量}}`、`{{单价}}`、`{{合价}}` 等字段标出分项。复杂表格和未标注包号的项目须人工核对归属。

- [复算](../client/src/shared/utils/bidQuote.mjs)用十进制定点整数运算。数量和单价各支持最多 8 位小数，按原件手选逐项或汇总、四舍五入或截尾、保留 0 至 4 位。分项、总价、人民币大写及限价分别核对。分以下尾数须人工核对大写。缺价保留待填，手工比较值仅随本地商务草稿保存，不写回模板或正文。
- 两项均为 `0.125 × 8.04` 时，按分逐项四舍五入合计 2.02 元，合计后四舍五入为 2.01 元。已验证不同标段和包号的同名字段、差一分钱、大小写不符、超限、缺价、原表固定数字和关闭重开。切换标段沿用原有快照与下游草稿清理规则。
- 同一张表内，按行识别标段编号和包号。相同包号在不同标段分开复算，表后的总价沿用表前范围。支持固定数字、空单元格和占位符混排，未辨明标段或包号的行需人工核对。带万元、外币或百分比等单位的字段不参与人民币元复算。

### U10 导出问题定位与页码

「导出 Word」按章节汇总缺图、表格结构、转换及暗标问题，可从问题行返回正文。写文件前再次核对项目版本。错误明细只在当前窗口显示，图片转换错误不保留原始地址。普通提醒可继续，影响成稿的错误须修复。技术卷仅检查所选章节。

[内置分页预检](../client/electron/services/bidWordChapters.cjs)按独立书签匹配标题、正文段落和跨页表格。父章范围包含下级，评分应答表与专项附表另行分隔。预检结果可以跳回正文，未能定位时不显示页码。原有目录与页码域保留，交付前仍需在 Word 或 WPS 更新整个目录和页码域，按最终排版复核。

- 在 `client/` 运行 `npm run verify:bid-finishing` 重放标段、报价和导出拦截样例。`npm run verify:bid-pages` 使用本地 Electron 布局引擎，macOS 样例共 22 页，69 个章节全部定位，另测相同标题、目录跨页、失效书签、成稿灰度和多章缺图。已验证目录域、三处页码引用、唯一书签及更新域标记。
- `npm run verify:bid-finishing-desktop` 在隔离项目中启动开发客户端，验证守矩暗黑、启象浅色、报价模板填表与恢复、错表跳转、实际导出和预检页码跳转。在 Windows 上另断言 175% 缩放下的显示与滚动。

#### Word 与 WPS 实际分页

以 [69 节样例](../client/scripts/verify-bid-pages.cjs)生成三种格式。68 个一级章同名，首章含跨页正文及 85 行附表。Windows Word 16.0 更新完整目录、重新分页并更新评分引用，逐项对照正文书签。macOS WPS 用 `wpscli word2pdf` 直接转换原始 DOCX，再逐页对照 PDF 中的目录、正文标题和评分表。三个评分引用依次为第 1、2、68 章。

| 格式 | 内置预检总页数 | Word 总页数 | Word 评分引用页 | WPS 总页数 | WPS 评分引用页 |
| --- | ---: | ---: | --- | ---: | --- |
| 基础 | 22 | 24 | 5、15、22 | 28 | 4、18、26 |
| 优化 | 23 | 24 | 5、16、22 | 23 | 4、15、21 |
| 自定义模板默认参数 | 15 | 17 | 4、10、15 | 21 | 4、13、19 |

六份输出的 414 条目录页码与 18 处评分页码均匹配各自正文。WPS 直接转 PDF 原先会保留空的目录页码。现在目录缓存行使用动态 `PAGEREF` 域，目录、正文定位、评分各用独立书签。Word 重建目录并保存后，三份文件仍可定位全部 69 节。缺失、重复或错序的正文书签会使预检隐藏章节范围，启用暗标时停止写入。内置结果只供预检，交付以最终软件排版为准。本轮未在 WPS 图形界面手动更新目录。

### 范围与限制

- 目录细化只复用同一次任务中的成功分支。正式发布新目录仍走项目快照、正文与缓存清理。用户取消、旧答复和迟到结果不会替换已保存的旧稿。
- [取材服务](../client/electron/services/originalPlanMaterials.cjs)只从当前项目的原文区间恢复资料。单章原文上限为 8 万字符。未归属、超限和疑似数值冲突的片段列为待确认，不用于新一轮自动取材。冲突提示仅比较能识别的同一指标和单位，不覆盖语义冲突。调整取材后，已生成的事实和正文保留，需单独核对。
- 评分和篇幅规划用于技术章节。独立「方案扩写」沿用原 DOCX 定位。整册目录按 U7 分流，暗标、报价与章节定位在方案生成中使用。
- 在 `client/` 执行 `npm run verify:bid-planning` 和 `npm run verify:changed-content` 可重放主要样例。`npm run verify:bid-planning-desktop` 和 `npm run verify:changed-content-desktop` 用隔离的 Electron 用户目录、SQLite 项目和固定模型响应验证守矩暗黑与启象。已在 macOS 与 Windows 11 ARM64 虚拟机的 x64 客户端运行。原生 Windows x64 安装包和线上模型的输出质量、耗时、费用仍需单独验收。

## 改动前基线与原计划

在本地执行主进程的目录与正文任务，用固定响应替代模型，记录请求内容和调用次数。全程使用合成材料。下表保留改动前记录和预定验收目标，当前结果见上表。

| 场景 | 当前结果 | 建议验收目标 |
| --- | --- | --- |
| 技术标有 6 个一级章节，审核只要求补充第 2 章的培训费用限制，用户同意修订 | 自由生成、评分对齐都先请求 6 次子目录，修订时再请求 6 次。含首轮提纲和两次审核共 15 次，子目录峰值并发为 1 | 仅重做第 2 章，子目录请求从 12 次降到 7 次，另 5 章保持原样。同一固定响应样例合计 10 次。评分对齐一次通过时仍为 8 次 |
| 在「方案生成 → 原方案」提供 120,000 字符的 Markdown，第 60,001 字符附近设置独有要求“巡检粒度为13分钟” | 终端安装、网络巡检、故障处理 3 个请求各含 81,172 个字符，全部有首尾标记，都没有中段要求 | 网络巡检的输入含这条原文及来源位置。无关章不重复携带整份首尾片段，未能归属的材料可核对 |
| 完整投标文件、商务标独立成册，走自动目录入口，各返回合格三级树 | 两种范围各发一次整树请求，均未触发目录树选择。文档识别入口另有确认步骤 | 提交前可核对招标格式、章节顺序与填报方式，取消保留既有成果 |

## 第一批 · 减少返工和漏项

### U0　先校准回归样例

- 主线 [补图重试脚本](../client/scripts/verify-content-retry.cjs#L24) 为“配图正文复核”返回空对象，[实际校验](../client/electron/services/figureReview.cjs#L79)要求提供问题列表，有连线且复核未发现问题时还需逐线依据。原脚本在第 64 行失败，已在 U0 校准。
- 在临时副本中仅让无连线卡片图的复核返回空问题列表，保留原图、重试、暂停恢复和 Visio 断言，整套通过。建议把有效响应、缺字段失败、复核调用次数分开测试，保留产品校验。将上表两个样例加入离线回归。

### U1　审核后只重做用户确认的问题章

**依据**　[上游对已确认节点的保护][lock]及[商务模板按章分组、合并][groups]可分别借鉴。改动前的[自由模式][free]和[评分对齐][aligned]都按顺序遍历整组一级章。把局部修订和分组并发用于技术目录是本项目的建议。

1. 在原审核返回中增加有问题的章节标识、遗漏依据、修改建议。保留文字意见兼容旧响应。展示“本次将更新 1 章，保留 5 章”，允许用户调整范围。意见跨章或定位不唯一时，列明原因并让用户选章。
2. 在已确认的目录草稿上替换选中分支。锁定一级标题、顺序、评分来源和用户已排除的章节。合并后检查各章层级、编号、重复和跨章遗漏，知识库补目录后再检查一次。失败不覆盖原草稿。
3. 局部修订稳定后再给首次细化加入有上限的并发。按原顺序合并，按模型并发设置限流。由 [taskService](../client/electron/services/taskService.cjs#L659) 统一处理暂停和恢复，避免多个并发请求相互覆盖暂停回调。取消后忽略迟到结果。
4. 首版只复用本轮草稿。后续如支持退出后续跑，按项目、标段、写作版本、确认树、补充要求及模型配置校验每章结果。正式应用新目录仍执行原有快照和正文、缓存清理规则。

**验收**　除上表外，模拟并发乱序、限流、单章失败、暂停后继续、用户取消和过期答复。成功章不重发，未勾选的章节不重新出现，失败任务不发布半棵树。

### U2　原方案按来源区间取材

**依据**　[上游让模型选原文范围][restore]，再由[程序还原并检查表格和原图][ranges]。改动前的 [compactOriginalPlanForPrompt](https://github.com/liwg1995/YuduBid/blob/3bbc7b451f5f58486662ea0cbf9b383b2e0d6cf5/client/electron/services/contentGenerationTask.cjs#L258) 对超过 8 万字符的原稿取前 5.2 万和末 2.8 万字符，[普通技术章写作](../client/electron/services/contentGenerationTask.cjs#L3420)会重复带上这些片段。

1. 复用[原稿分章工具](../client/electron/services/originalPlanMapping.cjs#L3)，为标题路径、段落、表格和图文块记录位置。优先按章节、指标和明确引用筛选，歧义项集中确认，避免每章逐批扫描全文。
2. 模型只建议来源位置和归属理由。Main 在当前原稿版本中校验区间，读取原句，保留表格结构和已有图片引用。展示已分配、跨章共用、待确认三类材料。原稿和当前招标依据冲突时展示差异，避免沿用失效承诺。
3. 将核准材料放入对应技术章的写作请求。更换来源或标段后作废旧映射。商务、报价章继续隔离原技术方案。独立「方案扩写」继续使用原 DOCX 定位及副本导出。

**验收**　用首、中、尾三处唯一事实，以及同名标题、跨块表格、图注、过期补遗和无标题长文测试。分别核对输入覆盖和最终成文证据。每段实质材料都有去向或明确标为待确认，只有核对正文证据后才计作“已响应”。

## 第二批 · 让目录直接指导写作

| 编号 | 主线已有能力与上游依据 | 建议改动 | 验收样例 |
| --- | --- | --- | --- |
| U3　评分细项对应章节 | [文档识别入口](../client/electron/services/documentOutlineTask.cjs#L126)已有指标关联和未覆盖提示。自动对齐主要校验一级大类。参考[上游评分映射复核][score] | 共用 [documentIndicators](../client/electron/services/documentIndicators.cjs#L76) 和现有章节标识，分别记录大类、细项、原文位置和承接章节。一级确认后列出缺口，提交前重算，正文生成后接入原评分核对 | 一项含 5 条细则，故意漏掉 1 条，生成前准确列出。跨章响应允许多处证据。区分“已安排章节”和“已找到正文证据”。无评分项目改核技术要求 |
| U4　按篇幅分配章节 | 现有[字数指导](../client/electron/services/generationWordBudget.cjs)配合正文试写及事后补写。参考[上游小节数量规划][budget] | 先扣除概述、固定内容的预计字数，跳过主动留空和仅填表章节。按评分权重与条款密度分配建议节数，用户可调整。只对偏差大的分支提出修订建议 | 例如目标 3 万字，概述等预计 3 千字，普通小节约 1 千字，建议约 27 节。材料不足时提示，禁止为了凑数补造内容。比较首稿偏差、补写轮次和重复段落 |
| U5　正文按变更范围复核 | [主线](../client/electron/services/contentGenerationTask.cjs)已有并发、断点、按失败类型重试和[审计记录](../client/electron/services/bidConsistencyTrace.cjs)。参考[上游任务依赖][schedule]和[按节事实记录][ledger] | 从完整任务流程中先分出“哪些步骤需要重跑”。按章节保存可核实的事实、单位与引文。改一节只重提该节事实，并跨章比较同一对象。失败、未核验和旧结果分开显示。单独补图仍只补图 | 修改第 2 章工期，识别第 9 章冲突，其他章节不重写。切换标段、写作版本或全局事实时重新核对。仅打开综合质量报告不请求模型 |
| U6　减少重复输入 | 主线已按章选事实、知识库和多文件依据，并有[本地用量记录](../client/electron/services/usageStatsStore.cjs#L18)。参考[上游公共消息前缀][prefix] | 把不变规则和确需共用的材料放前面，章节要求和选中片段放后面。保留正文任务固定模型的规则。默认不发额外付费预热请求 | 同模型同材料对比输入量、已报告的缓存命中量、首段等待和总时长。无缓存统计就标未知。若质量下降或总成本增加则回退 |

U3 可复用 U1 的章节定位。U4 在 U3 有可靠映射后接入。U5 已覆盖普通续跑、单节重写和应用整批修订后的只读复核。U6 在 U2 的分章取材基础上减少重复输入。真实模型的缓存收益待核验。

## 第三批 · 从技术方案延伸到整套投标文件

| 编号 | 建议借鉴 | 本项目的第一步与验收边界 |
| --- | --- | --- |
| U7　按招标格式确认整册 | [格式来源、标题和范围校验][format]、[节点处理方式][classify] | 在[完整投标文件、商务标入口](../client/electron/services/bidBookOutline.cjs)先核对原文层级、文件和位置，标出中标后提交项，区分技术撰写、原表填写、逐条应答和人工填写。缺格式时注明依据。验收多附件、同名表、嵌套附表及单独报价卷，禁止自动对表单编造说明正文 |
| U8　提前识别暗标要求 | [按当前投标范围识别暗标][blind]和[图像灰度核验][gray] | 在现有标段选择和暗标检查之间增加带原文的确认。只给适用章节执行确认过的匿名、用色限制。用同一项目“技术卷匿名、商务卷署名”测试，签章页不受影响。无明确依据时交人工核对 |
| U9　报价表与商务字段联动 | [模板字段分组][groups]、[开标表与十进制计价][price] | 复用[商务模板](../client/electron/services/businessTemplateService.cjs#L155)。先做只读复算，按标段、包号和招标舍入规则比对用户输入的分项、总价、大小写和限价。缺价保留待填。用小数数量、跨包同名字段、差一分钱和超限样例验收，不自动定价或覆盖已确认报价 |
| U10　导出问题定位与页码 | [失败阶段与章节对应][failure]、[页码测量与回退][toc] | 在[现有页码域](../client/electron/services/tenderResponseWord.cjs#L5)和版式预检上，先汇总故障章节并提供跳转，再评估跨页章节起止页。仅本地保留最少错误信息。测试缺图、损坏表格、目录跨页与 Word/WPS 更新域，未能测量时提示更新域，禁止伪造页码 |

U8 至 U10 的本地实施和样例结果见上文，实际成稿以招标原件和交付软件排版为准。

## 验证与取舍

- 保留现有多文件写作、项目快照、独立扩写、全文调整、质量报告、原生 Word 表格以及 SVG、Visio、Mermaid 能力。参考上游的[正文分层设计][architecture]，先从[正文任务](../client/electron/services/contentGenerationTask.cjs#L2429)中分离材料选择、任务范围判断和阶段验收，按 U2、U5 的实际需要逐步拆分。沿用本地 `outlineData.outline[*].content`，不引入第二套正式正文、远程统计、公告、专有服务或专项 WASM 依赖。
- 本轮通过目录确认、模式分流、JSON 恢复、文档目录、任务控制、生成保护、配图证据与 `npm run verify:bid-stability`。后者覆盖断流、渲染窗口恢复、商务资料与应答表、质量报告。补图重试回归已修复并通过。上游仅核对源码与提交，未运行其客户端。
- 每批先用同一组合成输入比较请求数、未处理条款、误改章数和提交结果，再用获授权的脱敏样例比较同一模型的时间与用量。涉及界面时同步检查守矩各主题和启象。只统计本机结果。任何越界改稿、串标段、失效材料复用都应阻止发布该项。
- 下一步用脱敏项目复核关联准确性、篇幅偏差和实际正文证据，同时对照真实模型的用量和耗时。Windows 高缩放、Word 更新域和 WPS 直接转 PDF 已复测。WPS 图形界面手动更新及原有 [A6 发布验收](bid-roadmap.md) 单独跟踪。

[free]: https://github.com/liwg1995/YuduBid/blob/3bbc7b451f5f58486662ea0cbf9b383b2e0d6cf5/client/electron/services/outlineGenerationTask.cjs#L829
[aligned]: https://github.com/liwg1995/YuduBid/blob/3bbc7b451f5f58486662ea0cbf9b383b2e0d6cf5/client/electron/services/outlineGenerationTask.cjs#L962
[lock]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/outlineGenerationTaskV2.cjs#L622-L671
[groups]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/templateExtractionTask.cjs#L304-L350
[restore]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentRules/fixedFlows/originalRestoreRule.cjs#L9-L30
[ranges]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentTools/originalRangeRestorerTool.cjs#L14-L84
[score]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/outlineGenerationTaskV2.cjs#L737-L803
[budget]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/outlineGenerationTaskV2.cjs#L347-L367
[schedule]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentScheduler.cjs#L161-L207
[ledger]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentGenerationConsistencyTools.cjs#L278-L303
[format]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/outlineFormatExtraction.cjs#L215-L324
[classify]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/outlineNodeClassificationTask.cjs#L81-L104
[blind]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/bidAnalysisTask.cjs#L495-L526
[gray]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentTools/htmlAndImageInspectorTool.cjs#L127-L174
[price]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/contentTools/boqPriceCalculatorTool.cjs#L200-L313
[failure]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/bidDocumentExportFailure.cjs#L12-L56
[toc]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/services/technicalPlanToc.cjs#L16-L77
[prefix]: https://github.com/FB208/OpenBidKit_Yibiao/blob/23d5540a6f9fbe2b5df2caeec11e885a020b5d94/client/electron/utils/promptPrefixCache.cjs#L5-L33
[architecture]: https://github.com/FB208/OpenBidKit_Yibiao/commit/62d5a9b63ac1e39bee53d5bfe136e62b52b6d02d

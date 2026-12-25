<p align="center">
  <img src="./client/assets/icon_256.png" alt="禹都AI解决方案助手图标" width="96" />
</p>

# 禹都AI解决方案助手 · YuduBid

YuduBid 是一款免费的 Windows 和 macOS 桌面应用。导入招标文件后，你可以提取评分要点、编写技术方案、检查废标风险，再按自己的模板导出 Word。项目资料和草稿保存在本机，文本模型、生图模型和文档解析服务可分别配置。

**[下载客户端](https://github.com/liwg1995/YuduBid/releases/latest)** · [官方网站](https://bid.olei.me/) · [使用前的设置](./guide/USE-CONFIG.md) · [新建技术方案](./guide/USE-Bid.md) · [反馈问题](https://github.com/liwg1995/YuduBid/issues)

## 下载与使用

| 系统 | 选择文件 | 使用方式 |
| --- | --- | --- |
| Windows x64 | `.exe` 安装版 | 双击安装，按提示选择安装目录 |
| Windows x64 | `.zip` 便携版 | 完整解压，运行 `禹都AI解决方案助手.exe`，保留同目录下的其他文件 |
| macOS | Apple 芯片选 `arm64`，Intel 选 `x64` | 打开 DMG，将应用拖入「应用程序」。当前版本尚未签名和公证。需要安装说明时请选择同架构的 `manual-package.zip` |

请从 [GitHub Releases](https://github.com/liwg1995/YuduBid/releases) 下载。若发布说明标明 Windows 文件已签名，请在「属性 → 数字签名」中核对证书。签名缺失或验证失败时请停止安装并反馈。详见 [Code signing policy](#code-signing-policy)。

**首次使用**可跟着网页版教程[配置模型和解析服务](https://bid.olei.me/guide/use-config.html)，再[生成第一份技术方案](https://bid.olei.me/guide/use-bid.html)。更新请打开「设置 → 关于 → 检测版本」。

## 90 秒演示

以智慧园区投标为例，演示如何提取评分重点、生成目录、编辑 SVG 架构图、核对工期并导出 Word。

https://github.com/user-attachments/assets/2ca49106-0669-4836-9b1f-18c0adf63556

[下载 4K 原片（MP4，约 92 MiB）](https://raw.githubusercontent.com/liwg1995/YuduBid/main/docs/videos/yudubid-4k.mp4)

| 工作空间首页 | 技术方案目录 | 版本更新 |
| --- | --- | --- |
| ![工作空间首页](./docs/images/modern-ui-home.png) | ![技术方案目录生成](./docs/images/modern-ui-outline.png) | ![版本更新界面](./docs/images/modern-ui-update.png) |

## 九个工作空间

| 工作空间 | 可以做什么 |
| --- | --- |
| 技术标书 | 解析招标文件，复用知识库，生成或扩写方案，查重并检查废标项 |
| 售前工作台 | 梳理客户需求，准备调研问题、方案架构、汇报提纲和可研报告 |
| 公文写作 | 按模板起草通知、请示和报告，检查格式并润色已有草稿 |
| 论文导师 | 基于研究材料规划选题、整理综述、绘制技术路线图、准备答辩 |
| 课题申报 | 匹配申报要求，分栏撰写申报书，检查材料和表单 |
| 项目管理 | 跟踪需求、排期、风险和回款，汇总阶段成果与复盘报告 |
| 软件工厂 | 新建项目或接续已有源码，拆分开发任务、预览界面、复核交付成果 |
| 软件著作 | 从源码和说明文档整理软著申请表、源码材料和操作手册 |
| 国家专利 | 提炼技术创新点，辅助查新、撰写和修订专利交底书 |

技术方案、已有方案扩写和可研报告支持自定义 Word 模板，可统一封面、标题编号、页眉页脚和图表题注。生成、检查和导出任务在后台运行，切换页面不会中断。

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

Windows x64 [主程序](./.github/signpath/windows-app.xml) 和 [NSIS 安装包](./.github/signpath/windows-release.xml)已通过测试签名。正式证书尚未启用，测试文件不作为正式版本分发。当前计划的正式签名范围仅限本仓库通过 GitHub Actions 从发布标签构建的 Windows x64 NSIS 安装包，不包括 ZIP 和 macOS 软件包。项目不使用该证书单独签署第三方二进制文件。

项目维护者 [@liwg1995](https://github.com/liwg1995) 兼任开发、审核和签名审批三项职责。

- **Authors / Committers** 维护源码、构建脚本和发布标签。
- **Reviewers** 在合并前审核外部贡献。
- **Approvers** 逐次核对标签、提交、构建来源及文件信息，手动审批正式签名请求。CI 账号只提交请求。

正式签名时，SignPath 须校验产品名、公司名、文件名和版本号。发布前须验证 Authenticode 签名，并对最终文件计算 SHA-256。

### Privacy policy / 隐私政策

配置和工作区保存在本机。客户端不向项目维护者上报使用统计、API 密钥或业务文档。启动时和手动检查更新时，客户端会按设置查询 [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) 或 [GitCode](https://docs.gitcode.com/docs/help/home/protocol/privacy-policy/)，自动模式可能访问两者。更新服务可接收 IP 地址等请求信息。

使用在线模型、文档解析或联网检索时，客户端会向相应服务商发送任务所需的提示词、文件、查询内容或认证信息。请先查阅服务商的隐私政策，确认有权提交相关材料，并检查本地模型服务的联网设置。

## 开发与贡献

```bash
cd client
npm ci
npm run build
npm run dev
```

本地打包使用 `npm run dist:win` 或 `npm run dist:mac`。环境要求和验证步骤见[开发说明](./client/开发说明.md)，提交改动前请阅读[贡献指南](./CONTRIBUTING.md)。

## 许可、来源与品牌

YuduBid 基于 [FB208/OpenBidKit_Yibiao](https://github.com/FB208/OpenBidKit_Yibiao) 二次开发，感谢原作者和贡献者。项目采用 [GNU AGPL v3.0](./LICENSE)，允许在遵守许可条款的前提下使用、修改、分发和商用。版权归各自权利人所有，详见[来源与版权声明](./NOTICE.md)和[第三方软件声明](./THIRD_PARTY_NOTICES.md)。

“禹都一只猫®”为注册商标（第 42 类，注册号 67576810）。代码许可不包含商标授权。未经书面授权，向第三方提供修改版时应显著标明 **第三方修改版 · 非官方版本**，如实说明来源。展示位置与授权例外见[品牌与商标使用政策](./TRADEMARKS.md#第三方修改版本的界面标识要求)。

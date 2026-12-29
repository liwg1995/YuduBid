# Linux 手动兼容性测试

工作流文件进入 GitHub 默认分支后，打开 **Actions → Linux Build & Compatibility Test → Run workflow**。选择要测试的分支，通常使用 main。每次运行都使用所选提交的版本号和图标，无需创建标签。工作流只读仓库，不创建 Release，不同步 GitCode，不签发更新清单。

## 查看结果

- Summary 汇总 24 个环境。Ubuntu 22.04/24.04、Debian 12、Rocky Linux 9/10、AlmaLinux 9/10、CentOS Stream 9/10、openEuler 22.03/24.03 各测 x86_64 和 ARM64。CentOS Linux 7/8 各测 x86_64。系统版本及镜像在 `report.py` 中维护。
- `linux-packages-x64` 和 `linux-packages-arm64` 各含一个 DEB、一个 RPM 和 `SHA256SUMS`。解压后在该目录运行 `sha256sum -c SHA256SUMS`。
- `linux-compatibility-report` 包含 `report.md`、`report.json` 及各环境的证据目录。也可单独下载 `linux-result-<环境>`。附件保留 7 天。
- 成功时查看 `01-home.png` 和 `02-settings.png`。失败时先看 `stage`、`test.log`、`desktop.log` 和可用的 `failure.png`。在桌面启动前失败的环境可能没有截图。单个环境失败不取消其他环境。
- 测试包文件名含 `test`，但内部包名仍为 `yudubid-client`。请在临时系统中测试，避免覆盖已安装的同名软件。

## 验证范围

CentOS Linux 7/8 已停止维护。测试在对应的旧系统中使用 `rpm -U --test` 检查事务，直接解出本次 RPM 的 SQLite 模块，用系统动态加载器和 `readelf` 核对缺失的 glibc 符号。若证实不兼容，记录诊断并停止该环境的安装，不生成桌面截图。报告将其单列为“不兼容”，不计入通过数，工作流仍可成功。检查通过后使用 CentOS Vault 继续完整桌面测试。网络、镜像、脚本报错和诊断证据缺失仍会使工作流失败。

Rocky Linux 10、AlmaLinux 10 和 CentOS Stream 10 在容器内通过发行版的 `epel-release` 启用 EPEL，补装 RPM 所需的 `libXScrnSaver`，随后禁用 EPEL 安装客户端。报告会注明此条件。

手动测试与正式发布共用 `.github/actions/build-linux/action.yml`。构建时从锁定版本的 `better-sqlite3` 源码编译本机架构的模块，静态链接 C++ 运行库，兼容 openEuler 22.03。随后在 Electron 中检查 SQLite，打包后再比对模块。两种流程都检查正式包名、包头、依赖和 RPM 摘要算法，并离线验证更新和双架构校验表合并。

在 Linux 本机进入 `client/`，安装上述工作流使用的系统依赖、Node 22 和 .NET 10 SDK 后运行 `npm ci`。运行 `npm run dist:linux -- --test` 时，脚本在 `release/linux-test/` 完成检查，再将文件改为测试包名并生成 `SHA256SUMS`。运行 `npm run dist:linux` 时，脚本在 `release/` 保留正式包名。两条命令都只生成本机架构的文件，不上传。

每种架构在原生 Linux 运行器构建一次。每个发行版使用独立容器，检查摘要、系统安装器、菜单图标、包类型、Mermaid 资源、暗标引擎 ping 请求和结果回写、Canvas 编码、桌面启动、IPC、SQLite 完整性、页面切换、卸载及卸载前后数据库摘要一致性。报告缺少预期结果或截图也会标记失败。

容器安装时会补充图形运行库和中文字体。安装完成后断开容器外部网络，用临时普通用户在 Xvfb 中运行程序。测试脚本只连接容器回环地址。Docker 内的 UI 测试进程使用软件渲染并关闭 Chromium 沙箱，安装包桌面入口不包含这两个参数。测试不验证真实桌面沙箱、显卡、输入法、更新下载或国产 CPU 的特定硬件行为。

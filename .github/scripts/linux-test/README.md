# Linux 手动兼容性测试

工作流文件进入 GitHub 默认分支后，打开 **Actions → Linux Build & Compatibility Test → Run workflow**。选择要测试的分支，通常使用 main。每次运行都使用所选提交的版本号和图标，无需创建标签。工作流只读仓库，不创建 Release，不同步 GitCode，不签发更新清单。

## 查看结果

- Summary 显示 12 个环境的通过情况。系统版本及镜像在 `report.py` 中维护。
- `linux-packages-x64` 和 `linux-packages-arm64` 各含一个 DEB、一个 RPM 和 `SHA256SUMS`。解压后在该目录运行 `sha256sum -c SHA256SUMS`。
- `linux-compatibility-report` 包含 `report.md`、`report.json` 及各环境的证据目录。也可单独下载 `linux-result-<环境>`。附件保留 7 天。
- 成功时查看 `01-home.png` 和 `02-settings.png`。失败时先看 `stage`、`test.log`、`desktop.log` 和可用的 `failure.png`。在桌面启动前失败的环境可能没有截图。单个环境失败不取消其他环境。
- 测试包文件名含 `test`，但内部包名仍为 `yudubid-client`。请在临时系统中测试，避免覆盖已安装的同名软件。

## 验证范围

Linux 测试包从锁定版本的 `better-sqlite3` 源码构建本机架构的 Node-API 模块，静态链接 C++ 运行库，兼容 openEuler 22.03 的旧版 libstdc++。构建时检查动态依赖，在 Electron 中实际读写 SQLite，并比对打包后的模块。该步骤只在独立测试工作流中运行。

每种架构在原生 Linux 运行器构建一次。每个发行版使用独立容器，检查摘要、系统安装器、菜单图标、包类型、Mermaid 资源、暗标引擎 ping 请求和结果回写、Canvas 编码、桌面启动、IPC、SQLite 完整性、页面切换、卸载及卸载前后数据库摘要一致性。报告缺少预期结果或截图也会标记失败。

容器安装时会补充图形运行库和中文字体。安装完成后断开容器外部网络，用临时普通用户在 Xvfb 中运行程序。测试脚本只连接容器回环地址。Docker 内的 UI 测试进程使用软件渲染并关闭 Chromium 沙箱，安装包桌面入口不包含这两个参数。测试不验证真实桌面沙箱、显卡、输入法、更新下载或国产 CPU 的特定硬件行为。

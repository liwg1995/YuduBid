<p align="center"><img src="./client/assets/icon_256.png" width="76" alt="YuduBid" /></p>

<h1 align="center">YuduBid</h1>

<p align="center">An open-source desktop workspace for writing, diagramming and software projects.</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="https://github.com/liwg1995/YuduBid/releases/latest">Download</a> ·
  <a href="https://github.com/user-attachments/assets/2ca49106-0669-4836-9b1f-18c0adf63556">90-second demo</a> ·
  <a href="https://github.com/liwg1995/YuduBid/issues">Report an issue</a>
</p>

[![Desktop workspace selector in Chinese](./docs/images/modern-ui-home.png)](./README.md#九个工作空间)

YuduBid has nine workspaces for technical bids, presales, official correspondence, academic writing, research proposals, project management, software development, software copyright applications and patent drafting. The interface and tutorials are in Chinese.

## Try a sample

The smart park example shows how sensor readings reach an operations dashboard. [Preview the report](./docs/samples/word-preview.png) or [download the Word document](./docs/samples/smart-park.docx?raw=1).

| System architecture | Sensor data flow |
| :---: | :---: |
| ![Four layers of the smart park platform](./docs/samples/architecture.svg) | ![Data flow from meters to dashboard](./docs/samples/flow.svg) |
| [SVG](./docs/samples/architecture.svg?raw=1) · [Visio](./docs/samples/architecture.vsdx?raw=1) | [SVG](./docs/samples/flow.svg?raw=1) · [Visio](./docs/samples/flow.vsdx?raw=1) |

## Get started

1. Choose an asset from the [latest release](https://github.com/liwg1995/YuduBid/releases/latest). On Windows x64, run the EXE installer or extract the entire portable ZIP and launch `禹都AI解决方案助手.exe`. On macOS, choose the DMG for Apple silicon (`arm64`) or Intel (`x64`) and drag the app into Applications.
2. Review the [installation notes](./README.md#下载与安装) and [code signing policy](./README.md#code-signing-policy). The macOS app is currently unsigned and has not been notarized.
3. In Settings (设置), [configure a text model](./guide/USE-CONFIG.md), test the connection and save. Select a workspace on the home screen to start a project.

Projects and settings are stored locally. Online services may receive prompts, documents and credentials needed for a task. Check the [privacy policy](./README.md#privacy-policy--隐私政策) before working with sensitive material.

## Contribute

Read the [development notes](./client/开发说明.md) and [contribution guide](./CONTRIBUTING.md). YuduBid is based on [OpenBidKit_Yibiao](https://github.com/FB208/OpenBidKit_Yibiao) and licensed under [AGPL-3.0](./LICENSE). See [attribution](./NOTICE.md), [third-party notices](./THIRD_PARTY_NOTICES.md) and [trademark terms](./TRADEMARKS.md).

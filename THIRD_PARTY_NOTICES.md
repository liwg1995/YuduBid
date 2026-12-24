# YuduBid Third-Party Software Notices
# 第三方软件与开源组件声明

YuduBid / 禹都AI解决方案助手使用了多个第三方开源项目、软件框架、运行库和工具。

相关第三方软件的著作权归其各自作者及贡献者所有，并按照其各自的软件许可证进行授权。

本文件用于说明主要第三方软件来源。

本文件不取代第三方软件自身提供的 LICENSE、NOTICE、COPYING 或其他许可证文件。

如本文件与第三方软件原始许可证存在差异，应以第三方软件自身的许可证原文为准。

---

## 1. 上游项目

### OpenBidKit_Yibiao

项目：

OpenBidKit_Yibiao

仓库：

https://github.com/FB208/OpenBidKit_Yibiao

许可证：

GNU Affero General Public License v3.0

YuduBid 基于该项目进行二次开发。

OpenBidKit_Yibiao 原始代码及其他原始作品的版权归相应原作者和贡献者所有。

YuduBid 对上游原始代码不主张原创所有权。

---

## 2. 主要运行时及开发框架

YuduBid 当前使用的第三方软件包括但不限于：

### Electron

用于构建桌面客户端。

官方网站：

https://www.electronjs.org/

---

### React

用于桌面客户端前端界面开发。

官方网站：

https://react.dev/

---

### Vite

用于前端开发和构建。

官方网站：

https://vite.dev/

---

### TypeScript

用于应用程序开发。

官方网站：

https://www.typescriptlang.org/

---

### Mermaid

用于图表生成和显示。

官方网站：

https://mermaid.js.org/

---

### pdf.js / pdfjs-dist

用于 PDF 相关处理。

---

### better-sqlite3

用于本地 SQLite 数据能力。

---

### Mammoth

用于 Word 文档内容解析等相关能力。

---

### docx

用于生成和处理 Word Open XML 文档。

---

### PptxGenJS

用于 PowerPoint 相关文档生成能力。

---

### Cheerio

用于 HTML 内容解析。

---

### Unified / Remark

用于 Markdown 及相关文本处理。

---

### React Markdown

用于 Markdown 内容渲染。

---

### Turndown

用于 HTML 与 Markdown 转换相关能力。

---

### @napi-rs/canvas

用于 Canvas 及图像相关处理。

---

### adm-zip

用于 ZIP 文件处理。

---

### image-size / safe-image-size

用于图片尺寸相关处理。

---

### cfb

用于 Compound File Binary 等相关文件处理。

---

### chardet

用于字符编码检测。

---

### iconv-lite

用于字符编码转换。

---

### mime-types

用于 MIME 类型处理。

---

### electron-updater

用于桌面应用更新相关能力。

---

### Radix UI

项目使用部分 Radix UI React 组件。

---

## 3. 完整依赖清单

由于 YuduBid 使用的第三方依赖可能随版本更新而变化，
完整的软件依赖信息应以对应软件版本中的：

client/package.json

以及：

client/package-lock.json

为准。

构建、发布或者分发软件时，
还应保留相应第三方软件要求保留的许可证、
版权声明以及 NOTICE 文件。

---

## 4. 第三方许可证

不同第三方组件可能分别采用：

- MIT；
- BSD；
- Apache License；
- ISC；
- GPL；
- LGPL；
- AGPL；
- 或其他软件许可证。

本文件不尝试修改、覆盖或重新授权任何第三方组件的软件许可证。

每个第三方软件组件应继续遵循其自身适用的许可证。

---

## 5. 第三方品牌

本项目对第三方软件名称的提及仅用于说明技术依赖和来源。

Electron、React、Vite、TypeScript、Mermaid 以及其他第三方名称和标识可能分别属于相应权利人的商标或品牌。

YuduBid 对这些第三方品牌不主张商标所有权。

---

## 6. 第三方代码与 YuduBid 软件著作权

YuduBid 对自己依法享有著作权的原创代码和修改内容主张相应权利。

任何 YuduBid 软件著作权登记均不意味着将第三方开源代码登记为 YuduBid 独立原创作品。

第三方代码的版权和许可证关系保持不变。

---

## 7. 许可证问题反馈

如发现 YuduBid：

- 遗漏第三方许可证；
- 遗漏第三方版权声明；
- 错误标注软件来源；
- 错误标注第三方许可证；
- 包含不应分发的第三方文件；

欢迎通过 YuduBid 官方 GitHub 仓库反馈。

官方仓库：

https://github.com/liwg1995/YuduBid

## Visio 设备示意图

客户端依据 [NetBox Community Device Type Library 的设备定义](https://github.com/netbox-community/devicetype-library/tree/9ebe32181457a7d5cd84e5177c757c76ddb6b106/device-types) 中的型号、机箱高度和接口资料自行绘制设备示意图。设备定义采用 [CC0 1.0](https://github.com/netbox-community/devicetype-library/blob/9ebe32181457a7d5cd84e5177c757c76ddb6b106/LICENSE.txt)，随包的 `electron/assets/device-symbols/models.json` 和 `CC0-1.0.txt` 记录逐项来源和许可。

图标由本项目绘制，未使用上游照片、厂商标志或原厂模具。厂商名和型号仅用于识别设备。示意图不代表厂商背书、设备选型或精确的端口布局。

---

最后更新：2026年12月

# 第三方软件声明

本项目使用以下开源软件。npm 依赖由 `package-lock.json` 固定，使用 `npm ci` 安装。PDF.js 官方兼容版发行包随源码提供，构建时校验 SHA-256，再将阅读器及许可证写入静态站点。

| 软件 | 版本 | 权利声明及许可 |
| --- | --- | --- |
| [Feishu Pages](https://github.com/longbridge/feishu-pages) | 0.7.6 | Copyright (c) 2023 Longbridge Inc.，MIT |
| [feishu-docx](https://github.com/longbridge/feishu-pages/tree/main/feishu-docx) | 0.7.0 | Copyright (c) 2023 Longbridge Inc.，MIT |
| [VitePress](https://github.com/vuejs/vitepress) | 1.6.4 | Copyright (c) 2019-present, Yuxi (Evan) You，MIT |
| [gray-matter](https://github.com/jonschlinkert/gray-matter) | 4.0.3 | Copyright (c) 2014-2018, Jon Schlinkert，MIT |
| [parse5](https://github.com/inikulin/parse5) | 7.3.0 | Copyright (c) 2013-2019 Ivan Nikulin，MIT |
| [ExcelJS](https://github.com/exceljs/exceljs) | 4.4.0 | Copyright (c) 2014-2019 Guyon Roche，MIT |
| [Mozilla PDF.js](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) | 6.5.438 legacy 官方浏览器发行包 | Apache-2.0，第三方字体、CMap 和编解码器的声明随阅读器一起分发 |
| [JSZip](https://github.com/Stuk/jszip) | 3.10.2 | 用于构建时解包，采用 MIT 许可 |

`feishu-code-preload.cjs` 为 Feishu Pages 使用的渲染器提供适配。下方保留其上游许可。其他依赖及 VitePress 随附组件的许可和声明以各软件包内的文件为准。

```text
MIT License

Copyright (c) 2023 Longbridge Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

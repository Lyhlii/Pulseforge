# 第三方组件与授权

Pulseforge 的项目代码采用 [MIT 许可](LICENSE)。下表列出发布的 HTML 实际包含的第三方代码、图标和字体。版本与 [npm 锁文件](package-lock.json) 一致。

| 组件与版本 | 离线工作站 | 导出的 HTML 播放器 | 许可原文 |
| --- | --- | --- | --- |
| `lucide` 1.96.0 | SVG 图标 | SVG 图标 | [ISC 与部分源自 Feather 的图标所用的 MIT 许可](licenses/lucide.txt) |
| `fflate` 0.8.2 | 分轨 ZIP 压缩 | 无 | [MIT](licenses/fflate.txt) |
| `@fontsource-variable/space-grotesk` 6.0.1 | Space Grotesk，拉丁字符，字重 300–700 | 无 | [SIL OFL 1.1](licenses/fonts-OFL-1.1.txt) |
| `@fontsource/ibm-plex-mono` 6.0.1 | IBM Plex Mono，拉丁字符，字重 500 | 无 | [SIL OFL 1.1](licenses/fonts-OFL-1.1.txt) |

两份字体许可的正文相同。仓库保留两条版权声明并共用一份正文，IBM 的保留字体名称为 `Plex`。工作站直接嵌入安装包中的 `space-grotesk-latin-wght-normal.woff2` 和 `ibm-plex-mono-latin-500-normal.woff2`。[播放器样式](src/player/player.css) 使用系统字体。

## 在发布文件中查找声明

- [工作站构建脚本](scripts/build.mjs) 将项目许可和表中四个安装包的 `LICENSE` 写入 `dist/Pulseforge.html` 末尾的 HTML 注释。两个字体包的声明各自完整保留。
- [播放器构建脚本](scripts/player.mjs) 将项目许可和 Lucide 的完整声明写入播放器模板。[分享功能](src/share.js) 在导出时填入工程数据，保留模板里的许可。
- [封面图形](src/artwork.js) 由代码绘制，[乐器声音](src/synth.js) 通过 Web Audio 合成。工作站和播放器都无需下载图片、音频采样或字体。

## 构建、测试与命令行工具

`esbuild` 0.28.2（MIT）用于打包。浏览器测试和[命令行音频渲染](scripts/bounce.mjs) 使用 `playwright` 与 `playwright-core` 1.66.1（Apache-2.0）。这些工具及其浏览器可执行文件均不嵌入 HTML。

运行 `npm ci` 后，可在 `node_modules/esbuild/LICENSE.md` 和 `node_modules/{playwright,playwright-core}/` 下的 `LICENSE`、`NOTICE`、`ThirdPartyNotices.txt` 中查阅工具声明。升级依赖时，请重新检查两个构建入口、嵌入的声明和本目录的许可副本。

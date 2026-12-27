# 参与 Pulseforge

欢迎提交原创预设、修复、文档和测试。小改动可以直接发起拉取请求。涉及工程格式、音符时序或旧作品回放的改动，建议先开一个提议，附最小示例和预期结果。可能泄露作品或执行非预期代码的问题请按 [安全报告流程](SECURITY.md) 处理。

## 本地开发

在仓库根目录使用 Node.js 22 的最新补丁版和随附的 npm。首次安装依赖需要联网。

```sh
npm ci
npm run dev
```

访问 [本地工作站](http://127.0.0.1:4173/)。修改源码后刷新页面即可重建。需要换端口时，在启动前设置环境变量 `PORT`。开发服务器与双击打开的 HTML 使用不同的存储环境，请用导出的 JSON 在两者之间传递工程。

| 目标 | 命令 |
| --- | --- |
| 运行纯逻辑与命令行测试 | `npm test` |
| 单独检查撤销与重做 | `node --test test/history.test.js` |
| 生成离线文件 | `npm run build` |
| 构建并串行运行浏览器测试 | `npm run test:browser` |
| 运行上述两组测试 | `npm run check` |

浏览器测试使用 Playwright。Linux CI 运行 `npx playwright install --with-deps chromium` 安装浏览器和系统库。在系统库齐备的 Linux 或 macOS 上，可执行 `npx playwright install chromium`。Windows 测试默认使用已安装的 Google Chrome。也可在安装 Playwright 的 Chromium 后设置环境变量 `PF_BROWSER=chromium`。

## 找到合适的模块

| 想修改的行为 | 从这里开始 | 提交前重点验证 |
| --- | --- | --- |
| 工程结构和存储 | `src/model.js`、`src/storage.js`、`src/history.js` | 旧工程载入、非法输入、撤销、重做和本地存储不可用时的行为 |
| 音色与时序 | `src/events.js`、`src/synth.js`、`src/mix.js`、`src/transport.js` | 对比实时播放和离线渲染，检查摇摆、概率、连击与停止后的残音 |
| 预设与规则生成 | `src/presets.js`、`src/generate.js` | 固定种子的输出稳定性、不同工程之间的数据隔离和完整歌曲播放 |
| 文件转换 | `src/render.js`、`src/stems.js`、`src/midi.js`、`scripts/pulseforge.mjs` | WAV 采样率与长度、分轨导出、MIDI 事件和导入损失、命令行的输入输出 |
| 可视化 | `src/stage-ui.js`、`src/artwork.js`、`src/stage-recorder.js` | 播放和暂停、调整画布尺寸、录制与释放资源 |
| 交互与布局 | `src/main.js`、`src/grid.js`、`src/*-ui.js` 和对应的 CSS | 360 像素宽度、键盘焦点、指针操作、关闭弹窗和再次打开 |

配套说明见[工程格式](docs/format.md)、[生成器](docs/generation.md)、[合成器](docs/synthesis.md)、[MIDI 映射](docs/midi.md)和[命令行](docs/cli.md)。修改工程字段时请同步检查 [JSON Schema](docs/pulseforge-v1.schema.json) 与 `validateProject` 的约束是否一致。

## 提交一个改动

1. 从最新默认分支创建短分支，例如 `git switch -c fix/slider-undo`。一个拉取请求只处理一个可以独立验证的问题。
2. 先为故障补一个能复现的测试。纯逻辑用 `test/*.test.js`，真实 DOM、Web Audio 和下载行为用 `browser/*.test.js`。播放测试优先检查事件时间、能量区间和文件头，避免依赖不同浏览器完全相同的音频字节。
3. 保留离线能力。图标、字体和脚本应随构建产物提供。请记录新增素材的来源和授权，将必要的声明一并打入离线文件。项目代码采用 [MIT 许可](LICENSE)。
4. 运行 `npm run check`，再直接打开 `dist/Pulseforge.html`。断网播放一个预设，编辑任一步，撤销并重做，导出 JSON 后重新导入。更改音频时请试听 WAV，并在拉取请求中写明预设、片段和速度。
5. 用 `git diff --check` 检查空白问题。只提交源码、文档和必要测试。依赖有变化时一并提交 `package.json` 和 `package-lock.json`。不要提交 `node_modules/`、`dist/` 或个人工程。

## 核验构建

在干净的检出目录运行 `npm ci` 和 `npm run build`。下面的命令会打印离线 HTML 的 SHA-256。重新构建再执行一次，比较两次的摘要。

```sh
node --input-type=module -e "import { readFileSync } from 'node:fs'; import { createHash } from 'node:crypto'; console.log(createHash('sha256').update(readFileSync('dist/Pulseforge.html')).digest('hex'))"
```

[CI](.github/workflows/ci.yml) 在 Linux 和 Windows 分别执行安装、测试和同一次检出下的两次构建比对。比较来自不同机器的文件时，请先确认源码提交、锁文件、Node.js 与 npm 版本以及文本换行符一致。工作流只做验证，不发布文件。

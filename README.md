# Pulseforge · 脉冲工坊

简体中文 · [English](README.en.md)　｜　[五分钟入门](docs/quickstart.md) · [编程接口](docs/core.md) · [参与开发](CONTRIBUTING.md) · [MIT 许可](LICENSE)

把一首歌做成可以拆开听、改着玩的网页。Pulseforge 是一台离线八轨音乐工作站，打开一个 HTML 文件就能写鼓点、弹旋律、排整曲。音色由浏览器实时合成，编辑和导出都在本机完成。

**[少了哪一轨？戴上耳机试三轮](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/challenge?src=github)**　同一段音乐听两遍，从鼓组、贝斯、和声、旋律里找出消失的声部。答完可以 [自己调一版](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github#player)，把选好的组合分享给朋友。

[打开工作站](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Pulseforge) · [试听十首歌](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Night-Radio) · [下载发行版](https://github.com/Lyhlii/Pulseforge/releases)

**已有录音？** 在 [Pulseforge Session](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Session) 加入自己的 MP3、WAV 和封面，做一份最多 10 首歌的歌单，或把一首歌的最多 8 路分轨做成互动播放器。点击导出即可在本地生成单个 HTML。分享会带出原始音频、静音轨及元数据。请使用有权分享的片段。[制作器源码、容量限制和构建方法](session/README.md)。

**想给新歌定制页面？** 戴上耳机，在 [《潮汐来信》互动试听](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github) 关掉鼓组，再尝试只留下贝斯与和声。页面设计、制作和上线协助可在 [定制报价页](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github#pricing) 咨询。工作站和制作器均可免费使用。

![Pulseforge 工作台。左侧是八条彩色音轨和十六步网格，右侧是封面和音色旋钮，下方是整首歌的编曲](docs/studio.png)

## 打开就能玩

**拿到发行版**，直接用桌面 Chrome 或 Edge 打开 `Pulseforge.html`。源码发布包解压后，两个网页都在 `dist/` 里。浏览器需要启用 JavaScript 和 Web Audio。

- **先听一首**。初次打开是《Neon Drift》。点顶部「编曲」，再按空格。想单独听贝斯，点 Bass 行的 **S**，再点一次就能回到合奏。
- **亲手做一首**。打开「入门练习」，跟着虚线填入军鼓和踩镲。四节练习会把鼓点、低音、旋律和尾声串成 20 秒的《末班车》。点「带入工作台」才会替换草稿，可一步撤销。窄屏入口在页脚，按 `?` 也能找到。
- **改编一首**。在 `Night-Radio.html` 里选歌，点「下载工程」。回到工作台，在「工程库 → 导入文件」打开 JSON。先把重要草稿另存到工程库。

**从源码构建**，在仓库根目录使用 Node.js 22 或更高版本。构建后打开 `dist/Pulseforge.html`。如果需要专辑和源码包，运行 `npm run release`。

```sh
npm ci
npm run build
```

## 从鼓点到整首歌

| 在工作台做什么 | 操作 |
| --- | --- |
| 画节奏 | 每行一件乐器，每四格一拍。点按开关音符，鼠标拖动连续绘制。右键或 Shift + 点击可改音高、时值、力度、概率和连击。 |
| 录一遍 | `R` 开始录制，依次用 `A S D F G H J K` 触发八条音轨，再按 `R` 结束。`P` 打开[双八度键盘和鼓垫](docs/performance.md)，也可连接 [MIDI 键盘](docs/midi-input.md)。 |
| 做变奏 | 选「生成」，在[六种生成风格](docs/generation.md)中挑一种。只重写鼓组，保留旋律。记下种子就能在相同条件下重现结果。 |
| 排结构 | `1–8` 切换 A–H 八个片段。每段是一小节 4/4 拍，十六步。打开「编辑编曲」排列最多 64 小节。在编曲模式下，点底部小节即可跳转。 |
| 调音和表演 | 上下拖音色旋钮，双击重置。在混音台调声像、音量和效果发送。点波形进[现场视图](docs/stage.md)，保存画面或在支持的浏览器中录制 WebM。 |

### 把这四行粘进乐谱

在主界面按 `T`，替换文本后点「试听」。把最后一个 `x*2` 改成 `x*4`，就能听到踩镲在小节结束前加速。**应用会替换整个当前片段，未列出的轨道会清空**。只想改一行时，请从当前完整乐谱开始。详见[文本乐谱语法](docs/score.md)。

```text
kick  X... | x... | X... | x...
snare .... | X... | .... | X...
hat   ..x. | ..x. | ..x. | . x x*2 .
bass  C2:3 . . . | . . G2 . | C3:2 . . . | . . G2 .
```

## 把两个人的作品合起来

在「工程库 → 对比合并」选择另一份工程。想用朋友发来的文件时，先在「导入文件」中选好 JSON 或 MIDI，看到预览后点「对比合并」。

例如想让《Neon Drift》用上《Dusk Tape》的鼓点，选「选鼓组」，点「试听」，在「原稿」和「合并后」之间切换。点底鼓行的 A 格，可以保留原来的开头。确认后点「应用合并」，所有变化可一次撤销。

如果两人从同一份底稿分别改编，还可以用[三方合并](docs/revisions.md)保留各自的修改，自动列出改到同一格的冲突。

## 保存和带走

当前草稿和工程库使用浏览器本地存储。更换设备、移动网页文件或清理浏览器数据前，**请导出 JSON 备份**。使用隐私窗口或禁用本地存储时，关闭页面可能丢失草稿。

| 导出格式 | 适合什么用途 |
| --- | --- |
| JSON | 下次接着做。保存所有片段、编曲、音色和混音。[工程格式](docs/format.md) · [JSON Schema](docs/pulseforge-v1.schema.json) |
| WAV | 只分享声音。立体声 16 位 PCM，可选择按小节截断或保留效果尾音。 |
| 分轨 ZIP | 去其他工作站混音。包含时间对齐的 [WAV 分轨](docs/stems.md)、说明清单和完整工程。 |
| MIDI | 将演奏交给其他乐器。支持 Type 1 导出和 Type 0/1 [文件导入](docs/midi.md)。导入会量化到十六步网格，音色和效果留在 JSON 中。 |
| HTML | 发给朋友一个可离线播放、定位和静音分轨的网页。即使只选了一个片段，**网页仍包含完整可下载工程**。 |

## 把十首歌装进一个网页

《夜航电台》以[《潮汐来信》](examples/tidal-letter.json)开场，接着是[《末班车》](examples/night-train.json)和八首工作台预设。整张专辑约八分钟。试听时把鼓组关掉，再下载工程，拿到的依然是作者原来的混音。

![夜航电台。纸船驶过月夜，右侧列出十首曲目，左侧可以播放、定位或切换分轨](docs/album.png)

安装开发依赖后，运行下面的命令即可复现专辑。制作[自己的专辑](docs/album.md)时，按顺序列出工程路径，去掉 `--presets` 并换一个输出文件名。

```sh
node scripts/album.mjs --title 夜航电台 examples/tidal-letter.json examples/night-train.json --presets -o Night-Radio.html
```

## 用代码写音乐

[命令行工具](docs/cli.md)和[核心 ES 模块](docs/core.md)只依赖 JavaScript 运行环境。以下命令用固定种子生成四小节，再导出 MIDI。要批量导出 WAV 或分轨，参见[无头浏览器渲染](docs/bounce.md)。

```sh
node scripts/pulseforge.mjs generate --style breaks --seed 41 --bpm 138 --chain ABCD -o idea.json
node scripts/pulseforge.mjs inspect idea.json --pattern A
node scripts/pulseforge.mjs to-midi idea.json -o idea.mid
```

也可以在仓库根目录新建 `beat.mjs`，写几行鼓点，让生成器补上四条旋律轨。运行 `node beat.mjs` 得到四小节 MIDI。另有 [TypeScript 声明](src/core.d.ts)。

```js
import { writeFile } from 'node:fs/promises';
import { createProject, parseScore, generatePattern, encodeMidi } from './src/core.js';

const song = createProject();
song.patterns[0] = parseScore('kick X... x... X... x...');
song.patterns[0] = generatePattern(song, 0, {
  style: 'house', seed: 41, tracks: [4, 5, 6, 7],
});
const midi = encodeMidi(song, 0, 'pattern', { loops: 4 });
await writeFile('beat.mid', midi, { flag: 'wx' });
```

## 开发和测试

运行 `npm ci` 后，用 `npm run dev` 启动本地服务，打开 `http://127.0.0.1:4173/`，刷新时重新打包。先读[架构导览](docs/architecture.md)，再从[界面入口](src/main.js)、[事件时间轴](src/events.js)或[合成与混音](docs/synthesis.md)开始。

| 命令 | 做什么 |
| --- | --- |
| `npm test` | 运行工程模型、音符事件、导入导出、命令行和发布测试 |
| `npm run test:browser` | 重新构建单文件，在真实浏览器引擎中检查交互和音频渲染 |
| `npm run check` | 顺序运行以上两组测试 |
| `npm run release` | 在 `release/` 生成编辑器、专辑、源码 ZIP 及 [SHA-256 校验清单](docs/release.md) |

浏览器测试在 Windows 上默认使用已安装的 Chrome。其他平台先运行 `npx playwright install chromium`。Windows 也可安装 Playwright Chromium 并设置环境变量 `PF_BROWSER=chromium`。外接 MIDI 测试使用模拟端口，实际可用性取决于浏览器、设备和权限。

## 参与和许可

欢迎提交新曲目、改进无障碍操作或补充测试。请先阅读[贡献指南](CONTRIBUTING.md)和[安全说明](SECURITY.md)。

项目按 [MIT 许可](LICENSE)开放。图标、字体和压缩库的授权见[第三方声明](THIRD_PARTY.md)。发行网页内也保留了所需的许可文本。

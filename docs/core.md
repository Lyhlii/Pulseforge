# 用 JavaScript 或 TypeScript 编曲

[核心入口](../src/core.js) 提供 22 个具名导出。它可以生成片段、展开逐步事件、读写文本乐谱和 MIDI。所有函数同步执行，运行时只用 JavaScript 标准能力和 UTF-8 编解码器，导入时无需浏览器、音频设备或第三方包。要从工程生成 WAV，可使用[命令行渲染工具](bounce.md)。

## 从一段鼓点生成八小节 MIDI

在源码仓库根目录新建 `beat.mjs`，粘贴以下代码。用 Node.js 22 或更高版本运行 `node beat.mjs`。这个示例可直接从源码执行，无需先安装依赖。

```js
import { writeFile } from 'node:fs/promises';
import {
  createProject, parseScore, generatePattern, validateProject,
  encodeMidi, decodeMidiWithInfo,
} from './src/core.js';

const p = createProject();
p.title = '末班车';
p.bpm = 112;
p.swing = 12;

const beat = `
kick  X... x... X... x...
snare .... X... .... X...
hat   ..x. ..x. ..x. . x x*2 .
`;
for (let i = 0; i < 4; i++) {
  p.patterns[i] = parseScore(beat);
  p.patterns[i] = generatePattern(p, i, {
    style: 'house', seed: 'night', tracks: [4, 5, 6, 7],
    density: 0.55, variation: i === 3 ? 0.7 : 0,
  });
}
p.chain = [0, 1, 2, 3, 0, 1, 2, 3];

const project = validateProject(p);
const bytes = encodeMidi(project, 0, 'song');
const imported = decodeMidiWithInfo(bytes);
console.log(imported.project.chain.length, '小节', imported.warnings);
await writeFile('night.json', JSON.stringify(project, null, 2), { flag: 'wx' });
await writeFile('night.mid', bytes, { flag: 'wx' });
```

输出的 `night.json` 可在工作站继续编辑，`night.mid` 可导入其他编曲软件。示例用 `wx` 保护已有文件，再次运行前请更改输出名。前三轨保留手写鼓点，第四轨打击乐留空，后四轨由规则生成。换一种风格可以先查看 `STYLES`。

## 在另一个项目使用

**当前版本未发布到 npm。** 从另一个项目目录安装本地源码。以下命令假设两个目录同级。

```sh
npm install ../Pulseforge
```

从 ES 模块使用包名 `pulseforge-studio`。在浏览器中直接使用时，通过本地 HTTP 服务提供源码目录，在 `<script type="module">` 中使用相对路径导入。保留 `core.js` 的同级依赖文件，包括 `model.js`、`events.js`、`generate.js`、`score.js`、`midi.js` 和 `presets.js`。

以下 TypeScript 片段适合 `.mts` 文件，使用 `NodeNext` 模块解析。编辑器会读取[类型声明](../src/core.d.ts)。

```ts
import {
  PRESETS, generatePattern, formatScore, encodeMidi,
  type GenerateOptions, type Project,
} from 'pulseforge-studio';

const preset = PRESETS.find(item => item.id === 'neon-drift');
if (!preset) throw new Error('找不到预设');
const project: Project = preset.create();
const options: GenerateOptions = {
  style: 'breaks', seed: 33, tracks: [0, 1, 2, 3],
};
project.patterns[1] = generatePattern(project, 1, options);
const text = formatScore(project.patterns[1]);
const data = encodeMidi(project, 1, 'pattern', { loops: 4 });
```

这里的 `text` 是 B 片段的完整文本乐谱，`data` 是该片段循环四次得到的 `Uint8Array`。在浏览器中可以直接用 `new Blob([data], { type: 'audio/midi' })` 创建 MIDI 文件对象。同一个预设每次调用 `create()` 都会获得独立工程。

## 计算一个音符何时开始

片段、轨道、步号和播放小节均从 **0** 开始。每个片段占一个 4/4 小节，共 16 步。下面的示例收集一首歌的起音，适合驱动可视化或接入自己的播放引擎。

```js
import {
  PRESETS, arrangement, eventsForStep, stepTime, TRACKS,
} from './src/core.js';

const project = PRESETS[0].create();
const timeline = [];
for (const [bar, pattern] of arrangement(project, 0, 'song').entries()) {
  for (let step = 0; step < 16; step++) {
    const start = stepTime(bar * 16 + step, project.bpm, project.swing);
    for (const hit of eventsForStep(project, pattern, step, bar)) {
      timeline.push({
        time: start + hit.offset, duration: hit.length,
        track: TRACKS[hit.track].id, note: hit.note, velocity: hit.velocity,
      });
    }
  }
}
console.table(timeline.slice(0, 8));
```

- `Step.length` 用十六分音符计数，`StepEvent.length` 和 `offset` 使用秒。偏移量相对已考虑摇摆的步起点。
- `eventsForStep` 处理静音、独奏、概率和连击。第四个参数是实际播放过的小节数，重复同一片段时也要递增。给定相同工程和位置，结果可以复现。
- 事件中的音高还未移调，力度还未乘以音轨增益。和弦轨事件只给出根音，需要三个音高时调用 `chordNotes(project, hit.note)`。

## API 速查

| 导出 | 用法 |
| --- | --- |
| `TRACKS`、`ROOTS`、`SCALES` | 读取轨道元数据、根音名和音阶的半音间隔。 |
| `createProject()`、`createStep(track, overrides?)` | 创建空工程和单步。休止符使用 `null`。 |
| `validateProject(raw)` | 校验[工程对象](format.md)，去除未知字段，返回深拷贝。读取 JSON 文本时先调用 `JSON.parse`。 |
| `noteName(note)`、`isAudible(project, track)` | MIDI 音高转音名，查询静音和独奏状态下的可听性。 |
| `STYLES`、`generatePattern(project, index, options?)` | [生成器](generation.md)返回独立片段。默认风格为 `electro`，种子为 `1`，密度为 `0.5`，变奏为 `0`。默认改写全部轨道，未选轨道按值复制。 |
| `PRESETS` | 每项包含 `id`、`title`、`genre`、`description`、`bpm` 和 `create()`。 |
| `EXAMPLE_SCORE`、`parseScore(text)`、`formatScore(pattern)` | 转换一个片段的[文本乐谱](score.md)。未写出的轨道填满休止符，格式化会去掉原有注释和排版。 |
| `arrangement(project, index, mode)`、`patternSeconds(project)` | 取得小节顺序的副本和单个片段时长。模式 `pattern` 只取指定片段，`song` 读取编曲顺序。 |
| `stepTime(index, bpm, swing?)`、`eventsForStep(project, pattern, step, bar?)`、`chordNotes(project, note)` | 计算起点、该步的全部事件以及和弦音。摇摆和小节编号默认值均为 0。 |
| `encodeMidi(project, index, mode, options?)` | 输出标准 MIDI 格式 1。循环次数 `loops` 为 1 到 8 的整数，默认 1。整曲模式忽略片段编号。 |
| `decodeMidi(bytes)`、`decodeMidiWithInfo(bytes)` | 读取不超过 4 MiB 的格式 0 或 1 的 `Uint8Array`，分别返回工程和 `{ project, warnings }`。 |

无效的工程、生成参数、乐谱或 MIDI 会抛出异常。MIDI 导入可能简化节奏和声部，最多保留 64 小节和 8 种片段。需要向用户显示导入提示时请读取 `warnings`。即使警告列表为空，MIDI 也无法保留全部混音和编辑参数，详见 [MIDI 映射](midi.md)。

在仓库根目录执行 `node --test test/core.test.js`，可检查包名与源码入口、类型声明的导出名、乐谱生成、时序和 MIDI 往返。

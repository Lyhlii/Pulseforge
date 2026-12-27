# Pulseforge 工程格式 v1

工程是一个 UTF-8 JSON 对象，包含八个片段、编曲顺序、轨道音色和混音参数。需要在不同设备上继续编辑时，请交换这个文件。要给其他音乐软件传递演奏结果，可参考 [MIDI 映射](midi.md)。

[JSON Schema 2020-12](pulseforge-v1.schema.json) 描述文件结构。[工程模型](../src/model.js) 和 [读写模块](../src/storage.js) 是工作站与命令行共用的实现。

## 生成一份可以打开的工程

在源码仓库根目录新建 `platform.mjs`，保存以下代码。运行 `node platform.mjs`，再把生成的 `platform.json` 导入工作站。切换到编曲播放，第三小节会出现一次军鼓连击。

```js
import { writeFileSync } from 'node:fs';
import { createProject, createStep } from './src/model.js';
import { serializeProject } from './src/storage.js';

const song = createProject();
song.title = '月台灯光';
song.bpm = 120;
song.swing = 20;
song.chain = [0, 0, 1, 0];

const a = song.patterns[0].lanes;
for (const beat of [0, 4, 8, 12]) {
  a[0][beat] = createStep(0);
  a[2][beat + 2] = createStep(2, { velocity: 0.6 });
  a[4][beat] = createStep(4, { note: beat < 8 ? 36 : 43, length: 2 });
}
a[1][4] = createStep(1);
a[1][12] = createStep(1);
a[5][0] = createStep(5, { note: 60, length: 8 });

song.patterns[1] = structuredClone(song.patterns[0]);
song.patterns[1].lanes[1][15] = createStep(1, { ratchet: 3, velocity: 0.55 });
writeFileSync('platform.json', serializeProject(song), { flag: 'wx' });
```

示例会保留已有的同名文件。可用 `node scripts/pulseforge.mjs inspect platform.json --pattern B` [检查工程](cli.md)。预期时长为 8 秒，B 的军鼓行最后一格显示 `3`。

## 文件约定

所有索引从 **0** 开始。下列字段均为必填，范围包含端点。整数和小数都以 JSON 数值表示，开关使用 `true` 或 `false`。读取时允许未知字段，验证会重建只含已知字段的对象，导出时不会保留扩展信息。

| 顶层字段 | 类型与范围 | 含义 |
| --- | --- | --- |
| `version` | 数值 `1` | 文件格式版本 |
| `title` | 字符串，1 至 48 个 Unicode 码点 | 至少包含一个非空白字符。首尾空格也计入长度 |
| `bpm` | 整数 40 至 240 | 每分钟四分音符数 |
| `swing` | 整数 0 至 70 | 奇数索引步的延后百分比 |
| `root` | 整数 0 至 11 | 从 C 开始按半音递增，C♯ 为 1，B 为 11 |
| `scale` | `minor`、`major`、`pentatonic`、`dorian` | 自然小调、大调、小调五声、多利亚 |
| `master` | 数值 0 至 1 | 总音量 |
| `delay`、`reverb` | 各为数值 0 至 1 | 延迟和混响的返回量 |
| `cutoff` | 数值 0 至 1 | 总线低通截止参数，实际频率由 [cutoffHz](../src/mix.js) 换算 |
| `tracks` | 8 个轨道对象 | 所有片段共用的混音和音色 |
| `patterns` | 8 个片段对象 | A 至 H，每个片段为一个 4/4 小节 |
| `chain` | 长度 1 至 64 的数组，每项为整数 0 至 7 | 每个元素引用一个片段，允许重复。示例中的 `[0, 0, 1, 0]` 表示 A、A、B、A |

### 轨道与网格

每个片段只有一个 `lanes` 字段。它包含八行，每行恰好 16 格。用 `patterns[p].lanes[t][i]` 访问片段 `p`、轨道 `t`、步号 `i`。例如 `patterns[1].lanes[1][15]` 是 B 末尾的军鼓。空格必须写成 `null`，表示此处没有新起音，之前的长音仍可延续。

| 轨道索引 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 乐器 | 底鼓 | 军鼓 | 踩镲 | 打击 | 贝斯 | 和弦 | 主音 | 铃音 |
| 默认音高 | 36 | 38 | 42 | 45 | 36 | 60 | 67 | 72 |

每个 `tracks[t]` 对象包含以下八个字段。

| 字段 | 类型与范围 | 含义 |
| --- | --- | --- |
| `volume` | 数值 0 至 1 | 轨道音量 |
| `pan` | 数值 −1 至 1 | 左至右，0 居中 |
| `mute`、`solo` | 布尔值 | 任一轨独奏时仅允许独奏轨发声。静音优先，同时设置两个开关会静音该轨 |
| `tune` | 整数 −12 至 12 | 整轨升降的半音数 |
| `decay`、`tone` | 各为数值 0 至 1 | 衰减和音色，具体映射取决于[乐器](../src/synth.js) |
| `send` | 数值 0 至 1 | 向延迟和混响总线发送的信号比例 |

### 非空格子

```json
{ "note": 60, "velocity": 0.8, "length": 3, "chance": 0.75, "ratchet": 2 }
```

| 字段 | 类型与范围 | 含义 |
| --- | --- | --- |
| `note` | 整数 12 至 108 | 移调前的 MIDI 音高，60 为 C4。鼓组也必须填写，鼓声由轨道决定 |
| `velocity` | 数值 0.01 至 1 | 每次起音的力度 |
| `length` | 整数 1 至 16 | 按网格步数计算的音长，允许跨小节。鼓组使用自身衰减，铃音也有独立尾音 |
| `chance` | 数值 0 至 1 | 每小节对此格判断一次，0 永不触发，1 总会触发 |
| `ratchet` | 整数 1 至 4 | 当前一步内的起音次数，1 表示单次起音 |

## 从格子推导演奏事件

实时播放、WAV 和 MIDI 使用相同的[事件模块](../src/events.js)。复用它可以保持概率和时间定位一致。

1. **排列小节。** 片段模式播放选中的片段，编曲模式按 `chain` 顺序播放。每小节时长为 `240 / bpm` 秒。
2. **计算起点。** 第 `i` 步相对小节起点的时间为 `T(i) = (i + (i % 2) × swing / 100) × 15 / bpm` 秒。上面的示例中，前三步分别从 0、0.15、0.25 秒开始。
3. **决定是否触发。** 先按上表的静音和独奏规则筛选轨道。调用 `eventsForStep(project, patternIndex, stepIndex, barIndex)` 时，`barIndex` 从 0 开始，跨循环持续递增。相同小节计数、片段、轨道和步号会复现相同的概率判断。整组连击同时通过或跳过。这个过程与[生成器](generation.md)写入格子时使用的种子相互独立。
4. **展开连击。** 将 `T(i+1) − T(i)` 均分为 `ratchet` 份，每份开头起音。前几次起音延续一份，最后一次延续至 `T(i+length)`。例如 120 BPM、20% 摇摆时，第 0 步的二连击分别在 0 和 0.075 秒开始。若音长为 3 步，第二个音符会持续到 0.4 秒。
5. **展开和弦。** 和弦轨保留写入的根音。七声音阶内的根音按一、三、五级构成和弦。对于五声音阶或调外根音，依次从 `[3,4,5,2]` 和 `[7,6,8,9]` 中各选一个相对根音的半音数，取第一个落在工程音阶内的候选。最后对整个和弦应用 `tune`。例如 C 小调中的 60 会展开为 60、63、67。

### 实现其他语言的播放器

`eventsForStep` 输出按步内偏移、轨道索引依次升序排列的事件数组。每项的 `track` 为轨道索引，`note`、`velocity` 保持格子中的原值，`length` 和 `offset` 的单位为秒。绝对起音时间为 `barIndex × 240 / bpm + T(i) + offset`。`seed` 是交给合成器的无符号 32 位整数。

音阶对应的半音偏移从 `root` 起算，每 12 个半音重复。

| 音阶 | 偏移 |
| --- | --- |
| `minor` | 0、2、3、5、7、8、10 |
| `major` | 0、2、4、5、7、9、11 |
| `pentatonic` | 0、3、5、7、10 |
| `dorian` | 0、2、3、5、7、9、10 |

移植概率判断时请参照 [mixSeed](../src/events.js)，按 32 位整数回绕并使用无符号右移。[事件测试](../test/events.test.js) 提供了一组可对照的数据。片段 C 中轨道索引 5、步号 13 的格子若设为三连击、概率 1，在首小节产生的三个种子依次为 `3965661909`、`2493757335`、`3283635039`。

## 导入和兼容性

- `parseProject(text)` 接受开头带一个 BOM 的 JSON 文本，文件大小上限为 1 MiB。字节上限和编码需要在结构校验之外检查。对于已经解析的对象，使用 `validateProject(raw)`。
- 导入只接受版本 1。不会替缺失字段补默认值。新建工程时先调用 `createProject()`，创建非空格子时使用 `createStep(trackIndex, overrides)`，最后通过 `serializeProject(song)` 完成校验与序列化。
- 工程保存网格和混音。播放位置、编辑选区、撤销历史、生成器参数与本地库编号不随文件传递。每轨每步仅保存一个起音对象，无法直接存放任意复音列表、速度变化或自动化曲线。
- 运行 `node --test test/model.test.js test/events.test.js test/storage.test.js`，可以离线检查数据边界、概率复现、连击时间和存储往返。

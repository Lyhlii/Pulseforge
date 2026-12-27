# 用命令行写歌与批量转换

在源码仓库根目录运行以下命令。需要 Node.js 22 或更高版本。命令行与工作站共用工程模型、生成器和 MIDI 编解码器，可以离线运行，直接使用源码即可。

## 两分钟做一个乐段

```sh
node scripts/pulseforge.mjs list
node scripts/pulseforge.mjs generate --style house --seed 59 --bpm 124 --root "F#" --scale dorian --chain ABCDABCH --title "晚班车" -o night.json
node scripts/pulseforge.mjs inspect night.json --pattern A
node scripts/pulseforge.mjs to-midi night.json -o night.mid
```

把 `night.json` 导入 Pulseforge，继续编曲、调整效果或导出 WAV。把 `night.mid` 导入其他音乐软件，可以为每条轨道重新配器。请保留 JSON 原稿，MIDI 转换会损失音色、效果和部分编辑信息。

也可以从完整的示例工程开始。这里将 **Neon Drift** 调到 118 BPM，并把 B 片段导出为四小节循环。

```sh
node scripts/pulseforge.mjs generate --preset neon-drift --bpm 118 -o neon.json
node scripts/pulseforge.mjs to-midi neon.json --pattern B --loops 4 -o hook.mid
node scripts/pulseforge.mjs from-midi hook.mid -o hook.json
```

为另一个工程单独取用鼓组或贝斯时，可以指定轨道。

```sh
node scripts/pulseforge.mjs to-midi neon.json --tracks kick,snare,hat,perc -o drums.mid
node scripts/pulseforge.mjs to-midi neon.json --tracks bass -o bass.mid
```

`--tracks` 仅影响本次导出。指定它会忽略工程中的静音与独奏，仅保留选中轨道的音符，其他轨道仍保留空的 MIDI 轨道结构。可用 ID 为 `kick`、`snare`、`hat`、`perc`、`bass`、`chord`、`lead` 和 `bell`。

## 用文本写一个片段

把下面三行保存为 UTF-8 文件 `beat.txt`。每行是一条轨道，四组格子各占一拍。省略的轨道保持空白。

```text
kick X... x... X... x...
snare .... X... .... X...
hat ..x. ..x. ..x. ..x.
```

用 `from-score` 将它放入新工程的片段 A，编曲只有一小节。随后可以在工作站继续写旋律，也可以直接导出四小节 MIDI。

```sh
node scripts/pulseforge.mjs from-score beat.txt --title "晚班车底鼓" --bpm 124 --swing 8 --root "F#" --scale dorian -o beat.json
node scripts/pulseforge.mjs to-midi beat.json --loops 4 -o beat.mid
```

用 `to-score` 可提取已有工程的任意片段。试着把上面 `neon.json` 的 B 片段导出为文本，在编辑器里改几处力度，再作为新工程打开。

```sh
node scripts/pulseforge.mjs to-score neon.json --pattern B -o riff.txt
node scripts/pulseforge.mjs from-score riff.txt --bpm 118 --swing 4 --root C --scale minor -o riff.json
```

文本乐谱保存格子的音高、力度、时值、触发概率和连击次数。工程标题、速度、调性、其他片段与混音参数需另行保存。导入时设置根音和音阶会改变和弦的构成，已写入的音高保持不变。乐谱最长 65,536 个 UTF-16 码元。详见[乐谱语法](score.md)。如需批量导出音频，请使用[离线渲染工具](bounce.md)。

## 命令速查

| 命令 | 作用 |
| --- | --- |
| `list [presets\|styles]` | 列出示例或风格。省略类别可查看两者。加 `--json` 得到含 `presets`、`styles` 中所选字段的对象。 |
| `generate` | 输出完整的工程 JSON。选择示例会保留其片段和混音。规则生成会填满 A 至 H 八个片段，按顺序各播放一次。 |
| `inspect 输入` | 根据内容识别工程 JSON 或标准 MIDI，打印调性、速度、时长、编曲顺序和每轨触发次数。支持 `--pattern A`、`--json`。 |
| `to-midi 输入` | 将工程 JSON 导出为标准 MIDI 格式 1。默认导出完整编曲一次，可指定 `--pattern A` 只导出单段，或用 `--loops 1` 至 `--loops 8` 调整重复次数。 |
| `from-midi 输入` | 将标准 MIDI 格式 0 或 1 转为工程 JSON。最多保留前 64 小节和 8 个片段。转换提示写入标准错误。详见 [MIDI 映射](midi.md)。 |
| `to-score 输入` | 从工程 JSON 提取片段为文本乐谱。默认提取 A，支持 `--pattern A` 至 `--pattern H`。 |
| `from-score 输入` | 将文本乐谱转为单片段工程 JSON。支持 `--title`、`--bpm`、`--swing`、`--root`、`--scale`。 |

### 生成参数

| 选项 | 可选值或效果 |
| --- | --- |
| `--preset` | 使用 `list presets` 中的 ID。和风格、种子、根音、音阶、密度、变奏互斥。 |
| `--style`、`--seed` | 默认 `electro` 和 `1`。种子按文本处理，长度上限为 128 个 UTF-16 码元。相同版本和参数会得到相同工程。 |
| `--root`、`--scale` | 默认 `C` 和 `minor`。根音可选 C、C#、D、D#、E、F、F#、G、G#、A、A#、B。音阶可选 `minor`、`major`、`dorian`、`pentatonic`。 |
| `--density`、`--variation` | 0 到 1，默认 0.5 和 0。详见[生成器说明](generation.md)。 |
| `--bpm`、`--swing` | 速度为 40 到 240 的整数，摇摆为 0 到 70 的整数。规则生成默认 116 BPM，摇摆为 0%。 |
| `--chain` | 编曲使用 1 到 64 个 A 至 H 的字母。支持小写和空格，例如 `"abcd abch"`。 |
| `--title` | 工程名为 1 到 48 个字符，含空格时请加引号。 |

### 读懂检查结果

`inspect --pattern A` 在全曲统计右侧显示片段 A 的原始格子。每四步一组，`.` 表示空步，`X` 表示力度至少为 0.8，`x` 表示较轻，`2` 至 `4` 表示连击，`?` 优先标记概率低于 100% 的格子。

全曲触发次数按编曲播放一次计算，考虑静音、独奏、概率和连击。和弦起音计一次。时长不含混响尾音。检查 MIDI 时，统计反映导入后得到的工程。

使用 `--json` 可获取 `format`、`title`、`bpm`、`root`、`scale`、`swing`、`bars`、`durationSeconds`、`chain` 和 `tracks`。每轨包含 `id` 与 `hits`，指定片段时另有 16 字符的 `grid`。

## 管道和批处理

用 `-` 从标准输入读取数据。默认结果写入标准输出。以下示例可在 Bash 中直接运行。

```sh
node scripts/pulseforge.mjs generate --seed 31415 --chain ABCD |
  node scripts/pulseforge.mjs inspect - --json

for seed in 21 22 23; do
  node scripts/pulseforge.mjs generate --style breaks --seed "$seed" |
    node scripts/pulseforge.mjs to-midi - -o "breaks-$seed.mid"
done
```

在 Windows 上建议使用 `-o 文件名` 写文件，避免终端或文本管道对二进制 MIDI 或 UTF-8 中文做转码。命令行会拒绝把二进制 MIDI 直接打印到交互终端。

* `-o` 或 `--output` 默认拒绝覆盖。确认可替换时加 `-f` 或 `--force`。输入与输出须使用不同文件。Shell 的 `>` 重定向由 Shell 自行处理，不受此保护。
* JSON 文件使用 UTF-8，最大 1 MiB。MIDI 输入最大 4 MiB。诊断和警告写入标准错误，不混入输出文件。
* 成功退出码为 0，命令参数错误通常为 2，读写失败或数据无效时为 1。使用 `node scripts/pulseforge.mjs --help` 查看帮助。
* 运行 `node --test test/cli.test.js` 检查管道传输、生成一致性、MIDI 互转和覆盖保护。

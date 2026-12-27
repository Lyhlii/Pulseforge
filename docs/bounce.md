# 在命令行渲染 WAV 和分轨包

`scripts/bounce.mjs` 从示例或工程 JSON 生成真实音频，适合批量制作预览和发布素材。它通过 Playwright 调用工作站的 Web Audio 合成器、混音器和离线渲染模块。只需生成工程或转换 MIDI 时，可直接使用[零依赖命令行](cli.md)。

## 准备环境

使用 Node.js 22 或更高版本，在源码仓库根目录安装开发依赖。

```sh
npm ci
```

Windows 默认调用已安装的 Chrome。其他系统默认调用 Playwright 的 Chromium，可运行 `npx playwright install chromium` 安装。指定其他本机浏览器通道时，先设置环境变量 `PF_BROWSER`。例如，在 Windows PowerShell 中执行 `$env:PF_BROWSER = 'msedge'` 选择 Edge，或执行 `$env:PF_BROWSER = 'chromium'` 选择 Playwright 的 Chromium。

安装完成后可断网渲染。脚本在内存中打包音频引擎，开启独立的无头浏览器离线上下文，阻止页面网络请求。工程作为校验后的数据传入空白页。脚本不开本地服务器，也无需提前构建工作站页面。

## 生成试听文件

先查看示例 ID，再导出 **Neon Drift** 的两小节循环和完整编曲。

```sh
node scripts/pulseforge.mjs list presets
node scripts/bounce.mjs --preset neon-drift --pattern A --loops 2 -o loop.wav
node scripts/bounce.mjs --preset neon-drift --rate 48000 --tail -o full.wav
```

也可以导入在工作站中导出的工程，或用生成器制作新工程。将以下分轨包解压后，把所有 WAV 拖到音乐软件的同一起点即可。

```sh
node scripts/pulseforge.mjs generate --style breaks --seed 59 --bpm 138 --chain ABCD -o idea.json
node scripts/bounce.mjs idea.json --stems --dry --tail -o idea-tracks.zip
node scripts/bounce.mjs idea.json --tail -o idea-mix.wav
```

在 Bash 中可通过管道直接传入 UTF-8 工程 JSON。

```sh
node scripts/pulseforge.mjs generate --style ambient --seed 31415 --bpm 84 |
  node scripts/bounce.mjs - --pattern H --tail -o ambient.wav
```

## 参数

| 选项 | 行为 |
| --- | --- |
| 工程文件名、`--input` 或 `-i` | 读取一个 JSON 工程，最大 1 MiB。用 `-` 从标准输入读取。 |
| `--preset ID` | 选择一个示例工程。与文件输入互斥。 |
| `--output 文件名` 或 `-o 文件名` | 必填。请使用已有目录中的新文件名。脚本会在渲染前检查路径，并在写入时以独占创建方式拒绝覆盖。 |
| `--pattern A` | 仅渲染 A 至 H 中的一个片段。省略时按编曲顺序渲染整首歌。 |
| `--loops 2` | 将选择的整个范围重复 1 至 8 次，默认 1 次。 |
| `--rate 48000` | 采样率为 8000 至 96000 Hz 的整数，默认 44100 Hz。 |
| `--tail` | 为音符释放与效果衰减保留时间。默认按小节截断，更适合循环。 |
| `--stems` | 输出 ZIP，内含有声音轨的等长 WAV、原始工程和清单。默认保留效果。省略时输出一份立体声混音 WAV。 |
| `--dry` | 仅适用于分轨。禁用延迟、混响并将总线截止频率开到最大。 |

WAV 为双声道 16 位线性 PCM。分轨保留工程中的静音、独奏和轨道电平。总线限幅会随输入变化，多条分轨叠加后可能与整曲混音有细微差异。详见[分轨导出与清单](stems.md)。

## 发布自动化

成功后，标准输出包含一行 JSON。下面是默认采样率下两小节 **Neon Drift** 循环的结果。

```json
{"output":"loop.wav","format":"wav","mode":"pattern","pattern":"A","loops":2,"sampleRate":44100,"tail":false,"dry":false,"seconds":4.285714285714286,"bytes":756044}
```

* 退出码 0 表示成功，2 表示命令参数错误，1 表示读取、渲染或写入失败。错误消息写入标准错误。
* 单次渲染最多 16,777,216 帧、24,576 个触发事件，分轨包上限 96 MiB。单次浏览器任务超时为 10 分钟。超过限制时可缩短编曲、减少循环次数或降低采样率。
* 建议在持续集成中固定浏览器版本。不同 Web Audio 实现的浮点运算可能造成轻微采样差异，可比较时长、声道数、峰值和采样率。
* 在源码仓库根目录运行 `node --test browser/bounce.test.js`，可实际生成 WAV 和 ZIP，验证声道、采样帧、非静音输出、分轨对齐和覆盖保护。

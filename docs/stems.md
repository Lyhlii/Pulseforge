# 分轨导出

在导出窗口选择分轨 ZIP，指定片段或编曲、循环次数、采样率与尾音选项。下载完成后解压，向 DAW 导入全部 WAV，把每个文件的起点放在第一小节第一拍。工程使用 4/4 拍，按清单中的 BPM 设置宿主速度，关闭自动拉伸。导出的音频已经包含摇摆与连击。

## 选择干声或效果声

- **干声分轨**关闭延迟和混响，将总线低通开到最高。适合在宿主中重新设计空间和滤波。合成器音色、力度、轨道音量、声像、总音量和总线安全限幅仍然生效。
- **效果分轨**保留当前的延迟、混响与滤波。每条轨道独立通过总线。安全限幅会随输入变化，因此分轨在宿主中相加时可能与直接导出整首 WAV 有细微差异。需要准确参考混音时，另导出一份整首 WAV。
- **保留效果尾音**为最后的音符释放与效果衰减留出时间。短分轨在末尾补零，所有文件帧数相同。关闭时按整小节截断，适合循环素材。文件末尾有 4 毫秒渐隐以减轻切点噪声。

程序按实际播放事件判断哪些轨道需要导出。静音、独奏、零音量、触发概率和片段范围都会影响结果。若渲染后的 16 位样本全部为零，该轨会从包中移除。干声与效果声都保留开头的休止，不需要手动对齐。

## ZIP 内容

| 文件 | 用途 |
|---|---|
| `01-kick.wav` 至 `08-bell.wav` | 按工作站轨号命名的双声道、16 位线性 PCM 音频，仅写入有声轨道 |
| `project.json` | 完整原工程，保留所有片段、静音状态和原始效果，可重新导入工作站 |
| `manifest.json` | 供脚本读取的 UTF-8 清单，包含项目标题、速度、采样率、帧数和文件对应关系 |

清单版本由 `format: "pulseforge-stems"` 与 `version: 1` 标识。`sequence` 数组记录一次循环内的片段顺序，0 表示 A，7 表示 H。`bars` 为总小节数，等于 `sequence.length * loops`。`tracks[].index` 使用从 0 开始的工作站轨号，`tracks[].file` 是包内实际文件名。`frames / sampleRate` 即每个 WAV 的长度，单位为秒。

## JavaScript 接口

```js
import { stemsInfo, renderStems } from './src/stems.js'

const controller = new AbortController()
const options = {
  loops: 1, sampleRate: 44100, tail: true, dry: true,
  signal: controller.signal,
  onProgress: fraction => console.log(Math.round(100 * fraction)),
}
const { bytes, seconds, trackCount } = stemsInfo(project, 0, 'song', options)
const zip = await renderStems(project, 0, 'song', options)
```

使用 `'pattern'` 导出选定片段，使用 `'song'` 导出编曲。API 省略 `dry` 时保留效果，图形界面默认勾选干声。取消可调用 `controller.abort()`，并捕获名为 `AbortError` 的异常。浏览器按轨串行渲染，取消在下一个渲染检查点生效。

## 资源与复现

- 分轨 ZIP 最大为 96 MiB。单次渲染最多 16,777,216 帧和 24,576 个触发事件，连击会计入事件数。过长作品可减少循环次数或分组独奏导出。分组时关闭尾音可让各包的轨道保持相同时长。
- ZIP 采用存储模式，按轨号排列，文件时间固定，文件名不含用户输入。相同输入字节会产生相同的包。原生 Web Audio 的浮点求和和重采样可能造成逐样本差异，跨浏览器验证请比较帧数、节奏与电平。
- `stemsInfo` 在渲染前估算包大小。极小音量若在 16 位量化后变为全零，实际轨数和包大小会低于估值。

# 用一个 HTML 文件发行互动专辑

`scripts/album.mjs` 将曲目、封面和播放器打包进一个网页。听众可以断网打开文件，在曲目列表里点歌，或按编曲顺序听完整张专辑。声音由浏览器实时合成，听众可以单独静音某一轨、拖动进度条、开启单曲循环，或点击「恢复原混音」。

**分享网页也会分享每首歌的完整工程。** 听众点击「下载工程」就能拿到当前曲目的原始 JSON，在 Pulseforge 里继续创作。试听时调整的混音不会写入下载的工程。只想分享声音时，请[导出立体声 WAV](bounce.md)。

## 先听一张示例专辑

在源码仓库根目录使用 Node.js 22 或更高版本。首次安装开发依赖后，可以断网打包，无需启动服务器或预先构建工作站。

```sh
npm ci
node scripts/album.mjs --title "八个夜晚" --presets -o nights.html
```

用浏览器打开 `nights.html`，点击播放。8 首示例默认按列表顺序播放，最后一首结束后停止。只需把这一个文件交给听众，脚本本身不会上传文件。

## 按顺序收录自己的作品

在工作站中导出工程 JSON，或用[命令行生成器](cli.md)准备两首歌。下面的专辑先播放「进站」，再播放「末班车」。

```sh
node scripts/pulseforge.mjs generate --style ambient --seed 41 --bpm 84 --title "进站" -o intro.json
node scripts/pulseforge.mjs generate --style house --seed 59 --bpm 124 --title "末班车" -o last-train.json
node scripts/album.mjs intro.json last-train.json --title "夜线" -o night-line.html
```

如果想在自己的作品后加上全部示例，可以使用 `--presets`。在 Bash 中，还可用 `-` 指定管道输入所在的位置。下面的专辑按顺序收录「进站」、管道生成的「换乘」和全部示例。

```sh
node scripts/pulseforge.mjs generate --style breaks --seed 72 --title "换乘" |
  node scripts/album.mjs intro.json - --presets --title "夜线加长版" -o extended.html
```

## 参数与限制

| 选项 | 行为 |
| --- | --- |
| 工程文件名 | 按传入顺序收录，每个文件为一份 UTF-8 的 Pulseforge 工程 JSON，最大 1 MiB。可用一次 `-` 从标准输入读取一份工程。 |
| `--presets` | 在自选曲目后追加 8 首内置示例。也可单独使用。 |
| `--title 名称` | 专辑名为 1 至 48 个字符，默认「Pulseforge 作品集」。各曲目保留工程中的作品名称。 |
| `-o 文件名` 或 `--output 文件名` | 必填。请在已有目录中指定新的 `.html` 文件。脚本拒绝覆盖已存在的文件。 |
| `-h` 或 `--help` | 显示命令帮助。 |

每张专辑共 1 至 24 首，包含示例时最多再选 16 首。网页上限为 4 MiB。脚本逐一校验工程，仅写入工程模型定义的字段。标题按文本嵌入，保留中文、表情和特殊符号。

成功时标准输出为一行 JSON，包含输出路径 `output`、格式 `format`、专辑名 `title`、曲目数 `songs` 和文件字节数 `bytes`。退出码 0 表示成功，2 表示命令参数错误，1 表示读取、校验、打包或写入失败。错误消息写入标准错误。工程校验失败时，消息会标明出错的曲目位置。

运行 `node --test test/album.test.js` 可检查曲目顺序、标题转义、输入限制和已有文件保护。

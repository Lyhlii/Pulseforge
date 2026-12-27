# 本地打包与校验

在仓库根目录使用 Node.js 22 或更高版本。下载的源码 ZIP 解压后也能按相同步骤重建，无需 Git。首次 `npm ci` 需要依赖缓存或网络连接。打包本身在本地完成，不会上传文件，也无需安装浏览器。

```sh
npm ci
npm run release
```

| `release/` 中的文件 | 用途 |
| --- | --- |
| `Pulseforge.html` | 可离线打开的完整工作站 |
| `Night-Radio.html` | 可独立分享的《夜航电台》。曲目依次来自 `examples/tidal-letter.json`、`examples/night-train.json` 和全部内置示例 |
| `Pulseforge-v1.0.0.zip` | 单一根目录 `Pulseforge/`，含源代码、示例、文档、测试、CI、依赖锁文件、许可和上述两个 HTML 的 `dist/` 副本。版本号取自 `package.json` |
| `SHA256SUMS.txt` | 上述三个文件的 SHA-256 校验值 |

打包会在内存中重新构建两个页面，保留工作区已有的 `dist/`。需要自定义专辑时见[互动专辑说明](album.md)。

## 选择输出目录

默认使用仓库下的 `release/`。也可以相对于当前工作目录另外指定目标。

```sh
node scripts/release.mjs --output "artifacts/候选版"
```

可使用新目录、空目录，或仅包含同版本四个完整产物的目录。重复执行时会先核对已有校验值，内容相同则跳过写入。遇到手动修改、缺失、链接、其他版本或无关文件时，请另选输出目录。请勿让两个进程同时写入同一目录。

## 验证下载

在含四个产物的目录运行以下命令之一。应从可信发布渠道取得校验清单。随包提供的校验值能发现传输损坏，单独使用无法证明发布者身份。

Linux 使用 `sha256sum -c SHA256SUMS.txt`，macOS 使用 `shasum -a 256 -c SHA256SUMS.txt`。

Windows PowerShell 可逐一核对三个文件。

```powershell
Get-Content -LiteralPath .\SHA256SUMS.txt | ForEach-Object {
  $expected, $file = $_ -split '  ', 2
  $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
  if ($actual -ne $expected) { throw "校验失败 $file" }
  Write-Output "通过 $file"
}
```

## 维护发布清单

`scripts/release.mjs` 的 `SOURCES` 逐项列出公开文件。添加源码、样式、示例或文档时请同步更新此清单，并复核公开内容。清单内的工程和截图会完整进入 ZIP。未列出的本地工程、样式、临时文件、`.git/`、`.env` 和 `node_modules/` 目录不会被加入。清单中的文件或子目录若为软链接，打包会停止。

相同源码和依赖下，文本的 CRLF 统一为 LF，图片按原字节保存，ZIP 条目按路径排序，时间固定为 2000 年 1 月 1 日零点。运行 `node --test test/release.test.js` 可以检查两个时区下的产物、专辑顺序、归档内容及覆盖保护。正式发布前建议再运行 `npm run check` 做完整回归。

# 对比与合并工程

两位创作者从同一份工程出发，一人调速度，另一人改编曲。保留最初的 `base.json`，分别导出 `ours.json` 和 `theirs.json`，就能在命令行查看和合并改动。需要 Node.js 22 或更高版本，无需安装依赖。

## 在网页上挑选想要的部分

打开「工程库 → 对比合并」后，可以从内置预设或本机工程库选一首歌。要用外部文件，先在「工程库 → 导入文件」里选好 JSON 或 MIDI，在预览出现后直接点「对比合并」。MIDI 会先按[导入规则](midi.md)转成八轨工程。

- 数字表示有多少格不同。点矩阵的数字，取用对应片段这一条轨道的全部差异，包括移除的音符。点轨道名可取该轨所有片段，点 A 至 H 可取对应片段的所有轨道。
- 「选鼓组」「选旋律」会重设选择，分别仅选前四轨或后四轨的音符。最右侧的「音色」列包含音色、音量、声像、静音、独奏和效果发送。速度、调性、总线、编曲、工程名在矩阵下方单独选择。
- 点「试听」后，可在「原稿」与「合并后」之间来回切换。试听响度上限沿用当前草稿的总音量。选「完整编曲」试听小节顺序，选单个片段可听到编曲中尚未用到的部分。
- 点击「应用合并」才会更新工作台，所有变化可一步撤销。关闭面板会丢弃选择。切换来源也会重新开始选择。

这个面板比较两个版本，选中一组后以来源工程为准。若两人从同一底稿各自修改，下面的命令行工具可以按共同底稿识别独立修改与冲突。

## 试一次合并

在仓库根目录运行。如果已经有三份工程，可直接跳过生成步骤。下面用相同种子生成底稿和两个版本，所有输出都需要新的文件名。

```sh
node scripts/pulseforge.mjs generate --seed 59 -o base.json
node scripts/pulseforge.mjs generate --seed 59 --bpm 128 -o ours.json
node scripts/pulseforge.mjs generate --seed 59 --chain ABBA -o theirs.json
```

先对比双方分别改了什么，再按共同版本、我方、对方的顺序传给 `merge`。

```sh
node scripts/revisions.mjs diff base.json ours.json
node scripts/revisions.mjs diff base.json theirs.json
node scripts/revisions.mjs merge base.json ours.json theirs.json -o new.json
node scripts/revisions.mjs diff base.json new.json
```

最后一条命令应显示两处改动。将 `new.json` 导入工作站即可试听。

```text
共 2 处改动
速度    116 BPM → 128 BPM
编曲    A B C D E F G H → A B B A
```

## 怎样判断冲突

合并会保留双方独立的修改。双方把同一项改成相同的值时，只计一次。以下三种情况决定了改动的范围。

- 工程设置和轨道参数按字段比较。同一条轨的音量和声像可以分别调整。
- 一个步位整体比较。比如片段 C 的贝斯第 9 步，一人改音高，另一人改连击，两个目标不同就会冲突。报告中的力度和概率按 0 到 1 表示，音名对应工程里存储的音高，轨道移调另列。
- 编曲顺序作为一个整体比较。双方各自调整了不同的小节且最终顺序不同，也需要人工确认。

沿用上面的底稿，再生成一个速度不同的版本，就能查看冲突报告。

```sh
node scripts/pulseforge.mjs generate --seed 59 --bpm 110 -o slower.json
node scripts/revisions.mjs merge base.json ours.json slower.json -o pending.json
```

命令会列出共同版本的 116 BPM、我方的 128 BPM 和对方的 110 BPM，退出码为 `3`，不会创建 `pending.json`。要保留 128 BPM，可在对方的副本里把速度恢复到 116 BPM，保留其余改动，另存后重新合并。若想取第三个值，可把双方副本都改为该值，再执行合并。请保留原始底稿。

## 用于脚本

每份输入须为不超过 1 MiB 的 UTF-8 [工程 JSON](format.md)，可用一个 `-` 从标准输入读取。合并必须通过 `-o` 或 `--output` 指定新文件。输出使用与工作站相同的保存格式，不包含版本记录。未知扩展字段在读取时会被忽略。

```sh
node scripts/revisions.mjs diff base.json ours.json --json
node scripts/revisions.mjs merge base.json ours.json theirs.json -o automated.json --json
```

- `diff --json` 向标准输出写入变更数组。每项含 `kind`、`path`、`before`、`after` 和相应的定位字段。相同时返回 `[]`。JSON 中的编号从 0 开始，例如 `/patterns/2/lanes/4/8` 表示片段 C、第 5 轨、第 9 步。
- `merge --json` 向标准输出写入 `{output, changes, conflicts}`。成功时 `output` 是新文件路径，`changes` 为相对共同版本的全部改动。冲突时 `output` 为 `null`，`changes` 为空数组，每条冲突用 `before`、`ours`、`theirs` 表示共同版本与双方的值，`after` 与 `theirs` 相同。

| 退出码 | 含义 |
| --- | --- |
| `0` | 对比完成，包括检测到改动，或合并文件写入成功 |
| `1` | 文件读写失败、输出已存在或工程无效。错误写入标准错误流 |
| `2` | 参数有误，可运行 `node scripts/revisions.mjs --help` |
| `3` | 存在冲突，未写入工程。默认报告在标准错误流，使用 `--json` 时在标准输出 |

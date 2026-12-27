# 从一次编辑到一段声音

第一次改工作站，可以从 [main.js](../src/main.js) 里的 `api` 读起。它把界面、工程历史和播放控制连接起来。要在 Node.js 里单独运行编曲逻辑，从 [core.js](../src/core.js) 进入。这个[公共接口](core.md)只依赖同步的 JavaScript 模块，导入时无需 DOM 或音频设备。

```mermaid
flowchart TD
    U["网格与编辑器"] -->|api.edit| H["History 工程快照"]
    H --> S["本地草稿与 JSON"]
    H --> E["eventsForStep 逐步事件"]
    E --> M["MIDI 编码"]
    E --> T["实时调度"]
    E --> R["离线渲染"]
    T --> A["共用合成与混音逻辑"]
    R --> A
    A -->|实时| P["扬声器"]
    A -->|离线| W["WAV 与分轨 ZIP"]
```

## 1. 工程编辑

在 [grid.js](../src/grid.js) 里跟踪一次 `drawCell` 调用。界面读取 `api.project`，通过 `api.edit(fn, group)` 同步修改草稿。[History](../src/history.js) 用 [validateProject](../src/model.js) 校验结果，冻结新快照并复用未变的分支。一次拖动共用一个 `Symbol()`，所以拖过八格也能一次撤销。

有实际变更时，`changed()` 通知播放引擎、刷新界面，并在编辑停下 360 毫秒后交给 [Library](../src/storage.js) 保存草稿。当前选区、播放位置和弹窗属于界面状态。切换选区只需 `api.select`，无需写入工程。

## 2. 音频事件

[Transport](../src/transport.js) 按音频时钟提前调度，等声音接近输出时再调用 `onStep` 更新播放光标。遇到节奏偏差，先查 [events.js](../src/events.js) 的 `stepTime` 和 `eventsForStep`。前者确定含摇摆的步起点，后者展开概率与连击，返回相对起点的秒数偏移。

调试重复片段时要区分两个编号。编曲 `A → B → A` 的第三小节是 `patternIndex = 0`、`barIndex = 2`。概率判定使用实际小节编号，循环回到 A 时继续计数。拿同一工程和同一小节比较实时播放、WAV 与 MIDI，才能复现同一组触发事件。

## 3. 导出

[导出面板](../src/export-ui.js) 收集选项并负责下载。可以根据需要保留的信息找到对应实现。

| 产物 | 处理路径 |
| --- | --- |
| WAV、分轨 ZIP | [render.js](../src/render.js) 先固定工程快照并检查资源上限，再用 `OfflineAudioContext` 运行与实时播放相同的[合成器](../src/synth.js)和[混音器](../src/mix.js)。[stems.js](../src/stems.js) 逐轨调用同一渲染器，补齐长度后打包。 |
| MIDI | [midi.js](../src/midi.js) 把事件转换成带时间信息的音符，音色和效果留在工作站。 |
| JSON、分享播放器 | JSON 保存完整的[工程数据](format.md)。[share.js](../src/share.js) 将校验并转义后的工程和播放范围填入预先构建的播放器模板。 |

## 4. 离线打包

`npm run build` 运行 [build.mjs](../scripts/build.mjs)。它先用 [player.mjs](../scripts/player.mjs) 生成独立播放器，再将播放器作为 `__PF_PLAYER__` 注入工作站脚本。构建器按文件名合并 `src/` 顶层 CSS，把脚本、字体、许可声明和脚本的内容安全策略摘要写入 [HTML 模板](../src/index.html)，生成 `dist/Pulseforge.html`。

[开发服务器](../scripts/dev.mjs) 每次刷新都调用同一个 `bundle()`。改动应落在源文件里，直接改生成文件中的脚本会使摘要失效。

## 试着为当前轨道添加起音倒排按钮

1. 参照 `main.js` 的 `rotate`，给网格工具栏添加带可访问名称的按钮。点击时先切到单段模式，固定当前片段和轨道，再提交一次编辑。

   ```js
   function reverseLane(api) {
     api.setMode('pattern');
     const { patternIndex, track } = api;
     api.edit(draft => {
       draft.patterns[patternIndex].lanes[track].reverse();
     });
   }
   ```

2. 这个操作只移动起音所在的格子，保留每个音符的时值、力度和连击。编曲中所有引用该片段的小节都会同步变化，现有播放和导出路径会直接读取结果。
3. 用首步有音、末步为空的轨道验证首尾互换，其他轨道保持原样，一次撤销即可恢复。再检查空轨道不会新增撤销记录。按[贡献指南](../CONTRIBUTING.md)运行 `npm run check`，打开离线成品确认键盘操作和 JSON 往返。

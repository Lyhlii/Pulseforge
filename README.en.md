# Pulseforge

[简体中文](README.md) · English

Pulseforge is an eight-track groovebox that runs offline in a single HTML file. Draw a beat, play a bass line or paste a score as text. Share a stereo mix, individual tracks or an interactive album that listeners can remix in their browser. Web Audio synthesizes every sound on the device.

**[Which part is missing? Try three rounds](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/challenge?src=github&lang=en)** · Listen to the same phrase twice. Did the drums, bass, chords or lead disappear? Then [make and share your own mix](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github&lang=en#player).

[Open the studio](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Pulseforge) · [Play Night Radio](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Night-Radio) · [Download releases](https://github.com/Lyhlii/Pulseforge/releases)

**Already have recordings?** Use [Pulseforge Session](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/Session) to turn up to ten MP3 or WAV tracks, or up to eight synchronized stems for a single song, into an offline HTML player. Audio is processed on your device. The exported file contains the original recordings, including muted stems and embedded metadata. Only include audio you can share. See the [source and limits](session/README.md) in Chinese.

Try dropping the drums in [Tidal Letter](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github&lang=en). Both music tools are free and open source. For custom page design and launch assistance, see [service pricing](https://pulseforge-sessions.robust-cove-1169.chatgpt.site/?src=github&lang=en#pricing).

![Pulseforge studio showing the eight-track sequencer, instrument controls and song arrangement](docs/studio.png)

## Open the studio

**Offline source ZIP** — Extract the archive and open `dist/Pulseforge.html` in a modern browser with Web Audio. The file includes the instruments, presets, fonts and icons.

**Git checkout** — Use Node.js 22 or newer and run these commands from the repository root. Open the resulting `dist/Pulseforge.html` file.

```sh
npm ci
npm run build
```

## Make a loop

The interface and detailed guides are in Simplified Chinese. **Neon Drift** opens on first launch. Press **Space** to play or pause and **1–8** to switch between patterns A–H. Each pattern is one bar of 4/4 with 16 steps.

1. **Write a beat.** Select A and press **T** for **乐谱** ([text score](docs/score.md)). Replace the text with the four lines below and click **试听** (Preview). Each dot is a rest. Listen for the quick double hit marked `x*2`. Click **应用到 A** (Apply to A) to replace all eight tracks of pattern A. Omitted tracks will be cleared.

   ```text
   kick  X... x... X... x...
   snare .... X... .... X...
   hat   ..x. ..x. ..x. . x x*2 .
   bass  C2:3 . . . | . . G2 . | Ab2:3 . . . | . . Bb2 .
   ```

2. **Change the groove.** Click cells to toggle hits or drag to draw and erase. Right-click a hi-hat hit and set **连击** (Repeats) to three. Try **生成** ([Generate](docs/generation.md)) to rewrite selected tracks in one of six seeded styles.
3. **Play a lead.** Press **P** for **演奏** ([performance keyboard](docs/performance.md)). Select **主音** (Lead), try **Z X C V**, then click **录制** (Record). Notes snap to the current sixteenth. Click **结束录制** to finish the take.
4. **Arrange up to 64 bars.** Use **编辑编曲** (Edit arrangement) to order patterns. Switch to **编曲** (Song) for playback. Click the waveform for [live visuals, PNG covers and WebM recording](docs/stage.md) in supported browsers.

**External keyboard** — In the performance panel, click **连接 MIDI** and grant [Web MIDI access](docs/midi-input.md). Channel 10 plays the drums. Other channels play the selected melodic track with the incoming velocity.

**Computer keyboard** — On the main grid, use **A S D F G H J K** to play the tracks and **R** to toggle recording.

For a guided project, follow the [five-minute tutorial](docs/quickstart.md) or save your draft and import [Night Train](examples/night-train.json) via **工程库 → 导入文件** (Library → Import). Choose **编曲** to hear all eight bars in 20 seconds. [Tidal Letter](examples/tidal-letter.json) is a longer example at 128 BPM.

You can also open **入门练习** (Guided practice) from the header, the mobile footer or the **?** menu. Rebuild Night Train one part at a time, compare your take with the example, then use **带入工作台** to transfer the exercise to the studio in one undoable edit.

## Collaborate

Choose **工程库 → 对比合并** (Library → Compare and merge). Select another project, click **选鼓组** to take its drum patterns, and press **试听**. Switch between **原稿** (original) and **合并后** (preview) while playing. Click any cell to include or exclude the changes to one track in one pattern. Use **应用合并** to apply the entire selection as a single edit.

To compare an external JSON or MIDI file, choose it in the import tab first and open the comparison while the preview is visible. The [revision CLI](docs/revisions.md) also supports three-way merges from a shared base. Conflicting edits produce a report and leave the projects untouched.

## Save and share

Drafts live in browser storage. Choose **导出** (Export) → **JSON** before moving the HTML file, clearing site data or changing devices.

| Format | What you get |
| --- | --- |
| JSON | All eight patterns, the arrangement, instrument settings and mix. See the [format guide](docs/format.md) and [v1 schema](docs/pulseforge-v1.schema.json). |
| WAV | A stereo 16-bit mix, cut to the bar or extended to include effect tails. |
| ZIP | Aligned [WAV stems](docs/stems.md), a manifest and the complete project. |
| MIDI | A Type 1 performance for another sequencer. Sound design and effects stay in the JSON project. |
| HTML | A standalone looping player. **It embeds the entire editable project**, even when playback covers one pattern. |

[MIDI file import](docs/midi.md) works without device permission. It fits the first 64 bars to the grid and can retain up to eight distinct patterns.

## Build an interactive album

After `npm ci`, package the two example projects and eight built-in songs as **夜航电台** (Night Radio).

```sh
node scripts/album.mjs --title 夜航电台 examples/tidal-letter.json examples/night-train.json --presets -o Night-Radio.html
```

Send just `Night-Radio.html`. Listeners can switch songs, mute tracks and download each original JSON project. To make [your own album](docs/album.md), replace the example paths with your files in playback order, omit `--presets` and choose a new output name.

## Script a session

The [CLI](docs/cli.md) runs directly from source with Node.js 22+. These commands create a four-bar breakbeat, inspect the first pattern and export the song as MIDI.

```sh
node scripts/pulseforge.mjs generate --style breaks --seed 41 --bpm 138 --chain ABCD -o idea.json
node scripts/pulseforge.mjs inspect idea.json --pattern A
node scripts/pulseforge.mjs to-midi idea.json -o idea.mid
```

For [headless WAV and stem rendering](docs/bounce.md), install the development dependencies and browser described below, then run `node scripts/bounce.mjs idea.json --tail -o idea.wav`.

## Compose with JavaScript

The [core API](docs/core.md) is a dependency-free ES module with [TypeScript declarations](src/core.d.ts). This example keeps the kick pattern, generates the four melodic tracks and exports four bars of MIDI. Save it as `beat.mjs` in the repository root and run `node beat.mjs`.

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

## Develop

After `npm ci`, run `npm run dev` and open `http://127.0.0.1:4173/`. Refresh to rebuild. Start in [main.js](src/main.js) for the UI or [core.js](src/core.js) for the music API. Playback, WAV and MIDI share [event timing](src/events.js), so swing, repeats and probability resolve consistently. The [synthesizer and mixer](docs/synthesis.md) serve both live playback and offline rendering.

Run `npm test` for logic and CLI tests. Run `npm run check` to include browser tests. On Linux and macOS, install Chromium first with `npx playwright install chromium`. Windows uses installed Chrome by default. Set `PF_BROWSER=chromium` to use Playwright’s Chromium there.

Run `npm run release` to package the studio, Night Radio, a source ZIP and `SHA256SUMS.txt` under `release/`. See the [contributing guide](CONTRIBUTING.md) and [security policy](SECURITY.md).

## License

[MIT](LICENSE). The built HTML includes [third-party license notices](THIRD_PARTY.md).

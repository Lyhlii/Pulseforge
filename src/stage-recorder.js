// Feed an extra output of the master analyser directly into MediaRecorder.
// No input devices or screen capture permissions are involved.
const MAX_SECONDS = 120;
const MAX_BYTES = 80 * 1024 * 1024;
const CODECS = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];

export function artFile(title, scene, extension) {
  const clean = title.replace(/[\\/:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '_');
  return clean + '-' + scene + '.' + extension;
}

function clock(seconds) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

function recordingFormat() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context?.prototype.createMediaStreamDestination || !HTMLCanvasElement.prototype.captureStream ||
      !window.MediaRecorder?.isTypeSupported) return null;
  return CODECS.find(mimeType => MediaRecorder.isTypeSupported(mimeType));
}

export function mountRecorder(root, api, draw) {
  const button = root.querySelector('.pf-stage-record');
  const status = root.querySelector('.pf-stage-status');
  const timer = root.querySelector('.pf-stage-timer');
  const format = recordingFormat();
  if (!format) {
    button.hidden = true;
    return { sync() {}, destroy() {} };
  }

  let closed = false, active = null, downloadUrl = null;
  function label(text, busy = false) {
    button.querySelector('span').textContent = text;
    button.setAttribute('aria-label', text);
    button.disabled = busy;
    button.title = active ? '结束并保存视频' : '录制现场画面和工程音频，最长 2 分钟';
    button.setAttribute('aria-pressed', String(Boolean(active)));
  }

  function message(text, link) {
    if (closed) return;
    status.replaceChildren(document.createTextNode(text));
    if (link) status.append(link);
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭录制提示');
    close.textContent = '×';
    close.addEventListener('click', () => { status.hidden = true; });
    status.append(close);
    status.hidden = false;
  }

  function releaseDownload() {
    // Leave enough time for a pending download to resolve on dialog close.
    const url = downloadUrl;
    downloadUrl = null;
    if (url) setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function begin() {
    label('准备中', true);
    status.hidden = true;
    let stream, output, analyser, timerId;
    function cleanup() {
      clearInterval(timerId);
      // Disconnect this tap only. Playback must survive stopping the video.
      if (output) {
        try { analyser.disconnect(output); } catch { /* mix already disposed */ }
        for (const track of output.stream.getTracks()) track.stop();
      }
      for (const track of stream?.getTracks() ?? []) track.stop();
      timer.hidden = true;
    }
    try {
      if (!api.playing) await api.play();
      if (closed) return;
      analyser = api.analyser;
      if (!api.playing || !analyser) throw new Error('Audio unavailable');

      // Keep video dimensions stable while the user resizes or enters fullscreen.
      const surface = document.createElement('canvas');
      surface.width = 1280;
      surface.height = 720;
      stream = surface.captureStream(30);
      output = analyser.context.createMediaStreamDestination();
      analyser.connect(output);
      stream.addTrack(output.stream.getAudioTracks()[0]);
      const recorder = new MediaRecorder(stream, {
        mimeType: format, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 160_000,
      });
      const chunks = [];
      const file = artFile(api.project.title, '现场', 'webm');
      let size = 0, stopping = false, failed = false, reason = '';
      function stop(why = '') {
        if (stopping) return;
        stopping = true;
        reason = why;
        label('保存中', true);
        if (recorder.state !== 'inactive') recorder.stop();
        cleanup();
      }
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        size += data.size;
        if (size <= MAX_BYTES) chunks.push(data);
        if (size >= MAX_BYTES - 1024 * 1024) stop('接近大小上限');
      };
      recorder.onerror = () => {
        failed = true;
        stop();
      };
      recorder.onstop = () => {
        cleanup();
        active = null;
        label('录制 WebM');
        if (failed || size > MAX_BYTES || size < 1024) {
          const error = !failed && size < 1024 ? '录制过短，请等画面播放几秒后再结束。' : '录制未完成，请缩短录制时间后重试。';
          if (closed) api.toast?.(error);
          else message(error);
          return;
        }
        releaseDownload();
        const link = document.createElement('a');
        downloadUrl = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
        link.href = downloadUrl;
        link.download = file;
        link.textContent = '重新下载';
        link.click();
        if (closed) releaseDownload();
        else message((reason ? reason + ' · ' : '') + '录制完成', link);
      };

      recorder.start(500);
      active = { analyser, surface, stop };
      label('结束录制');
      const started = performance.now();
      let previous = -1;
      function updateTimer() {
        const seconds = Math.floor((performance.now() - started) / 1000);
        if (seconds >= MAX_SECONDS) return stop('已录满 2 分钟');
        if (seconds === previous) return;
        previous = seconds;
        timer.textContent = 'REC  ' + clock(seconds) + ' / ' + clock(MAX_SECONDS);
        // Emit a frame even for reduced-motion users with a static cover.
        draw();
      }
      timer.hidden = false;
      timerId = setInterval(updateTimer, 250);
      updateTimer();
    } catch {
      cleanup();
      active = null;
      label('录制 WebM');
      message('无法开始录制，请检查浏览器是否支持 WebM。');
    }
  }

  label('录制 WebM');
  button.addEventListener('click', () => active ? active.stop() : begin());
  return {
    get surface() { return active?.surface; },
    sync() {
      if (active && (!api.playing || api.analyser !== active.analyser || document.hidden)) {
        active.stop(document.hidden ? '已切至后台' : '播放已暂停');
      }
    },
    destroy() {
      closed = true;
      active?.stop();
      releaseDownload();
    },
  };
}

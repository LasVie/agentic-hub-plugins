// Only captures the Studio's own canvas. It never requests screen or microphone access.
const MAX_WIDTH = 1440;
const MAX_HEIGHT = 1000;
const FRAMES_PER_SECOND = 24;
const MAX_CLIP_MS = 30_000;

function download(blob, suffix) {
  const address = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = address;
  link.download = `gaussian-studio-${new Date().toISOString().replace(/[:.]/g, '-')}${suffix}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 30_000);
}

function outputCanvas(source) {
  if (!source?.width || !source.height) return null;
  const scale = Math.min(1, MAX_WIDTH / source.width, MAX_HEIGHT / source.height);
  const output = document.createElement('canvas');
  output.width = Math.max(2, Math.round(source.width * scale / 2) * 2);
  output.height = Math.max(2, Math.round(source.height * scale / 2) * 2);
  return output;
}

function videoFormat() {
  for (const type of ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

export function mountCapture({
  pictureButton, clipButton, getCanvas, getOverlay = () => null,
  captureFrame, getCaption = () => '', onClip = () => {}, toast,
}) {
  let active = null;

  function composite(output) {
    const source = getCanvas();
    if (!source?.width || !source.height) return false;
    const context = output.getContext('2d', {alpha: false});
    if (!context) return false;
    const {width, height} = output;
    const scale = Math.min(width / source.width, height / source.height);
    const area = [(width - source.width * scale) / 2, (height - source.height * scale) / 2,
      source.width * scale, source.height * scale];
    context.fillStyle = '#10111a';
    context.fillRect(0, 0, width, height);
    const painted = captureFrame?.(frame => context.drawImage(frame, ...area));
    if (!painted) context.drawImage(source, ...area);
    const overlay = getOverlay();
    if (overlay && overlay !== source && overlay.width && overlay.height) {
      context.drawImage(overlay, ...area);
    }
    const text = getCaption();
    if (text) {
      const size = Math.max(12, Math.round(width / 84));
      context.font = `600 ${size}px system-ui, sans-serif`;
      const margin = Math.round(size * 0.85);
      const labelWidth = Math.min(width - 2 * margin, context.measureText(text).width + 2 * margin);
      context.fillStyle = 'rgba(12, 13, 24, .89)';
      context.fillRect(margin, height - 3 * size, labelWidth, 2 * size);
      context.fillStyle = '#f0eefb';
      context.fillText(text, 2 * margin, height - 1.58 * size, labelWidth - margin);
    }
    return true;
  }

  function picture() {
    try {
      const output = outputCanvas(getCanvas());
      if (!output || !composite(output)) throw new Error('no-view');
      output.toBlob(blob => {
        if (blob) {
          download(blob, '.png');
          toast('已导出当前视口画面。');
        } else {
          toast('当前视口无法生成图片。');
        }
      }, 'image/png');
    } catch {
      toast('请打开可见的三维视口或开场动画后再截图。');
    }
  }

  function setRecording(recording) {
    clipButton?.setAttribute('aria-pressed', String(recording));
    clipButton?.classList.toggle('recording', recording);
    clipButton?.setAttribute('aria-label', recording ? '停止录制视口' : '录制视口片段');
    if (clipButton) clipButton.title = recording ? '停止录制并保存' : '录制视口片段';
    onClip(recording);
  }

  function stop() {
    if (!active || active.recorder.state !== 'recording') return;
    clearInterval(active.interval);
    clearTimeout(active.timeout);
    active.recorder.stop();
  }

  function record(duration = MAX_CLIP_MS) {
    if (active) return false;
    if (typeof MediaRecorder !== 'function') {
      toast('当前环境无法录制视口视频。');
      return false;
    }
    let stream;
    try {
      const output = outputCanvas(getCanvas());
      if (!output?.captureStream || !composite(output)) throw new Error('no-view');
      const mimeType = videoFormat();
      if (!mimeType) throw new Error('no-format');
      stream = output.captureStream(FRAMES_PER_SECOND);
      const recorder = new MediaRecorder(stream, {mimeType, videoBitsPerSecond: 3_200_000});
      const chunks = [];
      const finish = () => {
        if (active?.recorder !== recorder) return;
        clearInterval(active.interval);
        clearTimeout(active.timeout);
        stream.getTracks().forEach(track => track.stop());
        active = null;
        setRecording(false);
      };
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        finish();
        if (chunks.length) {
          const suffix = mimeType.startsWith('video/mp4') ? '.mp4' : '.webm';
          download(new Blob(chunks, {type: mimeType}), suffix);
          toast('已导出本机视口录像。');
        }
      }, {once: true});
      recorder.addEventListener('error', () => {
        finish();
        toast('浏览器未能完成本机视口录像。');
      }, {once: true});
      recorder.start(500);
      active = {recorder, interval: setInterval(() => {
        try { composite(output); } catch { stop(); }
      }, 1000 / FRAMES_PER_SECOND),
      timeout: setTimeout(stop, Math.max(1000, Math.min(MAX_CLIP_MS, duration)))};
      setRecording(true);
      toast('正在录制视口。再次点击可提前停止并保存。');
      return true;
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      toast('请先打开有效视口。本机视频录制也需要支持 MediaRecorder。');
      return false;
    }
  }

  pictureButton?.addEventListener('click', picture);
  clipButton?.addEventListener('click', () => { if (active) stop(); else record(); });
  return {picture, record, stop, isRecording: () => Boolean(active)};
}

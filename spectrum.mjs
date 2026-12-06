// Analyse an independent capture of same-origin audio. Remote streams keep their
// direct media path, so missing CORS headers cannot silence playback.
function discardCapturedTrack({ track }) {
  track.stop();
}

export function createSpectrum(audio, canvas, motion) {
  const drawing = canvas.getContext("2d");
  let context;
  let stream;
  let frame;
  let activeSource;

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = undefined;
    activeSource = undefined;
    if (stream) {
      // Chromium can add a replacement track to a discarded capture on a
      // later source change. Stop those tracks without retaining the analyser.
      stream.onaddtrack = discardCapturedTrack;
      stream.getTracks().forEach((track) => track.stop());
      stream = undefined;
    }
    if (context && context.state !== "closed") void context.close().catch(() => {});
    context = undefined;
    canvas.hidden = true;
    drawing?.clearRect(0, 0, canvas.width, canvas.height);
  }

  function startAnalysis() {
    if (context || !stream?.getAudioTracks().length) return;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = .78;
      context.createMediaStreamSource(stream).connect(analyser);
      const runningContext = context;
      const bins = new Uint8Array(analyser.frequencyBinCount);
      const { width, height } = canvas;
      const count = 44;
      const step = width / count;
      const gradient = drawing.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, "#ffab8f");
      gradient.addColorStop(1, "#8c4551");
      let last = 0;
      function draw(now) {
        if (now - last >= 30) {
          last = now;
          analyser.getByteFrequencyData(bins);
          drawing.clearRect(0, 0, width, height);
          drawing.fillStyle = gradient;
          for (let index = 0; index < count; index++) {
            const bin = Math.floor(2 * (140 ** (index / (count - 1))));
            const size = bins[bin] / 255 * height;
            if (size > 0) drawing.fillRect(index * step, height - size, step - 3, size);
          }
        }
        frame = requestAnimationFrame(draw);
      }

      void context.resume().then(() => {
        if (context !== runningContext) return;
        canvas.hidden = false;
        frame = requestAnimationFrame(draw);
      }).catch(() => {
        if (context === runningContext) stop();
      });
    } catch {
      stop();
    }
  }

  function sync(visible) {
    const src = audio.currentSrc;
    if (!visible || document.hidden || motion.matches || audio.paused || audio.ended ||
      audio.readyState < 2 || !src || new URL(src).origin !== location.origin ||
      !audio.captureStream || !window.AudioContext || !drawing) {
      stop();
      return;
    }
    if (stream && activeSource === src) return;
    stop();
    try {
      stream = audio.captureStream();
      activeSource = src;
      stream.onaddtrack = startAnalysis;
      startAnalysis();
    } catch {
      stop();
    }
  }

  return { sync, stop };
}

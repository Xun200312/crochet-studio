/**
 * 療癒系 Web Audio 合成音效引擎（零外部音檔）
 */
(function (global) {
  let ctx = null;
  let enabled = true;

  function ensureCtx() {
    if (!enabled) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) ctx = new AudioCtx();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, duration = 0.08, type = 'sine', gainVal = 0.08, delay = 0) {
    const audio = ensureCtx();
    if (!audio) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 1.15), now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  const SoundFX = {
    setEnabled(val) {
      enabled = !!val;
    },
    isEnabled() {
      return enabled;
    },
    stitch(height = 1) {
      // 依針法高度給柔和不同的木質/毛線音高
      const base = 360 + Math.min(260, height * 90);
      playTone(base, 0.075, 'triangle', 0.07);
    },
    turn() {
      playTone(523.25, 0.09, 'sine', 0.07, 0);
      playTone(659.25, 0.12, 'sine', 0.07, 0.06);
    },
    undo() {
      playTone(340, 0.07, 'sine', 0.05, 0);
      playTone(260, 0.08, 'sine', 0.04, 0.04);
    },
    celebrate() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        playTone(f, 0.22, 'triangle', 0.08, i * 0.08);
      });
    },
  };

  global.CrochetStudio = global.CrochetStudio || {};
  global.CrochetStudio.SoundFX = SoundFX;
})(window);

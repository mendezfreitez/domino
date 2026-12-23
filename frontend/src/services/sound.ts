let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) audioCtx = new AudioCtx();
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/** Sonido breve de ficha de dominó al caer sobre una mesa de madera. */
export function playDominoPlaceSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const t = ctx.currentTime;

  // Golpe seco: ruido filtrado (el "clack" de la ficha).
  const duration = 0.09;
  const bufferSize = Math.floor(ctx.sampleRate * duration);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = "bandpass";
  bandpass.frequency.setValueAtTime(2200, t);
  bandpass.Q.value = 0.8;

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.0001, t);
  noiseGain.gain.exponentialRampToValueAtTime(0.55, t + 0.004);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

  noise.connect(bandpass).connect(noiseGain).connect(ctx.destination);
  noise.start(t);
  noise.stop(t + duration);

  // Golpe grave: el cuerpo de madera.
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(170, t);
  osc.frequency.exponentialRampToValueAtTime(75, t + 0.06);

  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(0.0001, t);
  oscGain.gain.exponentialRampToValueAtTime(0.35, t + 0.004);
  oscGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);

  osc.connect(oscGain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.09);
}

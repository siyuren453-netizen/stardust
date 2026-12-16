let sharedAudioCtx: AudioContext | null = null;

export function playPrismChime(ratio: number, up: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtor();
    if (sharedAudioCtx.state === "suspended") void sharedAudioCtx.resume();
    const now = sharedAudioCtx.currentTime;
    const base = 420 + Math.min(1, Math.max(0, ratio)) * 560;
    const o1 = sharedAudioCtx.createOscillator();
    const o2 = sharedAudioCtx.createOscillator();
    const g = sharedAudioCtx.createGain();
    o1.type = "sine";
    o2.type = "triangle";
    o1.frequency.setValueAtTime(base, now);
    o1.frequency.exponentialRampToValueAtTime(base * (up ? 1.25 : 0.9), now + 0.06);
    o2.frequency.setValueAtTime(base * 2, now);
    g.gain.setValueAtTime(0.032, now);
    g.gain.exponentialRampToValueAtTime(0.0006, now + 0.095);
    o1.connect(g);
    o2.connect(g);
    g.connect(sharedAudioCtx.destination);
    o1.start(now);
    o2.start(now);
    o1.stop(now + 0.1);
    o2.stop(now + 0.1);
  } catch {
    // Headless or policy-restricted audio contexts can ignore sound playback.
  }
}

import { observeResize } from "~/lib/observeResize";

type Rgb = readonly [number, number, number];

const PRISM_PALETTE: ReadonlyArray<Rgb> = [
  [88, 175, 255],
  [62, 138, 255],
  [135, 108, 255],
  [238, 92, 198],
  [255, 206, 112],
];

const RAY_COLORS: ReadonlyArray<Rgb> = [
  [78, 226, 255],
  [152, 112, 255],
  [255, 110, 196],
  [255, 212, 120],
];

const IDLE_SLEEP_MS = 2200;
export const PRISM_THUMB_PAD = 24;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function sampleRgb(stops: ReadonlyArray<Rgb>, ratio: number): Rgb {
  const x = clamp(ratio, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const t = x - i;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

function rgbCss(c: Rgb, alpha = 1): string {
  return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
}

export function prismColorAtRatio(ratio: number): string {
  return rgbCss(sampleRgb(PRISM_PALETTE, ratio), 1);
}

export function prismGlowAtRatio(ratio: number, alpha = 0.72): string {
  return rgbCss(sampleRgb(PRISM_PALETTE, ratio), alpha);
}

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
    const base = 420 + clamp(ratio, 0, 1) * 560;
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

interface DustParticle {
  x: number;
  y: number;
  r: number;
  phase: number;
}

function createDustPool(count: number): DustParticle[] {
  return Array.from({ length: count }, (_, i) => {
    const s1 = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    const s2 = Math.sin(i * 269.5 + 183.3) * 43758.5453;
    const s3 = Math.sin(i * 419.2 + 73.1) * 43758.5453;
    return {
      x: s1 - Math.floor(s1),
      y: 0.08 + (s2 - Math.floor(s2)) * 0.84,
      r: 0.65 + (s3 - Math.floor(s3)) * 1.35,
      phase: (i * 1.37) % (Math.PI * 2),
    };
  });
}

export interface PrismMotionController {
  wake: () => void;
  move: (ratio: number, held: boolean, activeIndex: number, count: number) => void;
  triggerShift: (up: boolean) => void;
  dispose: () => void;
}

export function mountPrismEffortMotion(
  host: HTMLElement,
  initialRatio: number,
  initialIndex: number,
  initialCount: number,
): PrismMotionController {
  const stage = host.querySelector<HTMLElement>('[data-pe="stage"]')!;
  const canvas = host.querySelector<HTMLCanvasElement>('[data-pe="canvas"]')!;
  const ctx = canvas.getContext("2d");
  const off = document.createElement("canvas");
  const octx = off.getContext("2d");
  const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
  const particles = createDustPool(40);

  let width = 0;
  let height = 0;
  let dpr = 1;
  let visible = true;
  let dragging = false;
  let raf = 0;
  let lastTs = performance.now();
  let lastAct = performance.now();

  let val = initialRatio;
  let target = initialRatio;
  let vel = 0;
  let time = 2.4;
  let pulse = 0;
  let flash = 0;
  let activeIndex = initialIndex;
  let count = initialCount;

  function syncVars() {
    stage.style.setProperty("--pe-pos", String(val));
  }

  function stop() {
    if (raf) {
      window.cancelAnimationFrame(raf);
      raf = 0;
    }
    canvas.dataset.renderState = "sleeping";
  }

  function drawScene(dt: number, reduced: boolean) {
    if (!ctx || !octx || width < 10 || height < 10) return;

    const w = width;
    const h = height;
    const pad = Math.min(PRISM_THUMB_PAD, Math.max(14, w * 0.14));
    const kx = pad + val * Math.max(1, w - pad * 2);
    const ky = h / 2;
    const ac = sampleRgb(PRISM_PALETTE, val);

    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, w, h);

    const bg = octx.createLinearGradient(0, 0, w, 0);
    bg.addColorStop(0, "#080b14");
    bg.addColorStop(0.5, "#0d1122");
    bg.addColorStop(1, "#090b12");
    octx.fillStyle = bg;
    octx.fillRect(0, 0, w, h);

    octx.strokeStyle = "rgba(180,205,255,0.05)";
    octx.lineWidth = 1;
    for (let x = 16; x < w; x += 20) {
      octx.beginPath();
      octx.moveTo(x, 5);
      octx.lineTo(x, h - 5);
      octx.stroke();
    }

    const beamH = 14 + val * 14;
    const spec = octx.createLinearGradient(0, 0, Math.max(36, kx + 16), 0);
    spec.addColorStop(0, "rgba(38, 118, 255, 0.82)");
    if (val > 0.2) spec.addColorStop(0.32, "rgba(56, 206, 255, 0.88)");
    if (val > 0.45) spec.addColorStop(0.58, "rgba(138, 102, 255, 0.92)");
    if (val > 0.68) spec.addColorStop(0.82, "rgba(246, 92, 198, 0.94)");
    spec.addColorStop(1, val > 0.85 ? "rgba(255, 224, 148, 0.98)" : rgbCss(ac, 0.96));

    octx.save();
    octx.filter = "blur(8px)";
    octx.fillStyle = spec;
    octx.globalAlpha = 0.55 + val * 0.35;
    octx.beginPath();
    octx.roundRect(4, ky - beamH / 2, Math.max(20, kx + 6), beamH, beamH / 2);
    octx.fill();
    octx.restore();

    octx.save();
    octx.globalCompositeOperation = "screen";
    for (let idx = 0; idx < RAY_COLORS.length; idx++) {
      const rc = RAY_COLORS[idx]!;
      const strength = clamp((val * 4 - idx * 0.65) / 1.4 + 0.35, 0, 1);
      if (strength <= 0.05) continue;
      const spread = (idx - 1.5) * (3.6 + val * 5.2);
      const wave = reduced ? 0 : Math.sin(time * (1.8 + idx * 0.4) + idx) * 1.8;
      const g = octx.createLinearGradient(0, ky, kx, ky);
      g.addColorStop(0, rgbCss(rc, 0.04));
      g.addColorStop(0.65, rgbCss(rc, 0.32 * strength));
      g.addColorStop(1, rgbCss(rc, 0.82 * strength));
      octx.strokeStyle = g;
      octx.lineWidth = 2.2 + strength * 1.9;
      octx.beginPath();
      octx.moveTo(6, ky + spread * 0.55 + wave);
      octx.quadraticCurveTo(kx * 0.55, ky + spread + wave * 1.35, kx, ky);
      octx.stroke();
    }

    const coreG = octx.createLinearGradient(8, ky, kx, ky);
    coreG.addColorStop(0, "rgba(255,255,255,0.12)");
    coreG.addColorStop(0.75, "rgba(255,255,255,0.72)");
    coreG.addColorStop(1, "rgba(255,255,255,0.98)");
    octx.strokeStyle = coreG;
    octx.lineWidth = 1.4 + val * 1.5;
    octx.beginPath();
    octx.moveTo(8, ky);
    octx.lineTo(kx, ky);
    octx.stroke();
    octx.restore();

    octx.save();
    octx.globalCompositeOperation = "screen";
    for (const p of particles) {
      if (!reduced) {
        p.x += (0.04 + val * 0.13) * dt;
        if (p.x > 1.02) p.x -= 1.04;
      }
      const px = p.x * w;
      const py = p.y * h + (reduced ? 0 : Math.sin(time * 2 + p.phase) * 1.6);
      const lit = px <= kx + 8;
      const twinkle = reduced ? 0.85 : 0.5 + 0.5 * Math.sin(time * 3 + p.phase);
      octx.fillStyle = lit ? "rgba(255,255,255,0.95)" : "rgba(170,196,255,0.58)";
      octx.globalAlpha = lit ? 0.32 + 0.54 * twinkle : 0.12;
      octx.beginPath();
      octx.arc(px, py, p.r * (lit ? 0.88 : 0.52), 0, Math.PI * 2);
      octx.fill();
    }
    octx.restore();

    if (!reduced && pulse > 0.01) {
      const rr = (1 - pulse) * 36 + 8;
      octx.save();
      octx.strokeStyle = rgbCss(ac, pulse * 0.82);
      octx.lineWidth = 1.6;
      octx.beginPath();
      octx.arc(kx, ky, rr, 0, Math.PI * 2);
      octx.stroke();
      octx.restore();
    }

    for (let i = 0; i < count; i++) {
      const dx = count <= 1 ? w / 2 : pad + (i / (count - 1)) * (w - pad * 2);
      const passed = i <= activeIndex;
      octx.fillStyle = passed ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.22)";
      octx.beginPath();
      octx.arc(dx, h - 5, i === activeIndex ? 1.9 : 1.1, 0, Math.PI * 2);
      octx.fill();
    }

    if (!reduced && flash > 0.01) {
      octx.fillStyle = rgbCss(ac, flash * 0.28);
      octx.fillRect(0, 0, w, h);
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0);

    // Liquid-glass refracting prism lens with subtle RGB chromatic dispersion.
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const stretch = reduced ? 0 : Math.min(4.2, Math.abs(vel) * 1.2);
    const lw = 34 + pulse * 3.5 + stretch;
    const lh = 28 - stretch * 0.2;
    const lr = 9.5;

    ctx.save();
    ctx.shadowColor = rgbCss(ac, 0.55);
    ctx.shadowBlur = 12 + val * 8;
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath();
    ctx.roundRect(kx - lw / 2, ky - lh / 2, lw, lh, lr);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(kx - lw / 2, ky - lh / 2, lw, lh, lr);
    ctx.clip();

    const mag = 1.3;
    const sw = Math.min(off.width, (lw / mag) * dpr);
    const sh = Math.min(off.height, (lh / mag) * dpr);
    const sx = clamp(kx * dpr - sw / 2, 0, Math.max(0, off.width - sw));
    const sy = clamp(ky * dpr - sh / 2, 0, Math.max(0, off.height - sh));
    if (sw > 0 && sh > 0) {
      ctx.drawImage(off, sx, sy, sw, sh, kx - lw / 2, ky - lh / 2, lw, lh);
      const disp = 1.4 + val * 1.5 + pulse * 2.2;
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = 0.22 + val * 0.2;
      ctx.drawImage(
        off,
        Math.max(0, sx - disp * dpr),
        sy,
        sw,
        sh,
        kx - lw / 2 - disp,
        ky - lh / 2,
        lw,
        lh,
      );
      ctx.drawImage(
        off,
        Math.min(Math.max(0, off.width - sw), sx + disp * dpr),
        sy,
        sw,
        sh,
        kx - lw / 2 + disp,
        ky - lh / 2,
        lw,
        lh,
      );
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }

    const glassG = ctx.createLinearGradient(kx - lw / 2, ky - lh / 2, kx + lw / 2, ky + lh / 2);
    glassG.addColorStop(0, "rgba(255,255,255,0.44)");
    glassG.addColorStop(0.28, "rgba(255,255,255,0.06)");
    glassG.addColorStop(0.78, "rgba(255,255,255,0.02)");
    glassG.addColorStop(1, rgbCss(ac, 0.34));
    ctx.fillStyle = glassG;
    ctx.fillRect(kx - lw / 2, ky - lh / 2, lw, lh);

    const arm = 5.2 + val * 4.6 + pulse * 2.4;
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = rgbCss(ac, 0.95);
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.moveTo(kx, ky - arm);
    ctx.quadraticCurveTo(kx + 1, ky - 1, kx + arm * 0.9, ky);
    ctx.quadraticCurveTo(kx + 1, ky + 1, kx, ky + arm);
    ctx.quadraticCurveTo(kx - 1, ky + 1, kx - arm * 0.9, ky);
    ctx.quadraticCurveTo(kx - 1, ky - 1, kx, ky - arm);
    ctx.fill();
    ctx.restore();

    const rim = ctx.createLinearGradient(kx - lw / 2, ky - lh / 2, kx + lw / 2, ky + lh / 2);
    rim.addColorStop(0, "rgba(255,255,255,0.92)");
    rim.addColorStop(0.5, "rgba(255,255,255,0.28)");
    rim.addColorStop(1, rgbCss(ac, 0.95));
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(kx - lw / 2 + 0.65, ky - lh / 2 + 0.65, lw - 1.3, lh - 1.3, lr);
    ctx.stroke();
    ctx.restore();
  }

  function resize(w: number, h: number) {
    if (w < 10 || h < 10) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = Math.round(w);
    height = Math.round(h);
    const cw = Math.round(width * dpr);
    const ch = Math.round(height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      off.width = cw;
      off.height = ch;
    }
    drawScene(0.016, preference.matches);
    wake();
  }

  function paint(now: number) {
    raf = 0;
    if (!visible || document.hidden) {
      stop();
      return;
    }
    const reduced = preference.matches;
    const dt = clamp((now - lastTs) / 1000, 0.004, 0.045);
    lastTs = now;

    if (reduced) {
      val = target;
      vel = 0;
      pulse = 0;
      flash = 0;
    } else {
      time += dt;
      const prev = val;
      val += (target - val) * (dragging ? 0.44 : 0.24);
      if (Math.abs(target - val) < 0.0005) val = target;
      vel = lerp(vel, (val - prev) / dt, 0.35);
      pulse = Math.max(0, pulse - dt * 2.6);
      flash = Math.max(0, flash - dt * 3.8);
    }

    syncVars();
    drawScene(dt, reduced);

    const activeMotion =
      dragging ||
      pulse > 0.01 ||
      flash > 0.01 ||
      Math.abs(target - val) > 0.0008 ||
      Math.abs(vel) > 0.02;

    if (reduced || (!activeMotion && now - lastAct >= IDLE_SLEEP_MS)) {
      stop();
    } else {
      canvas.dataset.renderState = "active";
      raf = window.requestAnimationFrame(paint);
    }
  }

  function wake() {
    if (!visible || document.hidden) return;
    lastAct = performance.now();
    if (preference.matches) {
      val = target;
      syncVars();
      drawScene(0.016, true);
      canvas.dataset.renderState = "sleeping";
      return;
    }
    canvas.dataset.renderState = "active";
    if (!raf) {
      lastTs = lastAct;
      raf = window.requestAnimationFrame(paint);
    }
  }

  const stopResize = observeResize(canvas, ([entry]) => {
    if (entry) resize(entry.contentRect.width, entry.contentRect.height);
  });

  function syncVisibility() {
    if (visible && !document.hidden) wake();
    else stop();
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    syncVisibility();
  });
  intersection.observe(host);
  document.addEventListener("visibilitychange", syncVisibility);
  preference.addEventListener("change", wake);

  const initialRect = canvas.getBoundingClientRect();
  if (initialRect.width >= 10 && initialRect.height >= 10) {
    resize(initialRect.width, initialRect.height);
  }
  syncVars();

  return {
    wake,
    move(ratio: number, held: boolean, nextIndex: number, nextCount: number) {
      dragging = held;
      target = clamp(ratio, 0, 1);
      activeIndex = nextIndex;
      count = nextCount;
      wake();
    },
    triggerShift(up: boolean) {
      if (preference.matches) return;
      pulse = 1;
      flash = up ? 0.45 : 0.16;
      wake();
    },
    dispose() {
      stop();
      intersection.disconnect();
      stopResize();
      document.removeEventListener("visibilitychange", syncVisibility);
      preference.removeEventListener("change", wake);
      canvas.width = 0;
      canvas.height = 0;
      off.width = 0;
      off.height = 0;
    },
  };
}

"use client";

// A total solar eclipse, drawn live on a canvas: the pearly corona (long pointed helmet streamers near the
// equator, short straight plumes at the poles), the crimson chromosphere and its prominences, the dark Moon,
// Baily's beads (sunlight slipping through lunar valleys) and the diamond ring.
//
// The corona is painted once per size into two offscreen textures; each frame only rotates and blends them,
// then draws the live parts on top. It pauses when off screen or in a hidden tab, and holds still for
// people who ask for reduced motion.

import { useEffect, useRef } from "react";

type Props = {
  /** How many Baily's beads are lit (0..maxBeads). */
  beads?: number;
  maxBeads?: number;
  /** Diamond-ring flare, 0..1 (eased toward). */
  flare?: number;
  /** Change it to make the corona flash ember red once. */
  errorKey?: number;
  /** The Moon's radius as a fraction of the canvas's shorter side. */
  moon?: number;
  /** Vertical centre, 0..1 of the height. */
  cy?: number;
  /** Overall brightness, 0..1. */
  power?: number;
  className?: string;
};

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TILT = -0.32; // the corona's equator, slightly tilted like a real photograph
const BEAD_ANGLE = -0.86; // where the beads and the diamond sit on the rim (upper right)

/** Paints one corona texture around a Moon of radius R. */
function paintCorona(R: number, seed: number, dpr: number) {
  const size = Math.ceil(R * 7.2);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const cx = size / 2;
  const rand = rng(seed);
  g.globalCompositeOperation = "lighter";

  // inner glow: hottest right at the limb, falling off fast
  const glow = g.createRadialGradient(cx, cx, R * 0.96, cx, cx, R * 3.4);
  glow.addColorStop(0, "rgba(255,246,228,0.9)");
  glow.addColorStop(0.05, "rgba(255,232,196,0.55)");
  glow.addColorStop(0.16, "rgba(255,206,140,0.2)");
  glow.addColorStop(0.42, "rgba(255,170,80,0.06)");
  glow.addColorStop(1, "rgba(255,150,60,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, size, size);

  // helmet streamers: long soft petals, mostly along the equator
  const petals = 9;
  for (let i = 0; i < petals; i++) {
    const side = i % 2 ? Math.PI : 0;
    const th = TILT + side + (rand() - 0.5) * 1.3;
    const len = R * (1.9 + rand() * 1.5);
    const half = 0.1 + rand() * 0.16;
    const bend = (rand() - 0.5) * 0.18;
    const x0 = cx + Math.cos(th - half) * R;
    const y0 = cx + Math.sin(th - half) * R;
    const x1 = cx + Math.cos(th + half) * R;
    const y1 = cx + Math.sin(th + half) * R;
    const tx = cx + Math.cos(th + bend) * len;
    const ty = cx + Math.sin(th + bend) * len;
    const mx = cx + Math.cos(th) * R * 1.45;
    const my = cx + Math.sin(th) * R * 1.45;
    const grad = g.createRadialGradient(cx, cx, R, cx, cx, len);
    grad.addColorStop(0, `rgba(255,236,206,${0.2 + rand() * 0.12})`);
    grad.addColorStop(0.35, "rgba(255,214,160,0.08)");
    grad.addColorStop(1, "rgba(255,190,120,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(mx + (x0 - x1) * 0.6, my + (y0 - y1) * 0.6, tx, ty);
    g.quadraticCurveTo(mx - (x0 - x1) * 0.6, my - (y0 - y1) * 0.6, x1, y1);
    g.closePath();
    g.fill();
  }

  // fine radial strands everywhere, longer toward the equator, short and straight at the poles
  const strands = 420;
  g.lineCap = "round";
  for (let i = 0; i < strands; i++) {
    const th = rand() * Math.PI * 2;
    const eq = Math.pow(Math.abs(Math.cos(th - TILT)), 2.4);
    const polar = 1 - eq;
    const len = R * (0.12 + Math.pow(rand(), 2.1) * (0.5 + 2.0 * eq) + polar * rand() * 0.35);
    const a = 0.035 + rand() * 0.11;
    const curve = (rand() - 0.5) * 0.22 * eq;
    const r0 = R * 0.99;
    const r1 = R + len;
    const x0 = cx + Math.cos(th) * r0;
    const y0 = cx + Math.sin(th) * r0;
    const x1 = cx + Math.cos(th + curve) * r1;
    const y1 = cx + Math.sin(th + curve) * r1;
    const grad = g.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, `rgba(255,244,224,${a})`);
    grad.addColorStop(1, "rgba(255,214,160,0)");
    g.strokeStyle = grad;
    g.lineWidth = Math.max(0.6, R * (0.004 + rand() * 0.022)) * (dpr > 1 ? 1 : 0.8);
    g.beginPath();
    g.moveTo(x0, y0);
    const cr = (r0 + r1) / 2;
    g.quadraticCurveTo(cx + Math.cos(th + curve * 0.3) * cr, cx + Math.sin(th + curve * 0.3) * cr, x1, y1);
    g.stroke();
  }
  return c;
}

type Prom = { a: number; h: number; w: number; ph: number };

export default function Corona({
  beads = 0,
  maxBeads = 12,
  flare = 0,
  errorKey = 0,
  moon = 0.17,
  cy = 0.42,
  power = 1,
  className,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = useRef({ beads, flare, power, maxBeads, moon, cy });
  const err = useRef(0);
  const firstErr = useRef(errorKey);

  useEffect(() => {
    target.current = { beads, flare, power, maxBeads, moon, cy };
  }, [beads, flare, power, maxBeads, moon, cy]);

  useEffect(() => {
    if (errorKey !== firstErr.current) err.current = 1;
  }, [errorKey]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let W = 0;
    let H = 0;
    let dpr = 1;
    let R = 0;
    let texA: HTMLCanvasElement | null = null;
    let texB: HTMLCanvasElement | null = null;
    const proms: Prom[] = [
      { a: 2.35, h: 0.07, w: 0.12, ph: 0 },
      { a: 3.6, h: 0.045, w: 0.08, ph: 1.7 },
      { a: 0.25, h: 0.055, w: 0.1, ph: 3.1 },
      { a: 4.9, h: 0.035, w: 0.06, ph: 4.4 },
    ];
    const lit = new Float32Array(32);
    let flareNow = 0;
    let powerNow = 0;
    let visible = true;
    let raf = 0;
    let last = performance.now();
    let t = Math.random() * 100;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(1, Math.round(rect.width * dpr));
      H = Math.max(1, Math.round(rect.height * dpr));
      canvas.width = W;
      canvas.height = H;
      const nextR = Math.min(W, H) * target.current.moon;
      if (!texA || Math.abs(nextR - R) > 2) {
        R = nextR;
        texA = paintCorona(R, 17, dpr);
        texB = paintCorona(R, 61, dpr);
      }
    };

    const draw = (dt: number) => {
      const T = target.current;
      const k = Math.min(1, dt * 5);
      flareNow += (T.flare - flareNow) * Math.min(1, dt * (T.flare > flareNow ? 9 : 2.5));
      powerNow += (T.power - powerNow) * Math.min(1, dt * 1.6);
      for (let i = 0; i < T.maxBeads; i++) lit[i] += ((i < T.beads ? 1 : 0) - lit[i]) * k * 1.6;
      err.current *= Math.exp(-dt * 2.4);
      const e = err.current;

      const cx = W / 2;
      const cyy = H * T.cy;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (!texA || !texB) return;

      const breathe = reduced ? 1 : 0.9 + 0.1 * Math.sin(t * 0.6);
      const p = powerNow;
      ctx.globalCompositeOperation = "lighter";

      // the corona: two textures drifting against each other, so the strands seem to move
      const s = texA.width;
      ctx.save();
      ctx.translate(cx, cyy);
      ctx.rotate(reduced ? 0 : t * 0.006);
      ctx.globalAlpha = Math.min(1, 0.72 * breathe * p * (1 + flareNow * 0.8));
      ctx.drawImage(texA, -s / 2, -s / 2);
      ctx.rotate(reduced ? 0 : -t * 0.011);
      ctx.globalAlpha = Math.min(1, 0.5 * (1.1 - breathe * 0.1) * p * (1 + flareNow * 0.8));
      ctx.drawImage(texB, -s / 2, -s / 2);
      ctx.restore();

      // ember flash for a wrong answer
      if (e > 0.01) {
        const g = ctx.createRadialGradient(cx, cyy, R, cx, cyy, R * 3.2);
        g.addColorStop(0, `rgba(255,90,50,${0.75 * e})`);
        g.addColorStop(0.3, `rgba(255,70,40,${0.25 * e})`);
        g.addColorStop(1, "rgba(255,60,30,0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      }

      // chromosphere: a thin crimson ring right at the limb
      ctx.globalAlpha = 0.5 * p + 0.4 * e;
      ctx.strokeStyle = "rgba(255,80,105,0.9)";
      ctx.lineWidth = Math.max(1, R * 0.018);
      ctx.shadowColor = "rgba(255,60,90,0.9)";
      ctx.shadowBlur = R * 0.08;
      ctx.beginPath();
      ctx.arc(cx, cyy, R * 1.005, 0, Math.PI * 2);
      ctx.stroke();

      // prominences: small crimson loops standing on the rim
      for (const pr of proms) {
        const fl = reduced ? 1 : 0.75 + 0.25 * Math.sin(t * 1.3 + pr.ph);
        const bx = cx + Math.cos(pr.a) * R;
        const by = cyy + Math.sin(pr.a) * R;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(pr.a + Math.PI / 2);
        ctx.globalAlpha = (0.85 * p + 0.3 * e) * fl;
        ctx.strokeStyle = "rgba(255,96,120,0.95)";
        ctx.lineWidth = Math.max(1, R * 0.016);
        ctx.shadowBlur = R * 0.12;
        ctx.beginPath();
        ctx.ellipse(0, 0, R * pr.w, R * pr.h * (1 + 0.15 * (fl - 0.75)), 0, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.shadowBlur = 0;

      // the Moon, faintly lit by earthshine on one side
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      const mg = ctx.createRadialGradient(cx - R * 0.35, cyy - R * 0.4, R * 0.1, cx, cyy, R);
      mg.addColorStop(0, "#111a2c");
      mg.addColorStop(0.7, "#070b14");
      mg.addColorStop(1, "#04060a");
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(cx, cyy, R, 0, Math.PI * 2);
      ctx.fill();

      // the limb
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = Math.min(1, 0.35 + 0.35 * p + flareNow * 0.4);
      ctx.strokeStyle = "rgba(255,238,210,0.9)";
      ctx.lineWidth = Math.max(1, dpr * 0.8);
      ctx.beginPath();
      ctx.arc(cx, cyy, R, 0, Math.PI * 2);
      ctx.stroke();

      // Baily's beads: one per letter typed, strung along the rim
      const n = T.maxBeads;
      const spread = 0.085;
      for (let i = 0; i < n; i++) {
        const v = lit[i];
        if (v < 0.01) continue;
        const a = BEAD_ANGLE + (i - (n - 1) / 2) * spread;
        const jitter = ((i * 9301 + 49297) % 233) / 233;
        const tw = reduced ? 1 : 0.8 + 0.2 * Math.sin(t * 7 + i * 1.9);
        const r = R * (0.03 + jitter * 0.025) * tw;
        const bx = cx + Math.cos(a) * (R + r * 0.2);
        const by = cyy + Math.sin(a) * (R + r * 0.2);
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, r * 4);
        g.addColorStop(0, `rgba(255,255,250,${v})`);
        g.addColorStop(0.18, `rgba(255,236,190,${0.85 * v})`);
        g.addColorStop(0.5, `rgba(255,190,100,${0.25 * v})`);
        g.addColorStop(1, "rgba(255,170,70,0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, r * 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // the diamond ring: one blinding point, with long thin spikes
      const f = flareNow;
      if (f > 0.01) {
        const dx = cx + Math.cos(BEAD_ANGLE) * R;
        const dy = cyy + Math.sin(BEAD_ANGLE) * R;
        const rad = R * (0.35 + 2.8 * f);
        const g = ctx.createRadialGradient(dx, dy, 0, dx, dy, rad);
        g.addColorStop(0, `rgba(255,255,255,${Math.min(1, f * 1.2)})`);
        g.addColorStop(0.1, `rgba(255,246,222,${0.8 * f})`);
        g.addColorStop(0.35, `rgba(255,210,140,${0.3 * f})`);
        g.addColorStop(1, "rgba(255,180,90,0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(dx, dy, rad, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(dx, dy);
        ctx.rotate(reduced ? 0.4 : 0.4 + t * 0.05);
        for (let i = 0; i < 4; i++) {
          const L = R * (1.2 + 3.2 * f) * (i % 2 ? 0.6 : 1);
          const sg = ctx.createLinearGradient(-L, 0, L, 0);
          sg.addColorStop(0, "rgba(255,240,210,0)");
          sg.addColorStop(0.5, `rgba(255,250,240,${0.9 * f})`);
          sg.addColorStop(1, "rgba(255,240,210,0)");
          ctx.fillStyle = sg;
          ctx.fillRect(-L, -Math.max(1, dpr * 0.9), L * 2, Math.max(2, dpr * 1.8));
          ctx.rotate(Math.PI / 4);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!reduced) t += dt;
      draw(reduced ? 0.2 : dt);
      raf = visible && document.visibilityState === "visible" ? requestAnimationFrame(loop) : 0;
    };
    const start = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const io = new IntersectionObserver(([en]) => {
      visible = en.isIntersecting;
      if (visible) start();
    });
    io.observe(canvas);
    const onVis = () => document.visibilityState === "visible" && visible && start();
    document.addEventListener("visibilitychange", onVis);
    start();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

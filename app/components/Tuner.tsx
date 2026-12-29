"use client";

// The lock on Channel 17: a receiver tuned to Lantern 17. A live spectrum (trace on top, waterfall below) shows
// all 24 Lanterns' carriers; Lantern 17's is weak, drifting with uncorrected Doppler and fading in and out of the
// noise. Each digit of the code narrows the tuning band and walks the receiver up the lock ladder (carrier,
// subcarrier, symbol), so the carrier straightens, brightens and grows telemetry sidebands. A wrong code jams
// the band; the right one is frame sync, and amber light floods out from the carrier before the channel opens.
//
// The display is modelled the way a real receiver draws one: power in dB over a noise floor with the filter's
// roll-off at the edges, several frames averaged into each waterfall row, an adaptively averaged trace with a
// peak-hold envelope, and a colour ramp whose lightness only ever rises. The readouts come from the same model.
// The code itself is checked only by the server: nothing here knows it.

import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type RefObject } from "react";

export type TunerPhase = "checking" | "locked" | "opening" | "setup";

type Props = {
  phase: TunerPhase;
  code: string;
  onCode: (v: string) => void;
  onSubmit: () => void;
  busy: boolean;
  /** Goes up by one on each wrong code. */
  wrongKey: number;
  message: string;
  inputRef: RefObject<HTMLInputElement | null>;
};

const LEN = 4;
const W = 480; // frequency bins across 8400–8450 MHz
const H = 100; // waterfall rows
const ROW_S = 1 / 30; // a new waterfall row every 1/30 s, whatever the screen's refresh rate
const DB_LO = -9; // colour ramp: the noise floor stays just visible as speckle ...
const DB_HI = 25; // ... and a locked carrier near the top
const LANTERNS = Array.from({ length: 24 }, (_, i) => ({
  x: 14 + (i * (W - 28)) / 23 + ((i % 3) - 1) * 2,
  a: 5 + ((i * 37) % 10),
  f: 0.12 + ((i * 13) % 7) * 0.045,
  ph: i * 2.39,
}));
const L17 = 16; // index of Lantern 17
const LX = LANTERNS[L17].x;
const LOCK = ["None", "Acquiring", "Carrier", "Subcarrier", "Symbol"];
const PIPS = [0, 1, 1, 2, 3]; // lock-ladder rungs lit for each digit keyed (frame sync lights the fourth)
const STILL = "(prefers-reduced-motion: reduce)";

// ---------- colour ramps: lightness rises monotonically, so equal steps in dB read as equal steps ----------
type RGB = [number, number, number];
function ramp(stops: [number, RGB][]) {
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    let j = 0;
    while (j < stops.length - 2 && v > stops[j + 1][0]) j++;
    const [a, ca] = stops[j];
    const [b, cb] = stops[j + 1];
    const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
    for (let c = 0; c < 3; c++) out[i * 3 + c] = ca[c] + (cb[c] - ca[c]) * k;
  }
  return out;
}
const ICE = ramp([
  [0, [2, 4, 8]],
  [0.16, [4, 13, 28]],
  [0.36, [7, 40, 70]],
  [0.56, [20, 104, 142]],
  [0.74, [92, 192, 222]],
  [0.9, [200, 240, 250]],
  [1, [255, 255, 255]],
]);
const SUN = ramp([
  [0, [5, 3, 4]],
  [0.16, [30, 10, 4]],
  [0.36, [92, 32, 6]],
  [0.56, [196, 96, 18]],
  [0.74, [255, 176, 70]],
  [0.9, [255, 226, 160]],
  [1, [255, 250, 236]],
]);

// the receiver's filter: flat across the band, rolling off at both edges, with a little passband ripple
const FLOOR = Float32Array.from({ length: W }, (_, x) => {
  const u = (2 * x) / (W - 1) - 1;
  return (0.5 + 0.5 * (1 - u ** 8)) * (1 + 0.06 * Math.sin(x / 23) + 0.03 * Math.sin(x / 7.3));
});

/** erfc, after Numerical Recipes: good to ~1e-7 everywhere. */
function erfc(x: number) {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const r =
    t *
    Math.exp(
      -x * x -
        1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}
const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Bit error rate for BPSK telemetry at this signal level, the way a receiver would show it. */
function berText(snr: number) {
  const ebn0 = 10 ** ((snr - 6) / 10);
  const ber = 0.5 * erfc(Math.sqrt(ebn0));
  if (ber < 1e-9) return "< 1 in 10⁹";
  if (ber > 1e-3) return `1 in ${Math.max(2, Math.round(1 / ber))}`;
  const e = Math.round(-Math.log10(ber));
  return `1 in 10${String(e)
    .split("")
    .map((d) => SUP[+d])
    .join("")}`;
}

// ---------- text that decodes into place, like a terminal resolving a value ----------
const GLYPHS = "0123456789ABCDEF#%+=/<>";
function Decode({ text }: { text: string }) {
  const [out, setOut] = useState(text);
  useEffect(() => {
    const still = window.matchMedia(STILL).matches;
    const t0 = performance.now();
    const dur = still ? 0 : Math.min(560, 200 + text.length * 16);
    let raf = requestAnimationFrame(function step(now) {
      const k = dur ? Math.min(1, (now - t0) / dur) : 1;
      const shown = Math.floor(k * text.length);
      let s = text.slice(0, shown);
      for (let i = shown; i < text.length; i++) s += /[\s·]/.test(text[i]) ? text[i] : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      setOut(s);
      if (k < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return <>{out}</>;
}

// ---------- seven-segment digit ----------
const SEGS: Record<string, string> = {
  a: "14,4 50,4 55,10 50,16 14,16 9,10",
  b: "58,14 63,19 63,47 58,52 53,47 53,19",
  c: "58,60 63,65 63,93 58,98 53,93 53,65",
  d: "14,96 50,96 55,102 50,108 14,108 9,102",
  e: "6,60 11,65 11,93 6,98 1,93 1,65",
  f: "6,14 11,19 11,47 6,52 1,47 1,19",
  g: "14,50 50,50 55,56 50,62 14,62 9,56",
};
const DIGIT: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc",
  "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};

function Seg({ d, cur, i }: { d?: string; cur: boolean; i: number }) {
  const on = d ? DIGIT[d] ?? "" : "";
  return (
    <span className={`lt-cell${cur ? " cur" : ""}`} style={{ "--i": i } as CSSProperties}>
      <svg viewBox="-4 0 72 112" aria-hidden="true">
        <g transform="skewX(-6) translate(6 0)">
          {Object.entries(SEGS).map(([k, p]) => (
            <polygon key={k} points={p} className={on.includes(k) ? "lit" : undefined} />
          ))}
        </g>
      </svg>
    </span>
  );
}

type Read = { snr: number; ber: string; band: number; dop: number };

export default function Tuner({ phase, code, onCode, onSubmit, busy, wrongKey, message, inputRef }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const wfRef = useRef<HTMLCanvasElement>(null);
  const specRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ p: 0, q: 0, err: 0, tune: 0, open: false, openAt: 0, off: false });
  const [pressed, setPressed] = useState<string | null>(null);
  const [ping, setPing] = useState({ k: "", n: 0 }); // the key whose ripple is playing
  const [settled, setSettled] = useState(0); // the last wrong code whose jam has died down
  const [boot, setBoot] = useState<"pre" | "booting" | "ready">("pre");
  const [read, setRead] = useState<Read>({ snr: -7, ber: "1 in 3", band: 50, dop: 0 });

  const n = code.length;
  const open = phase === "opening";
  const off = phase === "setup" || phase === "checking";

  useEffect(() => {
    if (n > live.current.p * LEN) live.current.tune = performance.now();
    live.current.p = n / LEN;
  }, [n]);
  useEffect(() => {
    live.current.open = open;
    if (open) live.current.openAt = performance.now() / 1000;
  }, [open]);
  useEffect(() => {
    live.current.off = off;
  }, [off]);
  useEffect(() => {
    if (!wrongKey) return;
    live.current.err = performance.now();
    const t = setTimeout(() => setSettled(wrongKey), 1000);
    return () => clearTimeout(t);
  }, [wrongKey]);

  // power-on: the panel boots the first time it scrolls into view (a lamp test, the display warming up)
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let t = 0;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        setBoot("booting");
        t = window.setTimeout(() => setBoot("ready"), 2000);
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      clearTimeout(t);
    };
  }, []);

  // the receiver: one model drives the trace, the waterfall and the readouts
  useEffect(() => {
    const wf = wfRef.current;
    const sp = specRef.current;
    if (!wf || !sp) return;
    const g = wf.getContext("2d");
    const c = sp.getContext("2d");
    if (!g || !c) return;
    wf.width = W;
    wf.height = H;
    g.fillStyle = "#020408";
    g.fillRect(0, 0, W, H);
    const img = g.createImageData(W, 1);
    const P = new Float32Array(W); // this frame's power, linear
    const acc = new Float32Array(W); // frames summed into the next waterfall row
    const avg = new Float32Array(W).fill(-2); // the trace, dB
    const peak = new Float32Array(W).fill(-2); // peak hold, dB
    let frames = 0;
    let rowT = 0;
    let last = 0;
    let lastRead = 0;
    let raf = 0;
    let seen = true;
    let xc = LX;
    let a17 = 1;
    let font = "ui-monospace, monospace";
    const still = window.matchMedia(STILL);

    // one frame of spectrum at time t (seconds)
    const frame = (t: number, now: number, dt: number) => {
      const s = live.current;
      const target = s.open ? 1 : s.p;
      s.q += (target - s.q) * (1 - Math.exp(-dt * (s.open ? 7 : 4.5)));
      const q = s.q;
      const e = s.err ? Math.max(0, 1 - (now - s.err) / 900) : 0;
      const tune = s.tune ? Math.max(0, 1 - (now - s.tune) / 140) : 0;
      const agc = 1 + 0.07 * Math.sin(t * 0.7) + e * e * 3;
      for (let x = 0; x < W; x++) P[x] = FLOOR[x] * agc * -Math.log(1 - Math.random()) * (1 + tune * 1.6);

      // the other 23 Lanterns: steady carriers, each slowly fading, with a phase-noise skirt
      for (let i = 0; i < LANTERNS.length; i++) {
        if (i === L17) continue;
        const L = LANTERNS[i];
        const A = L.a * (0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * L.f * 6.283 + L.ph)));
        const cx = L.x + 0.5 * Math.sin(t * 0.11 + L.ph);
        for (let x = Math.max(0, Math.floor(cx - 10)); x <= Math.min(W - 1, Math.ceil(cx + 10)); x++) {
          const d = x - cx;
          P[x] += FLOOR[x] * A * (Math.exp((-d * d) / 0.98) * (0.75 + Math.random() * 0.5) + 0.035 * Math.exp(-Math.abs(d) / 3));
        }
      }

      // Lantern 17: uncorrected Doppler drift and scintillation, pulled straight and strong as the lock builds
      const loose = Math.pow(1 - q, 1.4);
      xc = LX + (3.4 * Math.sin(t * 0.37) + 1.6 * Math.sin(t * 1.13 + 0.6) + 0.6 * Math.sin(t * 3.1)) * loose;
      const scint = 0.3 + 0.7 * Math.abs(Math.sin(t * 1.7) * Math.sin(t * 4.3 + 1.1));
      a17 = ((1 - q) * 3.2 * scint + q * 16 + q * q * q * 260) * (1 - 0.85 * e);
      const sig = 0.8 + 0.9 * (1 - q);
      const sb = Math.min(1, Math.max(0, (q - 0.5) / 0.35)) * (1 - 0.8 * e); // subcarrier sidebands
      const data = Math.min(1, Math.max(0, (q - 0.75) / 0.25)) * (1 - 0.8 * e); // symbol modulation
      for (let x = Math.max(0, Math.floor(xc - 30)); x <= Math.min(W - 1, Math.ceil(xc + 30)); x++) {
        const d = x - xc;
        let v = a17 * (Math.exp((-d * d) / (2 * sig * sig)) + 0.05 * Math.exp(-Math.abs(d) / 4));
        if (sb > 0) {
          for (let h = 1; h <= 2; h++) {
            const k = sb * (h === 1 ? 22 : 7) * (0.7 + Math.random() * 0.6);
            const d1 = Math.abs(d) - 11 * h;
            v += k * Math.exp((-d1 * d1) / 2.4);
          }
        }
        if (data > 0) v += data * 2.4 * Math.exp((-d * d) / 50);
        P[x] += v;
      }

      // a wrong code jams the band: two chirps sweep across it and impulses streak the whole width
      if (e > 0) {
        const age = (now - s.err) / 1000;
        const c1 = -40 + (age / 0.7) * (W + 80);
        const c2 = W + 20 - (age / 0.9) * (W + 40);
        const imp = Math.random() < e * 0.3 ? 6 + Math.random() * 12 : 0;
        for (let x = 0; x < W; x++) {
          const d1 = x - c1;
          const d2 = x - c2;
          P[x] += e * (90 * Math.exp((-d1 * d1) / 8) + 40 * Math.exp((-d2 * d2) / 12)) + imp * FLOOR[x] * Math.random();
        }
      }

      // the trace: fast attack, slow decay, the noise floor averaged harder than the signals
      const k60 = dt * 60;
      for (let x = 0; x < W; x++) {
        const db = 10 * Math.log10(P[x] + 1e-6);
        const a = db > avg[x] ? 0.24 : 0.06;
        avg[x] += (db - avg[x]) * (1 - Math.pow(1 - a, k60));
        peak[x] = Math.max(avg[x], peak[x] - 5 * dt);
        acc[x] += P[x];
      }
      frames++;
    };

    // how far amber has spread around the carrier, 0–1 at each bin
    const sunAt = (t: number) => {
      const s = live.current;
      const hk = s.open ? 1 : Math.min(1, Math.max(0, (s.q - 0.45) / 0.35));
      const hw = s.open ? 5 + Math.max(0, t - s.openAt) * 300 : 3 + s.q * 5;
      return { hk, hw };
    };

    // push the averaged frames out as one waterfall row, newest at the top
    const row = (t: number) => {
      // a slow frame can owe two rows with only one frame's worth of spectrum: repeat the last row, never a black one
      if (!frames) {
        g.drawImage(wf, 0, 0, W, H - 1, 0, 1, W, H - 1);
        g.putImageData(img, 0, 0);
        return;
      }
      const { hk, hw } = sunAt(t);
      for (let x = 0; x < W; x++) {
        const db = 10 * Math.log10(acc[x] / frames + 1e-6);
        const v = Math.min(255, Math.max(0, ((db - DB_LO) / (DB_HI - DB_LO)) * 255)) | 0;
        const m = hk > 0 ? hk * Math.min(1, Math.max(0, 1 - (Math.abs(x - xc) - hw) / 5)) : 0;
        const k = x * 4;
        const j = v * 3;
        img.data[k] = ICE[j] + (SUN[j] - ICE[j]) * m;
        img.data[k + 1] = ICE[j + 1] + (SUN[j + 1] - ICE[j + 1]) * m;
        img.data[k + 2] = ICE[j + 2] + (SUN[j + 2] - ICE[j + 2]) * m;
        img.data[k + 3] = 255;
        acc[x] = 0;
      }
      frames = 0;
      g.drawImage(wf, 0, 0, W, H - 1, 0, 1, W, H - 1);
      g.putImageData(img, 0, 0);
    };

    // the trace on top: grid, gradient fill, peak hold, the line itself, and the scan sweep while idle
    const draw = (t: number) => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.round(sp.clientWidth * dpr);
      const ch = Math.round(sp.clientHeight * dpr);
      if (!cw || !ch) return;
      if (sp.width !== cw || sp.height !== ch) {
        sp.width = cw;
        sp.height = ch;
        font = getComputedStyle(sp).fontFamily || font;
      }
      const lo = -3;
      const hi = 28;
      const y = (db: number) => ch * (0.08 + 0.88 * (1 - (Math.min(hi, Math.max(lo, db)) - lo) / (hi - lo)));
      const X = (x: number) => ((x + 0.5) / W) * cw;
      c.clearRect(0, 0, cw, ch);

      c.lineWidth = dpr;
      c.strokeStyle = "rgba(127, 212, 232, 0.07)";
      c.setLineDash([2 * dpr, 4 * dpr]);
      c.beginPath();
      for (const db of [0, 10, 20]) {
        c.moveTo(0, Math.round(y(db)) + 0.5);
        c.lineTo(cw, Math.round(y(db)) + 0.5);
      }
      for (let i = 1; i < 4; i++) {
        c.moveTo(Math.round((cw * i) / 4) + 0.5, 0);
        c.lineTo(Math.round((cw * i) / 4) + 0.5, ch);
      }
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = "rgba(122, 139, 163, 0.55)";
      c.font = `${8.5 * dpr}px ${font}`;
      c.textBaseline = "bottom";
      for (const db of [10, 20]) c.fillText(`${db} dB`, 8 * dpr, y(db) - 3 * dpr);

      const trace = () => {
        c.beginPath();
        c.moveTo(X(0), y(avg[0]));
        for (let x = 1; x < W - 1; x++) c.lineTo(X(x), y(0.25 * avg[x - 1] + 0.5 * avg[x] + 0.25 * avg[x + 1]));
        c.lineTo(X(W - 1), y(avg[W - 1]));
      };
      const { hk, hw } = sunAt(t);
      const x0 = Math.max(0, xc - hw - 6) / W;
      const x1 = Math.min(W, xc + hw + 6) / W;
      const fill = c.createLinearGradient(0, 0, 0, ch);
      fill.addColorStop(0, "rgba(127, 212, 232, 0.26)");
      fill.addColorStop(1, "rgba(127, 212, 232, 0)");
      trace();
      c.lineTo(cw, ch);
      c.lineTo(0, ch);
      c.closePath();
      c.fillStyle = fill;
      c.fill();
      if (hk > 0.01) {
        const sun = c.createLinearGradient(0, 0, 0, ch);
        sun.addColorStop(0, `rgba(255, 181, 71, ${0.42 * hk})`);
        sun.addColorStop(1, "rgba(255, 181, 71, 0)");
        c.save();
        c.beginPath();
        c.rect(x0 * cw, 0, (x1 - x0) * cw, ch);
        c.clip();
        trace();
        c.lineTo(cw, ch);
        c.lineTo(0, ch);
        c.closePath();
        c.fillStyle = sun;
        c.fill();
        c.restore();
      }

      c.beginPath();
      c.moveTo(X(0), y(peak[0]));
      for (let x = 1; x < W; x++) c.lineTo(X(x), y(peak[x]));
      c.strokeStyle = "rgba(190, 230, 240, 0.16)";
      c.lineWidth = dpr;
      c.stroke();

      let line: string | CanvasGradient = "rgba(150, 222, 240, 0.95)";
      let glow: string | CanvasGradient = "rgba(127, 212, 232, 0.22)";
      if (hk > 0.01) {
        const mk = (a: number, b: number) => {
          const gr = c.createLinearGradient(0, 0, cw, 0);
          const cold = `rgba(150, 222, 240, ${a})`;
          const warm = `rgba(255, ${Math.round(222 - 40 * hk)}, ${Math.round(240 - 170 * hk)}, ${b})`;
          gr.addColorStop(0, cold);
          gr.addColorStop(Math.max(0, x0 - 0.01), cold);
          gr.addColorStop(Math.min(1, x0 + 0.01), warm);
          gr.addColorStop(Math.max(0, x1 - 0.01), warm);
          gr.addColorStop(Math.min(1, x1 + 0.01), cold);
          gr.addColorStop(1, cold);
          return gr;
        };
        line = mk(0.95, 1);
        glow = mk(0.22, 0.4);
      }
      c.lineJoin = "round";
      trace();
      c.strokeStyle = glow;
      c.lineWidth = 4 * dpr;
      c.stroke();
      trace();
      c.strokeStyle = line;
      c.lineWidth = 1.2 * dpr;
      c.stroke();

      const s = live.current;
      if (!s.p && !s.open && !s.off && !still.matches) {
        const sx = ((t % 3.4) / 3.4) * cw;
        const tr = c.createLinearGradient(sx - 90 * dpr, 0, sx, 0);
        tr.addColorStop(0, "rgba(127, 212, 232, 0)");
        tr.addColorStop(1, "rgba(127, 212, 232, 0.1)");
        c.fillStyle = tr;
        c.fillRect(sx - 90 * dpr, 0, 90 * dpr, ch);
        c.fillStyle = "rgba(170, 230, 245, 0.55)";
        c.fillRect(sx, 0, dpr, ch);
      }
    };

    const readout = (now: number, force = false) => {
      if (!force && now - lastRead < 120) return;
      lastRead = now;
      const s = live.current;
      const bandBins = W * (1 - s.q * 0.92);
      const jam = s.err ? Math.max(0, 1 - (now - s.err) / 900) : 0; // the jam buries the carrier in noise
      const snr = 10 * Math.log10(a17 + 1e-3) - 10 * Math.log10(bandBins / 48) - jam * 24;
      // residual Doppler: how far the carrier sits from where the receiver expects it (1 bin ≈ 104 kHz)
      const dop = (xc - LX) * 104.2;
      setRead({ snr, ber: berText(snr), band: 50 - s.q * 46, dop: s.q > 0.97 ? 0 : dop });
    };

    // fill the whole display at once, so it never starts half-drawn (and is the still picture for reduced motion)
    const prime = () => {
      const t0 = performance.now();
      for (let i = 0; i < H; i++) {
        const t = t0 / 1000 - (H - i) * ROW_S;
        frame(t, t0, ROW_S / 2);
        frame(t + ROW_S / 2, t0, ROW_S / 2);
        row(t);
      }
      draw(t0 / 1000);
      readout(t0, true);
    };

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!seen || document.visibilityState !== "visible") {
        last = 0;
        return;
      }
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      const t = now / 1000;
      frame(t, now, dt);
      rowT += dt;
      let guard = 0;
      while (rowT >= ROW_S && guard++ < 3) {
        rowT -= ROW_S;
        row(t);
      }
      if (rowT > ROW_S) rowT = 0;
      draw(t);
      readout(now);
    };

    let sigKey = "";
    const start = () => {
      cancelAnimationFrame(raf);
      last = 0;
      prime();
      if (!still.matches) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => (seen = e.isIntersecting));
    io.observe(wf);
    const ro = new ResizeObserver(() => still.matches && draw(performance.now() / 1000));
    ro.observe(sp);
    still.addEventListener("change", start);
    start();
    // with motion off, redraw the still picture only when the code, the lock or a jam changes it
    const redraw = setInterval(() => {
      if (!still.matches) return;
      const s = live.current;
      const k = `${s.p}|${s.open}|${s.err}|${s.off}`;
      if (k === sigKey) return;
      sigKey = k;
      s.q = s.open ? 1 : s.p;
      prime();
    }, 300);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(redraw);
      io.disconnect();
      ro.disconnect();
      still.removeEventListener("change", start);
    };
  }, []);

  const press = (k: string) => {
    setPressed(k);
    setPing((p) => ({ k, n: p.n + 1 }));
    setTimeout(() => setPressed((p) => (p === k ? null : p)), 130);
    if (busy || off || open) return;
    if (k === "clr") onCode("");
    else if (k === "go") onSubmit();
    else onCode(code + k);
    inputRef.current?.focus({ preventScroll: true });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  // the tuning band narrows on Lantern 17 as the code goes in
  const q = open ? 1 : n / LEN;
  const centre = (LX / W) * 100;
  const band = open ? 1.6 : 100 - q * 92;
  const mid = 50 + (centre - 50) * Math.min(1, q * 1.6); // the band starts as the whole span and closes on Lantern 17
  const bad = wrongKey > settled && !open;
  const pips = open ? 4 : bad ? 0 : PIPS[n];
  const snrText = `${read.snr >= 0 ? "+" : "−"}${Math.abs(read.snr).toFixed(1)}`;
  const meter = Math.round(Math.min(12, Math.max(0, ((read.snr + 8) / 34) * 12)));

  const hud = off
    ? phase === "setup"
      ? "Receiver · offline"
      : "Receiver · acquiring"
    : open
      ? "Receiver · frame sync"
      : bad
        ? "Receiver · lock lost"
        : n
          ? `Receiver · tuning ${n}/${LEN}`
          : "Receiver · scanning";

  const status =
    phase === "setup"
      ? "The channel is still being set up. Check back in a minute."
      : phase === "checking"
        ? "Acquiring the relay…"
        : open
          ? "Frame sync · ASM 1ACFFC1D · opening the channel"
          : busy
            ? "Transmitting…"
            : message || (n ? `${LEN - n} more` : "Type or tap · 4 digits");

  return (
    <div ref={rootRef} className={`lt ${boot}${open ? " opening" : ""}${off ? " off" : ""}${bad ? " jam" : ""}`}>
      <div className="lt-hud" aria-hidden="true">
        <span>
          CH-17 · X-band · Doppler{" "}
          <b>{read.dop === 0 && q > 0.9 ? "tracked" : `${read.dop >= 0 ? "+" : "−"}${Math.abs(read.dop).toFixed(1)} kHz`}</b>
        </span>
        <span className="amb">
          <i />
          <Decode text={hud} />
        </span>
      </div>

      <div className="lt-body">
        <div className={`lt-fall${bad ? " burst" : ""}`} aria-hidden="true">
          <canvas ref={specRef} className="lt-spec" />
          <canvas ref={wfRef} className="lt-wf" />
          <span className="lt-split" />
          <span className="lt-band" style={{ left: `${mid - band / 2}%`, width: `${band}%` }}>
            <i />
            <i />
          </span>
          <span className="lt-mark" style={{ left: `${centre}%` }}>
            <b>
              L-17 · {open ? <Decode text="ASM 1ACFFC1D" /> : <span className="num">{snrText} dB</span>}
            </b>
          </span>
          <span className="lt-flare" style={{ left: `${centre}%` }} />
          <span className="lt-axis">
            <span>8400.0 MHz</span>
            <span>8412.5</span>
            <span>8425.0</span>
            <span>8437.5</span>
            <span>8450.0 MHz</span>
          </span>
        </div>

        <div className="lt-row">
          <div className="lt-text">
            <span className="lt-kicker">Tune Lantern 17&apos;s carrier</span>
            <h3 className="lt-title">
              <span>Pull it out of the noise.</span>
              <br />
              <em>Key the code.</em>
            </h3>
            <dl className="lt-read" aria-hidden="true">
              <div>
                <dt>Signal</dt>
                <dd>{snrText} dB</dd>
                <span className="lt-meter">
                  {Array.from({ length: 12 }, (_, i) => (
                    <i key={i} className={i < meter ? (i >= 8 ? "on hi" : "on") : undefined} />
                  ))}
                </span>
              </div>
              <div>
                <dt>Bit errors</dt>
                <dd>{read.ber}</dd>
              </div>
              <div>
                <dt>Band</dt>
                <dd>{read.band.toFixed(1)} MHz</dd>
              </div>
              <div>
                <dt>Lock</dt>
                <dd className="hot">
                  <Decode text={open ? "Frame sync" : bad ? "Lost" : LOCK[n]} />
                </dd>
                <span className="lt-pips">
                  {["CXR", "SUB", "SYM", "FRM"].map((p, i) => (
                    <i key={p} className={i < pips ? "on" : i === pips && n > 0 && !open && !bad ? "seek" : undefined}>
                      {p}
                    </i>
                  ))}
                </span>
              </div>
            </dl>
            <p id="lt-status" className={`lt-status${message || phase === "setup" ? " err" : open || busy ? " ok" : ""}`} role="status" aria-live="polite">
              <span key={status}>{status}</span>
            </p>
          </div>

          <form className="lt-console" onSubmit={submit} noValidate>
            <div className={`lt-code${bad ? " bad" : ""}${open ? " good" : ""}`}>
              <label htmlFor="lt-input" className="sr-only">
                Channel code, 4 digits
              </label>
              <input
                id="lt-input"
                ref={inputRef}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={LEN}
                autoComplete="off"
                enterKeyHint="go"
                aria-describedby="lt-status"
                value={code}
                disabled={off}
                readOnly={busy || open}
                onChange={(e) => onCode(e.target.value)}
                onKeyDown={(e) => {
                  if (/^\d$/.test(e.key)) {
                    setPressed(e.key);
                    setPing((p) => ({ k: e.key, n: p.n + 1 }));
                    setTimeout(() => setPressed((p) => (p === e.key ? null : p)), 130);
                  }
                }}
              />
              <span className="lt-code-label" aria-hidden="true">
                Code
              </span>
              <span className={`lt-cells${bad ? " shake" : ""}`} key={`c${wrongKey}`} aria-hidden="true">
                {Array.from({ length: LEN }, (_, i) => (
                  <Seg key={i} i={i} d={code[i]} cur={i === n && !busy && !open && !off} />
                ))}
              </span>
            </div>
            <div className="lt-pad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((k, i) => (
                <button
                  key={k}
                  type="button"
                  className={`lt-key${pressed === k ? " press" : ""}`}
                  style={{ "--i": i } as CSSProperties}
                  onClick={() => press(k)}
                  disabled={off}
                  tabIndex={-1}
                >
                  {k}
                  {ping.k === k && <span className="lt-ripple" key={ping.n} />}
                </button>
              ))}
              <button
                type="button"
                className={`lt-key fn${pressed === "clr" ? " press" : ""}`}
                style={{ "--i": 10 } as CSSProperties}
                onClick={() => press("clr")}
                disabled={off}
              >
                Clear
                {ping.k === "clr" && <span className="lt-ripple" key={ping.n} />}
              </button>
              <button type="submit" className="lt-key go" style={{ "--i": 11 } as CSSProperties} disabled={off || busy || open || n < LEN}>
                {busy ? <span className="lw-spin" aria-hidden="true" /> : "Transmit"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

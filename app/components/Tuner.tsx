"use client";

// The lock on Channel 17: a receiver tuned to Lantern 17. A live spectrum waterfall shows all 24 Lanterns'
// carriers; Lantern 17's flickers, half lost in the noise. Each digit of the code narrows the tuning band and
// pulls its carrier out of the static. A wrong code is a burst of interference; the right one is frame sync,
// and the carrier burns solid amber before the channel opens.
//
// The waterfall is drawn small (one row of pixels a frame) and scaled up, like a real receiver display. It
// pauses off screen and in a hidden tab, and holds a still picture for people who ask for reduced motion.
// The code itself is checked only by the server: nothing here knows it.

import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";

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
const W = 480;
const H = 150;
const LANTERNS = Array.from({ length: 24 }, (_, i) => ({ x: 14 + (i * (W - 28)) / 23 + ((i % 3) - 1) * 2, a: 0.32 + ((i * 37) % 10) / 40 }));
const L17 = 16; // index of Lantern 17
const LOCK = ["None", "Carrier", "Carrier", "Subcarrier", "Ready"];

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

function Seg({ d, cur }: { d?: string; cur: boolean }) {
  const on = d ? DIGIT[d] ?? "" : "";
  return (
    <span className={`lt-cell${cur ? " cur" : ""}`}>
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

/** Colour map: the void, through ice, to amber-white for Lantern 17 once it locks. */
function colour(v: number, hot: boolean): [number, number, number] {
  v = Math.max(0, Math.min(1, v));
  if (hot) return [40 + v * 215, 20 + v * 190, 5 + v * 90];
  if (v < 0.5) {
    const k = v / 0.5;
    return [5 + k * 40, 10 + k * 120, 20 + k * 150];
  }
  const k = (v - 0.5) / 0.5;
  return [45 + k * 210, 130 + k * 110, 170 + k * 70];
}

export default function Tuner({ phase, code, onCode, onSubmit, busy, wrongKey, message, inputRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ p: 0, pv: 0, err: 0, open: false });
  const [pressed, setPressed] = useState<string | null>(null);
  const [settled, setSettled] = useState(0); // the last wrong code whose burst has died down
  const [read, setRead] = useState({ snr: -4, ber: "1 in 9" });

  const n = code.length;
  const open = phase === "opening";
  const off = phase === "setup" || phase === "checking";

  useEffect(() => {
    live.current.p = n / LEN;
  }, [n]);
  useEffect(() => {
    live.current.open = open;
  }, [open]);
  useEffect(() => {
    if (!wrongKey) return;
    live.current.err = performance.now();
    const t = setTimeout(() => setSettled(wrongKey), 1000);
    return () => clearTimeout(t);
  }, [wrongKey]);

  // the waterfall
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const g = cv.getContext("2d");
    if (!g) return;
    cv.width = W;
    cv.height = H;
    g.fillStyle = "#020407";
    g.fillRect(0, 0, W, H);
    const img = g.createImageData(W, 1);
    const L = LANTERNS[L17];
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let seen = true;
    let lastRead = 0;

    const row = (t: number) => {
      const s = live.current;
      const err = s.err ? Math.max(0, 1 - (performance.now() - s.err) / 800) : 0;
      const q = s.open ? 1 : s.pv;
      const flick = 0.45 + 0.55 * Math.abs(Math.sin(t / 230) * Math.sin(t / 97));
      for (let x = 0; x < W; x++) {
        let v = Math.pow(Math.random(), 3) * (0.42 - q * 0.18) + err * Math.random() * 0.9;
        for (let i = 0; i < LANTERNS.length; i++) {
          if (i === L17) continue;
          const d = x - LANTERNS[i].x;
          v += LANTERNS[i].a * 0.5 * Math.exp((-d * d) / 1.2) * (0.6 + Math.random() * 0.4);
        }
        const d = x - L.x - Math.sin(t / 700) * (1 - q) * 3;
        const amp = (0.25 + q * 0.9) * (s.open ? 1 : flick * (1 - q) + q);
        v += amp * Math.exp((-d * d) / (s.open ? 3.5 : 2.2));
        if (q > 0.4) {
          // telemetry sidebands appear as it locks
          const sb = Math.abs(d) - 9;
          v += (q - 0.4) * 0.5 * Math.exp((-sb * sb) / 2) * (Math.random() > 0.4 ? 1 : 0.2);
        }
        const hot = Math.abs(d) < 12 && (s.open || q > 0.6) && v > 0.35;
        const [r, gg, b] = colour(v, hot);
        const k = x * 4;
        img.data[k] = r;
        img.data[k + 1] = gg;
        img.data[k + 2] = b;
        img.data[k + 3] = 255;
      }
      g.drawImage(cv, 0, 0, W, H - 1, 0, 1, W, H - 1);
      g.putImageData(img, 0, 0);
      if (t - lastRead > 160) {
        lastRead = t;
        const snr = err ? -11 : -4 + q * 17 + Math.sin(t / 500) * 0.4;
        const ber = s.open ? "0 in 10⁹" : q > 0.7 ? "1 in 10⁴" : q > 0.4 ? "1 in 140" : q > 0.1 ? "1 in 30" : "1 in 9";
        setRead({ snr, ber });
      }
    };

    const fill = () => {
      const s = live.current;
      s.pv = s.open ? 1 : s.p;
      for (let i = 0; i < H; i++) row(i * 16);
    };

    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (!seen || document.visibilityState !== "visible") return;
      const s = live.current;
      s.pv += (s.p - s.pv) * 0.08;
      if (s.open) s.pv += (1 - s.pv) * 0.1;
      row(t);
      row(t + 8);
    };

    const start = () => {
      cancelAnimationFrame(raf);
      fill(); // a full screen of spectrum from the first frame
      if (!still.matches) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => (seen = e.isIntersecting));
    io.observe(cv);
    still.addEventListener("change", start);
    start();
    // with motion off, redraw the still picture whenever the code or the lock changes
    const redraw = setInterval(() => still.matches && fill(), 400);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(redraw);
      io.disconnect();
      still.removeEventListener("change", start);
    };
  }, []);

  const press = (k: string) => {
    setPressed(k);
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
  const centre = (LANTERNS[L17].x / W) * 100;
  const band = 100 - q * 92;
  const snr = read.snr;
  const bad = wrongKey > settled && !open;
  const burst = wrongKey;

  const hud = off
    ? phase === "setup"
      ? "Receiver · offline"
      : "Receiver · acquiring"
    : open
      ? "Receiver · locked"
      : n
        ? `Receiver · tuning ${n}/${LEN}`
        : "Receiver · scanning";

  return (
    <div className={`lt${open ? " opening" : ""}${off ? " off" : ""}`}>
      <div className="lt-hud" aria-hidden="true">
        <span>CH-17 · Spectrum · X-band</span>
        <span className="amb">
          <i />
          {hud}
        </span>
      </div>

      <div className="lt-body">
        <div className={`lt-fall${bad ? " burst" : ""}`} aria-hidden="true">
          <canvas ref={canvasRef} />
          <span className="lt-band" style={{ left: `${centre - band / 2}%`, width: `${band}%` }} />
          <span className="lt-mark" style={{ left: `${centre}%` }}>
            <b>{open ? "L-17 · frame sync" : "L-17 · 61%"}</b>
          </span>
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
              Pull it out of the noise.
              <br />
              <em>Key the code.</em>
            </h3>
            <dl className="lt-read" aria-hidden="true">
              <div>
                <dt>Signal</dt>
                <dd>
                  {snr >= 0 ? "+" : "−"}
                  {Math.abs(snr).toFixed(1)} dB
                </dd>
              </div>
              <div>
                <dt>Bit errors</dt>
                <dd>{read.ber}</dd>
              </div>
              <div>
                <dt>Band</dt>
                <dd>{(50 - q * 46).toFixed(1)} MHz</dd>
              </div>
              <div>
                <dt>Lock</dt>
                <dd className="hot">{open ? "Frame sync" : LOCK[n]}</dd>
              </div>
            </dl>
            <p id="lt-status" className={`lt-status${message || phase === "setup" ? " err" : open || busy ? " ok" : ""}`} role="status" aria-live="polite">
              {phase === "setup"
                ? "The channel is still being set up. Check back in a minute."
                : phase === "checking"
                  ? "Acquiring the relay…"
                  : open
                    ? "Locked on · opening the channel"
                    : busy
                      ? "Transmitting…"
                      : message || (n ? `${LEN - n} more` : "Type or tap · 4 digits")}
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
                    setTimeout(() => setPressed((p) => (p === e.key ? null : p)), 130);
                  }
                }}
              />
              <span className="lt-code-label" aria-hidden="true">
                Code
              </span>
              <span className={`lt-cells${bad ? " shake" : ""}`} key={`c${burst}`} aria-hidden="true">
                {Array.from({ length: LEN }, (_, i) => (
                  <Seg key={i} d={code[i]} cur={i === n && !busy && !open && !off} />
                ))}
              </span>
            </div>
            <div className="lt-pad">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`lt-key${pressed === k ? " press" : ""}`}
                  onClick={() => press(k)}
                  disabled={off}
                  tabIndex={-1}
                >
                  {k}
                </button>
              ))}
              <button type="button" className={`lt-key fn${pressed === "clr" ? " press" : ""}`} onClick={() => press("clr")} disabled={off}>
                Clear
              </button>
              <button type="submit" className="lt-key go" disabled={off || busy || open || n < LEN}>
                {busy ? <span className="lw-spin" aria-hidden="true" /> : "Transmit"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

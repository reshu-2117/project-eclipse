"use client";

// A quiet sky for the message thread: stars that twinkle at their own pace, drifting very slowly,
// and now and then a meteor. Pauses off screen and in hidden tabs; holds still for reduced motion.

import { useEffect, useRef } from "react";

type Star = { x: number; y: number; r: number; a: number; tw: number; ph: number; warm: boolean };
type Meteor = { x: number; y: number; vx: number; vy: number; life: number };

export default function Starfield({ className }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let W = 0;
    let H = 0;
    let dpr = 1;
    let stars: Star[] = [];
    let meteor: Meteor | null = null;
    let nextMeteor = 4 + Math.random() * 6;
    let t = 0;
    let raf = 0;
    let last = performance.now();
    let visible = true;

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = canvas.width = Math.max(1, Math.round(r.width * dpr));
      H = canvas.height = Math.max(1, Math.round(r.height * dpr));
      const n = Math.round((r.width * r.height) / 2600);
      stars = Array.from({ length: n }, () => {
        const big = Math.random() < 0.06;
        return {
          x: Math.random() * W,
          y: Math.random() * H,
          r: (big ? 1.1 + Math.random() * 0.8 : 0.35 + Math.random() * 0.6) * dpr,
          a: big ? 0.85 : 0.25 + Math.random() * 0.5,
          tw: 0.4 + Math.random() * 1.8,
          ph: Math.random() * Math.PI * 2,
          warm: Math.random() < 0.18,
        };
      });
    };

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, W, H);
      const drift = reduced ? 0 : t * 2.2 * dpr;
      for (const s of stars) {
        const tw = reduced ? 1 : 0.55 + 0.45 * Math.sin(t * s.tw + s.ph);
        const x = (s.x + drift) % W;
        ctx.globalAlpha = s.a * tw;
        ctx.fillStyle = s.warm ? "#ffd9a0" : "#dce9ff";
        ctx.beginPath();
        ctx.arc(x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (s.r > 1.2 * dpr) {
          ctx.globalAlpha = s.a * tw * 0.25;
          ctx.beginPath();
          ctx.arc(x, s.y, s.r * 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (!reduced) {
        nextMeteor -= dt;
        if (!meteor && nextMeteor <= 0) {
          const ang = 0.35 + Math.random() * 0.3;
          const sp = (520 + Math.random() * 260) * dpr;
          meteor = { x: Math.random() * W * 0.7, y: -10, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1 };
          nextMeteor = 9 + Math.random() * 10;
        }
        if (meteor) {
          const m = meteor;
          m.x += m.vx * dt;
          m.y += m.vy * dt;
          m.life -= dt * 0.9;
          const len = 0.11;
          const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * len, m.y - m.vy * len);
          g.addColorStop(0, `rgba(255,240,215,${0.9 * m.life})`);
          g.addColorStop(1, "rgba(255,200,140,0)");
          ctx.globalAlpha = 1;
          ctx.strokeStyle = g;
          ctx.lineWidth = 1.4 * dpr;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(m.x, m.y);
          ctx.lineTo(m.x - m.vx * len, m.y - m.vy * len);
          ctx.stroke();
          if (m.life <= 0 || m.y > H + 40) meteor = null;
        }
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      draw(dt);
      raf = !reduced && visible && document.visibilityState === "visible" ? requestAnimationFrame(loop) : 0;
    };
    const start = () => {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };

    resize();
    const ro = new ResizeObserver(() => {
      resize();
      if (reduced) draw(0);
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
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

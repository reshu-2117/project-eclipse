"use client";

// Photos, full screen, on the dark of the observatory. Arrow keys or the side buttons move between every photo
// in the chat; double-click (or double-tap) zooms to that spot; Esc, the close button, a tap outside or a swipe
// down closes it.

import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Close, Download, Reply } from "./icons";

export type Shot = {
  id: string; // the message
  url: string | null;
  thumb?: string;
  w?: number;
  h?: number;
  name: string;
  size: string;
  by: string;
  at: number;
  caption: string;
};

type Props = {
  shots: Shot[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onDownload: (s: Shot) => void;
  onReply: (s: Shot) => void;
};

export default function Lightbox({ shots, index, onIndex, onClose, onDownload, onReply }: Props) {
  const s = shots[index];
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState(0);
  const start = useRef<{ y: number; t: number } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && index > 0) {
        setZoom(null);
        onIndex(index - 1);
      }
      if (e.key === "ArrowRight" && index < shots.length - 1) {
        setZoom(null);
        onIndex(index + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, shots.length, onClose, onIndex]);

  if (!s) return null;
  const when = new Date(s.at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

  const down = (e: RPointerEvent) => {
    if (zoom) return;
    start.current = { y: e.clientY, t: Date.now() };
  };
  const move = (e: RPointerEvent) => start.current && setDrag(Math.max(0, e.clientY - start.current.y));
  const up = () => {
    if (drag > 110) onClose();
    start.current = null;
    setDrag(0);
  };

  return (
    <div className="lc-lb" role="dialog" aria-modal="true" aria-label={`Photo from ${s.by}`} style={{ "--drag": drag } as React.CSSProperties}>
      <div className="lc-lb-bar">
        <span className="lc-lb-who">
          <b>{s.by}</b>
          <small>{when}</small>
        </span>
        <span className="lc-lb-tele" aria-hidden="true">
          IMG {String(index + 1).padStart(2, "0")}/{String(shots.length).padStart(2, "0")} · {s.w && s.h ? `${s.w}×${s.h} · ` : ""}
          {s.size}
        </span>
        <span className="lc-lb-actions">
          <button type="button" className="lc-round" onClick={() => onReply(s)} aria-label="Reply to this photo">
            <Reply />
          </button>
          <button type="button" className="lc-round" onClick={() => onDownload(s)} aria-label="Save this photo">
            <Download />
          </button>
          <button ref={closeRef} type="button" className="lc-round" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </span>
      </div>

      <div
        className="lc-lb-stage"
        onClick={(e) => e.target === e.currentTarget && onClose()}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        {index > 0 && (
          <button type="button" className="lc-lb-nav prev" onClick={() => (setZoom(null), onIndex(index - 1))} aria-label="Previous photo">
            ‹
          </button>
        )}
        <div className="lc-lb-frame" style={{ aspectRatio: s.w && s.h ? `${s.w} / ${s.h}` : undefined }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {s.thumb && <img className="lc-lb-thumb" src={s.thumb} alt="" aria-hidden="true" />}
          {s.url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={s.id}
              className={`lc-lb-img${zoom ? " zoomed" : ""}`}
              src={s.url}
              alt={s.caption || `Photo from ${s.by}`}
              style={zoom ? { transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined}
              onDoubleClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setZoom((z) => (z ? null : { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }));
              }}
              draggable={false}
            />
          )}
          {!s.url && <span className="lc-lb-wait">Receiving…</span>}
        </div>
        {index < shots.length - 1 && (
          <button type="button" className="lc-lb-nav next" onClick={() => (setZoom(null), onIndex(index + 1))} aria-label="Next photo">
            ›
          </button>
        )}
      </div>

      {s.caption && <p className="lc-lb-cap">{s.caption}</p>}
    </div>
  );
}

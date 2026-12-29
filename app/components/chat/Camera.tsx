"use client";

// The observatory camera: a live viewfinder with a reticle and a running clock. The shutter is an eclipse: the
// moon slides across the sun, and the picture is taken at totality, with a diamond-ring flash.
// Used where the browser can show a live camera (computers, mostly). On phones the composer hands over to the
// phone's own camera instead, which takes better pictures.

import { useEffect, useRef, useState } from "react";
import { Close, Flip, ImageIcon } from "./icons";

type Props = {
  onClose: () => void;
  onShot: (photo: Blob) => void;
  /** when there's no camera, or it's refused: pick a photo instead */
  onPick: () => void;
};

export default function Camera({ onClose, onShot, onPick }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const shutterRef = useRef<HTMLButtonElement>(null);
  const [facing, setFacing] = useState<"user" | "environment">("environment");
  const [err, setErr] = useState("");
  const [shot, setShot] = useState<{ url: string; blob: Blob } | null>(null);
  const [firing, setFiring] = useState(false);
  const [cams, setCams] = useState(0);
  const [res, setRes] = useState("");
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // the live picture (paused while a taken photo is on screen)
  useEffect(() => {
    if (shot) return;
    let stream: MediaStream | null = null;
    let live = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      Promise.resolve().then(() => live && setErr("This browser can't open a camera here."));
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then(async (s) => {
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          await v.play().catch(() => {});
        }
        setErr("");
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (live) setCams(devices.filter((d) => d.kind === "videoinput").length);
        shutterRef.current?.focus();
      })
      .catch((e: DOMException) => {
        if (!live) return;
        setErr(
          e.name === "NotAllowedError"
            ? "Camera access was refused. Allow it in the browser's site settings, or pick a photo instead."
            : e.name === "NotFoundError"
              ? "No camera found on this device."
              : "The camera couldn't start. It may be in use by another app.",
        );
      });
    return () => {
      live = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, shot]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => () => {
    if (shot) URL.revokeObjectURL(shot.url);
  }, [shot]);

  function fire() {
    const v = videoRef.current;
    if (!v || !v.videoWidth || firing) return;
    setFiring(true);
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const g = c.getContext("2d")!;
    if (facing === "user") {
      // a selfie is kept the way you saw it in the viewfinder
      g.translate(c.width, 0);
      g.scale(-1, 1);
    }
    g.drawImage(v, 0, 0);
    c.toBlob(
      (blob) => {
        setTimeout(
          () => {
            setFiring(false);
            if (blob) setShot({ url: URL.createObjectURL(blob), blob });
          },
          window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 520,
        );
      },
      "image/jpeg",
      0.92,
    );
  }

  const clock = now.toLocaleTimeString(undefined, { hour12: false });

  return (
    <div className="lc-cam" role="dialog" aria-modal="true" aria-label="Take a photo">
      <div className={`lc-cam-view${firing ? " firing" : ""}`}>
        {shot ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shot.url} alt="The photo you just took" />
        ) : (
          <video ref={videoRef} playsInline muted className={facing === "user" ? "mirror" : undefined} onLoadedMetadata={(e) => setRes(`${e.currentTarget.videoWidth} × ${e.currentTarget.videoHeight}`)} />
        )}
        <span className="lc-cam-reticle" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <b />
        </span>
        <span className="lc-cam-hud top" aria-hidden="true">
          <span>
            <i className={shot ? "held" : ""} /> {shot ? "Frame held" : "Live"} · Cam {facing === "user" ? "front" : "rear"}
          </span>
          <span>{clock}</span>
        </span>
        <span className="lc-cam-hud bottom" aria-hidden="true">
          <span>{res || "—"}</span>
          <span>Lantern 17 · relay ready</span>
        </span>
        <span className="lc-cam-flash" aria-hidden="true" />
        {err && (
          <div className="lc-cam-err">
            <p>{err}</p>
            <button type="button" className="lw-chip solid" onClick={onPick}>
              <ImageIcon size={14} /> Pick a photo
            </button>
          </div>
        )}
      </div>

      <div className="lc-cam-bar">
        <button type="button" className="lc-round" onClick={onClose} aria-label="Close the camera">
          <Close />
        </button>
        {shot ? (
          <>
            <button type="button" className="lw-chip" onClick={() => setShot(null)}>
              Retake
            </button>
            <button type="button" className="lw-chip solid" onClick={() => (onShot(shot.blob), onClose())} autoFocus>
              Use photo
            </button>
          </>
        ) : (
          <button ref={shutterRef} type="button" className={`lc-shutter${firing ? " firing" : ""}`} onClick={fire} disabled={!!err} aria-label="Take the photo">
            <span className="sun" />
            <span className="moon" />
          </button>
        )}
        <button
          type="button"
          className="lc-round"
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          disabled={!!shot || cams < 2}
          aria-label="Switch camera"
          style={{ visibility: shot ? "hidden" : undefined }}
        >
          <Flip />
        </button>
      </div>
    </div>
  );
}

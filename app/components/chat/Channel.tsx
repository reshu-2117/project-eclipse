"use client";

// Channel 17, open: a proper chat, lit like the rest of Project Eclipse. Your messages are amber lantern glass,
// everyone else's frost glass in their own colour, over a live sky and the curve of Eclipse-01.
//
// What it does, and how:
// - Tap (or click) a message to focus it: the rest of the chat dims, reactions rise above it and its actions
//   open below (reply, react, copy, save, edit, unsend, info). Right-click does the same on a computer, and
//   hovering shows quick react and reply buttons.
// - Swipe a message to the right to reply. Double-tap to send it a heart.
// - One reaction per person per message, like WhatsApp: choosing another replaces it, choosing yours again
//   takes it back. Tap the reactions under a message to see who sent which.
// - Photos (taken there and then, picked, pasted or dropped) and files up to 3 MB. Photos open full screen.
// - Ticks: a clock while it's on its way, one tick once it's on the relay, two amber ticks once someone else
//   has seen it. "Transmitting…" shows while someone is typing.
// - Scroll up and an arrow appears that takes you straight back down; new messages that arrive while you're
//   up there count up on it in ember red, and a divider marks where they start.
// - The screenshot shield still blurs everything until you hold it, photos included, and covers the whole
//   channel when the page loses focus.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Corona from "../Corona";
import Starfield from "../Starfield";
import Camera from "./Camera";
import Lightbox, { type Shot } from "./Lightbox";
import { Alert, Camera as CamIcon, Clip, Clock, Close, Copy, Doc, Down, Download, Eye, ImageIcon, Info, Lock, Pencil, Plus, Reply, Send, Smile, Tick, Ticks, Undo } from "./icons";
import { deviceSecret, extOf, fmtBytes, prepare, type Prepared } from "./media";

// ---------- what the server sends ----------
export type Attach = { id: string; kind: "image" | "file"; name: string; type: string; size: number; w?: number; h?: number; thumb?: string };
export type Reaction = { e: string; by: string; name: string };
export type Note = { id: string; name: string; text: string; at: number; editedAt?: number; replyTo?: string; att?: Attach; rx?: Reaction[] };
export type Presence = { by: string; name: string; typing: boolean; seen: number };
export type ListReply = {
  notes?: Note[];
  ready?: boolean;
  error?: string;
  locked?: boolean;
  setup?: boolean;
  same?: boolean;
  ver?: number;
  presence?: Presence[];
  me?: string | null;
};

const passHeader = (pass: string) => ({ "x-channel-key": encodeURIComponent(pass.trim()), "x-device": deviceSecret() });

export async function fetchNotes(pass: string, ver?: number) {
  const r = await fetch(`/api/notes${ver !== undefined ? `?v=${ver}` : ""}`, { cache: "no-store", headers: passHeader(pass) });
  return { status: r.status, d: (await r.json()) as ListReply };
}

// ---------- constants ----------
const NAME_MAX = 40;
const TEXT_MAX = 1200;
const NAME_KEY = "eclipse:my-name";
const KEYS_KEY = "eclipse:my-keys"; // message id -> the secret that lets this browser edit or unsend it
const SHIELD_KEY = "eclipse:shield";
const POLL_MS = 3_000; // nothing happening
const POLL_LIVE_MS = 900; // a conversation is going on: someone typing, or a message in the last minute
const LIVE_FOR_MS = 60_000;
const SEND_TRIES = 8;
const GROUP_MS = 5 * 60_000;
const TRAY_MAX = 10;
const QUICK = ["❤️", "👍", "😂", "😮", "😢", "🙏"];
const MORE = [
  "🔥", "✨", "🌙", "☀️", "🌑", "🌕", "⭐", "🚀", "🛰️", "🪐", "🌌", "💫",
  "😍", "🥹", "🥰", "😘", "😊", "🤗", "🤩", "😎", "🤔", "😴", "😭", "😡",
  "🤯", "😱", "🥳", "🙌", "👏", "💪", "🤝", "👀", "💯", "✅", "❌", "💔",
  "💛", "🧡", "🩵", "💜", "🎉", "🎂", "🍕", "☕", "🌸", "🌧️", "🌊", "🏔️",
];

// Your own messages burn amber. Everyone else gets their own light, in the order they first wrote.
const MINE = "#ffb547";
const OTHERS = ["#7fd4e8", "#ff8a5b", "#b9a7ff", "#8fe3a8", "#ffd08a"];

const norm = (name: string) => name.trim().toLowerCase();
const dayKey = (at: number) => new Date(at).toDateString();
function dayLabel(at: number) {
  const d = new Date(at);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const longTime = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function readJSON<T>(k: string, fallback: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g;
function linkify(text: string): ReactNode[] {
  return text.split(URL_RE).map((part, i) =>
    i % 2 ? (
      <a key={i} href={part} target="_blank" rel="noopener noreferrer" onPointerDown={(e) => e.stopPropagation()}>
        {part}
      </a>
    ) : (
      part
    ),
  );
}
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u{1f3fb}-\u{1f3ff}]|\s){1,24}$/u;
function bigEmoji(text: string) {
  if (!text || !EMOJI_ONLY.test(text)) return false;
  const n = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text.replace(/\s/g, ""))].length;
  return n >= 1 && n <= 3;
}
const snippet = (n: Note) => (n.text ? n.text.slice(0, 90) : n.att?.kind === "image" ? "Photo" : n.att ? n.att.name : "");

/** A Lantern: a small lit orb on its own tilted orbit. Each person is one. */
export function Orb({ name, color, size = "md" }: { name: string; color: string; size?: "sm" | "md" | "xs" }) {
  return (
    <span className={`lw-orb lw-orb-${size}`} style={{ "--who": color } as CSSProperties} aria-hidden="true">
      <i />
      <b>{name.trim().charAt(0).toUpperCase()}</b>
    </span>
  );
}

/** A photo in the chat: its blurred preview at once, the real thing once it scrolls near. */
function Photo({ att, url, want, onOpen }: { att: Attach; url?: string; want: (a: Attach) => void; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || url) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && want(att), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [att, url, want]);
  const ratio = att.w && att.h ? Math.max(0.5, Math.min(2.2, att.w / att.h)) : 4 / 3;
  return (
    <button
      ref={ref}
      type="button"
      className={`lw-photo${loaded ? " loaded" : ""}`}
      style={{ aspectRatio: String(ratio) }}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label="Open photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {att.thumb && <img className="lw-photo-thumb" src={att.thumb} alt="" aria-hidden="true" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img className="lw-photo-img" src={url} alt="" onLoad={() => setLoaded(true)} draggable={false} />}
      {!loaded && <span className="lw-photo-scan" aria-hidden="true" />}
    </button>
  );
}

// id and key are chosen here, once per message, so every retry is the same message to the server: one that
// already landed comes back as itself instead of being posted twice.
type Pending = { tmp: string; id: string; key: string; text: string; at: number; replyTo?: string; item?: Prepared; progress: number; error?: string };

function newKey() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Thrown for answers that sending again can't fix (a refused message), so the retry loop stops at once. */
class Refused extends Error {}

type Props = {
  pass: string;
  initial: ListReply;
  arriving: boolean;
  onLock: () => void;
  onRefused: (status: number, d: ListReply) => void;
};

export default function Channel({ pass, initial, arriving, onLock, onRefused }: Props) {
  const [notes, setNotes] = useState<Note[]>(initial.notes ?? []);
  const [ver, setVer] = useState(initial.ver ?? 0);
  const [presence, setPresence] = useState<Presence[]>(initial.presence ?? []);
  const [me, setMe] = useState<string | null>(initial.me ?? null);
  const [ready, setReady] = useState(initial.ready !== false);
  const [myName, setMyName] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem(NAME_KEY) ?? ""));
  const [nameDraft, setNameDraft] = useState(myName);
  const [askName, setAskName] = useState(!myName);
  const [text, setText] = useState("");
  const [trap, setTrap] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>(() => (typeof window === "undefined" ? {} : readJSON(KEYS_KEY, {})));
  const [shield, setShield] = useState(() => (typeof window === "undefined" ? true : readJSON(SHIELD_KEY, true)));
  const [held, setHeld] = useState<string | null>(null);
  const [veiled, setVeiled] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [pulseKey, setPulseKey] = useState(0);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // focus mode
  const [sel, setSel] = useState<string | null>(null);
  const [panel, setPanel] = useState<"menu" | "more" | "info" | "unsend">("menu");
  const [sheet, setSheet] = useState<{ id: string; tab: string } | null>(null);
  const [swipe, setSwipe] = useState<{ id: string; dx: number } | null>(null);
  const [burst, setBurst] = useState<{ id: string; e: string; k: number } | null>(null);
  const [flashId, setFlashId] = useState<string | null>(null);
  // composer
  const [replyTo, setReplyTo] = useState<Note | null>(null);
  const [tray, setTray] = useState<Prepared[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [pending, setPending] = useState<Pending[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  // media
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<number | null>(null);
  // scrolling
  const [showDown, setShowDown] = useState(false);
  const [unread, setUnread] = useState(0);
  const [firstUnread, setFirstUnread] = useState<string | null>(null);

  const threadRef = useRef<HTMLOListElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const pickPhoto = useRef<HTMLInputElement>(null);
  const pickFile = useRef<HTMLInputElement>(null);
  const pickCapture = useRef<HTMLInputElement>(null);
  const verRef = useRef(ver);
  const notesRef = useRef(notes);
  const stick = useRef(true); // pinned to the newest message
  const loadingRef = useRef(new Set<string>());
  const gesture = useRef<{ id: string; x: number; y: number; t: number; swiping: boolean; moved: boolean } | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const typingSent = useRef(0);
  const seenSent = useRef(0);
  const urlsRef = useRef(urls);
  const presenceRef = useRef<Presence[]>([]);
  const activeRef = useRef(0); // when this person last sent something
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    verRef.current = ver;
    notesRef.current = notes;
    urlsRef.current = urls;
    presenceRef.current = presence;
  });

  const flash = useCallback((kind: "ok" | "err", msg: string) => setStatus({ kind, msg }), []);
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), status.kind === "ok" ? 2600 : 6000);
    return () => clearTimeout(t);
  }, [status]);

  const headers = useCallback(() => ({ "Content-Type": "application/json", ...passHeader(pass) }), [pass]);

  const markFresh = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setFresh((f) => new Set([...f, ...ids]));
    setTimeout(() => {
      setFresh((f) => {
        const n = new Set(f);
        ids.forEach((id) => n.delete(id));
        return n;
      });
    }, 1400);
  }, []);

  // ---------- who is who ----------
  const meName = norm(myName);
  const isMine = useCallback((n: Note) => Boolean(keys[n.id]) || (meName !== "" && norm(n.name) === meName), [keys, meName]);

  // ---------- staying in sync ----------
  const apply = useCallback(
    (d: ListReply) => {
      if (d.presence) setPresence(d.presence);
      if (d.me !== undefined) setMe(d.me ?? null);
      if (d.ver !== undefined) setVer(d.ver);
      if (d.same || !d.notes) return;
      const list = d.notes;
      const had = new Set(notesRef.current.map((n) => n.id));
      const added = list.filter((n) => !had.has(n.id));
      markFresh(added.map((n) => n.id));
      const theirs = added.filter((n) => !isMine(n));
      if (theirs.length && !stick.current) {
        setUnread((u) => u + theirs.length);
        setFirstUnread((f) => f ?? theirs[0].id);
      }
      setNotes(list);
      setReady(d.ready !== false);
    },
    [markFresh, isMine],
  );

  // Polls fast while a conversation is going, slowly when it's quiet, and at once when the tab comes back or
  // a message has just been sent. One poll at a time, and an answer older than what's on screen is ignored.
  const pollNow = useRef<() => void>(() => {});
  useEffect(() => {
    let live = true;
    let busy = false;
    let again = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const delay = () => {
      const lastAt = notesRef.current[notesRef.current.length - 1]?.at ?? 0;
      const active = Date.now() - Math.max(lastAt, activeRef.current) < LIVE_FOR_MS || presenceRef.current.some((p) => p.typing);
      return active ? POLL_LIVE_MS : POLL_MS;
    };
    const tick = async () => {
      clearTimeout(t);
      if (busy) {
        again = true;
        return;
      }
      if (document.visibilityState === "visible") {
        busy = true;
        try {
          const asked = verRef.current;
          const { status: s, d } = await fetchNotes(pass, asked);
          if (!live) return;
          if (s === 401) return onRefused(s, d);
          if (s === 200 && !(typeof d.ver === "number" && d.ver < verRef.current)) apply(d);
        } catch {
        } finally {
          busy = false;
        }
      }
      if (!live) return;
      if (again) {
        again = false;
        t = setTimeout(tick, 0);
      } else t = setTimeout(tick, delay());
    };
    pollNow.current = () => void tick();
    const onVis = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    t = setTimeout(tick, POLL_LIVE_MS);
    return () => {
      live = false;
      clearTimeout(t);
      pollNow.current = () => {};
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
    };
  }, [pass, apply, onRefused]);

  const sendPresence = useCallback(
    (typing: boolean) => {
      if (!myName) return;
      fetch("/api/notes/presence", { method: "POST", headers: headers(), body: JSON.stringify({ name: myName, typing, seen: seenSent.current }) }).catch(() => {});
    },
    [headers, myName],
  );

  // Tell the others how far you've read, whenever a newer message is on screen
  useEffect(() => {
    const latest = notes[notes.length - 1]?.at ?? 0;
    if (!latest || latest <= seenSent.current || !stick.current || document.visibilityState !== "visible") return;
    seenSent.current = latest;
    sendPresence(typingSent.current > 0);
  }, [notes, showDown, sendPresence]);

  // ---------- scrolling ----------
  useLayoutEffect(() => {
    const el = threadRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [notes.length, pending.length, presence]);

  const onScroll = () => {
    const el = threadRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = dist < 80;
    setShowDown(dist > 240);
    if (stick.current && unread) {
      setUnread(0);
      setTimeout(() => setFirstUnread(null), 5000);
      const latest = notesRef.current[notesRef.current.length - 1]?.at ?? 0;
      if (latest > seenSent.current) {
        seenSent.current = latest;
        sendPresence(false);
      }
    }
  };

  const jumpDown = () => {
    const el = threadRef.current;
    if (!el) return;
    const far = el.scrollHeight - el.scrollTop - el.clientHeight > 3000;
    el.scrollTo({ top: el.scrollHeight, behavior: far || window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    stick.current = true;
    setUnread(0);
  };

  const jumpTo = (id: string) => {
    const el = document.getElementById(`m-${id}`);
    if (!el) return flash("err", "That message isn't on the channel any more.");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlashId(id);
    setTimeout(() => setFlashId((f) => (f === id ? null : f)), 1600);
  };

  // ---------- the shield ----------
  useEffect(() => {
    if (!shield) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const hide = () => setVeiled(true);
    const show = () => document.visibilityState === "visible" && document.hasFocus() && setVeiled(false);
    const onKey = (e: globalThis.KeyboardEvent) => {
      const snap = e.key === "PrintScreen" || (e.metaKey && e.shiftKey && ["3", "4", "5", "s", "S"].includes(e.key));
      if (!snap) return;
      setVeiled(true);
      setHeld(null);
      clearTimeout(t);
      t = setTimeout(show, 2500);
      if (e.key === "PrintScreen") navigator.clipboard?.writeText("").catch(() => {});
    };
    const vis = () => (document.visibilityState === "hidden" ? hide() : show());
    window.addEventListener("blur", hide);
    window.addEventListener("focus", show);
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", show);
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, [shield]);

  function toggleShield() {
    const next = !shield;
    setShield(next);
    setVeiled(false);
    localStorage.setItem(SHIELD_KEY, JSON.stringify(next));
  }

  // Esc backs out of whatever is open, one layer at a time
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || lightbox !== null || camOpen) return;
      if (sheet) setSheet(null);
      else if (sel) setSel(null);
      else if (attachOpen) setAttachOpen(false);
      else if (replyTo) setReplyTo(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheet, sel, attachOpen, replyTo, lightbox, camOpen]);

  // ---------- files ----------
  const want = useCallback(
    (att: Attach) => {
      if (urlsRef.current[att.id] || loadingRef.current.has(att.id)) return;
      loadingRef.current.add(att.id);
      fetch(`/api/notes/file?id=${att.id}`, { headers: passHeader(pass) })
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((b) => setUrls((u) => ({ ...u, [att.id]: URL.createObjectURL(b) })))
        .catch(() => loadingRef.current.delete(att.id));
    },
    [pass],
  );
  useEffect(() => () => Object.values(urlsRef.current).forEach((u) => URL.revokeObjectURL(u)), []);

  async function save(att: Attach) {
    try {
      let url = urls[att.id];
      if (!url) {
        const r = await fetch(`/api/notes/file?id=${att.id}`, { headers: passHeader(pass) });
        if (!r.ok) throw new Error();
        url = URL.createObjectURL(await r.blob());
        setUrls((u) => ({ ...u, [att.id]: url! }));
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = att.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      flash("err", "Couldn't download that. Try again.");
    }
  }

  async function stage(files: File[] | FileList | null) {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    if (askName) return flash("err", "Add your name first, then attach.");
    const room = TRAY_MAX - tray.length;
    if (room <= 0) return flash("err", `Up to ${TRAY_MAX} at a time.`);
    setPreparing((p) => p + Math.min(room, list.length));
    for (const f of list.slice(0, room)) {
      try {
        const p = await prepare(f, f.name || "photo");
        setTray((t) => [...t, p]);
      } catch (e) {
        flash("err", e instanceof Error ? e.message : "Couldn't attach that.");
      } finally {
        setPreparing((p) => p - 1);
      }
    }
    requestAnimationFrame(() => boxRef.current?.focus());
  }

  function unstage(i: number) {
    setTray((t) => {
      const p = t[i];
      if (p?.preview) URL.revokeObjectURL(p.preview);
      return t.filter((_, j) => j !== i);
    });
  }

  function openCamera() {
    setAttachOpen(false);
    if (window.matchMedia("(pointer: coarse)").matches) pickCapture.current?.click();
    else setCamOpen(true);
  }

  // ---------- sending ----------
  function remember(next: Record<string, string>) {
    setKeys(next);
    localStorage.setItem(KEYS_KEY, JSON.stringify(next));
  }

  function saveName() {
    const n = nameDraft.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
    if (!n) return flash("err", "Add your name first, so everyone knows who wrote it.");
    setMyName(n);
    setNameDraft(n);
    setAskName(false);
    setStatus(null);
    localStorage.setItem(NAME_KEY, n);
    requestAnimationFrame(() => boxRef.current?.focus());
  }

  function grow(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }

  function post(body: unknown, onProgress: (p: number) => void): Promise<{ status: number; retryAfter: string | null; d: { note?: Note; key?: string; error?: string } }> {
    return new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      x.open("POST", "/api/notes");
      for (const [k, v] of Object.entries(headers())) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => {
        let d = {};
        try {
          d = JSON.parse(x.responseText);
        } catch {}
        ok({ status: x.status, retryAfter: x.getResponseHeader("Retry-After"), d });
      };
      const lost = () => no(new Error("Couldn't reach the channel. Check the connection and try again."));
      x.onerror = lost;
      x.onabort = lost;
      x.ontimeout = lost;
      const json = JSON.stringify(body);
      // a stalled connection never hangs a message: 6 s, plus time for an attachment at a slow ~50 KB/s
      x.timeout = 6_000 + Math.ceil(json.length / 50);
      x.send(json);
    });
  }

  async function deliver(p: Pending) {
    setPending((list) => list.map((x) => (x.tmp === p.tmp ? { ...x, error: undefined, progress: 0 } : x)));
    const att = p.item ? { name: p.item.name, type: p.item.type, data: p.item.data, w: p.item.w, h: p.item.h, thumb: p.item.thumb } : undefined;
    const body = { id: p.id, key: p.key, name: myName, text: p.text, replyTo: p.replyTo, att, website: trap };
    let lastErr = "Couldn't send it. Try again.";
    try {
      for (let attempt = 0; attempt < SEND_TRIES; attempt++) {
        if (attempt) {
          setPending((list) => list.map((x) => (x.tmp === p.tmp ? { ...x, progress: 0 } : x)));
        }
        let res: Awaited<ReturnType<typeof post>> | null = null;
        try {
          res = await post(body, (v) => setPending((list) => list.map((x) => (x.tmp === p.tmp ? { ...x, progress: v } : x))));
        } catch (err) {
          lastErr = err instanceof Error ? err.message : lastErr;
        }
        if (res) {
          const { status: s, d } = res;
          if (s === 401) {
            onLock();
            return;
          }
          if (s >= 200 && s < 300 && d.note && d.key) {
            const note = d.note;
            setKeys((k) => {
              const next = { ...k, [note.id]: d.key! };
              localStorage.setItem(KEYS_KEY, JSON.stringify(next));
              return next;
            });
            if (p.item?.preview && note.att) {
              // show the photo you just sent from memory, instead of downloading it again
              const preview = p.item.preview;
              setUrls((u) => ({ ...u, [note.att!.id]: preview }));
            }
            markFresh([note.id]);
            stick.current = true;
            activeRef.current = Date.now();
            setNotes((n) => (n.some((x) => x.id === note.id) ? n : [...n, note]));
            setPending((list) => list.filter((x) => x.tmp !== p.tmp));
            pollNow.current();
            return;
          }
          lastErr = d.error || lastErr;
          // a message the server refused (too long, bad file, relay full…) won't go through by sending it again
          if (s >= 400 && s < 500 && s !== 408 && s !== 429) throw new Refused(lastErr);
          if (s === 429) {
            const wait = Number(res.retryAfter) || 2;
            await sleep(Math.min(wait, 15) * 1000);
            continue;
          }
        }
        // dropped connection, timeout or a server hiccup: back off a little and send the same message again
        await sleep(Math.min(400 * 2 ** attempt, 6_000) + Math.random() * 250);
      }
      throw new Error(lastErr);
    } catch (err) {
      setPending((list) => list.map((x) => (x.tmp === p.tmp ? { ...x, error: err instanceof Error ? err.message : "Couldn't send it." } : x)));
    }
  }

  // Back online: anything that gave up while the connection was gone goes out again by itself
  const pendingRef = useRef(pending);
  useEffect(() => {
    pendingRef.current = pending;
  });
  const retryFailed = useRef<() => void>(() => {});
  retryFailed.current = () => pendingRef.current.filter((x) => x.error).forEach(enqueue);
  useEffect(() => {
    const on = () => retryFailed.current();
    window.addEventListener("online", on);
    return () => window.removeEventListener("online", on);
  }, []);

  /** Messages go out one after another, in the order they were written. */
  function enqueue(p: Pending) {
    queueRef.current = queueRef.current.then(() => deliver(p)).catch(() => {});
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (askName) return saveName();
    const caption = text.trim();
    if ((!caption && !tray.length) || preparing) return;
    if (!ready) return flash("err", "Messages can't be saved yet: storage isn't connected.");
    const items: (Prepared | undefined)[] = tray.length ? tray : [undefined];
    const now = Date.now();
    const batch: Pending[] = items.map((item, i) => ({
      tmp: `${now}-${i}-${Math.random().toString(36).slice(2)}`,
      id: newId(),
      key: newKey(),
      text: i === 0 ? caption : "",
      at: now + i,
      replyTo: i === 0 ? replyTo?.id : undefined,
      item,
      progress: 0,
    }));
    setText("");
    setTray([]);
    setReplyTo(null);
    setFirstUnread(null);
    setPulseKey((k) => k + 1);
    if (typingSent.current) {
      typingSent.current = 0;
      sendPresence(false);
    }
    stick.current = true;
    setPending((list) => [...list, ...batch]);
    requestAnimationFrame(() => {
      grow(boxRef.current);
      boxRef.current?.focus();
    });
    activeRef.current = now;
    for (const p of batch) enqueue(p);
  }

  function onType(v: string) {
    setText(v);
    const now = Date.now();
    if (v.trim() && now - typingSent.current > 3000) {
      typingSent.current = now;
      sendPresence(true);
    } else if (!v.trim() && typingSent.current) {
      typingSent.current = 0;
      sendPresence(false);
    }
  }

  function onComposerKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  async function saveEdit() {
    if (!editing || busyId) return;
    const t = editing.text.trim();
    const before = notes.find((n) => n.id === editing.id);
    if (!t && !before?.att) return flash("err", "A message can't be empty. Use Unsend to remove it.");
    if (before && before.text === t) return setEditing(null);
    setBusyId(editing.id);
    try {
      const r = await fetch("/api/notes", { method: "PATCH", headers: headers(), body: JSON.stringify({ id: editing.id, key: keys[editing.id], text: t }) });
      if (r.status === 401) return onLock();
      const d = (await r.json()) as { note?: Note; error?: string };
      if (!r.ok || !d.note) throw new Error(d.error || "Couldn't save the edit.");
      const note = d.note;
      setNotes((n) => n.map((x) => (x.id === note.id ? { ...note, rx: x.rx } : x)));
      markFresh([note.id]);
      setEditing(null);
      flash("ok", "Edited.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Couldn't save the edit.");
    } finally {
      setBusyId(null);
    }
  }

  async function unsend(id: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      const r = await fetch("/api/notes", { method: "DELETE", headers: headers(), body: JSON.stringify({ id, key: keys[id] }) });
      if (r.status === 401) return onLock();
      const d = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok && r.status !== 404) throw new Error(d.error || "Couldn't unsend it.");
      const next = { ...keys };
      delete next[id];
      remember(next);
      setSel(null);
      // it scatters into light first, then leaves the thread
      setLeaving((l) => new Set(l).add(id));
      setTimeout(() => {
        setNotes((n) => n.filter((x) => x.id !== id));
        setLeaving((l) => {
          const s = new Set(l);
          s.delete(id);
          return s;
        });
      }, 460);
      flash("ok", "Unsent. It's gone for everyone.");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Couldn't unsend it.");
    } finally {
      setBusyId(null);
    }
  }

  // ---------- reactions ----------
  async function react(n: Note, e: string) {
    const mineNow = n.rx?.find((r) => r.by === me)?.e;
    const next = mineNow === e ? "" : e;
    const by = me ?? "me";
    const swap = (list: Note[]) =>
      list.map((x) =>
        x.id === n.id ? { ...x, rx: [...(x.rx ?? []).filter((r) => r.by !== by), ...(next ? [{ e: next, by, name: myName || "You" }] : [])] } : x,
      );
    setNotes(swap);
    setSel(null);
    setSheet(null);
    if (next) setBurst({ id: n.id, e: next, k: Date.now() });
    try {
      const r = await fetch("/api/notes/react", { method: "POST", headers: headers(), body: JSON.stringify({ id: n.id, e: next, name: myName || "Someone" }) });
      if (r.status === 401) return onLock();
      const d = (await r.json()) as { ok?: boolean; me?: string; error?: string };
      if (!r.ok) throw new Error(d.error || "Couldn't react to that.");
      if (d.me) setMe(d.me);
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Couldn't react to that.");
      verRef.current = -1; // the next poll brings the truth back
    }
  }

  function startReply(n: Note) {
    setReplyTo(n);
    setSel(null);
    if (navigator.vibrate) navigator.vibrate(10);
    requestAnimationFrame(() => boxRef.current?.focus());
  }

  async function copy(n: Note) {
    try {
      await navigator.clipboard.writeText(n.text);
      flash("ok", "Copied.");
    } catch {
      flash("err", "Couldn't copy that.");
    }
    setSel(null);
  }

  function focusMsg(id: string) {
    setSel((s) => (s === id ? null : id));
    setPanel("menu");
    setSheet(null);
    // bring the whole of it into view: the actions below, then the reactions above, which matter more
    setTimeout(() => {
      const row = document.getElementById(`m-${id}`);
      row?.querySelector(".lw-menu")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      row?.querySelector(".lw-rxbar")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 30);
  }

  // ---------- gestures on a message: tap to focus, double-tap to heart, swipe right to reply, hold to read ----------
  const onDown = (n: Note, e: RPointerEvent<HTMLDivElement>) => {
    if (editing?.id === n.id || e.button > 0) return;
    gesture.current = { id: n.id, x: e.clientX, y: e.clientY, t: Date.now(), swiping: false, moved: false };
    if (shield) setHeld(n.id);
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) g.moved = true;
    if (!g.swiping && dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      g.swiping = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (g.swiping) setSwipe({ id: g.id, dx: dx < 0 ? 0 : dx < 64 ? dx : 64 + (dx - 64) * 0.25 });
  };
  const onUp = (n: Note) => {
    const g = gesture.current;
    gesture.current = null;
    setHeld(null);
    if (!g) return;
    if (g.swiping) {
      if ((swipe?.dx ?? 0) >= 60) startReply(n);
      setSwipe(null);
      return;
    }
    if (g.moved || Date.now() - g.t > 450) return; // a hold to read, or a scroll
    const now = Date.now();
    if (lastTap.current?.id === n.id && now - lastTap.current.t < 300) {
      lastTap.current = null;
      setSel(null);
      react(n, "❤️");
      return;
    }
    lastTap.current = { id: n.id, t: now };
    focusMsg(n.id);
  };
  const onCancel = () => {
    gesture.current = null;
    setHeld(null);
    setSwipe(null);
  };

  // ---------- derived ----------
  const others: string[] = [];
  for (const n of notes) if (!isMine(n) && !others.includes(norm(n.name))) others.push(norm(n.name));
  const lightOf = (n: { name: string } & Partial<Note>) =>
    "id" in n && n.id && isMine(n as Note) ? MINE : OTHERS[Math.max(0, others.indexOf(norm(n.name))) % OTHERS.length];
  const senders = new Set(notes.map((n) => norm(n.name))).size;
  const byId = new Map(notes.map((n) => [n.id, n]));
  const typing = presence.filter((p) => p.typing && p.by !== me && p.name && norm(p.name) !== meName);
  const seenBy = (n: Note) => presence.filter((p) => p.by !== me && p.seen >= n.at && p.name && norm(p.name) !== meName).map((p) => p.name);
  const charge = Math.min(1, (text.trim().length + tray.length * 40) / 60);
  const left = TEXT_MAX - text.length;
  const sameGroup = (a?: Note, b?: Note) =>
    !!a && !!b && dayKey(a.at) === dayKey(b.at) && norm(a.name) === norm(b.name) && Math.abs(b.at - a.at) < GROUP_MS && !b.replyTo;
  const shots: Shot[] = notes
    .filter((n) => n.att?.kind === "image")
    .map((n) => ({ id: n.id, url: urls[n.att!.id] ?? null, thumb: n.att!.thumb, w: n.att!.w, h: n.att!.h, name: n.att!.name, size: fmtBytes(n.att!.size), by: isMine(n) ? "You" : n.name, at: n.at, caption: n.text }));
  const openShot = (n: Note) => {
    want(n.att!);
    shots.forEach((s) => {
      const a = byId.get(s.id)?.att;
      if (a) want(a);
    });
    setLightbox(shots.findIndex((s) => s.id === n.id));
  };

  const quote = (orig: Note | undefined, onClick?: () => void) => (
    <span
      className="lw-quote"
      style={{ "--q": orig ? lightOf(orig) : "#7a8ba3" } as CSSProperties}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      onPointerDown={(e) => onClick && e.stopPropagation()}
      onKeyDown={(e) => onClick && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onClick())}
    >
      <span className="lw-quote-text">
        <b>{orig ? (isMine(orig) ? "You" : orig.name) : "Unsent"}</b>
        <span>
          {orig ? (
            <>
              {orig.att?.kind === "image" && <ImageIcon size={12} />}
              {orig.att?.kind === "file" && <Doc size={12} />} {snippet(orig)}
            </>
          ) : (
            "The original transmission was unsent."
          )}
        </span>
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {orig?.att?.kind === "image" && orig.att.thumb && <img src={urls[orig.att.id] ?? orig.att.thumb} alt="" />}
    </span>
  );

  // ---------- one message ----------
  const renderNote = (n: Note, i: number, list: Note[]) => {
    const prev = list[i - 1];
    const next = list[i + 1];
    const newDay = !prev || dayKey(prev.at) !== dayKey(n.at);
    const joinPrev = sameGroup(prev, n);
    const joinNext = sameGroup(n, next);
    const pos = joinPrev ? (joinNext ? "mid" : "last") : joinNext ? "first" : "solo";
    const mine = isMine(n);
    const canChange = Boolean(keys[n.id]);
    const isEditing = editing?.id === n.id;
    const focused = sel === n.id;
    const hidden = shield && held !== n.id && !isEditing && !focused;
    const big = !n.att && !n.replyTo && bigEmoji(n.text);
    const groups = new Map<string, Reaction[]>();
    for (const r of n.rx ?? []) groups.set(r.e, [...(groups.get(r.e) ?? []), r]);
    const rxSorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
    const myRx = n.rx?.find((r) => r.by === me)?.e;
    const seen = mine ? seenBy(n) : [];
    const dx = swipe?.id === n.id ? swipe.dx : 0;
    const style = { "--who": lightOf(n), "--i": Math.max(0, Math.min(14, list.length - 1 - i)), "--dx": `${dx}px` } as CSSProperties;
    const cls = [
      "lw-msg",
      mine ? "mine" : "theirs",
      `g-${pos}`,
      isEditing ? "editing" : "",
      fresh.has(n.id) ? "fresh" : "",
      leaving.has(n.id) ? "leaving" : "",
      focused ? "focused" : "",
      flashId === n.id ? "flash" : "",
      rxSorted.length ? "has-rx" : "",
      big ? "big" : "",
      n.att?.kind === "image" ? "has-photo" : "",
      dx ? "swiping" : "",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <li key={n.id} className={`lw-row${focused ? " sel" : ""}`} id={`m-${n.id}`}>
        {newDay && (
          <div className="lw-day">
            <span>{dayLabel(n.at)}</span>
          </div>
        )}
        {firstUnread === n.id && (
          <div className="lw-unread" role="note">
            <span>{unread > 0 ? `${unread} new ${unread === 1 ? "transmission" : "transmissions"}` : "New transmissions"}</span>
          </div>
        )}
        <div className={cls} style={style}>
          <span className="lw-orb-slot">{(pos === "solo" || pos === "last") && <Orb name={n.name} color={lightOf(n)} />}</span>
          <div className="lw-stack">
            {(pos === "solo" || pos === "first") && (
              <div className="lw-who">
                <b>{n.name}</b>
                {mine && <span className="lw-you">you</span>}
              </div>
            )}
            <div className="lw-bwrap">
              <span className="lw-swipe-cue" aria-hidden="true" style={{ opacity: Math.min(1, dx / 60), transform: `scale(${0.6 + Math.min(1, dx / 60) * 0.4})` }}>
                <Reply size={16} />
              </span>
              {focused && (
                <div className="lw-rxbar" role="toolbar" aria-label="React">
                  {panel === "more" ? (
                    <div className="lw-rxgrid">
                      {[...QUICK, ...MORE].map((e) => (
                        <button key={e} type="button" className={myRx === e ? "on" : undefined} onClick={() => react(n, e)} aria-label={`React ${e}`}>
                          {e}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <>
                      {QUICK.map((e, k) => (
                        <button key={e} type="button" className={myRx === e ? "on" : undefined} style={{ "--k": k } as CSSProperties} onClick={() => react(n, e)} aria-label={`React ${e}`}>
                          {e}
                        </button>
                      ))}
                      <button type="button" className="more" style={{ "--k": 6 } as CSSProperties} onClick={() => setPanel("more")} aria-label="More reactions">
                        <Plus size={16} />
                      </button>
                    </>
                  )}
                </div>
              )}
              <div
                className={`lw-bubble${hidden ? " blurred" : ""}`}
                tabIndex={isEditing ? undefined : 0}
                onPointerDown={(e) => onDown(n, e)}
                onPointerMove={onMove}
                onPointerUp={() => onUp(n)}
                onPointerCancel={onCancel}
                onPointerLeave={() => !gesture.current?.swiping && setHeld(null)}
                onContextMenu={(e) => {
                  if (isEditing) return;
                  e.preventDefault();
                  focusMsg(n.id);
                }}
                onKeyDown={(e) => {
                  if (isEditing || e.target !== e.currentTarget) return;
                  if (e.key === "Enter") {
                    e.preventDefault();
                    focusMsg(n.id);
                  }
                  if (e.key === " " && shield) {
                    e.preventDefault();
                    setHeld(n.id);
                  }
                  if (e.key.toLowerCase() === "r") {
                    e.preventDefault();
                    startReply(n);
                  }
                }}
                onKeyUp={(e) => e.key === " " && setHeld(null)}
                onBlur={() => setHeld(null)}
                aria-label={hidden ? `Message from ${n.name}. Press and hold to read, press Enter for actions.` : `Message from ${mine ? "you" : n.name}. Press Enter for actions, R to reply.`}
              >
                {n.replyTo && quote(byId.get(n.replyTo), byId.has(n.replyTo) ? () => jumpTo(n.replyTo!) : undefined)}
                {n.att?.kind === "image" && <Photo att={n.att} url={urls[n.att.id]} want={want} onOpen={() => openShot(n)} />}
                {n.att?.kind === "file" && (
                  <button
                    type="button"
                    className="lw-file"
                    onClick={(e) => {
                      e.stopPropagation();
                      save(n.att!);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    <span className="lw-file-ico" aria-hidden="true">
                      <Doc size={18} />
                      <b>{extOf(n.att.name)}</b>
                    </span>
                    <span className="lw-file-meta">
                      <b>{n.att.name}</b>
                      <small>
                        {fmtBytes(n.att.size)} · {extOf(n.att.name)}
                      </small>
                    </span>
                    <span className="lw-file-dl" aria-label="Download">
                      <Download size={16} />
                    </span>
                  </button>
                )}
                {isEditing ? (
                  <div className="lw-edit">
                    <textarea
                      value={editing.text}
                      maxLength={TEXT_MAX}
                      autoFocus
                      ref={(el) => grow(el)}
                      onChange={(e) => {
                        setEditing({ id: n.id, text: e.target.value });
                        grow(e.target);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setEditing(null);
                        }
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          saveEdit();
                        }
                      }}
                      aria-label="Edit your message"
                    />
                    <div className="lw-edit-actions">
                      <span>
                        <kbd>Enter</kbd> save · <kbd>Esc</kbd> cancel
                      </span>
                      <button type="button" className="lw-chip" onClick={() => setEditing(null)}>
                        Cancel
                      </button>
                      <button type="button" className="lw-chip solid" onClick={saveEdit} disabled={busyId === n.id}>
                        {busyId === n.id ? "Saving…" : "Save"}
                      </button>
                    </div>
                  </div>
                ) : (
                  n.text && <p>{linkify(n.text)}</p>
                )}
                {hidden && (
                  <span className="lw-hold">
                    <Eye /> Hold to read
                  </span>
                )}
                {burst?.id === n.id && (
                  <span className="lw-burst" key={burst.k} aria-hidden="true">
                    {burst.e}
                  </span>
                )}
              </div>
              {!isEditing && !focused && (
                <span className="lw-quick" aria-hidden="true">
                  <button type="button" tabIndex={-1} onClick={() => (focusMsg(n.id), setPanel("menu"))} title="React">
                    <Smile />
                  </button>
                  <button type="button" tabIndex={-1} onClick={() => startReply(n)} title="Reply">
                    <Reply />
                  </button>
                </span>
              )}
              {rxSorted.length > 0 && (
                <button
                  type="button"
                  className={`lw-rx${myRx ? " mine-rx" : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSheet((s) => (s?.id === n.id ? null : { id: n.id, tab: "all" }));
                  }}
                  aria-label={`Reactions: ${rxSorted.map(([e, r]) => `${e} ${r.length}`).join(", ")}. Show who reacted.`}
                >
                  {rxSorted.slice(0, 3).map(([e]) => (
                    <span key={e}>{e}</span>
                  ))}
                  {(n.rx?.length ?? 0) > 1 && <b>{n.rx!.length}</b>}
                </button>
              )}
              {sheet?.id === n.id && (
                <div className="lw-sheet" role="dialog" aria-label="Who reacted">
                  <div className="lw-sheet-tabs">
                    <button type="button" className={sheet.tab === "all" ? "on" : undefined} onClick={() => setSheet({ id: n.id, tab: "all" })}>
                      All {n.rx?.length}
                    </button>
                    {rxSorted.map(([e, r]) => (
                      <button key={e} type="button" className={sheet.tab === e ? "on" : undefined} onClick={() => setSheet({ id: n.id, tab: e })}>
                        {e} {r.length}
                      </button>
                    ))}
                    <button type="button" className="x" onClick={() => setSheet(null)} aria-label="Close">
                      <Close size={14} />
                    </button>
                  </div>
                  <ul>
                    {(n.rx ?? [])
                      .filter((r) => sheet.tab === "all" || r.e === sheet.tab)
                      .map((r) => {
                        const yours = r.by === me;
                        return (
                          <li key={r.by}>
                            <Orb name={r.name || "?"} color={yours ? MINE : OTHERS[Math.max(0, others.indexOf(norm(r.name))) % OTHERS.length]} size="xs" />
                            <span>
                              <b>{yours ? "You" : r.name || "Someone"}</b>
                              {yours && (
                                <button type="button" className="lw-link" onClick={() => react(n, r.e)}>
                                  tap to remove
                                </button>
                              )}
                            </span>
                            <i>{r.e}</i>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}
              {focused && panel !== "more" && (
                <div className="lw-menu" role="menu" aria-label="Message actions">
                  {panel === "info" ? (
                    <div className="lw-info">
                      <span>
                        <small>{mine ? "Sent" : "Received"}</small> {longTime(n.at)}
                      </span>
                      {n.editedAt && (
                        <span>
                          <small>Edited</small> {longTime(n.editedAt)}
                        </span>
                      )}
                      {mine && (
                        <span>
                          <small>Seen by</small> {seen.length ? seen.join(", ") : "No one yet"}
                        </span>
                      )}
                      {n.att && (
                        <span>
                          <small>{n.att.kind === "image" ? "Photo" : "File"}</small> {n.att.name} · {fmtBytes(n.att.size)}
                          {n.att.w ? ` · ${n.att.w}×${n.att.h}` : ""}
                        </span>
                      )}
                    </div>
                  ) : panel === "unsend" ? (
                    <div className="lw-info">
                      <span>Unsend for everyone?</span>
                      <span className="row">
                        <button type="button" className="lw-chip" onClick={() => setPanel("menu")}>
                          Keep
                        </button>
                        <button type="button" className="lw-chip danger" onClick={() => unsend(n.id)} disabled={busyId === n.id}>
                          {busyId === n.id ? "Unsending…" : "Unsend"}
                        </button>
                      </span>
                    </div>
                  ) : (
                    <>
                      <button type="button" role="menuitem" onClick={() => startReply(n)} autoFocus>
                        <Reply /> Reply
                      </button>
                      {n.text && (
                        <button type="button" role="menuitem" onClick={() => copy(n)}>
                          <Copy /> Copy
                        </button>
                      )}
                      {n.att && (
                        <button type="button" role="menuitem" onClick={() => (save(n.att!), setSel(null))}>
                          <Download size={16} /> Save {n.att.kind === "image" ? "photo" : "file"}
                        </button>
                      )}
                      {canChange && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setSel(null);
                            setEditing({ id: n.id, text: n.text });
                          }}
                        >
                          <Pencil /> {n.att ? "Edit caption" : "Edit"}
                        </button>
                      )}
                      <button type="button" role="menuitem" onClick={() => setPanel("info")}>
                        <Info /> Info
                      </button>
                      {canChange && (
                        <button type="button" role="menuitem" className="danger" onClick={() => setPanel("unsend")}>
                          <Undo /> Unsend
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="lw-meta">
              <time dateTime={new Date(n.at).toISOString()}>{clock(n.at)}</time>
              {n.editedAt && <span className="lw-edited">edited</span>}
              {mine && (
                <span className={`lw-tick${seen.length ? " seen" : ""}`} title={seen.length ? `Seen by ${seen.join(", ")}` : "Sent"} aria-label={seen.length ? `Seen by ${seen.join(", ")}` : "Sent"}>
                  {seen.length ? <Ticks /> : <Tick />}
                </span>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  };

  const renderPending = (p: Pending) => {
    const orig = p.replyTo ? byId.get(p.replyTo) : undefined;
    const it = p.item;
    const ratio = it?.w && it?.h ? Math.max(0.5, Math.min(2.2, it.w / it.h)) : 4 / 3;
    return (
      <li key={p.tmp} className="lw-row">
        <div className={`lw-msg mine g-solo pending${p.error ? " failed" : ""}${it?.kind === "image" ? " has-photo" : ""}`} style={{ "--who": MINE } as CSSProperties}>
          <span className="lw-orb-slot">
            <Orb name={myName} color={MINE} />
          </span>
          <div className="lw-stack">
            <div className="lw-bwrap">
              <div className="lw-bubble">
                {p.replyTo && quote(orig)}
                {it?.kind === "image" && (
                  <span className="lw-photo loaded" style={{ aspectRatio: String(ratio) }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {it.preview && <img className="lw-photo-img" src={it.preview} alt="" />}
                    {!p.error && (
                      <span className="lw-up" style={{ "--p": p.progress } as CSSProperties} aria-label={`Sending, ${Math.round(p.progress * 100)}%`}>
                        <svg viewBox="0 0 40 40" aria-hidden="true">
                          <circle cx="20" cy="20" r="17" />
                          <circle cx="20" cy="20" r="17" className="bar" />
                        </svg>
                        <b>{Math.round(p.progress * 100)}</b>
                      </span>
                    )}
                  </span>
                )}
                {it?.kind === "file" && (
                  <span className="lw-file">
                    <span className="lw-file-ico" aria-hidden="true">
                      <Doc size={18} />
                      <b>{extOf(it.name)}</b>
                    </span>
                    <span className="lw-file-meta">
                      <b>{it.name}</b>
                      <small>
                        {p.error ? "Not sent" : `${Math.round(p.progress * 100)}% · ${fmtBytes(it.size)}`}
                      </small>
                    </span>
                  </span>
                )}
                {p.text && <p>{linkify(p.text)}</p>}
              </div>
            </div>
            <div className="lw-meta">
              {p.error ? (
                <span className="lw-failed">
                  <Alert /> {p.error}
                  <button type="button" className="lw-chip" onClick={() => deliver(p)}>
                    Retry
                  </button>
                  <button type="button" className="lw-chip" onClick={() => setPending((l) => l.filter((x) => x.tmp !== p.tmp))}>
                    Discard
                  </button>
                </span>
              ) : (
                <span className="lw-tick" aria-label="Sending">
                  <Clock />
                </span>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  };

  const subtitle = typing.length
    ? `${typing.map((p) => p.name).join(", ")} ${typing.length === 1 ? "is" : "are"} transmitting…`
    : `${notes.length} ${notes.length === 1 ? "message" : "messages"} · ${senders} ${senders === 1 ? "voice" : "voices"}`;

  return (
    <div
      className={`lw-chan${shield ? " shielded" : ""}${veiled ? " veiled" : ""}${dropping ? " dropping" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        stage(e.dataTransfer.files);
      }}
    >
      <div className="lw-bar">
        <span className="lw-title">
          <span className="lw-glyph" aria-hidden="true" />
          <span>
            <b>Channel 17</b>
            <em className={typing.length ? "typing" : undefined}>{subtitle}</em>
          </span>
        </span>
        <span className="lw-bar-right">
          <span className="lw-live">
            <i aria-hidden="true" /> Live
          </span>
          <button
            type="button"
            className="lw-pill"
            aria-pressed={shield}
            onClick={toggleShield}
            title={shield ? "Messages stay blurred until you press and hold one" : "Turn on the screenshot shield"}
          >
            <Eye off={shield} /> <span className="lw-label">{shield ? "Shield on" : "Shield off"}</span>
          </button>
          <button type="button" className="lw-pill" onClick={onLock} title="Lock the channel again">
            <Lock /> <span className="lw-label">Lock</span>
          </button>
        </span>
      </div>

      <div className="lw-screen">
        <Starfield className="lw-stars" />
        <span className="lw-horizon" aria-hidden="true" />
        <ol
          className={`lw-thread${arriving ? " arriving" : ""}${sel ? " has-sel" : ""}`}
          ref={threadRef}
          aria-label="Messages"
          onScroll={onScroll}
          onClick={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains("lw-row") || (e.target as HTMLElement).classList.contains("lw-msg")) {
              setSel(null);
              setSheet(null);
            }
          }}
        >
          {notes.length === 0 && pending.length === 0 && (
            <li className="lw-empty">
              <span className="lw-glyph lg" aria-hidden="true" />
              <span>The channel is quiet.</span>
              <small>Say the first thing into the dark.</small>
            </li>
          )}
          {notes.map(renderNote)}
          {pending.map(renderPending)}
          {typing.length > 0 && (
            <li className="lw-row" aria-live="polite">
              <div className="lw-msg theirs g-solo lw-typing" style={{ "--who": lightOf({ name: typing[0].name }) } as CSSProperties}>
                <span className="lw-orb-slot">
                  <Orb name={typing[0].name} color={lightOf({ name: typing[0].name })} />
                </span>
                <div className="lw-stack">
                  <div className="lw-bubble">
                    <span className="lw-signal" aria-label={`${typing[0].name} is typing`}>
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                </div>
              </div>
            </li>
          )}
        </ol>

        <button
          type="button"
          className={`lw-jump${showDown ? " on" : ""}${unread ? " has-new" : ""}`}
          onClick={jumpDown}
          aria-label={unread ? `${unread} new ${unread === 1 ? "message" : "messages"}. Jump to the latest.` : "Jump to the latest message"}
          tabIndex={showDown ? 0 : -1}
        >
          <Down />
          {unread > 0 && (
            <b className="lw-badge" key={unread}>
              +{unread > 99 ? "99" : unread}
            </b>
          )}
        </button>

        <div className="lw-drop" aria-hidden="true">
          <span>
            <ImageIcon size={26} />
            Drop to attach
          </span>
        </div>

        <div className="lw-veil" aria-hidden={!veiled} onClick={() => setVeiled(false)}>
          {veiled && <Corona className="lw-veil-corona" moon={0.13} cy={0.42} power={0.9} />}
          <div className="lw-veil-text">
            <b>Totality</b>
            <small>The shield covers the channel while you&apos;re away. Click to bring the light back.</small>
          </div>
        </div>
      </div>

      <form className="lw-form" onSubmit={send} noValidate>
        {askName ? (
          <div className="lw-namebar">
            <label htmlFor="lw-name">Before you transmit, who&apos;s writing?</label>
            <div className="lw-compose">
              <input
                id="lw-name"
                type="text"
                value={nameDraft}
                maxLength={NAME_MAX}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="Your name"
                autoComplete="nickname"
                enterKeyHint="next"
                autoFocus
              />
              <button type="submit" className="lw-send" style={{ "--charge": nameDraft.trim() ? 1 : 0 } as CSSProperties} aria-label="Save name" disabled={!nameDraft.trim()}>
                <Send />
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="lw-as">
              <Orb name={myName} color={MINE} size="sm" />
              <span>
                Transmitting as <b>{myName}</b>
              </span>
              <button type="button" className="lw-link" onClick={() => setAskName(true)}>
                change
              </button>
            </div>

            {replyTo && (
              <div className="lw-replying">
                <Reply size={16} />
                {quote(replyTo, () => jumpTo(replyTo.id))}
                <button type="button" className="lc-round sm" onClick={() => setReplyTo(null)} aria-label="Cancel reply">
                  <Close size={14} />
                </button>
              </div>
            )}

            {(tray.length > 0 || preparing > 0) && (
              <div className="lw-tray" aria-label="Attachments">
                {tray.map((p, i) => (
                  <span key={i} className={`lw-tray-item ${p.kind}`}>
                    {p.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.preview} alt={p.name} />
                    ) : (
                      <span className="lw-file-ico">
                        <Doc size={18} />
                        <b>{extOf(p.name)}</b>
                      </span>
                    )}
                    <small>{p.kind === "image" ? fmtBytes(p.size) : p.name}</small>
                    <button type="button" onClick={() => unstage(i)} aria-label={`Remove ${p.name}`}>
                      <Close size={12} />
                    </button>
                  </span>
                ))}
                {Array.from({ length: preparing }, (_, i) => (
                  <span key={`p${i}`} className="lw-tray-item busy" aria-label="Preparing">
                    <span className="lw-spin" />
                  </span>
                ))}
                {tray.length < TRAY_MAX && (
                  <button type="button" className="lw-tray-add" onClick={() => setAttachOpen(true)} aria-label="Add more">
                    <Plus />
                  </button>
                )}
              </div>
            )}

            <div className="lw-compose with-tools">
              <div className="lw-attach">
                <button
                  type="button"
                  className={`lw-tool${attachOpen ? " on" : ""}`}
                  onClick={() => setAttachOpen((o) => !o)}
                  aria-label="Attach"
                  aria-expanded={attachOpen}
                >
                  <Clip />
                </button>
                {attachOpen && (
                  <div className="lw-attach-menu" role="menu">
                    <button type="button" role="menuitem" onClick={openCamera} style={{ "--k": 0 } as CSSProperties}>
                      <span className="ico cam">
                        <CamIcon />
                      </span>
                      Camera
                    </button>
                    <button type="button" role="menuitem" onClick={() => (setAttachOpen(false), pickPhoto.current?.click())} style={{ "--k": 1 } as CSSProperties}>
                      <span className="ico img">
                        <ImageIcon />
                      </span>
                      Photos
                    </button>
                    <button type="button" role="menuitem" onClick={() => (setAttachOpen(false), pickFile.current?.click())} style={{ "--k": 2 } as CSSProperties}>
                      <span className="ico doc">
                        <Doc />
                      </span>
                      Document
                    </button>
                  </div>
                )}
              </div>
              <textarea
                ref={boxRef}
                value={text}
                maxLength={TEXT_MAX}
                rows={1}
                onChange={(e) => {
                  onType(e.target.value);
                  grow(e.target);
                }}
                onKeyDown={onComposerKey}
                onPaste={(e) => {
                  if (e.clipboardData.files.length) {
                    e.preventDefault();
                    stage(e.clipboardData.files);
                  }
                }}
                placeholder={tray.length ? "Add a caption…" : "Say something into the dark…"}
                aria-label="Your message"
                enterKeyHint="send"
              />
              {!text.trim() && !tray.length && (
                <button type="button" className="lw-tool" onClick={openCamera} aria-label="Take a photo">
                  <CamIcon />
                </button>
              )}
              <button
                type="submit"
                className="lw-send"
                key={pulseKey}
                style={{ "--charge": charge } as CSSProperties}
                aria-label="Send"
                disabled={(!text.trim() && !tray.length) || !ready || preparing > 0}
              >
                <Send />
              </button>
            </div>
          </>
        )}
        <input ref={pickPhoto} type="file" accept="image/*" multiple hidden onChange={(e) => (stage(e.target.files), (e.target.value = ""))} />
        <input ref={pickFile} type="file" multiple hidden onChange={(e) => (stage(e.target.files), (e.target.value = ""))} />
        <input ref={pickCapture} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (stage(e.target.files), (e.target.value = ""))} />
        <label className="lw-trap" aria-hidden="true">
          Website
          <input type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </label>
        <div className="lw-foot">
          <span className={`lw-status${status ? ` ${status.kind}` : ""}`} role="status" aria-live="polite">
            {!ready ? "Messages can't be saved yet: storage isn't connected." : status?.msg}
          </span>
          {!askName && (
            <span className="lw-keys">
              <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · tap a message for more
              {left < 200 && <b className={left < 50 ? "low" : ""}> · {left} left</b>}
            </span>
          )}
        </div>
      </form>

      {camOpen &&
        createPortal(<Camera onClose={() => setCamOpen(false)} onShot={(b) => stage([new File([b], `photo-${Date.now()}.jpg`, { type: b.type })])} onPick={() => (setCamOpen(false), pickPhoto.current?.click())} />, document.body)}
      {lightbox !== null &&
        shots[lightbox] &&
        createPortal(
        <Lightbox
          shots={shots}
          index={lightbox}
          onIndex={setLightbox}
          onClose={() => setLightbox(null)}
          onDownload={(s) => {
            const a = byId.get(s.id)?.att;
            if (a) save(a);
          }}
          onReply={(s) => {
            const n = byId.get(s.id);
            setLightbox(null);
            if (n) startReply(n);
          }}
        />,
        document.body,
      )}
    </div>
  );
                        }

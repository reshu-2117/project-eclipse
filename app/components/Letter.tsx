"use client";

// The channel at the end of the home page. Locked behind a question, drawn as a total eclipse: each letter
// typed lights a Baily's bead on the Moon's rim, the right answer sets off the diamond ring, and the
// channel opens out of that light. Inside, your messages are amber lantern glass and everyone else's is
// frost glass in their own colour, drifting over a live sky above the curve of Eclipse-01.

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import Corona from "./Corona";
import Starfield from "./Starfield";

type Note = { id: string; name: string; text: string; at: number; editedAt?: number };

const NAME_MAX = 40;
const TEXT_MAX = 1200;
const NAME_KEY = "eclipse:my-name";
const KEYS_KEY = "eclipse:my-keys"; // message id -> the secret that lets this browser edit or unsend it
const SHIELD_KEY = "eclipse:shield";
const PASS_KEY = "eclipse:channel-pass"; // only to clear what an earlier version saved: the answer is no longer stored
const POLL_MS = 8_000;
const GROUP_MS = 5 * 60_000;
const BEADS = 12;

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

function readJSON<T>(k: string, fallback: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

type ListReply = { notes?: Note[]; ready?: boolean; error?: string; locked?: boolean; setup?: boolean };

const passHeader = (pass: string) => ({ "x-channel-key": encodeURIComponent(pass.trim()) });

async function fetchNotes(pass: string) {
  const r = await fetch("/api/notes", { cache: "no-store", headers: passHeader(pass) });
  return { status: r.status, d: (await r.json()) as ListReply };
}

// ---------- icons ----------
const Send = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M12 19V5 M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Pencil = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path d="M4 20h4L19 9l-4-4L4 16v4Z M13.5 6.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
);
const Undo = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path d="M9 4 4 9l5 5 M4 9h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Eye = ({ off }: { off?: boolean }) => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
    {off && <path d="M4 4l16 16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
  </svg>
);
const Lock = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
    <rect x="5" y="11" width="14" height="9" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);

/** A Lantern: a small lit orb on its own tilted orbit. Each person is one. */
function Orb({ name, color, size = "md" }: { name: string; color: string; size?: "sm" | "md" }) {
  return (
    <span className={`lw-orb lw-orb-${size}`} style={{ "--who": color } as CSSProperties} aria-hidden="true">
      <i />
      <b>{name.trim().charAt(0).toUpperCase()}</b>
    </span>
  );
}

export default function Letter() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [gate, setGate] = useState<"checking" | "locked" | "opening" | "open" | "setup">("checking");
  const [pass, setPass] = useState("");
  const [guess, setGuess] = useState("");
  const [showHint, setShowHint] = useState(false);
  const [wrong, setWrong] = useState(0);
  const [gateMsg, setGateMsg] = useState("");
  const [guessing, setGuessing] = useState(false);
  const [ready, setReady] = useState(true);
  const [myName, setMyName] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [askName, setAskName] = useState(true);
  const [text, setText] = useState("");
  const [trap, setTrap] = useState("");
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [shield, setShield] = useState(true);
  const [held, setHeld] = useState<string | null>(null);
  const [veiled, setVeiled] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const [arriving, setArriving] = useState(false);
  const [pulse, setPulse] = useState(0);

  const threadRef = useRef<HTMLOListElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const answerRef = useRef<HTMLInputElement>(null);
  const firstScroll = useRef(true);
  const lockRef = useRef<() => void>(() => {});
  const notesRef = useRef<Note[] | null>(null);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const flash = useCallback((kind: "ok" | "err", msg: string) => setStatus({ kind, msg }), []);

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

  const apply = useCallback(
    (d: ListReply) => {
      const list = d.notes ?? [];
      const prev = notesRef.current;
      if (prev) {
        const had = new Set(prev.map((n) => n.id));
        markFresh(list.filter((n) => !had.has(n.id)).map((n) => n.id));
      }
      setNotes(list);
      setReady(d.ready !== false);
    },
    [markFresh],
  );

  /** What a refused answer means for the gate. */
  const refuse = useCallback((status: number, d: ListReply) => {
    setNotes(null);
    setGate(d.setup ? "setup" : "locked");
    setGateMsg(status === 429 || status === 503 ? d.error ?? "" : "");
  }, []);

  // Every visit starts locked: the answer is kept only in memory for this one visit, never saved.
  // This first request carries no answer; it only tells the gate whether the channel is set up.
  useEffect(() => {
    let live = true;
    localStorage.removeItem(PASS_KEY); // an earlier version remembered the answer; forget it
    fetchNotes("")
      .then(({ status, d }) => live && refuse(status, d))
      .catch(() => live && (setGate("locked"), setGateMsg("Couldn't reach the channel. Try again.")));
    return () => {
      live = false;
    };
  }, [refuse]);

  // Leaving the page locks it again, even if the browser keeps the page to show on Back
  useEffect(() => {
    const relock = () => lockRef.current();
    const onShow = (e: PageTransitionEvent) => e.persisted && relock();
    window.addEventListener("pagehide", relock);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pagehide", relock);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  // While open, keep listening for new messages
  useEffect(() => {
    if (gate !== "open" || !pass) return;
    let live = true;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      fetchNotes(pass)
        .then(({ status, d }) => {
          if (!live) return;
          if (status === 401) return refuse(status, d);
          if (status === 200) apply(d);
        })
        .catch(() => {});
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [gate, pass, apply, refuse]);

  async function tryAnswer(e: FormEvent) {
    e.preventDefault();
    const g = guess.trim();
    if (!g || guessing || gate !== "locked") return;
    setGuessing(true);
    setGateMsg("");
    try {
      const { status, d } = await fetchNotes(g);
      if (status === 200) {
        // totality ends: the diamond ring flares, then the channel opens out of the light
        notesRef.current = null;
        setNotes(d.notes ?? []);
        setReady(d.ready !== false);
        setPass(g);
        setGate("opening");
        const name = localStorage.getItem(NAME_KEY) ?? "";
        setMyName(name);
        setNameDraft(name);
        setAskName(!name);
        setKeys(readJSON(KEYS_KEY, {}));
        setShield(readJSON(SHIELD_KEY, true));
        firstScroll.current = true;
        setTimeout(() => {
          setGuess("");
          setGate((s) => (s === "opening" ? "open" : s));
          setArriving(true);
          setTimeout(() => setArriving(false), 1800);
        }, 1100);
        return;
      }
      if (d.setup) return refuse(status, d);
      setWrong((w) => w + 1);
      setGateMsg(d.error ?? "Not quite. Try again.");
      requestAnimationFrame(() => answerRef.current?.select());
    } catch {
      setGateMsg("Couldn't reach the channel. Try again.");
    } finally {
      setGuessing(false);
    }
  }

  function lock() {
    localStorage.removeItem(PASS_KEY);
    setPass("");
    setNotes(null);
    setGate("locked");
    setGateMsg("");
    setShowHint(false);
    setEditing(null);
    setConfirmId(null);
    setGuess("");
    setHeld(null);
    setVeiled(false);
  }
  useEffect(() => {
    lockRef.current = lock;
  });

  // Land at the newest message
  useEffect(() => {
    const el = threadRef.current;
    if (!el || !notes?.length) return;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    if (firstScroll.current || nearEnd) {
      el.scrollTop = el.scrollHeight;
      firstScroll.current = false;
    }
  }, [notes?.length, gate]);

  // Shield: hide everything when the page loses focus, is hidden, or a screenshot key is pressed
  useEffect(() => {
    if (!shield || gate !== "open") return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const hide = () => setVeiled(true);
    const show = () => document.visibilityState === "visible" && document.hasFocus() && setVeiled(false);
    const onKey = (e: globalThis.KeyboardEvent) => {
      const snap =
        e.key === "PrintScreen" || (e.metaKey && e.shiftKey && ["3", "4", "5", "s", "S"].includes(e.key));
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
  }, [shield, gate]);

  function toggleShield() {
    const next = !shield;
    setShield(next);
    setVeiled(false);
    localStorage.setItem(SHIELD_KEY, JSON.stringify(next));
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

  function remember(next: Record<string, string>) {
    setKeys(next);
    localStorage.setItem(KEYS_KEY, JSON.stringify(next));
  }

  function grow(el: HTMLTextAreaElement | null) {
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (askName) return saveName();
    if (!text.trim() || sending) return;
    setSending(true);
    setStatus(null);
    try {
      const r = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...passHeader(pass) },
        body: JSON.stringify({ name: myName, text, website: trap }),
      });
      if (r.status === 401) return lock();
      const d = (await r.json()) as { note?: Note; key?: string; error?: string };
      if (!r.ok || !d.note || !d.key) throw new Error(d.error || "Couldn't send it. Try again.");
      remember({ ...keys, [d.note.id]: d.key });
      markFresh([d.note.id]);
      setNotes((n) => [...(n ?? []).filter((x) => x.id !== d.note!.id), d.note!]);
      setText("");
      setPulse((p) => p + 1);
      requestAnimationFrame(() => {
        grow(boxRef.current);
        const el = threadRef.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      });
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "Couldn't send it.");
    } finally {
      setSending(false);
    }
  }

  async function saveEdit() {
    if (!editing || busyId) return;
    const t = editing.text.trim();
    const before = notes?.find((n) => n.id === editing.id);
    if (!t) return flash("err", "A message can't be empty. Use Unsend to remove it.");
    if (before && before.text === t) return setEditing(null);
    setBusyId(editing.id);
    try {
      const r = await fetch("/api/notes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...passHeader(pass) },
        body: JSON.stringify({ id: editing.id, key: keys[editing.id], text: t }),
      });
      if (r.status === 401) return lock();
      const d = (await r.json()) as { note?: Note; error?: string };
      if (!r.ok || !d.note) throw new Error(d.error || "Couldn't save the edit.");
      setNotes((n) => (n ?? []).map((x) => (x.id === d.note!.id ? d.note! : x)));
      markFresh([d.note.id]);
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
      const r = await fetch("/api/notes", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...passHeader(pass) },
        body: JSON.stringify({ id, key: keys[id] }),
      });
      if (r.status === 401) return lock();
      const d = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok && r.status !== 404) throw new Error(d.error || "Couldn't unsend it.");
      const next = { ...keys };
      delete next[id];
      remember(next);
      setConfirmId(null);
      // it scatters into light first, then leaves the thread
      setLeaving((l) => new Set(l).add(id));
      setTimeout(() => {
        setNotes((n) => (n ?? []).filter((x) => x.id !== id));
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

  function onComposerKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  // ---------- who is who ----------
  const me = norm(myName);
  const isMine = (n: Note) => Boolean(keys[n.id]) || (me !== "" && norm(n.name) === me);
  const others: string[] = [];
  for (const n of notes ?? []) if (!isMine(n) && !others.includes(norm(n.name))) others.push(norm(n.name));
  const lightOf = (n: Note) => (isMine(n) ? MINE : OTHERS[others.indexOf(norm(n.name)) % OTHERS.length]);
  const senders = new Set((notes ?? []).map((n) => norm(n.name))).size;
  const left = TEXT_MAX - text.length;
  const charge = Math.min(1, text.trim().length / 60);
  const lit = Math.min(guess.length, BEADS);
  const locked = gate !== "open";

  const list = notes ?? [];
  const sameGroup = (a?: Note, b?: Note) =>
    !!a && !!b && dayKey(a.at) === dayKey(b.at) && norm(a.name) === norm(b.name) && Math.abs(b.at - a.at) < GROUP_MS;

  return (
    <section className="section letter" id="messages" aria-labelledby="messages-title">
      <div className="wrap">
        <div className="section-head reveal">
          <p className="eyebrow">
            Open channel <b>{"//"}</b> Last transmission
          </p>
          <h2 className="display" id="messages-title">
            Say it into the dark. <em>It stays lit.</em>
          </h2>
          <p className="lede">
            A private channel, hidden behind an eclipse. Answer the question to open it, then write your name and
            your message and press Enter. You can edit or unsend anything you sent.
          </p>
        </div>

        <div className="reveal">
          <div
            className={`lw-card${shield ? " shielded" : ""}${veiled ? " veiled" : ""}${locked ? " is-locked" : " is-open"}`}
          >
            <span className="lw-corners" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>

            {locked ? (
              <div className={`lw-gate${gate === "opening" ? " opening" : ""}`}>
                <Corona
                  className="lw-corona"
                  beads={gate === "opening" ? BEADS : lit}
                  maxBeads={BEADS}
                  flare={gate === "opening" ? 1 : 0}
                  errorKey={wrong}
                  moon={0.14}
                  cy={0.3}
                  power={gate === "checking" ? 0.55 : 1}
                />
                <div className="lw-gate-hud" aria-hidden="true">
                  <span>CH-17 · ECLIPSE-01</span>
                  <span>{gate === "checking" ? "ACQUIRING…" : gate === "opening" ? "THIRD CONTACT" : "TOTALITY · LOCKED"}</span>
                </div>
                <div className="lw-gate-body">
                  <span className="lw-gate-note">
                    {gate === "checking"
                      ? "Tuning in…"
                      : gate === "opening"
                        ? "The light returns"
                        : "This channel is held in totality"}
                  </span>
                  <h3 className="lw-gate-q">
                    What does <em>Kanna</em> like?
                  </h3>
                  {gate === "setup" ? (
                    <p className="lw-gate-sub err">The channel is still being set up. Check back in a minute.</p>
                  ) : (
                    <form onSubmit={tryAnswer} noValidate className={`lw-answer${wrong ? " wrong" : ""}`} key={wrong}>
                      <label htmlFor="lw-answer" className="sr-only">
                        Answer to open the channel
                      </label>
                      <div className="lw-answer-row">
                        <input
                          id="lw-answer"
                          ref={answerRef}
                          type="text"
                          value={guess}
                          onChange={(e) => {
                            setGuess(e.target.value);
                            if (gateMsg) setGateMsg("");
                          }}
                          placeholder="your answer"
                          autoComplete="off"
                          autoCapitalize="off"
                          autoCorrect="off"
                          spellCheck={false}
                          enterKeyHint="go"
                          disabled={gate !== "locked"}
                        />
                        <button
                          type="submit"
                          className="lw-go"
                          aria-label="Open the channel"
                          disabled={!guess.trim() || guessing || gate !== "locked"}
                        >
                          {guessing ? <span className="lw-spin" aria-hidden="true" /> : <Send />}
                        </button>
                      </div>
                      <span className="lw-answer-line" aria-hidden="true">
                        <span style={{ transform: `scaleX(${lit / BEADS})` }} />
                      </span>
                      <p className={`lw-gate-sub${gateMsg ? " err" : ""}`} role="status" aria-live="polite">
                        {gateMsg ||
                          (guess.trim() ? (
                            <>
                              Press <kbd>Enter</kbd> to end the eclipse
                            </>
                          ) : (
                            "Every letter lights the rim"
                          ))}
                      </p>
                      <div className="lw-hintbox">
                        {showHint ? (
                          <p className="lw-hint-text">
                            <b>Hint</b>
                            <span>His girl&apos;s nickname.</span>
                          </p>
                        ) : (
                          <button type="button" className="lw-hint-btn" onClick={() => setShowHint(true)}>
                            Need a hint?
                          </button>
                        )}
                      </div>
                    </form>
                  )}
                </div>
                <span className="lw-whiteout" aria-hidden="true" />
              </div>
            ) : (
              <>
                <div className="lw-bar">
                  <span className="lw-title">
                    <span className="lw-glyph" aria-hidden="true" />
                    <span>
                      <b>Channel 17</b>
                      <em>
                        {notes === null
                          ? "Tuning…"
                          : `${notes.length} ${notes.length === 1 ? "message" : "messages"} · ${senders} ${senders === 1 ? "voice" : "voices"}`}
                      </em>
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
                    <button type="button" className="lw-pill" onClick={lock} title="Lock the channel again">
                      <Lock /> <span className="lw-label">Lock</span>
                    </button>
                  </span>
                </div>

                <div className="lw-screen">
                  <Starfield className="lw-stars" />
                  <span className="lw-horizon" aria-hidden="true" />
                  <ol
                    className={`lw-thread${arriving ? " arriving" : ""}`}
                    ref={threadRef}
                    aria-label="Messages"
                    onContextMenu={(e) => shield && e.preventDefault()}
                  >
                    {list.length === 0 && (
                      <li className="lw-empty">
                        <span className="lw-glyph lg" aria-hidden="true" />
                        <span>The channel is quiet.</span>
                        <small>Say the first thing into the dark.</small>
                      </li>
                    )}
                    {list.map((n, i) => {
                      const prev = list[i - 1];
                      const next = list[i + 1];
                      const newDay = !prev || dayKey(prev.at) !== dayKey(n.at);
                      const joinPrev = sameGroup(prev, n);
                      const joinNext = sameGroup(n, next);
                      const pos = joinPrev ? (joinNext ? "mid" : "last") : joinNext ? "first" : "solo";
                      const mine = isMine(n);
                      const canChange = Boolean(keys[n.id]);
                      const isEditing = editing?.id === n.id;
                      const isConfirm = confirmId === n.id;
                      const hidden = shield && held !== n.id && !isEditing;
                      const style = {
                        "--who": lightOf(n),
                        "--i": Math.max(0, Math.min(14, list.length - 1 - i)),
                      } as CSSProperties;
                      const cls = [
                        "lw-msg",
                        mine ? "mine" : "theirs",
                        `g-${pos}`,
                        isEditing ? "editing" : "",
                        fresh.has(n.id) ? "fresh" : "",
                        leaving.has(n.id) ? "leaving" : "",
                      ]
                        .filter(Boolean)
                        .join(" ");
                      return (
                        <li key={n.id} className="lw-row">
                          {newDay && (
                            <div className="lw-day">
                              <span>{dayLabel(n.at)}</span>
                            </div>
                          )}
                          <div className={cls} style={style}>
                            <span className="lw-orb-slot">
                              {(pos === "solo" || pos === "last") && <Orb name={n.name} color={lightOf(n)} />}
                            </span>
                            <div className="lw-stack">
                              {(pos === "solo" || pos === "first") && (
                                <div className="lw-who">
                                  <b>{n.name}</b>
                                  {mine && <span className="lw-you">you</span>}
                                </div>
                              )}
                              <div
                                className={`lw-bubble${hidden ? " blurred" : ""}`}
                                tabIndex={shield && !isEditing ? 0 : undefined}
                                onPointerDown={() => shield && !isEditing && setHeld(n.id)}
                                onPointerUp={() => setHeld(null)}
                                onPointerLeave={() => setHeld(null)}
                                onPointerCancel={() => setHeld(null)}
                                onKeyDown={(e) => shield && e.key === " " && (e.preventDefault(), setHeld(n.id))}
                                onKeyUp={(e) => e.key === " " && setHeld(null)}
                                onBlur={() => setHeld(null)}
                                aria-label={hidden ? `Message from ${n.name}. Press and hold to read.` : undefined}
                              >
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
                                        if (e.key === "Escape") setEditing(null);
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
                                      <button
                                        type="button"
                                        className="lw-chip solid"
                                        onClick={saveEdit}
                                        disabled={busyId === n.id}
                                      >
                                        {busyId === n.id ? "Saving…" : "Save"}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <p>{n.text}</p>
                                )}
                                {hidden && (
                                  <span className="lw-hold">
                                    <Eye /> Hold to read
                                  </span>
                                )}
                              </div>
                              <div className="lw-meta">
                                <time dateTime={new Date(n.at).toISOString()}>{clock(n.at)}</time>
                                {n.editedAt && <span className="lw-edited">edited</span>}
                                {canChange && !isEditing && !isConfirm && (
                                  <span className="lw-tools">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmId(null);
                                        setEditing({ id: n.id, text: n.text });
                                      }}
                                    >
                                      <Pencil /> Edit
                                    </button>
                                    <button type="button" className="danger" onClick={() => setConfirmId(n.id)}>
                                      <Undo /> Unsend
                                    </button>
                                  </span>
                                )}
                                {isConfirm && (
                                  <span className="lw-confirm" role="alert">
                                    Unsend for everyone?
                                    <button type="button" className="lw-chip" onClick={() => setConfirmId(null)}>
                                      Keep
                                    </button>
                                    <button
                                      type="button"
                                      className="lw-chip danger"
                                      onClick={() => unsend(n.id)}
                                      disabled={busyId === n.id}
                                    >
                                      {busyId === n.id ? "Unsending…" : "Unsend"}
                                    </button>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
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
                        <button
                          type="submit"
                          className="lw-send"
                          style={{ "--charge": nameDraft.trim() ? 1 : 0 } as CSSProperties}
                          aria-label="Save name"
                          disabled={!nameDraft.trim()}
                        >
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
                      <div className="lw-compose">
                        <textarea
                          ref={boxRef}
                          value={text}
                          maxLength={TEXT_MAX}
                          rows={1}
                          onChange={(e) => {
                            setText(e.target.value);
                            grow(e.target);
                          }}
                          onKeyDown={onComposerKey}
                          placeholder="Say something into the dark…"
                          aria-label="Your message"
                          enterKeyHint="send"
                        />
                        <button
                          type="submit"
                          className="lw-send"
                          key={pulse}
                          style={{ "--charge": charge } as CSSProperties}
                          aria-label="Send"
                          disabled={sending || !text.trim() || !ready}
                        >
                          {sending ? <span className="lw-spin" aria-hidden="true" /> : <Send />}
                        </button>
                      </div>
                    </>
                  )}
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
                        <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line
                        {left < 200 && <b className={left < 50 ? "low" : ""}> · {left} left</b>}
                      </span>
                    )}
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

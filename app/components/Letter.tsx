"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";

type Note = { id: string; name: string; text: string; at: number; editedAt?: number };

const NAME_MAX = 40;
const TEXT_MAX = 1200;
const NAME_KEY = "eclipse:my-name";
const KEYS_KEY = "eclipse:my-keys"; // message id -> the secret that lets this browser edit or unsend it
const SHIELD_KEY = "eclipse:shield";
const PASS_KEY = "eclipse:channel-pass"; // only to clear what an earlier version saved: the answer is no longer stored
const POLL_MS = 8_000;
const GROUP_MS = 5 * 60_000;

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
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <path d="M4 12 20 4l-6 16-2.5-6.5L4 12Z" fill="currentColor" />
  </svg>
);
const Pencil = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
    <path d="M4 20h4L19 9l-4-4L4 16v4Z M13.5 6.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
);
const Undo = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
    <path d="M9 7 4 12l5 5 M4 12h10a6 6 0 0 1 0 12h-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" transform="translate(0 -3)" />
  </svg>
);
const Eye = ({ off }: { off?: boolean }) => (
  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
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

export default function Letter() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [gate, setGate] = useState<"checking" | "locked" | "open" | "setup">("checking");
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

  const threadRef = useRef<HTMLOListElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const firstScroll = useRef(true);
  const lockRef = useRef<() => void>(() => {});

  const flash = useCallback((kind: "ok" | "err", msg: string) => setStatus({ kind, msg }), []);

  const apply = useCallback((d: ListReply) => {
    setNotes(d.notes ?? []);
    setReady(d.ready !== false);
  }, []);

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
          if (status === 401) {
            localStorage.removeItem(PASS_KEY);
            return refuse(status, d);
          }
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
    if (!g || guessing) return;
    setGuessing(true);
    setGateMsg("");
    try {
      const { status, d } = await fetchNotes(g);
      if (status === 200) {
        apply(d);
        setPass(g);
        setGuess("");
        setGate("open");
        const name = localStorage.getItem(NAME_KEY) ?? "";
        setMyName(name);
        setNameDraft(name);
        setAskName(!name);
        setKeys(readJSON(KEYS_KEY, {}));
        setShield(readJSON(SHIELD_KEY, true));
        firstScroll.current = true;
        return;
      }
      if (d.setup) return refuse(status, d);
      setWrong((w) => w + 1);
      setGateMsg(d.error ?? "Not quite. Try again.");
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
  }
  useEffect(() => {
    lockRef.current = lock;
  });

  // Land at the newest message
  useEffect(() => {
    const el = threadRef.current;
    if (!el || !notes?.length) return;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (firstScroll.current || nearEnd) {
      el.scrollTop = el.scrollHeight;
      firstScroll.current = false;
    }
  }, [notes?.length]);

  // Shield: hide everything when the page loses focus, is hidden, or a screenshot key is pressed
  useEffect(() => {
    if (!shield) return;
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
  }, [shield]);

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
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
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
      setNotes((n) => [...(n ?? []).filter((x) => x.id !== d.note!.id), d.note!]);
      setText("");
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
      setNotes((n) => (n ?? []).filter((x) => x.id !== id));
      const next = { ...keys };
      delete next[id];
      remember(next);
      setConfirmId(null);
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

  return (
    <section className="section letter" id="messages" aria-labelledby="messages-title">
      <div className="lw-eclipse" aria-hidden="true">
        <span />
      </div>
      <div className="wrap">
        <div className="section-head reveal">
          <p className="eyebrow">
            Open channel <b>{"//"}</b> Last transmission
          </p>
          <h2 className="display" id="messages-title">
            Say it into the dark. <em>It stays lit.</em>
          </h2>
          <p className="lede">
            Answer the question to open the channel. Then write your name and your message and press Enter. It shows
            up here, under your name, for as long as the Lanterns burn. You can edit or unsend anything you sent.
          </p>
        </div>

        <div className="reveal">
        <div className={`lw-card${shield ? " shielded" : ""}${veiled ? " veiled" : ""}`}>
          {gate !== "open" ? (
            <div className={`lw-gate${wrong ? " wrong" : ""}`} key={wrong}>
              <span className="lw-ring" aria-hidden="true" />
              <span className="lw-gate-note">
                {gate === "checking" ? "Tuning in…" : "Channel 17 is locked"}
              </span>
              <h3 className="lw-gate-q">
                What does <em>Kanna</em> like?
              </h3>
              {gate === "setup" ? (
                <p className="lw-status err">The channel is still being set up. Check back in a minute.</p>
              ) : (
                <form onSubmit={tryAnswer} noValidate>
                  <label htmlFor="lw-answer">Answer to open the channel</label>
                  <div className="lw-compose">
                    <input
                      id="lw-answer"
                      type="text"
                      value={guess}
                      onChange={(e) => setGuess(e.target.value)}
                      placeholder="Type the answer…"
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint="go"
                      disabled={gate === "checking"}
                    />
                    <button
                      type="submit"
                      className="lw-send"
                      aria-label="Open the channel"
                      disabled={!guess.trim() || guessing || gate === "checking"}
                    >
                      {guessing ? <span className="lw-spin" aria-hidden="true" /> : <Send />}
                    </button>
                  </div>
                  <span className="lw-status err" role="status" aria-live="polite">
                    {gateMsg}
                  </span>
                  <div className="lw-hintbox">
                    {showHint ? (
                      <p>
                        <b>Hint</b>His girl&apos;s nickname.
                      </p>
                    ) : (
                      <button type="button" className="lw-link" onClick={() => setShowHint(true)}>
                        Need a hint?
                      </button>
                    )}
                  </div>
                </form>
              )}
            </div>
          ) : (
          <>
          <div className="lw-bar">
            <span className="lw-freq">
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <span>
                CHANNEL 17
                <em>
                  {notes === null
                    ? "Tuning…"
                    : `${notes.length} ${notes.length === 1 ? "message" : "messages"} · ${senders} ${senders === 1 ? "voice" : "voices"}`}
                </em>
              </span>
            </span>
            <span className="lw-bar-right">
              <span className="lw-live">
                <i aria-hidden="true" /> LIVE
              </span>
              <button
                type="button"
                className="lw-shield"
                aria-pressed={shield}
                onClick={toggleShield}
                title={shield ? "Messages are blurred until you press and hold one" : "Turn on the screenshot shield"}
              >
                <Eye off={shield} /> <span className="lw-label">{shield ? "Shield on" : "Shield off"}</span>
              </button>
              <button type="button" className="lw-lock" onClick={lock} title="Lock the channel on this device">
                <Lock /> <span className="lw-label">Lock</span>
              </button>
            </span>
          </div>

          <div className="lw-screen">
            <ol
              className="lw-thread"
              ref={threadRef}
              aria-label="Messages"
              onContextMenu={(e) => shield && e.preventDefault()}
            >
              {notes === null && (
                <li className="lw-empty">
                  <span className="lw-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Tuning in…
                </li>
              )}
              {notes !== null && notes.length === 0 && (
                <li className="lw-empty">
                  <span className="lw-ring" aria-hidden="true" />
                  The channel is quiet.
                  <small>The first message is yours.</small>
                </li>
              )}
              {(notes ?? []).map((n, i) => {
                const prev = notes![i - 1];
                const newDay = !prev || dayKey(prev.at) !== dayKey(n.at);
                const joined = !newDay && prev && norm(prev.name) === norm(n.name) && n.at - prev.at < GROUP_MS;
                const mine = isMine(n);
                const canChange = Boolean(keys[n.id]);
                const isEditing = editing?.id === n.id;
                const isConfirm = confirmId === n.id;
                const hidden = shield && held !== n.id && !isEditing;
                const style = { "--who": lightOf(n) } as CSSProperties;
                return (
                  <li key={n.id} className="lw-row">
                    {newDay && (
                      <div className="lw-day">
                        <span>{dayLabel(n.at)}</span>
                      </div>
                    )}
                    <div
                      className={`lw-msg${mine ? " mine" : ""}${joined ? " joined" : ""}${isEditing ? " editing" : ""}`}
                      style={style}
                    >
                      <span className="lw-avatar" aria-hidden="true">
                        {n.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <div className="lw-stack">
                        {!joined && (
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
                                <span>Enter to save · Esc to cancel</span>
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
                          {hidden && <span className="lw-hold">Press and hold to read</span>}
                        </div>
                        <div className="lw-meta">
                          <time dateTime={new Date(n.at).toISOString()}>{clock(n.at)}</time>
                          {n.editedAt && <span>· edited</span>}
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
                              <button type="button" onClick={() => setConfirmId(n.id)}>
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
              <span className="lw-ring" aria-hidden="true" />
              <b>Channel hidden</b>
              <small>The shield hides messages while you&apos;re away. Click here to come back.</small>
            </div>
          </div>

          <form className="lw-form" onSubmit={send} noValidate>
            {askName ? (
              <div className="lw-namebar">
                <label htmlFor="lw-name">First, who&apos;s writing?</label>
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
                  />
                  <button type="submit" className="lw-send" aria-label="Save name" disabled={!nameDraft.trim()}>
                    <Send />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="lw-as">
                  <span className="lw-avatar sm" style={{ "--who": MINE } as CSSProperties} aria-hidden="true">
                    {myName.charAt(0).toUpperCase()}
                  </span>
                  Writing as <b>{myName}</b>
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
                    placeholder="Type a message…"
                    aria-label="Your message"
                    enterKeyHint="send"
                  />
                  <button
                    type="submit"
                    className="lw-send"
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
                <span className="lw-hint">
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

"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";

type Note = { id: string; name: string; text: string; at: number };

const NAME_MAX = 40;
const TEXT_MAX = 1200;
const NAME_KEY = "eclipse:my-name";

// Each sender gets their own light, in the order they first wrote: the first is amber, the next ice, then ember...
const LIGHTS = ["#ffb547", "#7fd4e8", "#ff8a5b", "#b9a7ff", "#8fe3a8", "#ffd08a"];

const key = (name: string) => name.trim().toLowerCase();

function when(at: number) {
  return new Date(at).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function Letter() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [ready, setReady] = useState(true);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [trap, setTrap] = useState("");
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);
  const endRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/notes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { notes?: Note[]; ready?: boolean; error?: string }) => {
        if (!live) return;
        const saved = localStorage.getItem(NAME_KEY);
        if (saved) setName((cur) => cur || saved);
        setNotes([...(d.notes ?? [])].reverse()); // oldest first, like a conversation
        setReady(d.ready !== false);
        if (d.error) setStatus({ kind: "err", msg: d.error });
      })
      .catch(() => {
        if (!live) return;
        setNotes([]);
        setStatus({ kind: "err", msg: "Couldn't load the messages." });
      });
    return () => {
      live = false;
    };
  }, []);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!name.trim()) {
      setStatus({ kind: "err", msg: "Add your name first, so everyone knows who wrote it." });
      return;
    }
    if (!text.trim() || sending) return;
    setSending(true);
    setStatus(null);
    try {
      const r = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, text, website: trap }),
      });
      const d = (await r.json()) as { note?: Note; error?: string };
      if (!r.ok || !d.note) throw new Error(d.error || "Couldn't send it. Try again.");
      localStorage.setItem(NAME_KEY, name.trim());
      setNotes((n) => [...(n ?? []), d.note!]);
      setText("");
      setStatus({ kind: "ok", msg: "Sent. It’s up there now." });
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
    } catch (err) {
      setStatus({ kind: "err", msg: err instanceof Error ? err.message : "Couldn't send it." });
    } finally {
      setSending(false);
    }
  }

  // Who wrote first decides each sender's light and side
  const order: string[] = [];
  for (const n of notes ?? []) if (!order.includes(key(n.name))) order.push(key(n.name));
  const me = key(name);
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
          <p className="lede">Write your name and your message, then press Enter. It shows up here, under your name, for as long as the Lanterns burn.</p>
        </div>

        <div className="lw-card reveal">
          <div className="lw-bar">
            <span className="lw-freq">
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              <i aria-hidden="true" />
              CHANNEL 17 · OPEN
            </span>
            <span className="lw-live">
              <i aria-hidden="true" />{" "}
              {notes === null ? "TUNING…" : `${notes.length} ${notes.length === 1 ? "MESSAGE" : "MESSAGES"}`}
            </span>
          </div>

          <ol className="lw-thread" aria-label="Messages">
            {notes !== null && notes.length === 0 && (
              <li className="lw-empty">Nothing here yet. The first message is yours.</li>
            )}
            {(notes ?? []).map((n, i) => {
              const idx = order.indexOf(key(n.name));
              const style = { "--who": LIGHTS[idx % LIGHTS.length] } as CSSProperties;
              const side = idx % 2 === 0 ? "a" : "b";
              const mine = me !== "" && key(n.name) === me;
              return (
                <li
                  className={`lw-msg lw-${side}`}
                  style={style}
                  key={n.id}
                  ref={i === notes!.length - 1 ? endRef : undefined}
                >
                  <span className="lw-avatar" aria-hidden="true">
                    {n.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <div className="lw-bubble">
                    <div className="lw-msg-top">
                      <b>{n.name}</b>
                      {mine && <span className="lw-you">you</span>}
                      <time dateTime={new Date(n.at).toISOString()}>{when(n.at)}</time>
                    </div>
                    <p>{n.text}</p>
                  </div>
                </li>
              );
            })}
          </ol>

          <form className="lw-form" onSubmit={send} noValidate>
            <span className="lw-tx" aria-hidden="true">
              TX <b>{"//"}</b> TRANSMIT
            </span>
            <label className="lw-field lw-name">
              <span>Your name</span>
              <input
                type="text"
                value={name}
                maxLength={NAME_MAX}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="nickname"
                required
              />
            </label>
            <label className="lw-field">
              <span>Your message</span>
              <textarea
                value={text}
                maxLength={TEXT_MAX}
                rows={4}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Type your message and press Enter…"
                required
              />
            </label>
            <label className="lw-trap" aria-hidden="true">
              Website
              <input type="text" tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} />
            </label>
            <div className="lw-actions">
              <button className="btn btn-lantern" type="submit" disabled={sending || !text.trim() || !ready}>
                {sending ? "Sending…" : "Send message"} <span aria-hidden="true">↗</span>
              </button>
              <span className="lw-hint">
                <kbd>Enter</kbd> to send · <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line
              </span>
              <span className={`lw-count${left < 100 ? " low" : ""}`}>{left} left</span>
            </div>
            <p className={`lw-status${status ? ` ${status.kind}` : ""}`} role="status" aria-live="polite">
              {!ready ? "Messages can’t be saved yet: storage isn’t connected." : status?.msg}
            </p>
          </form>
        </div>
      </div>
    </section>
  );
}

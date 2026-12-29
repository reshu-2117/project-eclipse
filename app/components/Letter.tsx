"use client";

// The channel at the end of the home page. Locked behind a 4-digit code, keyed into a receiver tuned to
// Lantern 17 (Tuner.tsx): each digit pulls its carrier out of the noise, and the right code is frame sync,
// after which the channel opens. Inside is the chat itself (chat/Channel.tsx).

import { useCallback, useEffect, useRef, useState } from "react";
import Channel, { fetchNotes, type ListReply } from "./chat/Channel";
import Tuner from "./Tuner";

const PASS_KEY = "eclipse:channel-pass"; // only to clear what an earlier version saved: the code is never stored
const CODE_LEN = 4;
const OPEN_MS = 2200; // frame sync holds this long before the channel opens

export default function Letter() {
  const [gate, setGate] = useState<"checking" | "locked" | "opening" | "open" | "setup">("checking");
  const [pass, setPass] = useState("");
  const [first, setFirst] = useState<ListReply | null>(null);
  const [session, setSession] = useState(0);
  const [guess, setGuess] = useState("");
  const [wrong, setWrong] = useState(0);
  const [gateMsg, setGateMsg] = useState("");
  const [guessing, setGuessing] = useState(false);
  const [arriving, setArriving] = useState(false);
  const answerRef = useRef<HTMLInputElement>(null);
  const lockRef = useRef<() => void>(() => {});

  /** What a refused answer means for the gate. */
  const refuse = useCallback((status: number, d: ListReply) => {
    setFirst(null);
    setPass("");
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

  function keyCode(v: string) {
    const c = v.replace(/\D/g, "").slice(0, CODE_LEN);
    if (guessing || gate !== "locked") return;
    setGuess(c);
    if (gateMsg) setGateMsg("");
    if (c.length === CODE_LEN) tryAnswer(c);
  }

  async function tryAnswer(code = guess) {
    const g = code.trim();
    if (!g || guessing || gate !== "locked") return;
    setGuessing(true);
    setGateMsg("");
    try {
      const { status, d } = await fetchNotes(g);
      if (status === 200) {
        // totality ends: the diamond ring flares, then the channel opens out of the light
        setFirst(d);
        setPass(g);
        setSession((s) => s + 1);
        setGate("opening");
        setTimeout(() => {
          setGuess("");
          setGate((s) => (s === "opening" ? "open" : s));
          setArriving(true);
          setTimeout(() => setArriving(false), 1800);
        }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 300 : OPEN_MS);
        return;
      }
      if (d.setup) return refuse(status, d);
      setWrong((w) => w + 1);
      setGateMsg(status === 429 ? d.error ?? "" : "No lock · that code was rejected · try again");
      setTimeout(() => {
        setGuess("");
        requestAnimationFrame(() => answerRef.current?.focus({ preventScroll: true }));
      }, 1000);
    } catch {
      setGateMsg("Couldn't reach the channel. Try again.");
    } finally {
      setGuessing(false);
    }
  }

  const lock = useCallback(() => {
    localStorage.removeItem(PASS_KEY);
    setPass("");
    setFirst(null);
    setGate("locked");
    setGateMsg("");
    setGuess("");
  }, []);
  useEffect(() => {
    lockRef.current = lock;
  });

  const open = gate === "open" && pass && first;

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
            A private channel on Lantern 17&apos;s relay. Key the code to tune it in, then write, react, reply, and
            send photos and files. You can edit or unsend anything you sent.
          </p>
        </div>

        <div className="reveal">
          <div className={`lw-card${open ? " is-open" : " is-locked"}`}>
            <span className="lw-corners" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>

            {open ? (
              <Channel key={session} pass={pass} initial={first} arriving={arriving} onLock={lock} onRefused={refuse} />
            ) : (
              <Tuner
                phase={gate === "open" ? "locked" : gate}
                code={guess}
                onCode={keyCode}
                onSubmit={() => tryAnswer()}
                busy={guessing}
                wrongKey={wrong}
                message={gateMsg}
                inputRef={answerRef}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

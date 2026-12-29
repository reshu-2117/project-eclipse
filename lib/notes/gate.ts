// The question that opens the channel. The ANSWER is never in this repository: it lives only in the
// CHANNEL_ANSWER environment variable on Vercel (several accepted spellings can be separated by "|").
// Every request to /api/notes must carry the answer in the x-channel-key header; without it, no message
// is sent back, saved, edited or removed.

import { createHash, timingSafeEqual } from "node:crypto";

/** Lowercase, no spaces or punctuation: "Chinnu!" and " chinnu " both count. */
export const normAnswer = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const sha = (s: string) => createHash("sha256").update(s).digest();

export type Gate = "open" | "wrong" | "setup";

export function checkGate(request: Request): Gate {
  const raw = process.env.CHANNEL_ANSWER;
  const answers = (raw ?? "").split("|").map(normAnswer).filter(Boolean);
  if (!answers.length) return "setup";
  let header = request.headers.get("x-channel-key") ?? "";
  try {
    header = decodeURIComponent(header); // the page sends it URL-encoded, so any script works in a header
  } catch {}
  const given = normAnswer(header);
  if (!given) return "wrong";
  const g = sha(given);
  return answers.some((a) => timingSafeEqual(sha(a), g)) ? "open" : "wrong";
}

// Wrong guesses: at most 8 every 10 minutes from one address (per server instance)
const WINDOW_MS = 10 * 60_000;
const MAX_WRONG = 8;
const wrong = new Map<string, number[]>();

export const ipOf = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

export function tooManyGuesses(ip: string) {
  const now = Date.now();
  const recent = (wrong.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  wrong.set(ip, recent);
  return recent.length >= MAX_WRONG;
}

export function noteWrongGuess(ip: string) {
  wrong.set(ip, [...(wrong.get(ip) ?? []), Date.now()]);
}

/** Every request must carry the code. Returns a refusal, or null when the channel is open. */
export function refuse(request: Request): Response | null {
  const ip = ipOf(request);
  if (tooManyGuesses(ip)) {
    return Response.json({ locked: true, error: "Too many wrong codes. Wait ten minutes and try again." }, { status: 429 });
  }
  const g = checkGate(request);
  if (g === "open") return null;
  if (g === "setup") {
    return Response.json({ locked: true, setup: true, error: "The channel's code isn't set up yet." }, { status: 503 });
  }
  if (request.headers.get("x-channel-key")) noteWrongGuess(ip);
  return Response.json({ locked: true, error: "Not quite. Try again." }, { status: 401 });
}

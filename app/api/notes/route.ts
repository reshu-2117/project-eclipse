import { connection } from "next/server";
import { checkGate, ipOf, noteWrongGuess, tooManyGuesses } from "@/lib/notes/gate";
import {
  addNote,
  cleanNote,
  cleanText,
  editNote,
  listNotes,
  NotAllowed,
  NotFound,
  removeNote,
  StorageMissing,
  storageReady,
  validId,
} from "@/lib/notes/store";

// A light per-instance limit: one new message every 5 s from the same address
const lastPost = new Map<string, number>();
const GAP_MS = 5_000;

const NOT_SET_UP = "Messages can't be saved yet: the site's storage isn't connected.";

function fail(e: unknown) {
  if (e instanceof StorageMissing) return Response.json({ error: NOT_SET_UP }, { status: 503 });
  if (e instanceof NotFound) return Response.json({ error: "That message is already gone." }, { status: 404 });
  if (e instanceof NotAllowed) return Response.json({ error: "Only the person who sent it can change it." }, { status: 403 });
  return Response.json({ error: "Something went wrong. Try again." }, { status: 502 });
}

/** Every request must answer the question first. Returns a refusal, or null when the channel is open. */
function gate(request: Request): Response | null {
  const ip = ipOf(request);
  if (tooManyGuesses(ip)) {
    return Response.json({ locked: true, error: "Too many wrong answers. Wait ten minutes and try again." }, { status: 429 });
  }
  const g = checkGate(request);
  if (g === "open") return null;
  if (g === "setup") {
    return Response.json({ locked: true, setup: true, error: "The channel's answer isn't set up yet." }, { status: 503 });
  }
  if (request.headers.get("x-channel-key")) noteWrongGuess(ip);
  return Response.json({ locked: true, error: "Not quite. Try again." }, { status: 401 });
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  await connection();
  const refused = gate(request);
  if (refused) return refused;
  try {
    return Response.json({ notes: await listNotes(), ready: storageReady() });
  } catch (e) {
    if (e instanceof StorageMissing) return Response.json({ notes: [], ready: false });
    return Response.json({ notes: [], ready: true, error: "Couldn't load messages." }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const refused = gate(request);
  if (refused) return refused;
  const b = await body(request);
  if (!b) return Response.json({ error: "Bad request." }, { status: 400 });
  const clean = cleanNote(b);
  if ("error" in clean) return Response.json({ error: clean.error }, { status: 400 });

  const ip = ipOf(request);
  const now = Date.now();
  if (now - (lastPost.get(ip) ?? 0) < GAP_MS) {
    return Response.json({ error: "One moment. Try again in a few seconds." }, { status: 429 });
  }
  try {
    const out = await addNote(clean.name, clean.text);
    lastPost.set(ip, now);
    return Response.json(out);
  } catch (e) {
    return fail(e);
  }
}

/** Edit: { id, key, text } */
export async function PATCH(request: Request) {
  const refused = gate(request);
  if (refused) return refused;
  const b = await body(request);
  if (!b || !validId(b.id)) return Response.json({ error: "Bad request." }, { status: 400 });
  const t = cleanText(b.text);
  if ("error" in t) return Response.json({ error: t.error }, { status: 400 });
  try {
    return Response.json({ note: await editNote(b.id, b.key, t.text) });
  } catch (e) {
    return fail(e);
  }
}

/** Unsend: { id, key } */
export async function DELETE(request: Request) {
  const refused = gate(request);
  if (refused) return refused;
  const b = await body(request);
  if (!b || !validId(b.id)) return Response.json({ error: "Bad request." }, { status: 400 });
  try {
    await removeNote(b.id, b.key);
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

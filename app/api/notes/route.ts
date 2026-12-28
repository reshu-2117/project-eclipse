import { connection } from "next/server";
import { addNote, cleanNote, listNotes, StorageMissing, storageReady } from "@/lib/notes/store";

// A light per-instance limit: one message every 5 s from the same address
const lastPost = new Map<string, number>();
const GAP_MS = 5_000;

const NOT_SET_UP = "Notes can't be saved yet: the site's storage isn't connected.";

export async function GET() {
  await connection();
  try {
    return Response.json({ notes: await listNotes(), ready: storageReady() });
  } catch (e) {
    if (e instanceof StorageMissing) return Response.json({ notes: [], ready: false });
    return Response.json({ notes: [], ready: true, error: "Couldn't load notes." }, { status: 502 });
  }
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }
  const clean = cleanNote(body);
  if ("error" in clean) return Response.json({ error: clean.error }, { status: 400 });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  if (now - (lastPost.get(ip) ?? 0) < GAP_MS) {
    return Response.json({ error: "One moment. Try again in a few seconds." }, { status: 429 });
  }

  const note = { id: crypto.randomUUID(), name: clean.name, text: clean.text, at: now };
  try {
    await addNote(note);
  } catch (e) {
    if (e instanceof StorageMissing) return Response.json({ error: NOT_SET_UP }, { status: 503 });
    return Response.json({ error: "Couldn't save it. Try again." }, { status: 502 });
  }
  lastPost.set(ip, now);
  return Response.json({ note });
}

import { connection } from "next/server";
import { ipOf, refuse } from "@/lib/notes/gate";
import {
  addNote,
  cleanNote,
  cleanText,
  deviceId,
  editNote,
  listNotes,
  pulse,
  removeNote,
  StorageMissing,
  storageReady,
  validId,
} from "@/lib/notes/store";
import { body, fail } from "./shared";

// A per-instance flood guard only: the channel is already behind its code, so it is generous (5 a second,
// sustained). A message over it isn't lost: the page waits as long as Retry-After says and sends it again.
const WINDOW_MS = 10_000;
const MAX_POSTS = 50;
const posts = new Map<string, number[]>();

/**
 * The chat, oldest first. With ?v=<version>, answers { same: true } when nothing has changed since, so the page
 * can poll often for almost nothing. Always says who is typing and how far each person has read.
 */
export async function GET(request: Request) {
  await connection();
  const refused = refuse(request);
  if (refused) return refused;
  const me = deviceId(request.headers.get("x-device"));
  const v = new URL(request.url).searchParams.get("v");
  try {
    if (v !== null) {
      const p = await pulse();
      if (String(p.ver) === v) return Response.json({ same: true, ...p, me, ready: true });
    }
    return Response.json({ ...(await listNotes()), me, ready: storageReady() });
  } catch (e) {
    if (e instanceof StorageMissing) return Response.json({ notes: [], ready: false, me });
    return Response.json({ notes: [], ready: true, error: "Couldn't load messages." }, { status: 502 });
  }
}

/** Send: { name, text, replyTo?, att?: { name, type, data (base64), w?, h?, thumb? } } */
export async function POST(request: Request) {
  const refused = refuse(request);
  if (refused) return refused;
  const b = await body(request);
  if (!b) return Response.json({ error: "Bad request." }, { status: 400 });
  const clean = cleanNote(b);
  if ("error" in clean) return Response.json({ error: clean.error }, { status: 400 });

  const ip = ipOf(request);
  const now = Date.now();
  const recent = (posts.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_POSTS) {
    const wait = Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000));
    return Response.json({ error: "That's a lot at once. Give it a few seconds." }, { status: 429, headers: { "Retry-After": String(wait) } });
  }
  try {
    posts.set(ip, [...recent, now]);
    const out = await addNote(clean.name, clean.text, { replyTo: clean.replyTo, upload: clean.upload, id: clean.id, key: clean.key });
    return Response.json(out);
  } catch (e) {
    return fail(e);
  }
}

/** Edit: { id, key, text } */
export async function PATCH(request: Request) {
  const refused = refuse(request);
  if (refused) return refused;
  const b = await body(request);
  if (!b || !validId(b.id)) return Response.json({ error: "Bad request." }, { status: 400 });
  const t = cleanText(b.text, true);
  if ("error" in t) return Response.json({ error: t.error }, { status: 400 });
  try {
    return Response.json({ note: await editNote(b.id, b.key, t.text) });
  } catch (e) {
    return fail(e);
  }
}

/** Unsend: { id, key } */
export async function DELETE(request: Request) {
  const refused = refuse(request);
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

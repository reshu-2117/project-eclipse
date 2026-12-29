// Storage for Channel 17, the private chat at the end of the home page (kept through kv.ts: Redis on Vercel,
// a JSON file locally).
//
// - Messages live in one hash. Each may quote another (a reply) and carry one attachment: a photo or a file.
// - An attachment's bytes live under their own key, so listing the chat never drags photos along; the page
//   fetches each one separately, through the same gate.
// - Reactions live in their own hash, one field per person per message, so two people reacting at once
//   never overwrite each other. One reaction per person per message: a new one replaces the old.
// - Presence (who is typing, how far each person has read) lives in a third hash.
// - A version number goes up on every change, so the page can ask "anything new?" for one cheap command.
//
// Whoever sends a message gets a secret key back. Only its SHA-256 is stored; the key is what lets that person
// edit or unsend it later. People are told apart for reactions and presence by a device secret their browser
// makes once; only a short hash of it is ever stored or shown.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { one, pairs, run, StorageMissing, storageReady, type Cmd } from "./kv";

export { StorageMissing, storageReady };

export type Attach = {
  id: string;
  kind: "image" | "file";
  name: string;
  type: string;
  size: number;
  w?: number;
  h?: number;
  /** a tiny blurred preview, so a photo has its shape and colour before it loads */
  thumb?: string;
};
export type Reaction = { e: string; by: string; name: string };
export type Note = {
  id: string;
  name: string;
  text: string;
  at: number;
  editedAt?: number;
  replyTo?: string;
  att?: Attach;
  rx?: Reaction[];
};
export type Presence = { by: string; name: string; typing: boolean; seen: number };
type Stored = Omit<Note, "rx"> & { keyHash?: string };

export const NAME_MAX = 40;
export const TEXT_MAX = 1200;
export const FILE_MAX = 3 * 1024 * 1024; // a request through a Vercel function tops out at 4.5 MB, base64 included
export const STORE_MAX = 200 * 1024 * 1024; // leaves room in the free Redis tier's 250 MB
const KEEP = 500;
const TYPING_MS = 7_000;
const HASH = "eclipse:messages";
const OLD_LIST = "eclipse:notes"; // the first version kept a plain list; it is moved into the hash on read
const RX = "eclipse:rx";
const PRESENCE = "eclipse:presence";
const VER = "eclipse:ver";
const BYTES = "eclipse:bytes";
const FILE = (id: string) => `eclipse:file:${id}`;

export class NotAllowed extends Error {}
export class NotFound extends Error {}
export class Full extends Error {}

// ---------- helpers ----------
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function keyMatches(stored: Stored, key: unknown) {
  if (!stored.keyHash || typeof key !== "string" || !key) return false;
  const a = Buffer.from(stored.keyHash, "hex");
  const b = Buffer.from(sha(key), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const pub = ({ keyHash: _k, ...n }: Stored): Note => n; // eslint-disable-line @typescript-eslint/no-unused-vars

export const validId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);

/** The short public name for a device secret, or null if the secret isn't one. */
export function deviceId(secret: unknown): string | null {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  return sha(`device:${secret}`).slice(0, 16);
}

const parse = <T>(s: unknown): T | null => {
  try {
    return typeof s === "string" ? (JSON.parse(s) as T) : null;
  } catch {
    return null;
  }
};

/** Folds the reaction hash ("messageId|deviceId" -> {e, n}) onto the messages. */
export function foldReactions(notes: Stored[], rx: Record<string, string>): Note[] {
  const by = new Map<string, Reaction[]>();
  for (const [field, raw] of Object.entries(rx)) {
    const [id, who] = field.split("|");
    const r = parse<{ e: string; n: string }>(raw);
    if (!id || !who || !r?.e) continue;
    const list = by.get(id) ?? [];
    list.push({ e: r.e, by: who, name: r.n ?? "" });
    by.set(id, list);
  }
  return notes
    .sort((a, b) => a.at - b.at)
    .map((n) => {
      const rxs = by.get(n.id);
      return rxs?.length ? { ...pub(n), rx: rxs } : pub(n);
    });
}

export function readPresence(raw: Record<string, string>, now = Date.now()): Presence[] {
  const out: Presence[] = [];
  for (const [by, v] of Object.entries(raw)) {
    const p = parse<{ n: string; t: number; s: number }>(v);
    if (!p) continue;
    out.push({ by, name: p.n ?? "", typing: !!p.t && now - p.t < TYPING_MS, seen: Number(p.s) || 0 });
  }
  return out;
}

async function getOne(id: string): Promise<Stored | null> {
  return parse<Stored>(await one("HGET", HASH, id));
}

/** Everything that removing a message must also remove: its file, its reactions. */
async function dropCmds(n: Stored, rx?: Record<string, string>): Promise<Cmd[]> {
  const fields = Object.keys(rx ?? pairs(await one("HGETALL", RX))).filter((f) => f.startsWith(`${n.id}|`));
  const cmds: Cmd[] = [["HDEL", HASH, n.id]];
  if (fields.length) cmds.push(["HDEL", RX, ...fields]);
  if (n.att) cmds.push(["DEL", FILE(n.att.id)], ["INCRBY", BYTES, -n.att.size]);
  return cmds;
}

// ---------- the API the routes use ----------

/** The version number and who's around: what the page polls for. */
export async function pulse(): Promise<{ ver: number; presence: Presence[] }> {
  const [ver, pres] = await run([
    ["GET", VER],
    ["HGETALL", PRESENCE],
  ]);
  return { ver: Number(ver) || 0, presence: readPresence(pairs(pres)) };
}

/** Oldest first, like a conversation. */
export async function listNotes(): Promise<{ notes: Note[]; ver: number; presence: Presence[] }> {
  const [first, rx, ver, pres] = (await run([
    ["HVALS", HASH],
    ["HGETALL", RX],
    ["GET", VER],
    ["HGETALL", PRESENCE],
  ])) as [string[], unknown, unknown, unknown];
  let flat = first;
  if (!flat?.length) {
    // the very first version kept a list; move it into the hash once
    const old = (await one("LRANGE", OLD_LIST, 0, -1)) as string[];
    if (old?.length) {
      const cmds: Cmd[] = [];
      for (const s of old) {
        const n = parse<Stored>(s);
        if (n && validId(n.id)) cmds.push(["HSETNX", HASH, n.id, JSON.stringify(n)]);
      }
      cmds.push(["DEL", OLD_LIST], ["INCR", VER]);
      await run(cmds);
      flat = (await one("HVALS", HASH)) as string[];
    }
  }
  const notes = (flat ?? []).map((s) => parse<Stored>(s)).filter((n): n is Stored => !!n);
  return { notes: foldReactions(notes, pairs(rx)), ver: Number(ver) || 0, presence: readPresence(pairs(pres)) };
}

export type Upload = { name: string; type: string; data: string; kind: Attach["kind"]; w?: number; h?: number; thumb?: string; size: number };

export async function addNote(
  name: string,
  text: string,
  extra: { replyTo?: string; upload?: Upload } = {},
): Promise<{ note: Note; key: string }> {
  const key = randomBytes(24).toString("base64url");
  const n: Stored = { id: crypto.randomUUID(), name, text, at: Date.now(), keyHash: sha(key) };
  if (extra.replyTo) n.replyTo = extra.replyTo;
  const cmds: Cmd[] = [];
  const u = extra.upload;
  if (u) {
    const used = Number(await one("INCRBY", BYTES, u.size));
    if (used > STORE_MAX) {
      await one("INCRBY", BYTES, -u.size);
      throw new Full();
    }
    const att: Attach = { id: crypto.randomUUID(), kind: u.kind, name: u.name, type: u.type, size: u.size };
    if (u.w && u.h) Object.assign(att, { w: u.w, h: u.h });
    if (u.thumb) att.thumb = u.thumb;
    n.att = att;
    cmds.push(["SET", FILE(att.id), JSON.stringify({ type: u.type, name: u.name, data: u.data })]);
  }
  cmds.push(["HSET", HASH, n.id, JSON.stringify(n)], ["INCR", VER], ["HLEN", HASH]);
  const out = await run(cmds);
  // keep the store bounded: past KEEP messages, the oldest go (with their files and reactions)
  if (Number(out[out.length - 1]) > KEEP) {
    const all = ((await one("HVALS", HASH)) as string[]).map((s) => parse<Stored>(s)).filter((x): x is Stored => !!x);
    const rx = pairs(await one("HGETALL", RX));
    const drop: Cmd[] = [];
    for (const old of all.sort((a, b) => a.at - b.at).slice(0, all.length - KEEP)) drop.push(...(await dropCmds(old, rx)));
    await run(drop);
  }
  return { note: pub(n), key };
}

async function owned(id: string, key: unknown) {
  const n = await getOne(id);
  if (!n) throw new NotFound();
  if (!keyMatches(n, key)) throw new NotAllowed();
  return n;
}

export async function editNote(id: string, key: unknown, text: string): Promise<Note> {
  const n = await owned(id, key);
  if (!text && !n.att) throw new NotAllowed();
  const next: Stored = { ...n, text, editedAt: Date.now() };
  await run([
    ["HSET", HASH, id, JSON.stringify(next)],
    ["INCR", VER],
  ]);
  return pub(next);
}

export async function removeNote(id: string, key: unknown) {
  const n = await owned(id, key);
  await run([...(await dropCmds(n)), ["INCR", VER]]);
}

/** Sets this device's reaction to a message, or clears it when emoji is empty. */
export async function react(id: string, who: string, name: string, emoji: string) {
  if (!Number(await one("HEXISTS", HASH, id))) throw new NotFound();
  const field = `${id}|${who}`;
  await run([emoji ? ["HSET", RX, field, JSON.stringify({ e: emoji, n: name })] : ["HDEL", RX, field], ["INCR", VER]]);
}

/** Who's typing, and the newest message each person has seen. Doesn't bump the version: polls carry it. */
export async function setPresence(who: string, name: string, typing: boolean, seen: number) {
  await one("HSET", PRESENCE, who, JSON.stringify({ n: name, t: typing ? Date.now() : 0, s: seen }));
}

export async function getFile(id: string): Promise<{ type: string; name: string; data: string } | null> {
  return parse(await one("GET", FILE(id)));
}

// ---------- input checks ----------
export function cleanText(raw: unknown, allowEmpty = false): { text: string } | { error: string } {
  const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (!text && !allowEmpty) return { error: "Write something first." };
  if (text.length > TEXT_MAX) return { error: `Keep it under ${TEXT_MAX} characters.` };
  return { text };
}

export const INLINE = ["image/jpeg", "image/png", "image/webp", "image/gif"];

/** Does the file start the way its claimed image type says it should? */
function looksLike(type: string, b: Buffer) {
  const hex = b.subarray(0, 12).toString("hex");
  if (type === "image/jpeg") return hex.startsWith("ffd8ff");
  if (type === "image/png") return hex.startsWith("89504e470d0a1a0a");
  if (type === "image/gif") return hex.startsWith("47494638");
  if (type === "image/webp") return hex.startsWith("52494646") && b.subarray(8, 12).toString("latin1") === "WEBP";
  return false;
}

/** Checks an attachment: size, type, and that a "photo" really is one. */
export function cleanUpload(raw: unknown): { upload: Upload } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const data = typeof o.data === "string" ? o.data : "";
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { error: "That file didn't come through. Try again." };
  const bytes = Buffer.from(data, "base64");
  if (!bytes.length) return { error: "That file is empty." };
  if (bytes.length > FILE_MAX) return { error: `Files can be up to ${FILE_MAX / 1024 / 1024} MB.` };
  const name =
    (typeof o.name === "string" ? o.name : "")
      .replace(/[\u0000-\u001f\u007f/\\]/g, "")
      .trim()
      .slice(0, 120) || "file";
  let type = typeof o.type === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(o.type) ? o.type.toLowerCase().slice(0, 100) : "application/octet-stream";
  const image = INLINE.includes(type) && looksLike(type, bytes);
  if (INLINE.includes(type) && !image) type = "application/octet-stream";
  const upload: Upload = { name, type, data, kind: image ? "image" : "file", size: bytes.length };
  if (image) {
    const w = Number(o.w);
    const h = Number(o.h);
    if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 20000 && h <= 20000) Object.assign(upload, { w, h });
    if (typeof o.thumb === "string" && o.thumb.length < 6000 && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(o.thumb)) {
      upload.thumb = o.thumb;
    }
  }
  return { upload };
}

/** Trims and checks a new message. Returns the clean fields or a reason it was refused. */
export function cleanNote(
  input: unknown,
): { name: string; text: string; replyTo?: string; upload?: Upload } | { error: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  if (typeof o.website === "string" && o.website.trim()) return { error: "Refused." }; // bot trap
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim() : "";
  if (!name) return { error: "Add your name first." };
  if (name.length > NAME_MAX) return { error: `Keep the name under ${NAME_MAX} characters.` };
  let upload: Upload | undefined;
  if (o.att != null) {
    const u = cleanUpload(o.att);
    if ("error" in u) return u;
    upload = u.upload;
  }
  const t = cleanText(o.text, Boolean(upload));
  if ("error" in t) return t;
  const out: { name: string; text: string; replyTo?: string; upload?: Upload } = { name, text: t.text };
  if (validId(o.replyTo)) out.replyTo = o.replyTo;
  if (upload) out.upload = upload;
  return out;
}

const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f\u{1f3fb}-\u{1f3ff}\u20e3#*0-9])+$/u;
/** A reaction is a single emoji (with its modifiers), or empty to take one back. */
export function cleanEmoji(raw: unknown): string | null {
  if (raw === "" || raw == null) return "";
  if (typeof raw !== "string" || raw.length > 16 || !EMOJI.test(raw) || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(raw)) return null;
  return raw;
}

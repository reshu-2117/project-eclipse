// Storage for the messages people leave on the home page's last section.
// On Vercel, a Redis store (Vercel Marketplace: "Upstash for Redis") sets KV_REST_API_URL and KV_REST_API_TOKEN
// (or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN), and messages are kept there in one hash.
// Without those variables, messages go to a JSON file in .data/ (local dev and self-hosting only: Vercel's disk
// is read-only, so there the section says storage is not set up yet).
//
// Whoever sends a message gets a secret key back. Only its SHA-256 is stored; the key is what lets that
// person edit or unsend the message later. The key never leaves the sender's browser after that.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export type Note = { id: string; name: string; text: string; at: number; editedAt?: number };
type Stored = Note & { keyHash?: string };

export const NAME_MAX = 40;
export const TEXT_MAX = 1200;
const KEEP = 500;
const HASH = "eclipse:messages";
const OLD_LIST = "eclipse:notes"; // the first version kept a plain list; it is moved into the hash on read

export class StorageMissing extends Error {}
export class NotAllowed extends Error {}
export class NotFound extends Error {}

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

// ---------- backends ----------
function redisEnv() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function redis(cmd: (string | number)[]) {
  const env = redisEnv()!;
  const res = await fetch(env.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Redis answered ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

const parse = (s: unknown): Stored | null => {
  try {
    return typeof s === "string" ? (JSON.parse(s) as Stored) : null;
  } catch {
    return null;
  }
};

const FILE = path.join(process.cwd(), ".data", "notes.json");
const fileAllowed = () => !process.env.VERCEL;

async function readFile(): Promise<Stored[]> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as Stored[];
  } catch {
    return [];
  }
}
async function writeFile(all: Stored[]) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(all, null, 2));
}

async function readAll(): Promise<Stored[]> {
  if (redisEnv()) {
    const old = (await redis(["LRANGE", OLD_LIST, 0, -1])) as string[];
    if (old.length) {
      for (const s of old) {
        const n = parse(s);
        if (n && validId(n.id)) await redis(["HSETNX", HASH, n.id, JSON.stringify(n)]);
      }
      await redis(["DEL", OLD_LIST]);
    }
    const flat = (await redis(["HVALS", HASH])) as string[];
    return flat.map(parse).filter((n): n is Stored => !!n);
  }
  if (!fileAllowed()) throw new StorageMissing();
  return readFile();
}

async function getOne(id: string): Promise<Stored | null> {
  if (redisEnv()) return parse(await redis(["HGET", HASH, id]));
  if (!fileAllowed()) throw new StorageMissing();
  return (await readFile()).find((n) => n.id === id) ?? null;
}

async function put(n: Stored) {
  if (redisEnv()) {
    await redis(["HSET", HASH, n.id, JSON.stringify(n)]);
    return;
  }
  if (!fileAllowed()) throw new StorageMissing();
  const all = await readFile();
  const i = all.findIndex((x) => x.id === n.id);
  if (i >= 0) all[i] = n;
  else all.push(n);
  await writeFile(all);
}

async function drop(id: string) {
  if (redisEnv()) {
    await redis(["HDEL", HASH, id]);
    return;
  }
  if (!fileAllowed()) throw new StorageMissing();
  await writeFile((await readFile()).filter((n) => n.id !== id));
}

// ---------- the API the route uses ----------
export function storageReady() {
  return Boolean(redisEnv()) || fileAllowed();
}

/** Oldest first, like a conversation. */
export async function listNotes(): Promise<Note[]> {
  return (await readAll()).sort((a, b) => a.at - b.at).map(pub);
}

export async function addNote(name: string, text: string): Promise<{ note: Note; key: string }> {
  const key = randomBytes(24).toString("base64url");
  const n: Stored = { id: crypto.randomUUID(), name, text, at: Date.now(), keyHash: sha(key) };
  await put(n);
  // keep the store bounded: past KEEP messages, the oldest go
  const all = await readAll();
  if (all.length > KEEP) {
    for (const old of all.sort((a, b) => a.at - b.at).slice(0, all.length - KEEP)) await drop(old.id);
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
  const next: Stored = { ...n, text, editedAt: Date.now() };
  await put(next);
  return pub(next);
}

export async function removeNote(id: string, key: unknown) {
  await owned(id, key);
  await drop(id);
}

// ---------- input checks ----------
export function cleanText(raw: unknown): { text: string } | { error: string } {
  const text = typeof raw === "string" ? raw.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (!text) return { error: "Write something first." };
  if (text.length > TEXT_MAX) return { error: `Keep it under ${TEXT_MAX} characters.` };
  return { text };
}

/** Trims and checks a new message. Returns the clean fields or a reason it was refused. */
export function cleanNote(input: unknown): { name: string; text: string } | { error: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  if (typeof o.website === "string" && o.website.trim()) return { error: "Refused." }; // bot trap
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim() : "";
  if (!name) return { error: "Add your name first." };
  if (name.length > NAME_MAX) return { error: `Keep the name under ${NAME_MAX} characters.` };
  const t = cleanText(o.text);
  if ("error" in t) return t;
  return { name, text: t.text };
}

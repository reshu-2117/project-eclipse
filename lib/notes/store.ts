// Storage for the messages people leave on the home page's last section.
// On Vercel, connect a Redis store (Vercel Marketplace: "Upstash for Redis"); it sets KV_REST_API_URL and
// KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN), and notes are kept there.
// Without those variables, notes go to a JSON file in .data/ (local dev and self-hosting only: Vercel's disk
// is read-only and wiped between requests, so there the section says storage is not set up yet).

import { promises as fs } from "node:fs";
import path from "node:path";

export type Note = { id: string; name: string; text: string; at: number };

export const NAME_MAX = 40;
export const TEXT_MAX = 1200;
const KEEP = 200;
const KEY = "eclipse:notes";

export class StorageMissing extends Error {}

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

const FILE = path.join(process.cwd(), ".data", "notes.json");

async function readFile(): Promise<Note[]> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as Note[];
  } catch {
    return [];
  }
}

function fileAllowed() {
  return !process.env.VERCEL;
}

export function storageReady() {
  return Boolean(redisEnv()) || fileAllowed();
}

/** Newest first. */
export async function listNotes(): Promise<Note[]> {
  if (redisEnv()) {
    const rows = (await redis(["LRANGE", KEY, 0, KEEP - 1])) as string[];
    return rows.flatMap((r) => {
      try {
        return [JSON.parse(r) as Note];
      } catch {
        return [];
      }
    });
  }
  if (!fileAllowed()) throw new StorageMissing();
  return readFile();
}

export async function addNote(note: Note) {
  if (redisEnv()) {
    await redis(["LPUSH", KEY, JSON.stringify(note)]);
    await redis(["LTRIM", KEY, 0, KEEP - 1]);
    return;
  }
  if (!fileAllowed()) throw new StorageMissing();
  const notes = [note, ...(await readFile())].slice(0, KEEP);
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(notes, null, 2));
}

/** Trims and checks a submission. Returns the clean fields or a reason it was refused. */
export function cleanNote(input: unknown): { name: string; text: string } | { error: string } {
  const o = (input ?? {}) as Record<string, unknown>;
  if (typeof o.website === "string" && o.website.trim()) return { error: "Refused." }; // bot trap
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim() : "";
  const text = typeof o.text === "string" ? o.text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim() : "";
  if (!name) return { error: "Add your name first." };
  if (!text) return { error: "Write something first." };
  if (text.length > TEXT_MAX) return { error: `Keep it under ${TEXT_MAX} characters.` };
  if (name.length > NAME_MAX) return { error: `Keep the name under ${NAME_MAX} characters.` };
  return { name, text };
}

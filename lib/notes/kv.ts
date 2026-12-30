// A very small key-value layer for the channel. On Vercel it talks to the Redis store (Vercel Marketplace:
// "Upstash for Redis") through Upstash's REST pipeline, so several commands cost one round trip. Without
// Redis it keeps everything in a JSON file in .data/ (local development and self-hosting only: Vercel's disk is
// read-only, so there the channel says storage isn't set up yet).
//
// Only the handful of commands the channel uses are supported by the file backend.

import { promises as fs } from "node:fs";
import path from "node:path";

export type Cmd = (string | number)[];

export class StorageMissing extends Error {}

function redisEnv() {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

const fileAllowed = () => !process.env.VERCEL;

export function storageReady() {
  return Boolean(redisEnv()) || fileAllowed();
}

/** Runs the commands in order and returns each one's result. */
export async function run(cmds: Cmd[]): Promise<unknown[]> {
  if (!cmds.length) return [];
  const env = redisEnv();
  if (env) {
    const res = await fetch(`${env.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmds),
      cache: "no-store",
      // never let a slow Redis hold a request open: fail fast, and the page retries
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`Redis answered ${res.status}`);
    const out = (await res.json()) as { result?: unknown; error?: string }[];
    return out.map((r) => {
      if (r.error) throw new Error(`Redis: ${r.error}`);
      return r.result;
    });
  }
  if (!fileAllowed()) throw new StorageMissing();
  return runFile(cmds);
}

/** One command. */
export async function one(...cmd: Cmd): Promise<unknown> {
  return (await run([cmd]))[0];
}

/** Redis answers HGETALL with a flat [field, value, field, value] list. */
export function pairs(flat: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(flat)) for (let i = 0; i + 1 < flat.length; i += 2) out[String(flat[i])] = String(flat[i + 1]);
  else if (flat && typeof flat === "object") Object.assign(out, flat);
  return out;
}

// ---------- the file backend ----------
type Db = { h: Record<string, Record<string, string>>; s: Record<string, string>; z?: Record<string, Record<string, number>> };
const DIR = path.join(process.cwd(), ".data");
const FILE = path.join(DIR, "channel.json");
const OLD = path.join(DIR, "notes.json"); // what the first version kept: a plain array of messages
let db: Db | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<Db> {
  if (db) return db;
  try {
    db = JSON.parse(await fs.readFile(FILE, "utf8")) as Db;
  } catch {
    db = { h: {}, s: {} };
    try {
      const old = JSON.parse(await fs.readFile(OLD, "utf8")) as { id: string }[];
      db.h["eclipse:messages"] = Object.fromEntries(old.map((n) => [n.id, JSON.stringify(n)]));
    } catch {}
  }
  return db;
}

function runFile(cmds: Cmd[]): Promise<unknown[]> {
  const job = queue.then(async () => {
    const d = await load();
    let wrote = false;
    const out = cmds.map(([op, k, ...a]) => {
      const key = String(k);
      const h = (d.h[key] ??= {});
      const z = ((d.z ??= {})[key] ??= {});
      const byScore = () => Object.entries(z).sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1)).map((e) => e[0]);
      switch (String(op).toUpperCase()) {
        case "HVALS":
          return Object.values(h);
        case "HGETALL":
          return Object.entries(h).flat();
        case "HGET":
          return h[String(a[0])] ?? null;
        case "HEXISTS":
          return String(a[0]) in h ? 1 : 0;
        case "HLEN":
          return Object.keys(h).length;
        case "HSET":
          wrote = true;
          for (let i = 0; i + 1 < a.length; i += 2) h[String(a[i])] = String(a[i + 1]);
          return 1;
        case "HSETNX":
          if (String(a[0]) in h) return 0;
          wrote = true;
          h[String(a[0])] = String(a[1]);
          return 1;
        case "HDEL":
          wrote = true;
          return a.filter((f) => delete h[String(f)]).length;
        case "GET":
          return d.s[key] ?? null;
        case "SET":
          wrote = true;
          d.s[key] = String(a[0]);
          return "OK";
        case "DEL":
          wrote = true;
          for (const x of [key, ...a.map(String)]) {
            delete d.s[x];
            delete d.h[x];
            delete d.z?.[x];
          }
          return 1;
        case "INCR":
        case "INCRBY": {
          wrote = true;
          const v = Number(d.s[key] ?? 0) + Number(a[0] ?? 1);
          d.s[key] = String(v);
          return v;
        }
        case "LRANGE":
          return [];
        case "HMGET":
          return a.map((f) => h[String(f)] ?? null);
        case "ZADD": {
          wrote = true;
          const nx = String(a[0]).toUpperCase() === "NX";
          const args = nx ? a.slice(1) : a;
          let added = 0;
          for (let i = 0; i + 1 < args.length; i += 2) {
            const m = String(args[i + 1]);
            if (m in z && nx) continue;
            if (!(m in z)) added++;
            z[m] = Number(args[i]);
          }
          return added;
        }
        case "ZREM":
          wrote = true;
          return a.filter((m) => delete z[String(m)]).length;
        case "ZCARD":
          return Object.keys(z).length;
        case "ZRANGE": {
          // ZRANGE key start stop (by rank, negative counts from the end)
          const all = byScore();
          const n = all.length;
          let lo = Number(a[0]);
          let hi = Number(a[1]);
          if (lo < 0) lo = Math.max(0, n + lo);
          if (hi < 0) hi = n + hi;
          return all.slice(lo, hi + 1);
        }
        default:
          throw new Error(`Unsupported command ${op}`);
      }
    });
    if (wrote) {
      await fs.mkdir(DIR, { recursive: true });
      await fs.writeFile(FILE, JSON.stringify(d));
    }
    return out;
  });
  queue = job.catch(() => {});
  return job;
}

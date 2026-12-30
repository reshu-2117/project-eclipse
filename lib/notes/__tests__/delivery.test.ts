// Sending, against the file backend in a throwaway folder: a retried message is never posted twice, order holds,
// and the list stays the newest window however many messages there are.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "eclipse-notes-"));
let store: typeof import("../store");

beforeAll(async () => {
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  delete process.env.KV_REST_API_URL;
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.VERCEL;
  store = await import("../store");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const key = "k".repeat(40);

describe("delivery", () => {
  it("answers a retry with the message that already landed, instead of posting it twice", async () => {
    const id = crypto.randomUUID();
    const a = await store.addNote("Ana", "hello", { id, key });
    const b = await store.addNote("Ana", "hello", { id, key });
    expect(b.note).toEqual(a.note);
    const { notes } = await store.listNotes();
    expect(notes.filter((n) => n.id === id)).toHaveLength(1);
  });

  it("won't let someone else's key claim an id that's taken", async () => {
    const id = crypto.randomUUID();
    await store.addNote("Ana", "mine", { id, key });
    await expect(store.addNote("Ben", "theirs", { id, key: "x".repeat(40) })).rejects.toBeInstanceOf(store.NotAllowed);
  });

  it("keeps hundreds of quick messages, in order, each exactly once", async () => {
    const sent: string[] = [];
    for (let i = 0; i < 300; i++) {
      const id = crypto.randomUUID();
      sent.push(id);
      await store.addNote("Ana", `m${i}`, { id, key });
    }
    const { notes, total } = await store.listNotes();
    expect(total).toBeGreaterThanOrEqual(300);
    const got = notes.map((n) => n.id).filter((id) => sent.includes(id));
    expect(got).toEqual(sent);
  });

  it("serves only the newest window, oldest first", async () => {
    for (let i = 0; i < store.WINDOW + 20; i++) await store.addNote("Ben", `w${i}`);
    const { notes, total } = await store.listNotes();
    expect(total).toBeGreaterThan(store.WINDOW);
    expect(notes).toHaveLength(store.WINDOW);
    expect(notes[notes.length - 1].text).toBe(`w${store.WINDOW + 19}`);
    for (let i = 1; i < notes.length; i++) expect(notes[i].at).toBeGreaterThanOrEqual(notes[i - 1].at);
  });

  it("unsending takes the message out of the order too", async () => {
    const id = crypto.randomUUID();
    await store.addNote("Ana", "bye", { id, key });
    await store.removeNote(id, key);
    const { notes, total } = await store.listNotes();
    expect(notes.some((n) => n.id === id)).toBe(false);
    expect(notes.length).toBe(Math.min(total, store.WINDOW));
  });

  it("takes the page's id and key only when both are well formed", () => {
    const id = crypto.randomUUID();
    expect(store.cleanNote({ name: "A", text: "x", id, key })).toMatchObject({ id, key });
    expect(store.cleanNote({ name: "A", text: "x", id, key: "short" })).not.toHaveProperty("id");
    expect(store.cleanNote({ name: "A", text: "x", id: "nope", key })).not.toHaveProperty("key");
  });
});

import { describe, expect, it } from "vitest";
import { cleanEmoji, cleanNote, cleanUpload, deviceId, FILE_MAX, foldReactions, readPresence } from "../store";

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
const id = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("cleanNote", () => {
  it("needs a name and some text", () => {
    expect(cleanNote({ name: "", text: "hi" })).toEqual({ error: "Add your name first." });
    expect(cleanNote({ name: "Ana", text: "  " })).toEqual({ error: "Write something first." });
    expect(cleanNote({ name: " Ana ", text: " hi " })).toEqual({ name: "Ana", text: "hi" });
  });
  it("lets a photo go without a caption, and keeps a valid reply", () => {
    const n = cleanNote({ name: "Ana", text: "", replyTo: id, att: { name: "a.png", type: "image/png", data: png, w: 4, h: 3 } });
    expect("error" in n).toBe(false);
    if ("error" in n) return;
    expect(n.replyTo).toBe(id);
    expect(n.upload).toMatchObject({ kind: "image", type: "image/png", w: 4, h: 3 });
  });
  it("drops a reply to something that isn't a message id", () => {
    const n = cleanNote({ name: "Ana", text: "x", replyTo: "nope" });
    expect(n).toEqual({ name: "Ana", text: "x" });
  });
  it("refuses the bot trap", () => {
    expect(cleanNote({ name: "Ana", text: "x", website: "spam" })).toEqual({ error: "Refused." });
  });
});

describe("cleanUpload", () => {
  it("treats a file that only claims to be an image as a plain file", () => {
    const u = cleanUpload({ name: "x.png", type: "image/png", data: Buffer.from("<svg onload=alert(1)>").toString("base64") });
    expect(u).toMatchObject({ upload: { kind: "file", type: "application/octet-stream" } });
  });
  it("keeps an SVG as a download, never inline", () => {
    const u = cleanUpload({ name: "x.svg", type: "image/svg+xml", data: Buffer.from("<svg/>").toString("base64") });
    expect(u).toMatchObject({ upload: { kind: "file", type: "image/svg+xml" } });
  });
  it("refuses files over the limit, and bad data", () => {
    const big = Buffer.alloc(FILE_MAX + 1).toString("base64");
    expect(cleanUpload({ name: "big", type: "application/pdf", data: big })).toHaveProperty("error");
    expect(cleanUpload({ name: "x", type: "text/plain", data: "not base64!" })).toHaveProperty("error");
  });
  it("cleans the file name", () => {
    const u = cleanUpload({ name: "../../etc/pass\u0000wd", type: "text/plain", data: Buffer.from("hi").toString("base64") });
    expect(u).toMatchObject({ upload: { name: "....etcpasswd" } });
  });
});

describe("reactions and presence", () => {
  it("folds reactions onto their messages, oldest message first", () => {
    const notes = [
      { id: "b", name: "B", text: "2", at: 2, keyHash: "secret" },
      { id: "a", name: "A", text: "1", at: 1 },
    ];
    const out = foldReactions(notes, {
      "a|d1": JSON.stringify({ e: "❤️", n: "Ana" }),
      "a|d2": JSON.stringify({ e: "😂", n: "Ben" }),
      "x|d1": "broken",
    });
    expect(out.map((n) => n.id)).toEqual(["a", "b"]);
    expect(out[0].rx).toEqual([
      { e: "❤️", by: "d1", name: "Ana" },
      { e: "😂", by: "d2", name: "Ben" },
    ]);
    expect(out[1]).not.toHaveProperty("keyHash");
    expect(out[1]).not.toHaveProperty("rx");
  });
  it("only counts recent typing", () => {
    const p = readPresence({ d1: JSON.stringify({ n: "Ana", t: 1000, s: 5 }), d2: JSON.stringify({ n: "Ben", t: 9000, s: 0 }) }, 10_000);
    expect(p).toEqual([
      { by: "d1", name: "Ana", typing: false, seen: 5 },
      { by: "d2", name: "Ben", typing: true, seen: 0 },
    ]);
  });
  it("accepts a single emoji or nothing", () => {
    expect(cleanEmoji("❤️")).toBe("❤️");
    expect(cleanEmoji("👍🏽")).toBe("👍🏽");
    expect(cleanEmoji("🇮🇳")).toBe("🇮🇳");
    expect(cleanEmoji("")).toBe("");
    expect(cleanEmoji("hi")).toBeNull();
    expect(cleanEmoji("1")).toBeNull();
    expect(cleanEmoji("<b>")).toBeNull();
  });
  it("hashes a device secret to a short id", () => {
    expect(deviceId("short")).toBeNull();
    const d = deviceId("abcdefghijklmnopqrstuvwxyz012345");
    expect(d).toMatch(/^[0-9a-f]{16}$/);
  });
});

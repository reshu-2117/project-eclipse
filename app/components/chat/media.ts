// Getting photos and files ready to send, in the browser.
//
// Photos are redrawn onto a canvas: that turns them the right way up (from the camera's orientation tag),
// shrinks them to at most 1600 px on the long edge, and drops every bit of metadata, GPS location included.
// They go out as WebP where the browser can make it, JPEG otherwise. A 24 px copy rides along with the message
// as a blurred preview, so a photo has its shape and colour before it loads. Animated GIFs are sent as they
// are, so they keep moving.

export const FILE_MAX = 3 * 1024 * 1024; // the server's limit, see lib/notes/store.ts
const EDGE = 1600;

export type Prepared = {
  name: string;
  type: string;
  data: string; // base64
  size: number;
  kind: "image" | "file";
  w?: number;
  h?: number;
  thumb?: string;
  /** an object URL to show it before it's sent */
  preview?: string;
};

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function extOf(name: string) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(name);
  return m ? m[1].toUpperCase() : "FILE";
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
}

function canvasBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob | null> {
  return new Promise((ok) => c.toBlob(ok, type, q));
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // older Safari: an <img> also honours the orientation tag
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

const isImage = (f: Blob) => /^image\/(jpeg|png|webp|gif|heic|heif|avif|bmp)$/i.test(f.type);

/** Gets any picked, pasted, dropped or photographed file ready to send. */
export async function prepare(file: File | Blob, name = (file as File).name || "photo"): Promise<Prepared> {
  if (isImage(file)) {
    try {
      return await prepImage(file, name);
    } catch {
      // a format this browser can't draw (HEIC on desktop Chrome, say): send it as a file instead
    }
  }
  if (file.size > FILE_MAX) throw new Error(`Files can be up to ${FILE_MAX / 1024 / 1024} MB. That one is ${fmtBytes(file.size)}.`);
  return { name, type: file.type || "application/octet-stream", data: await toBase64(file), size: file.size, kind: "file" };
}

async function prepImage(file: Blob, name: string): Promise<Prepared> {
  const src = await decode(file);
  const w0 = "naturalWidth" in src ? src.naturalWidth : src.width;
  const h0 = "naturalHeight" in src ? src.naturalHeight : src.height;
  if (!w0 || !h0) throw new Error("empty image");

  // a small animated GIF goes as it is
  if (file.type === "image/gif" && file.size <= FILE_MAX) {
    return { name, type: "image/gif", data: await toBase64(file), size: file.size, kind: "image", w: w0, h: h0, thumb: thumbOf(src, w0, h0), preview: URL.createObjectURL(file) };
  }

  const k = Math.min(1, EDGE / Math.max(w0, h0));
  const w = Math.round(w0 * k);
  const h = Math.round(h0 * k);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, w, h);
  let blob = await canvasBlob(c, "image/webp", 0.82);
  if (!blob || blob.type !== "image/webp") blob = await canvasBlob(c, "image/jpeg", 0.85);
  if (!blob) throw new Error("couldn't encode");
  for (let q = 0.7; blob.size > FILE_MAX && q > 0.3; q -= 0.15) blob = (await canvasBlob(c, "image/jpeg", q)) ?? blob;
  const ext = blob.type === "image/webp" ? "webp" : "jpg";
  return {
    name: name.replace(/\.[a-z0-9]+$/i, "") + "." + ext,
    type: blob.type,
    data: await toBase64(blob),
    size: blob.size,
    kind: "image",
    w,
    h,
    thumb: thumbOf(src, w0, h0),
    preview: URL.createObjectURL(blob),
  };
}

function thumbOf(src: CanvasImageSource, w0: number, h0: number) {
  const k = 24 / Math.max(w0, h0);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w0 * k));
  c.height = Math.max(1, Math.round(h0 * k));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.6);
}

/** This browser's own secret, to tell its reactions and presence apart. Never leaves except as a header. */
export function deviceSecret() {
  const K = "eclipse:device";
  let s = localStorage.getItem(K);
  if (!s || !/^[A-Za-z0-9_-]{20,64}$/.test(s)) {
    const b = crypto.getRandomValues(new Uint8Array(24));
    s = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    localStorage.setItem(K, s);
  }
  return s;
}

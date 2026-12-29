import { connection } from "next/server";
import { refuse } from "@/lib/notes/gate";
import { getFile, INLINE, validId } from "@/lib/notes/store";

/** A photo or file from the chat: ?id=<attachment id>, behind the same code as everything else. */
export async function GET(request: Request) {
  await connection();
  const refused = refuse(request);
  if (refused) return refused;
  const id = new URL(request.url).searchParams.get("id");
  if (!validId(id)) return Response.json({ error: "Bad request." }, { status: 400 });
  try {
    const f = await getFile(id);
    if (!f) return Response.json({ error: "That file is gone." }, { status: 404 });
    const inline = INLINE.includes(f.type);
    const bytes = Buffer.from(f.data, "base64");
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": inline ? f.type : "application/octet-stream",
        "Content-Length": String(bytes.length),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch {
    return Response.json({ error: "Couldn't load that file." }, { status: 502 });
  }
}

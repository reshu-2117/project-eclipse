import { refuse } from "@/lib/notes/gate";
import { deviceId, NAME_MAX, setPresence } from "@/lib/notes/store";
import { body, fail } from "../shared";

/** Presence: { name, typing, seen }: whether this person is typing, and the newest message they've seen. */
export async function POST(request: Request) {
  const refused = refuse(request);
  if (refused) return refused;
  const who = deviceId(request.headers.get("x-device"));
  const b = await body(request);
  if (!who || !b) return Response.json({ error: "Bad request." }, { status: 400 });
  const name = typeof b.name === "string" ? b.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
  const seen = Number(b.seen);
  try {
    await setPresence(who, name, b.typing === true, Number.isFinite(seen) && seen > 0 ? Math.min(seen, Date.now()) : 0);
    return Response.json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

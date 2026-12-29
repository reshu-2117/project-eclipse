import { refuse } from "@/lib/notes/gate";
import { cleanEmoji, deviceId, NAME_MAX, react, validId } from "@/lib/notes/store";
import { body, fail } from "../shared";

/** React: { id, e, name }. One reaction per person per message; e = "" takes it back. Needs x-device. */
export async function POST(request: Request) {
  const refused = refuse(request);
  if (refused) return refused;
  const who = deviceId(request.headers.get("x-device"));
  const b = await body(request);
  const e = cleanEmoji(b?.e);
  if (!who || !b || !validId(b.id) || e === null) return Response.json({ error: "Bad request." }, { status: 400 });
  const name = typeof b.name === "string" ? b.name.replace(/\s+/g, " ").trim().slice(0, NAME_MAX) : "";
  try {
    await react(b.id, who, name, e);
    return Response.json({ ok: true, me: who });
  } catch (err) {
    return fail(err);
  }
}

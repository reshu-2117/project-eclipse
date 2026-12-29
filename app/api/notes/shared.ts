import { Full, NotAllowed, NotFound, StorageMissing } from "@/lib/notes/store";

export const NOT_SET_UP = "Messages can't be saved yet: the site's storage isn't connected.";

export function fail(e: unknown) {
  if (e instanceof StorageMissing) return Response.json({ error: NOT_SET_UP }, { status: 503 });
  if (e instanceof NotFound) return Response.json({ error: "That message is already gone." }, { status: 404 });
  if (e instanceof NotAllowed) return Response.json({ error: "Only the person who sent it can change it." }, { status: 403 });
  if (e instanceof Full) {
    return Response.json({ error: "The relay is full of photos and files. Unsend some old ones to make room." }, { status: 507 });
  }
  return Response.json({ error: "Something went wrong. Try again." }, { status: 502 });
}

export async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

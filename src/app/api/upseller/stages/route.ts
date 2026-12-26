import { json, requireSession, route } from "@/lib/api";
import { upsellerCall } from "@/lib/upseller-route";
import { orgSession, stageCounts, trackSession } from "@/lib/upseller-web";

export const runtime = "nodejs";

/** Quantos pedidos em cada etapa da UpSeller. */
export const GET = route(async () => {
  const s = await requireSession();
  const session = await upsellerCall(async () => orgSession(s.org));
  return json({ counts: await upsellerCall(() => trackSession(s.org.id, () => stageCounts(session))) });
});

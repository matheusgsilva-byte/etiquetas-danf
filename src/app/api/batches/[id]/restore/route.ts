import { ApiError, json, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";

/** Tira a impressão da lixeira (volta para a lista, como estava). */
export const POST = route(async (_req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id, deletedAt: { not: null } } });
  if (!batch) throw new ApiError(404, "Esta impressão não está mais na lixeira.");
  await db.batch.update({ where: { id }, data: { deletedAt: null } });
  await audit(s.org.id, s.user.id, "batch.restored", id);
  return json({ ok: true, kind: batch.kind });
});

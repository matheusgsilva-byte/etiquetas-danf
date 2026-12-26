import { ApiError, json, requireSession, route, type IdParams } from "@/lib/api";
import { db } from "@/lib/db";

export const GET = route(async (_req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const imp = await db.upsellerImport.findFirst({
    where: { id, orgId: s.org.id },
    select: { id: true, batchId: true, status: true, step: true, error: true, orderCount: true, createdAt: true, updatedAt: true },
  });
  if (!imp) throw new ApiError(404, "Busca não encontrada.");
  return json({ import: imp });
});

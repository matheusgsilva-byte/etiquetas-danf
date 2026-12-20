import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { MIXED_LOT } from "@/lib/lots";

const schema = z.object({ lotKeys: z.array(z.string()).min(1).max(5_000) });

/** Tira a marcação de "já impresso" dos lotes escolhidos, para imprimir de novo. */
export const POST = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id, deletedAt: null } });
  if (!batch) throw new ApiError(404, "Impressão não encontrada.");
  if (batch.status === "GENERATING") throw new ApiError(409, "Aguarde a geração do PDF terminar.");
  const { lotKeys } = await parseBody(req, schema);
  const r = await db.label.updateMany({
    where: {
      batchId: id,
      printedAt: { not: null },
      OR: [
        { lotKey: { in: lotKeys.filter((k) => k !== MIXED_LOT) } },
        ...(lotKeys.includes(MIXED_LOT) ? [{ lotKey: null }] : []),
      ],
    },
    data: { printedAt: null },
  });
  await audit(s.org.id, s.user.id, "mass.unprint", id);
  return json({ ok: true, pages: r.count });
});

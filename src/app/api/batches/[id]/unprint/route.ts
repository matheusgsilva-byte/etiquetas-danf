import { z } from "zod";
import { ApiError, json, parseBody, requireRole, requireSession, route, type IdParams } from "@/lib/api";
import { verifyPassword } from "@/lib/auth/crypto";
import { rateLimit } from "@/lib/rate-limit";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { MIXED_LOT } from "@/lib/lots";

const schema = z.object({ lotKeys: z.array(z.string()).min(1).max(5_000), pin: z.string().max(64).optional() });

/** Tira a marcação de "já impresso" dos lotes escolhidos, para imprimir de novo. */
export const POST = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id } });
  if (!batch) throw new ApiError(404, "Impressão não encontrada.");
  if (batch.status === "GENERATING") throw new ApiError(409, "Aguarde a geração do PDF terminar.");
  const { lotKeys, pin } = await parseBody(req, schema);
  // Mesma proteção da regra da máquina: com senha criada, exige a senha; sem senha, só admin.
  if (s.org.massPinHash) {
    await rateLimit(`machine-pin:${s.org.id}`, 10, 900);
    if (!pin || !(await verifyPassword(pin, s.org.massPinHash))) throw new ApiError(403, "Senha incorreta.", "WRONG_PIN");
  } else {
    requireRole(s, ["OWNER", "ADMIN"]);
  }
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

import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { verifyPassword } from "@/lib/auth/crypto";
import { db } from "@/lib/db";
import { MIXED_LOT } from "@/lib/lots";
import { lotNames, ordersInLots } from "@/lib/print-history";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({ lotKeys: z.array(z.string()).min(1).max(5_000), pin: z.string().max(64).optional() });

/**
 * Marca lotes como impressos sem imprimir (ex.: foram desmarcados por engano,
 * ou impressos por fora). Pede a senha da máquina, como o desmarcar.
 */
export const POST = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id, deletedAt: null } });
  if (!batch) throw new ApiError(404, "Impressão não encontrada.");
  if (batch.status === "GENERATING") throw new ApiError(409, "Aguarde a geração do PDF terminar.");
  const { lotKeys, pin } = await parseBody(req, schema);
  if (s.org.massPinHash) {
    await rateLimit(`machine-pin:${s.org.id}`, 10, 900);
    if (!pin) throw new ApiError(403, "Digite a senha da máquina.", "PIN_REQUIRED");
    if (!(await verifyPassword(pin, s.org.massPinHash))) throw new ApiError(403, "Senha incorreta.", "WRONG_PIN");
  } else if (!["OWNER", "ADMIN"].includes(s.role)) {
    throw new ApiError(403, "Só administradores fazem isso enquanto não houver senha da máquina (Configurações).", "FORBIDDEN");
  }
  const r = await db.label.updateMany({
    where: {
      batchId: id,
      excluded: false,
      printedAt: null,
      OR: [{ lotKey: { in: lotKeys.filter((k) => k !== MIXED_LOT) } }, ...(lotKeys.includes(MIXED_LOT) ? [{ lotKey: null }] : [])],
    },
    data: { printedAt: new Date() },
  });
  const names = await lotNames(id, lotKeys);
  await audit(s.org.id, s.user.id, "mass.mark_printed", id, {
    pages: r.count,
    orders: await ordersInLots(id, lotKeys),
    lots: lotKeys.slice(0, 30).map((k) => names.get(k) ?? k),
    lotCount: lotKeys.length,
  });
  return json({ ok: true, pages: r.count });
});

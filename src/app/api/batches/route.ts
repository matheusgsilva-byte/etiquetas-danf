import { z } from "zod";
import { json, parseBody, requireSession, route } from "@/lib/api";
import { db } from "@/lib/db";
import { normalizeSettings } from "@/lib/output-settings";
import { serializeBatch } from "@/lib/serializers";

/** Lotes em andamento (ainda sem PDF gerado) — para retomar uma unificação. */
export const GET = route(async (req) => {
  const s = await requireSession();
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") === "MASS" ? "MASS" : "UNIFY";
  // ?lixeira=1: as excluídas nos últimos dias, para restaurar.
  const trash = sp.get("lixeira") === "1";
  const batches = await db.batch.findMany({
    // Impressão em massa: lista também as já impressas (um lote é impresso por partes).
    where: trash
      ? { orgId: s.org.id, kind, deletedAt: { not: null } }
      : kind === "MASS"
        ? { orgId: s.org.id, kind, deletedAt: null, files: { some: {} } }
        : { orgId: s.org.id, kind, deletedAt: null, status: { in: ["DRAFT", "ANALYZING", "READY", "GENERATING", "FAILED"] }, files: { some: {} } },
    orderBy: trash ? { deletedAt: "desc" } : { updatedAt: "desc" },
    take: trash ? 50 : 10,
    include: { _count: { select: { files: true, labels: true } } },
  });
  // Impressão em massa: quantas páginas já saíram (a lista mostra o andamento real).
  const printed =
    kind === "MASS" && batches.length
      ? await db.label.groupBy({
          by: ["batchId"],
          where: { batchId: { in: batches.map((b) => b.id) }, printedAt: { not: null }, excluded: false },
          _count: true,
        })
      : [];
  const active =
    kind === "MASS" && batches.length
      ? await db.label.groupBy({ by: ["batchId"], where: { batchId: { in: batches.map((b) => b.id) }, excluded: false }, _count: true })
      : [];
  // Pedidos (não páginas): etiqueta + DANFE do mesmo pedido contam 1. Impresso = alguma página impressa.
  const orderRows =
    kind === "MASS" && batches.length
      ? await db.$queryRaw<{ batchId: string; orders: bigint; printed: bigint }[]>`
          SELECT "batchId",
                 COUNT(DISTINCT COALESCE("orderRef", id)) AS orders,
                 COUNT(DISTINCT COALESCE("orderRef", id)) FILTER (WHERE "printedAt" IS NOT NULL) AS printed
          FROM "Label"
          WHERE "batchId" = ANY(${batches.map((b) => b.id)}) AND excluded = false
          GROUP BY "batchId"`
      : [];
  const ordersBy = new Map(orderRows.map((r) => [r.batchId, { orders: Number(r.orders), printed: Number(r.printed) }]));
  const printedBy = new Map(printed.map((p) => [p.batchId, p._count]));
  const activeBy = new Map(active.map((p) => [p.batchId, p._count]));
  return json({
    batches: batches.map((b) => ({
      ...serializeBatch(b),
      files: b._count.files,
      labels: b._count.labels,
      printedPages: printedBy.get(b.id) ?? 0,
      activePages: activeBy.get(b.id) ?? b._count.labels,
      orders: ordersBy.get(b.id)?.orders ?? 0,
      printedOrders: ordersBy.get(b.id)?.printed ?? 0,
    })),
  });
});

const schema = z.object({
  name: z.string().trim().max(120).optional(),
  kind: z.enum(["UNIFY", "MASS"]).default("UNIFY"),
});

export const POST = route(async (req) => {
  const s = await requireSession();
  const body = await parseBody(req, schema);
  const now = new Date();
  const when = now.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
  const name = body.name || `${body.kind === "MASS" ? "Impressão em massa" : "Unificação"} ${when}`;
  // A máquina de embalar usa etiqueta 10 × 15 em tamanho real.
  const settings =
    body.kind === "MASS"
      ? normalizeSettings({ format: "LABEL_100x150", scaleMode: "FIT", trimWhitespace: false, autoRotate: false, lotSeparators: false })
      : normalizeSettings(s.org.defaultSettings);
  const batch = await db.batch.create({
    data: { orgId: s.org.id, createdById: s.user.id, name, kind: body.kind, settings },
  });
  return json({ batch: serializeBatch(batch) }, { status: 201 });
});

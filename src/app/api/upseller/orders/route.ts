import { z } from "zod";
import { json, requireSession, route } from "@/lib/api";
import { batchLabel } from "@/lib/batch-name";
import { db } from "@/lib/db";
import { upsellerCall } from "@/lib/upseller-route";
import { listOrders, orgSession, pickupCounts, printCounts, SEARCH_TYPES, STAGES, TIME_TYPES, trackSession, type StageId } from "@/lib/upseller-web";

export const runtime = "nodejs";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const q = z.object({
  stage: z.enum(Object.keys(STAGES) as [StageId, ...StageId[]]).default("IMPRIMIR"),
  printed: z.enum(["0", "1"]).optional(),
  pickup: z.enum(["to_pickup", "pickup_exception", "uploading"]).optional(),
  platform: z.string().regex(/^[a-z_]{2,20}$/).optional(),
  shopIds: z.string().regex(/^[\d,]{1,4000}$/).optional(),
  authIds: z.string().regex(/^[\d,]{1,4000}$/).optional(),
  productTypes: z.string().regex(/^[a-z_,]{1,60}$/).optional(),
  printState: z.enum(["0-0", "0-1", "1-0", "1-1"]).optional(),
  invoice: z.enum(["0", "1", "2", "3"]).optional(),
  timeType: z.coerce.number().int().refine((v) => (TIME_TYPES as readonly number[]).includes(v)).optional(),
  searchType: z.coerce.number().int().refine((v) => (SEARCH_TYPES as readonly number[]).includes(v)).optional(),
  start: date.optional(),
  end: date.optional(),
  search: z.string().max(4000).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(10).max(300).default(100),
});

/** Pedidos da UpSeller (só leitura, sem valores). */
export const GET = route(async (req) => {
  const s = await requireSession();
  const p = q.parse(Object.fromEntries(new URL(req.url).searchParams));
  const session = await upsellerCall(async () => orgSession(s.org));
  const f = {
    stage: p.stage,
    printed: p.printed === undefined ? undefined : (Number(p.printed) as 0 | 1),
    pickup: p.pickup,
    platform: p.platform,
    shopIds: p.shopIds?.split(",").filter(Boolean),
    authIds: p.authIds?.split(",").filter(Boolean),
    productTypes: p.productTypes?.split(",").filter((x) => ["sku_item", "sku_items", "skus_items"].includes(x)),
    printState: p.printState,
    invoice: p.invoice,
    timeType: p.timeType,
    searchType: p.searchType,
    start: p.start,
    end: p.end,
    // Nome e observações aceitam espaços; os números não.
    search: (p.searchType === 8 || p.searchType === 12 ? p.search?.trim() : p.search?.replace(/\s+/g, "").trim()) || undefined,
    page: p.page,
    pageSize: p.pageSize,
  };
  const out = await upsellerCall(() =>
    trackSession(s.org.id, async () => {
      const [list, counts, pickup] = await Promise.all([
        listOrders(session, f),
        f.stage === "IMPRIMIR" ? printCounts(session, f) : null,
        f.stage === "RETIRADA" ? pickupCounts(session, f) : null,
      ]);
      return { ...list, printCounts: counts ? { printed: counts.printed, unPrinted: counts.unPrinted } : null, pickupCounts: pickup };
    }),
  );
  // Situação no LabelHub (pelo código UP impresso na etiqueta/DANFE): em qual
  // impressão em massa está e se já foi impresso aqui. Nada disso muda a UpSeller.
  const codes = [...new Set(out.orders.map((o) => o.upCode).filter(Boolean))];
  const rows = codes.length
    ? await db.label.findMany({
        where: { orderRef: { in: codes }, excluded: false, batch: { orgId: s.org.id, deletedAt: null, kind: "MASS" } },
        select: { orderRef: true, printedAt: true, batch: { select: { id: true, name: true, title: true, createdAt: true } } },
      })
    : [];
  const info = new Map<string, { batchId: string; batchName: string; at: number; printedAt: Date | null }>();
  for (const r of rows) {
    const cur = info.get(r.orderRef!);
    const at = r.batch.createdAt.getTime();
    // Mais de uma impressão com o mesmo pedido: vale a mais recente.
    if (!cur || at > cur.at) info.set(r.orderRef!, { batchId: r.batch.id, batchName: batchLabel(r.batch), at, printedAt: r.printedAt });
    else if (at === cur.at && r.printedAt && (!cur.printedAt || r.printedAt > cur.printedAt)) cur.printedAt = r.printedAt;
  }
  return json({
    ...out,
    orders: out.orders.map((o) => {
      const i = info.get(o.upCode);
      return { ...o, labelhub: i ? { batchId: i.batchId, batchName: i.batchName, printedAt: i.printedAt } : null };
    }),
  });
});

import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { MASS_MARKETPLACE_IDS, type MassMarketplaceId } from "@/lib/mass-marketplace";
import { normalizeSettings } from "@/lib/output-settings";
import { enqueueUpsellerImport } from "@/lib/queue";
import { upsellerCall } from "@/lib/upseller-route";
import { orgSession } from "@/lib/upseller-web";

const schema = z.object({
  orders: z
    .array(z.object({ id: z.string().regex(/^\d{5,25}$/), authId: z.string().regex(/^\d{0,25}$/), platform: z.string().max(30).optional() }))
    .min(1, "Selecione pelo menos um pedido.")
    .max(6000, "Escolha no máximo 6.000 pedidos por vez."),
  /** Junta numa impressão em massa que já existe (continua de onde parou). */
  batchId: z.string().max(40).optional(),
  title: z.string().trim().max(80).optional(),
  marketplace: z.enum(MASS_MARKETPLACE_IDS).nullable().optional(),
});

/** Marketplace da impressão pela plataforma dos pedidos (quando é uma só). */
function guessMarketplace(platforms: (string | undefined)[]): MassMarketplaceId | null {
  const set = new Set(
    platforms.map((p) => {
      const v = (p ?? "").toLowerCase();
      if (v.includes("shopee")) return "shopee";
      if (v.includes("mercado") || v.includes("meli") || v === "ml") return "mercado_livre";
      if (v.includes("tiktok")) return "tiktok_shop";
      return "outro";
    }),
  );
  return set.size === 1 && !set.has("outro") ? ([...set][0] as MassMarketplaceId) : null;
}

/** Cria (ou continua) uma impressão em massa com os PDFs buscados na UpSeller. */
export const POST = route(async (req) => {
  const s = await requireSession();
  const body = await parseBody(req, schema);
  await upsellerCall(async () => orgSession(s.org)); // erro claro se não estiver conectado
  const running = await db.upsellerImport.count({ where: { orgId: s.org.id, status: { in: ["QUEUED", "RUNNING"] } } });
  if (running >= 3) throw new ApiError(429, "Já tem buscas na UpSeller em andamento. Espere terminar.");

  const unique = [...new Map(body.orders.map((o) => [o.id, o])).values()];
  let batch;
  if (body.batchId) {
    batch = await db.batch.findFirst({ where: { id: body.batchId, orgId: s.org.id, kind: "MASS", deletedAt: null } });
    if (!batch) throw new ApiError(404, "Impressão em massa não encontrada.");
  } else {
    const when = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
    batch = await db.batch.create({
      data: {
        orgId: s.org.id,
        createdById: s.user.id,
        kind: "MASS",
        name: `Impressão em massa ${when}`,
        title: body.title || null,
        marketplace: body.marketplace === undefined ? guessMarketplace(unique.map((o) => o.platform)) : body.marketplace,
        settings: normalizeSettings({ format: "LABEL_100x150", scaleMode: "FIT", trimWhitespace: false, autoRotate: false, lotSeparators: false }),
      },
    });
  }
  const imp = await db.upsellerImport.create({
    data: {
      orgId: s.org.id,
      batchId: batch.id,
      userId: s.user.id,
      orderIds: unique.map((o) => o.id),
      authIds: unique.map((o) => o.authId),
      orderCount: unique.length,
      step: "Na fila…",
    },
  });
  await enqueueUpsellerImport(imp.id);
  await audit(s.org.id, s.user.id, "upseller.import", batch.id, { orders: unique.length });
  return json({ importId: imp.id, batchId: batch.id }, { status: 201 });
});

/** Buscas recentes (para mostrar o andamento). */
export const GET = route(async (req) => {
  const s = await requireSession();
  const batchId = new URL(req.url).searchParams.get("batchId") ?? undefined;
  const list = await db.upsellerImport.findMany({
    where: { orgId: s.org.id, ...(batchId ? { batchId } : {}), createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, batchId: true, status: true, step: true, error: true, orderCount: true, createdAt: true, updatedAt: true },
  });
  return json({ imports: list });
});

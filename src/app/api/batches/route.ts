import { z } from "zod";
import { json, parseBody, requireSession, route } from "@/lib/api";
import { db } from "@/lib/db";
import { normalizeSettings } from "@/lib/output-settings";
import { serializeBatch } from "@/lib/serializers";

/** Lotes em andamento (ainda sem PDF gerado) — para retomar uma unificação. */
export const GET = route(async (req) => {
  const s = await requireSession();
  const kind = new URL(req.url).searchParams.get("kind") === "MASS" ? "MASS" : "UNIFY";
  const batches = await db.batch.findMany({
    // Impressão em massa: lista também as já impressas (um lote é impresso por partes).
    where:
      kind === "MASS"
        ? { orgId: s.org.id, kind, files: { some: {} } }
        : { orgId: s.org.id, kind, status: { in: ["DRAFT", "ANALYZING", "READY", "GENERATING", "FAILED"] }, files: { some: {} } },
    orderBy: { updatedAt: "desc" },
    take: 10,
    include: { _count: { select: { files: true, labels: true } } },
  });
  return json({
    batches: batches.map((b) => ({ ...serializeBatch(b), files: b._count.files, labels: b._count.labels })),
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
      ? normalizeSettings({ format: "LABEL_100x150", scaleMode: "FIT", trimWhitespace: false, autoRotate: false, lotSeparators: true })
      : normalizeSettings(s.org.defaultSettings);
  const batch = await db.batch.create({
    data: { orgId: s.org.id, createdById: s.user.id, name, kind: body.kind, settings },
  });
  return json({ batch: serializeBatch(batch) }, { status: 201 });
});

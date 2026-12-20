import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { recomputeDuplicates } from "@/lib/batch-service";
import { db } from "@/lib/db";
import { matchesDocFilter, MIXED_LOT, pendingOrdersOnly } from "@/lib/lots";
import { normalizeSettings, outputSettingsSchema } from "@/lib/output-settings";
import { enqueueGenerate } from "@/lib/queue";
import { serializeJob } from "@/lib/serializers";

const schema = z.object({
  settings: outputSettingsSchema.partial().optional(),
  /** O usuário confirmou manter as duplicidades ainda não revisadas. */
  confirmDuplicates: z.boolean().optional(),
});

export const POST = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const body = await parseBody(req, schema);
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id, deletedAt: null } });
  if (!batch) throw new ApiError(404, "Unificação não encontrada.");
  if (batch.status === "GENERATING") throw new ApiError(409, "Este PDF já está sendo gerado.");

  const analyzing = await db.sourceFile.count({ where: { batchId: id, status: { in: ["PENDING", "ANALYZING"] } } });
  if (analyzing) throw new ApiError(409, "Aguarde a análise de todos os arquivos terminar.", "ANALYZING");

  const purged = await db.sourceFile.count({ where: { batchId: id, status: "READY", purgedAt: { not: null } } });
  if (purged) throw new ApiError(410, "Os arquivos de origem deste lote já foram excluídos pela política de retenção.");

  // Confere de novo o histórico: outro lote pode ter impresso as mesmas DANFEs
  // depois que este foi analisado.
  await recomputeDuplicates(id);

  // Impressão em massa: só as etiquetas dos lotes escolhidos (duplicidades e contagem).
  const lotKeys = body.settings?.lotKeys;
  if (lotKeys && !lotKeys.length) throw new ApiError(400, "Escolha pelo menos um lote para imprimir.");
  const lotWhere = lotKeys
    ? {
        OR: [
          { lotKey: { in: lotKeys.filter((k) => k !== MIXED_LOT) } },
          ...(lotKeys.includes(MIXED_LOT) ? [{ lotKey: null }] : []),
        ],
      }
    : {};
  const baseWhere = { batchId: id, file: { status: "READY" as const }, ...lotWhere };
  const pendingDuplicates = await db.label.count({
    where: { ...baseWhere, duplicateType: { not: null }, duplicateDecision: "PENDING" },
  });
  if (pendingDuplicates && !body.confirmDuplicates) {
    throw new ApiError(
      409,
      `Há ${pendingDuplicates} possível(is) duplicidade(s) sem revisão. Revise ou confirme para manter todas.`,
      "DUPLICATES_PENDING",
    );
  }

  // A escolha de lotes vale só para esta impressão (não fica salva no lote).
  const settings = normalizeSettings({ ...normalizeSettings(batch.settings), lotKeys: undefined, lotLayout: undefined, onlyPending: undefined, ...(body.settings ?? {}) });
  const { lotKeys: _chosen, onlyPending: _pending, lotLayout: _layout, ...batchSettings } = settings;
  const docFilter = settings.docFilter;
  const docWhere =
    !lotKeys || docFilter === "ALL"
      ? {}
      : docFilter === "LABEL"
        ? { docType: "LABEL" }
        : { OR: [{ docType: null }, { docType: { not: "LABEL" } }] };
  const included =
    lotKeys && settings.onlyPending
      ? pendingOrdersOnly(
          await db.label.findMany({
            where: { ...baseWhere, excluded: false },
            select: { id: true, orderRef: true, printedAt: true, docType: true },
          }),
          await db.label.findMany({
            where: { batchId: id, printedAt: { not: null } },
            select: { id: true, orderRef: true, printedAt: true, docType: true },
          }),
          docFilter,
        ).filter((l) => matchesDocFilter(l, docFilter)).length
      : await db.label.count({ where: { AND: [{ ...baseWhere, excluded: false }, docWhere] } });
  if (!included && lotKeys && settings.onlyPending) throw new ApiError(400, "Todos esses pedidos já foram impressos.");
  if (!included) {
    throw new ApiError(
      400,
      docFilter === "LABEL"
        ? "Nenhuma etiqueta de envio nesses lotes. Envie o PDF de etiquetas ou escolha imprimir o DANFE/declaração."
        : docFilter === "DOC"
          ? "Nenhum DANFE ou declaração nesses lotes. Envie o PDF de DANFE/declaração ou escolha imprimir as etiquetas."
          : "Nenhuma etiqueta selecionada para gerar o PDF.",
    );
  }

  const job = await db.$transaction(async (tx) => {
    if (pendingDuplicates) {
      await tx.label.updateMany({
        where: { batchId: id, duplicateType: { not: null }, duplicateDecision: "PENDING", ...lotWhere },
        data: { duplicateDecision: "KEEP" },
      });
    }
    // Mantém a marca da regra de lotes (senão o lote seria refeito ao abrir de novo).
    const lotRulesVersion = (batch.settings as Record<string, unknown> | null)?.lotRulesVersion;
    await tx.batch.update({
      where: { id },
      data: { settings: { ...batchSettings, ...(lotRulesVersion != null ? { lotRulesVersion } : {}) }, status: "GENERATING" },
    });
    return tx.job.create({
      data: { orgId: s.org.id, batchId: id, createdById: s.user.id, settings, stage: "Na fila" },
    });
  });

  try {
    await enqueueGenerate(job.id);
  } catch (err) {
    console.error("[generate] fila indisponível", err);
    await db.$transaction([
      db.job.update({
        where: { id: job.id },
        data: { status: "FAILED", error: "Serviço de processamento indisponível. Tente novamente.", finishedAt: new Date() },
      }),
      db.batch.update({ where: { id }, data: { status: "READY" } }),
    ]);
    throw new ApiError(503, "Serviço de processamento indisponível. Tente novamente em instantes.");
  }

  await audit(s.org.id, s.user.id, "job.requested", job.id, { labels: included });
  return json({ job: serializeJob(job) }, { status: 202 });
});

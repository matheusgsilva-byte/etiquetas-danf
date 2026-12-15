import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { recomputeDuplicates } from "@/lib/batch-service";
import { db } from "@/lib/db";
import { LOT_RULES_VERSION } from "@/lib/lots";
import { machineSettings } from "@/lib/machine-settings";
import { outputSettingsSchema, normalizeSettings } from "@/lib/output-settings";
import { serializeBatch, serializeFile, serializeJob, serializeLabel } from "@/lib/serializers";
import { keys, storage } from "@/lib/storage";

async function loadBatch(orgId: string, id: string) {
  const batch = await db.batch.findFirst({ where: { id, orgId } });
  if (!batch) throw new ApiError(404, "Unificação não encontrada.");
  return batch;
}

export const GET = route(async (_req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  let batch = await loadBatch(s.org.id, id);
  // Lote de impressão em massa feito com regras antigas de agrupamento: refaz os lotes uma vez.
  const raw = (batch.settings ?? {}) as Record<string, unknown>;
  if (batch.kind === "MASS" && batch.status !== "GENERATING" && raw.lotRulesVersion !== LOT_RULES_VERSION) {
    await recomputeDuplicates(id);
    batch = await db.batch.update({ where: { id }, data: { settings: { ...raw, lotRulesVersion: LOT_RULES_VERSION } } });
  }
  const [files, labels, jobs] = await Promise.all([
    db.sourceFile.findMany({ where: { batchId: id }, orderBy: { uploadIndex: "asc" } }),
    db.label.findMany({ where: { batchId: id }, orderBy: [{ position: "asc" }] }),
    db.job.findMany({ where: { batchId: id }, orderBy: { queuedAt: "desc" }, take: batch.kind === "MASS" ? 100 : 1 }),
  ]);
  const job = jobs[0] ?? null;
  const fileById = new Map(files.map((f) => [f.id, f]));
  return json({
    batch: serializeBatch(batch),
    files: files.map(serializeFile),
    labels: labels.filter((l) => fileById.has(l.fileId)).map((l) => serializeLabel(l, fileById.get(l.fileId)!)),
    job: job ? serializeJob(job) : null,
    // Impressão em massa: histórico das impressões deste lote (quais lotes já saíram).
    jobs: batch.kind === "MASS" ? jobs.map(serializeJob) : undefined,
    // Regras da máquina de embalar (da empresa; mudar exige senha).
    machine: batch.kind === "MASS" ? machineSettings(s.org) : undefined,
  });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  settings: outputSettingsSchema.partial().optional(),
});

export const PATCH = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await loadBatch(s.org.id, id);
  const body = await parseBody(req, patchSchema);
  const updated = await db.batch.update({
    where: { id: batch.id },
    data: {
      name: body.name,
      settings: body.settings ? normalizeSettings({ ...normalizeSettings(batch.settings), ...body.settings }) : undefined,
    },
  });
  return json({ batch: serializeBatch(updated) });
});

/** Exclui o lote, os arquivos enviados, as miniaturas e os PDFs gerados. */
export const DELETE = route(async (_req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await loadBatch(s.org.id, id);
  if (batch.status === "GENERATING") throw new ApiError(409, "Aguarde a geração terminar para excluir.");
  const jobs = await db.job.findMany({ where: { batchId: id, outputKey: { not: null } }, select: { outputKey: true } });
  // Some da tela na hora; os arquivos (PDFs enviados, uma miniatura por página e os
  // PDFs gerados — milhares em lotes grandes) são apagados em segundo plano.
  await db.batch.delete({ where: { id } });
  await audit(s.org.id, s.user.id, "batch.deleted", id);
  const prefix = keys.batchPrefix(s.org.id, id);
  const outputs = jobs.map((j) => j.outputKey!);
  void (async () => {
    await storage().deletePrefix(prefix);
    for (let i = 0; i < outputs.length; i += 10) {
      await Promise.all(outputs.slice(i, i + 10).map((k) => storage().delete(k)));
    }
  })().catch((err) => console.error("[batch.delete] limpeza do armazenamento", id, err));
  return json({ ok: true });
});

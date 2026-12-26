/** Guarda um PDF numa unificação/impressão e coloca na fila de análise (igual ao envio manual). */
import { createHash } from "node:crypto";
import { db } from "./db";
import { enqueueAnalyze } from "./queue";
import { keys, storage } from "./storage";

export async function addSourceFile(orgId: string, batchId: string, name: string, bytes: Uint8Array) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const { uploadCounter } = await db.batch.update({
    where: { id: batchId },
    data: { uploadCounter: { increment: 1 }, status: "ANALYZING" },
    select: { uploadCounter: true },
  });
  const created = await db.sourceFile.create({
    data: { batchId, orgId, originalName: name, sizeBytes: bytes.length, sha256, storageKey: "pendente", uploadIndex: uploadCounter },
  });
  const storageKey = keys.source(orgId, batchId, created.id);
  await storage().put(storageKey, bytes, "application/pdf");
  const saved = await db.sourceFile.update({ where: { id: created.id }, data: { storageKey } });
  await enqueueAnalyze(saved.id);
  return saved;
}

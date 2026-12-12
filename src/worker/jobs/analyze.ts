/**
 * Job de análise de um arquivo enviado.
 */
import { db } from "../../lib/db";
import { analyzePdf } from "../../lib/pdf/analyze";
import { PdfInputError } from "../../lib/pdf/load";
import { shipmentKey } from "../../lib/marketplaces";
import { descriptionSortKey, skuSortKey } from "../../lib/pdf/sku";
import { keys, storage } from "../../lib/storage";
import { recomputeDuplicates, refreshBatchStatus } from "../../lib/batch-service";
import { lotInfo } from "../../lib/lots";

const POSITION_STRIDE = 10_000;

async function fail(fileId: string, batchId: string, message: string) {
  await db.sourceFile.update({ where: { id: fileId }, data: { status: "ERROR", error: message, analyzedAt: new Date() } });
  await db.label.deleteMany({ where: { fileId } });
  await recomputeDuplicates(batchId);
  await refreshBatchStatus(batchId);
}

export async function processAnalyze(fileId: string, isFinalAttempt: boolean) {
  const file = await db.sourceFile.findUnique({
    where: { id: fileId },
    include: { batch: { include: { org: true } } },
  });
  if (!file || file.purgedAt || file.status === "READY" || file.status === "ERROR") return;
  const { batch } = file;
  const org = batch.org;

  await db.sourceFile.update({ where: { id: fileId }, data: { status: "ANALYZING", error: null } });

  let bytes: Buffer;
  try {
    bytes = await storage().get(file.storageKey);
  } catch (err) {
    if (!isFinalAttempt) {
      await db.sourceFile.update({ where: { id: fileId }, data: { status: "PENDING" } });
      throw err;
    }
    await fail(fileId, batch.id, "Não foi possível ler o arquivo armazenado. Envie-o novamente.");
    return;
  }

  let analysis;
  try {
    analysis = await analyzePdf(new Uint8Array(bytes), file.originalName);
  } catch (err) {
    if (err instanceof PdfInputError) {
      await fail(fileId, batch.id, err.message);
      return;
    }
    if (!isFinalAttempt) {
      await db.sourceFile.update({ where: { id: fileId }, data: { status: "PENDING" } });
      throw err;
    }
    console.error("[analyze] falha", fileId, err);
    await fail(fileId, batch.id, "Não foi possível analisar este PDF. Verifique se ele abre normalmente e envie de novo.");
    return;
  }

  // Arquivo reparado/desprotegido pelo qpdf: guarda a versão normalizada para a unificação.
  if (analysis.normalizedBytes) {
    await storage().put(file.storageKey, analysis.normalizedBytes, "application/pdf");
  }

  // Miniaturas.
  const thumbKeys = new Map<number, string>();
  const withThumb = analysis.pages.filter((p) => p.thumbnail);
  for (let i = 0; i < withThumb.length; i += 8) {
    await Promise.all(
      withThumb.slice(i, i + 8).map(async (page) => {
        const key = keys.thumbnail(org.id, batch.id, file.id, page.index);
        await storage().put(key, page.thumbnail!, "image/jpeg");
        thumbKeys.set(page.index, key);
      }),
    );
  }

  // Pedidos com várias páginas (o mesmo código UP no topo): a tabela de itens
  // continua na página seguinte. Os itens de todas as páginas valem para o
  // pedido inteiro — e um pedido assim nunca é um lote de produtos iguais.
  // (A etiqueta e o DANFE do mesmo pedido no mesmo PDF não contam como continuação.)
  const refKey = (p: (typeof analysis.pages)[number]) => (p.orderRef ? `${p.orderRef}|${p.docType}` : null);
  const pagesByRef = new Map<string, typeof analysis.pages>();
  for (const p of analysis.pages) {
    const k = refKey(p);
    if (!k) continue;
    const list = pagesByRef.get(k);
    if (list) list.push(p);
    else pagesByRef.set(k, [p]);
  }
  const lotFor = (p: (typeof analysis.pages)[number]) => {
    const k = refKey(p);
    const group = k ? pagesByRef.get(k) : undefined;
    if (!group || group.length < 2) return lotInfo(p.items);
    const all = lotInfo(group.flatMap((g) => g.items));
    return { ...all, lotKey: null, itemCount: Math.max(2, all.itemCount) };
  };

  await db.$transaction([
    db.label.deleteMany({ where: { fileId } }),
    db.label.createMany({
      data: analysis.pages.map((p) => ({
        batchId: batch.id,
        fileId: file.id,
        pageIndex: p.index,
        widthPt: p.widthPt,
        heightPt: p.heightPt,
        rotation: p.rotation,
        cropBox: { ...p.cropBox },
        contentBox: p.contentBox ? { ...p.contentBox } : undefined,
        marketplace: p.marketplace,
        confidence: p.confidence,
        orderId: p.orderId,
        trackingCode: p.trackingCode,
        sku: p.sku,
        skuKey: skuSortKey(p.sku),
        description: p.description,
        descriptionKey: descriptionSortKey(p.description),
        ...lotFor(p), // lote para a máquina de embalar
        orderRef: p.orderRef,
        docType: p.docType,
        shipmentKey: shipmentKey(p.marketplace, p),
        fingerprint: p.fingerprint,
        thumbnailKey: thumbKeys.get(p.index) ?? null,
        blank: p.blank,
        position: file.uploadIndex * POSITION_STRIDE + p.index,
      })),
    }),
    db.sourceFile.update({
      where: { id: fileId },
      data: {
        status: "READY",
        pageCount: analysis.pageCount,
        marketplace: analysis.marketplace,
        repaired: analysis.repaired,
        analyzedAt: new Date(),
        error: null,
      },
    }),
  ]);

  await recomputeDuplicates(batch.id);
  await refreshBatchStatus(batch.id);
}

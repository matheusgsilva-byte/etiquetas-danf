/**
 * Job de geração do PDF unificado.
 *
 * O resultado só é marcado como concluído depois de: (1) o PDF ser montado,
 * (2) cada bloco reaberto e validado (nº e tamanho de páginas), (3) os blocos
 * juntados e o total de páginas conferido e (4) o arquivo gravado e conferido
 * no armazenamento. Em caso de falha nada é publicado e o lote volta a ficar
 * disponível para nova tentativa.
 */
import type { PDFDocument } from "pdf-lib";
import { audit } from "../../lib/audit";
import { recordPrintedKeys } from "../../lib/batch-service";
import { db } from "../../lib/db";
import { groupByMarketplace, sortLabels } from "../../lib/labels";
import { fixBrokenWords } from "../../lib/pdf/sku";
import { groupLots, interleaveOrders, matchesDocFilter, MIXED_LOT, pendingOrdersOnly } from "../../lib/lots";
import { marketplaceName } from "../../lib/marketplaces";
import { normalizeSettings } from "../../lib/output-settings";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { composeToFile } from "../../lib/pdf/chunked";
import { massMarketplace } from "../../lib/mass-marketplace";
import type { ComposeEntry, LabelEntry } from "../../lib/pdf/compose";
import type { Box } from "../../lib/pdf/layout";
import { loadPdfForProcessing } from "../../lib/pdf/load";
import { keys, storage } from "../../lib/storage";

function outputFileName(date: Date, labels: number) {
  const pad = (n: number) => String(n).padStart(2, "0");
  // Data no fuso de São Paulo para o nome do arquivo.
  const local = new Date(date.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
  const stamp = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}_${pad(local.getHours())}h${pad(local.getMinutes())}`;
  return `etiquetas_${stamp}_${labels}un.pdf`;
}

export async function processGenerate(jobId: string, isFinalAttempt: boolean) {
  const job = await db.job.findUnique({ where: { id: jobId }, include: { batch: true, org: true } });
  if (!job || job.status === "COMPLETED") return;
  const started = Date.now();
  const settings = normalizeSettings(job.settings);
  let outputKey: string | null = null;
  let tempDir: string | null = null;
  let sourceDir: string | null = null;

  const setStage = (stage: string, progress: number) =>
    db.job.update({ where: { id: jobId }, data: { stage, progress: Math.min(99, Math.round(progress)) } });

  try {
    await db.job.update({
      where: { id: jobId },
      data: { status: "PROCESSING", startedAt: new Date(), stage: "Preparando etiquetas", progress: 1, error: null },
    });

    const labels = await db.label.findMany({
      where: { batchId: job.batchId, file: { status: "READY", purgedAt: null } },
      include: { file: { select: { id: true, originalName: true, uploadIndex: true, storageKey: true, createdAt: true } } },
    });
    const lotFilter = settings.lotKeys ? new Set(settings.lotKeys) : null;
    // Impressão em massa: só as etiquetas dos lotes escolhidos.
    // Lotes escolhidos com todas as páginas (para a ordem dos pedidos ser a mesma em
    // qualquer opção); depois só o tipo de documento pedido.
    let inLots = labels.filter((l) => !l.excluded && (!lotFilter || lotFilter.has(l.lotKey ?? MIXED_LOT)));
    if (lotFilter && settings.onlyPending) inLots = pendingOrdersOnly(inLots, labels, settings.docFilter);
    const included = lotFilter ? inLots.filter((l) => matchesDocFilter(l, settings.docFilter)) : inLots;
    const discarded = lotFilter ? labels.filter((l) => l.excluded).length : labels.length - included.length;
    if (included.length === 0) throw new Error("Nenhuma etiqueta selecionada para gerar o PDF.");

    const flat = !!lotFilter && settings.lotLayout === "FLAT";
    const ordered = sortLabels(
      inLots.map((l) => ({
        ...l,
        fileName: l.file.originalName,
        uploadIndex: l.file.uploadIndex,
        importedAt: l.file.createdAt,
      })),
      // PDF unificado do restante: na ordem escolhida (SKU, descrição...), como no unificador.
      flat ? settings.sort : "CUSTOM",
    );

    // PDF unificado da impressão em massa (só DANFE/declaração): marca do marketplace escolhido.
    const badge = job.batch.kind === "MASS" && settings.docFilter === "DOC" ? massMarketplace(job.batch.marketplace)?.mark : undefined;
    const toEntry = (l: (typeof ordered)[number]): LabelEntry => ({
      kind: "label",
      badge: badge && l.docType !== "LABEL" ? badge : undefined,
      ref: `${l.file.originalName} (pág. ${l.pageIndex + 1})`,
      sourceId: l.fileId,
      pageIndex: l.pageIndex,
      cropBox: l.cropBox as unknown as Box,
      contentBox: (l.contentBox as unknown as Box | null) ?? null,
      rotation: l.rotation,
    });

    let entries: ComposeEntry[];
    if (flat) {
      // Pedido por pedido (etiqueta e depois o DANFE), sem folhas de início de lote.
      entries = interleaveOrders(ordered)
        .filter((l) => matchesDocFilter(l, settings.docFilter))
        .map(toEntry);
    } else if (lotFilter) {
      // Na ordem em que os lotes foram escolhidos (a mesma da tela); sem ordem, maior primeiro.
      const rank = new Map((settings.lotKeys ?? []).map((k, i) => [k, i]));
      const lotsInOrder = groupLots(ordered).sort((a, b) => (rank.get(a.key) ?? 1e9) - (rank.get(b.key) ?? 1e9));
      entries = lotsInOrder.flatMap((lot) => {
        // Informações do produto vêm do DANFE/declaração quando houver.
        const first = lot.labels.find((l) => l.docType !== "LABEL") ?? lot.labels[0];
        const stores = [...new Set(lot.labels.map((l) => l.store).filter(Boolean))].join(", ");
        const mixed = lot.key === MIXED_LOT;
        const separator: ComposeEntry = {
          kind: "separator",
          title: mixed ? "Pedidos com itens diferentes (embalar manualmente)" : fixBrokenWords(first.description ?? first.sku ?? "Produto"),
          subtitle: `LabelHub - ${job.batch.name}`,
          lot: {
            count: lot.orders,
            perOrder: mixed ? null : first.quantity,
            lines: mixed
              ? ["Cada pedido deste grupo tem mais de um produto ou não teve a tabela de itens lida."]
              : [
                  first.sku ? `SKU: ${first.sku}` : "",
                  first.variation ? `Variação: ${fixBrokenWords(first.variation)}` : "",
                  stores ? `Lojas: ${stores}` : "",
                ].filter(Boolean),
          },
        };
        const pages = interleaveOrders(lot.labels).filter((l) => matchesDocFilter(l, settings.docFilter));
        if (!pages.length) return [];
        return [...(settings.lotSeparators ? [separator] : []), ...pages.map(toEntry)];
      });
    } else if (settings.groupByMarketplace) {
      entries = groupByMarketplace(ordered).flatMap((g) => [
        ...(settings.separatorPages
          ? [{ kind: "separator" as const, title: marketplaceName(g.marketplace), subtitle: `${g.items.length} etiqueta(s)` }]
          : []),
        ...g.items.map(toEntry),
      ]);
    } else {
      entries = ordered.map(toEntry);
    }

    const storageKeys = new Map(included.map((l) => [l.fileId, l.file.storageKey]));
    // Cada PDF de origem é baixado uma única vez para o disco; depois é reaberto
    // de lá quando um bloco precisar dele (sem manter todos na memória).
    sourceDir = await mkdtemp(path.join(os.tmpdir(), "labelhub-src-"));
    const localFiles = new Map<string, string>();
    const loadSource = async (fileId: string): Promise<PDFDocument> => {
      let local = localFiles.get(fileId);
      if (!local) {
        const key = storageKeys.get(fileId);
        if (!key) throw new Error("Arquivo de origem não encontrado.");
        local = path.join(sourceDir!, `${fileId}.pdf`);
        await writeFile(local, await storage().get(key));
        localFiles.set(fileId, local);
      }
      const { doc } = await loadPdfForProcessing(new Uint8Array(await readFile(local)));
      return doc;
    };

    await setStage("Unificando etiquetas", 5);
    let lastPct = -1;
    const result = await composeToFile(entries, {
      settings,
      loadSource,
      title: job.batch.name,
      // Impressão em massa (uma etiqueta 10x15 por página): numera "N/T" em cada uma.
      numberPages: !!lotFilter && settings.format === "LABEL_100x150" && settings.perSheet === 1,
      onProgress: async (done, total) => {
        const pct = Math.floor((done / total) * 80);
        if (pct === lastPct) return;
        lastPct = pct;
        await setStage(`Unificando etiquetas (${done}/${total})`, 5 + pct);
      },
    });
    tempDir = result.dir;

    await setStage("Salvando arquivo", 92);
    outputKey = keys.output(job.orgId, job.id);
    await storage().putFile(outputKey, result.file, "application/pdf");
    const stored = await storage().head(outputKey);
    if (!stored || stored.size !== result.size) {
      throw new Error("O arquivo gerado não foi gravado corretamente no armazenamento.");
    }

    const marketplaceCounts: Record<string, number> = {};
    for (const l of included) marketplaceCounts[l.marketplace] = (marketplaceCounts[l.marketplace] ?? 0) + 1;
    const finishedAt = new Date();

    await db.$transaction(async (tx) => {
      await tx.job.update({
        where: { id: jobId },
        data: {
          status: "COMPLETED",
          progress: 100,
          stage: "Concluído",
          outputKey,
          outputName: outputFileName(finishedAt, result.labelCount),
          outputSize: result.size,
          pageCount: result.pageCount,
          filesCount: new Set(included.map((l) => l.fileId)).size,
          labelsIncluded: result.labelCount,
          labelsDiscarded: discarded,
          marketplaceCounts,
          warnings: result.warnings.map((w) => ({ ...w })),
          durationMs: Date.now() - started,
          finishedAt,
          expiresAt: new Date(finishedAt.getTime() + job.org.retentionDays * 86_400_000),
        },
      });
      await tx.batch.update({ where: { id: job.batchId }, data: { status: "COMPLETED" } });
      // Cada página guarda quando saiu: o "Impresso" dos lotes não depende do nome do lote.
      for (let i = 0; i < included.length; i += 5000) {
        await tx.label.updateMany({ where: { id: { in: included.slice(i, i + 5000).map((l) => l.id) } }, data: { printedAt: finishedAt } });
      }
      // DANFEs impressas: a partir de agora, a mesma chave aparece como duplicada em qualquer lote.
      await recordPrintedKeys(tx, {
        orgId: job.orgId,
        batchId: job.batchId,
        batchName: job.batch.name,
        jobId,
        printedAt: finishedAt,
        keys: included.map((l) => l.shipmentKey).filter((k): k is string => !!k),
      });
    }, { timeout: 60_000 });

    await audit(job.orgId, job.createdById, "job.completed", job.id, {
      labels: result.labelCount,
      pages: result.pageCount,
    });

    if (job.org.deleteSourcesAfterGeneration) {
      await storage().deletePrefix(keys.batchPrefix(job.orgId, job.batchId));
      await db.sourceFile.updateMany({ where: { batchId: job.batchId }, data: { purgedAt: new Date() } });
      await db.label.updateMany({ where: { batchId: job.batchId }, data: { thumbnailKey: null } });
    }
  } catch (err) {
    if (outputKey) await storage().delete(outputKey).catch(() => undefined);
    const message = err instanceof Error ? err.message : String(err);
    console.error("[generate] falha", jobId, err);
    if (!isFinalAttempt) {
      await db.job.update({ where: { id: jobId }, data: { status: "QUEUED", stage: "Nova tentativa em instantes", progress: 0 } });
      throw err;
    }
    await db.$transaction([
      db.job.update({
        where: { id: jobId },
        data: {
          status: "FAILED",
          stage: "Falhou",
          error: `Não foi possível gerar o PDF: ${message}`,
          durationMs: Date.now() - started,
          finishedAt: new Date(),
        },
      }),
      db.batch.update({ where: { id: job.batchId }, data: { status: "READY" } }),
    ]);
    await audit(job.orgId, job.createdById, "job.failed", job.id, { error: message.slice(0, 300) });
  } finally {
    for (const d of [tempDir, sourceDir]) if (d) await rm(d, { recursive: true, force: true }).catch(() => undefined);
  }
}

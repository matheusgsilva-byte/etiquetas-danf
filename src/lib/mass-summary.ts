/**
 * Resumo da impressão em massa para o Painel: o que ainda falta imprimir na
 * máquina de embalar, o que já saiu hoje e os próximos lotes da fila.
 */
import { batchLabel } from "./batch-name";
import { db } from "./db";
import { countOrders, groupLots, MIXED_LOT } from "./lots";
import { normalizeSettings } from "./output-settings";
import { fixBrokenWords } from "./pdf/sku";
import { machineLotKeys, type MachineRule } from "./picking";

/** Impressões em massa consideradas "abertas": atualizadas nos últimos dias. */
const OPEN_DAYS = 7;

export interface MassBatchProgress {
  id: string;
  name: string;
  updatedAt: Date;
  orders: number;
  printed: number;
  lots: number;
  lotsPrinted: number;
  generating: boolean;
}

export interface PendingLot {
  batchId: string;
  batchName: string;
  key: string;
  count: number;
  description: string | null;
  sku: string | null;
  variation: string | null;
  quantity: number | null;
  mixed: boolean;
  /** Vai para a máquina (regra da empresa); senão, sai no PDF unificado. */
  machine: boolean;
}

export async function massSummary(orgId: string, startOfToday: Date, rule: MachineRule) {
  const since = new Date(Date.now() - OPEN_DAYS * 86_400_000);
  const [batches, todayJobs] = await Promise.all([
    db.batch.findMany({
      where: { orgId, kind: "MASS", deletedAt: null, updatedAt: { gte: since }, files: { some: {} } },
      orderBy: { updatedAt: "desc" },
      take: 15,
      select: {
        id: true,
        name: true,
        title: true,
        status: true,
        updatedAt: true,
        labels: {
          where: { excluded: false, file: { status: "READY" } },
          select: { id: true, lotKey: true, excluded: true, description: true, sku: true, variation: true, quantity: true, store: true, orderRef: true, docType: true, printedAt: true },
        },
      },
    }),
    db.job.findMany({
      where: { orgId, status: "COMPLETED", finishedAt: { gte: startOfToday }, batch: { kind: "MASS" } },
      select: { labelsIncluded: true, settings: true },
    }),
  ]);

  const progress: MassBatchProgress[] = [];
  const pending: PendingLot[] = [];
  for (const b of batches) {
    const lots = groupLots(b.labels);
    const machine = machineLotKeys(lots, rule);
    // Pedido impresso: alguma página dele (em qualquer lote) já saiu num PDF.
    const printedSet = new Set(b.labels.filter((l) => l.printedAt).map((l) => l.orderRef ?? l.id));
    const printed = printedSet.size;
    let lotsPrinted = 0;
    for (const lot of lots) {
      const printedOrders = new Set(lot.labels.map((l) => l.orderRef ?? l.id).filter((k) => printedSet.has(k)));
      if (printedOrders.size >= lot.orders) {
        lotsPrinted++;
        continue;
      }
      const first = lot.labels.find((l) => l.docType !== "LABEL") ?? lot.labels[0];
      pending.push({
        machine: machine.has(lot.key),
        batchId: b.id,
        batchName: batchLabel(b),
        key: lot.key,
        count: lot.orders - printedOrders.size,
        description: first.description ? fixBrokenWords(first.description) : null,
        sku: first.sku,
        variation: first.variation ? fixBrokenWords(first.variation) : null,
        quantity: first.quantity,
        mixed: lot.key === MIXED_LOT,
      });
    }
    progress.push({
      id: b.id,
      name: batchLabel(b),
      updatedAt: b.updatedAt,
      orders: countOrders(b.labels),
      printed,
      lots: lots.length,
      lotsPrinted,
      generating: b.status === "GENERATING",
    });
  }

  // Maiores lotes da máquina primeiro (rendem mais).
  pending.sort((a, b) => b.count - a.count);
  const machinePending = pending.filter((l) => l.machine);

  return {
    pendingOrders: pending.reduce((a, l) => a + l.count, 0),
    machineOrders: machinePending.reduce((a, l) => a + l.count, 0),
    unifiedOrders: pending.filter((l) => !l.machine).reduce((a, l) => a + l.count, 0),
    pendingLots: machinePending.length,
    rule,
    printedToday: todayJobs.reduce((a, j) => a + j.labelsIncluded, 0),
    lotsPrintedToday: todayJobs.reduce((a, j) => a + (normalizeSettings(j.settings).lotKeys?.length ?? 0), 0),
    nextLots: machinePending.slice(0, 8),
    batches: progress.filter((p) => p.orders > p.printed).slice(0, 6),
  };
}

/** Nomes legíveis dos lotes ("Produto · variação · ×2") para o histórico de impressões. */
import { db } from "./db";
import { MIXED_LOT } from "./lots";

export async function lotNames(batchId: string, lotKeys?: string[]): Promise<Map<string, string>> {
  const rows = await db.label.findMany({
    where: { batchId, lotKey: lotKeys ? { in: lotKeys.filter((k) => k !== MIXED_LOT) } : { not: null } },
    distinct: ["lotKey"],
    select: { lotKey: true, description: true, variation: true, quantity: true },
  });
  const m = new Map<string, string>();
  for (const r of rows) {
    const parts = [r.description?.slice(0, 60) ?? "Produto", r.variation, r.quantity && r.quantity > 1 ? `×${r.quantity}` : null].filter(Boolean);
    m.set(r.lotKey!, parts.join(" · "));
  }
  m.set(MIXED_LOT, "Pedidos com itens diferentes");
  return m;
}

/** Quantos pedidos (código UP; sem código, a página) há nos lotes. */
export async function ordersInLots(batchId: string, lotKeys: string[]) {
  const rows = await db.label.findMany({
    where: {
      batchId,
      excluded: false,
      OR: [{ lotKey: { in: lotKeys.filter((k) => k !== MIXED_LOT) } }, ...(lotKeys.includes(MIXED_LOT) ? [{ lotKey: null }] : [])],
    },
    select: { id: true, orderRef: true },
  });
  return new Set(rows.map((r) => r.orderRef ?? r.id)).size;
}

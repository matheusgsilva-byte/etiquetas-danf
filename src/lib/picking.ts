/**
 * Lista de separação: o que a equipe tira do estoque para os lotes da máquina
 * de embalar (produto, variação, quantos pedidos e o total de unidades).
 * Usa a mesma regra da tela (por variação ou total do produto, acima de N).
 */
import { compact, groupLots, MIXED_LOT, variationId as varId, type LotLabel } from "./lots";
import { fixBrokenWords } from "./pdf/sku";
import { compareVariations, sizeKey, variationParts, withKit } from "./size-order";

const clean = (s: string | null) => (s ? fixBrokenWords(s.replace(/\s+/g, " ").trim()) : s);

export interface PickLabel extends LotLabel {
  description: string | null;
  sku: string | null;
  variation: string | null;
  quantity: number | null;
  store: string | null;
  printedAt?: string | Date | null;
}

export interface MachineRule {
  threshold: number;
  countBy: "VARIATION" | "PRODUCT";
}

export interface PickRow {
  key: string;
  variation: string | null;
  sku: string | null;
  /** Quantidade do item em cada pedido (null quando a tabela não trouxe). */
  quantity: number | null;
  orders: number;
  units: number;
  stores: string[];
}

export interface PickProduct {
  title: string;
  rows: PickRow[];
  orders: number;
  units: number;
}

export interface PickList {
  products: PickProduct[];
  orders: number;
  units: number;
  variations: number;
}

const titleOf = (l: PickLabel) => clean(l.description) ?? l.sku ?? "Produto sem descrição";
const byText = (a: string | null, b: string | null) =>
  (a ?? "￿").localeCompare(b ?? "￿", "pt-BR", { numeric: true, sensitivity: "base" });

/**
 * Quais lotes vão para a máquina (mesma regra da tela): por variação, o lote passa
 * de N pedidos; por produto, a soma das variações do produto passa de N.
 */
export function machineLotKeys<T extends PickLabel>(lots: { key: string; orders: number; labels: T[] }[], rule: MachineRule): Set<string> {
  const productOf = (g: { labels: T[] }) => compact(titleOf(g.labels.find((l) => l.docType !== "LABEL") ?? g.labels[0]));
  const totals = new Map<string, number>();
  for (const g of lots) if (g.key !== MIXED_LOT) totals.set(productOf(g), (totals.get(productOf(g)) ?? 0) + g.orders);
  return new Set(
    lots
      .filter((g) => g.key !== MIXED_LOT)
      .filter((g) => (rule.countBy === "PRODUCT" ? (totals.get(productOf(g)) ?? 0) > rule.threshold : g.orders > rule.threshold))
      .map((g) => g.key),
  );
}

export function buildPickList(labels: PickLabel[], rule: MachineRule, opts: { pendingOnly?: boolean } = {}): PickList {
  const live = labels.filter((l) => !l.excluded);
  const printed = new Set(live.filter((l) => l.printedAt).map((l) => l.orderRef ?? l.id));
  const lots = groupLots(live).filter((g) => g.key !== MIXED_LOT);

  const info = lots.map((g) => {
    // Produto, tamanho e quantidade vêm do DANFE/declaração quando houver.
    const first = g.labels.find((l) => l.docType !== "LABEL") ?? g.labels[0];
    const product = compact(titleOf(first));
    return { g, first, product };
  });

  const machine = machineLotKeys(lots, rule);
  const products = new Map<string, PickProduct>();
  for (const { g, first, product } of info) {
    if (!machine.has(g.key)) continue;
    const orders = opts.pendingOnly
      ? new Set(g.labels.map((l) => l.orderRef ?? l.id).filter((k) => !printed.has(k))).size
      : g.orders;
    if (!orders) continue;
    let p = products.get(product);
    if (!p) {
      p = { title: titleOf(first), rows: [], orders: 0, units: 0 };
      products.set(product, p);
    }
    const units = orders * (first.quantity ?? 1);
    const stores = [...new Set(g.labels.map((l) => l.store).filter((s): s is string => !!s))];
    // Mesmo produto e mesma variação = mesma peça na prateleira: vira uma linha só,
    // mesmo que alguns pedidos tenham levado 2 ou mais (as unidades somam certo).
    // Kit que só aparece no SKU/título ("Kit 5 Cueca…") entra na variação.
    const variation = clean(withKit(first.variation, first.sku, first.description));
    const variationId = varId(variation ?? "");
    const same = p.rows.find((r) => varId(r.variation ?? "") === variationId);
    if (same) {
      if (orders > same.orders) same.sku = first.sku;
      same.key += `+${g.key}`;
      same.orders += orders;
      same.units += units;
      same.quantity = null;
      same.stores = [...new Set([...same.stores, ...stores])];
    } else {
      p.rows.push({ key: g.key, variation, sku: first.sku, quantity: first.quantity, orders, units, stores });
    }
    p.orders += orders;
    p.units += units;
  }

  const list = [...products.values()];
  for (const p of list) p.rows.sort((a, b) => compareVariations(a, b) || byText(a.sku, b.sku));
  list.sort((a, b) => b.units - a.units || a.title.localeCompare(b.title, "pt-BR"));
  return {
    products: list,
    orders: list.reduce((a, p) => a + p.orders, 0),
    units: list.reduce((a, p) => a + p.units, 0),
    variations: list.reduce((a, p) => a + p.rows.length, 0),
  };
}

export interface SizeTotal {
  /** Tamanho (P, M, G…) ou idade ("4 a 6 anos"); "—" quando não reconhecido. */
  size: string;
  /** Peças soltas: unidades × tamanho do kit, já somado entre os kits. */
  pieces: number;
}

/** Total de peças de cada tamanho do produto, somando todos os kits (ex.: P = 3×18 + 6×42). */
export function sizeTotals(rows: PickRow[]): SizeTotal[] {
  const map = new Map<string, SizeTotal & { first: PickRow }>();
  for (const r of rows) {
    const v = variationParts(r.variation);
    const size = v.size ?? v.age ?? "—";
    const pieces = r.units * (v.kit ?? 1);
    const cur = map.get(size);
    if (cur) cur.pieces += pieces;
    else map.set(size, { size, pieces, first: r });
  }
  return [...map.values()]
    .sort((a, b) => {
      // Só o tamanho (P, M, G… / idade), sem olhar o kit.
      const ka = sizeKey(a.first.variation);
      const kb = sizeKey(b.first.variation);
      return ka.kind - kb.kind || ka.value - kb.value;
    })
    .map(({ size, pieces }) => ({ size, pieces }));
}

/** Peças soltas de uma linha (unidades × kit). */
export const rowPieces = (r: PickRow) => r.units * (variationParts(r.variation).kit ?? 1);

/**
 * Lotes para a máquina de embalar: pedidos idênticos (um único item, mesma
 * descrição, mesma variação e mesma quantidade) impressos em sequência. O SKU
 * não entra na comparação: cada loja usa um SKU diferente para o mesmo produto.
 *
 * O mesmo produto vendido em lojas diferentes costuma ter o código da loja no
 * fim do SKU ("...-3-G-MAX", "...-3-G-SHOPDE"). Esse final é retirado para que
 * o produto físico seja o mesmo lote em qualquer loja.
 */
import type { LabelItem } from "./pdf/sku";

/** Códigos de loja reconhecidos no fim do SKU (sem acentos, maiúsculas). */
export const STORE_SUFFIXES = [
  "MAX",
  "MAXG",
  "MARI",
  "MARIMARIA",
  "DETHALIE",
  "SHOPDE",
  "MALINE",
  "ALLTH",
  "ALLTHWEAR",
] as const;

/** Chave dos pedidos que não formam lote (vários itens ou sem tabela). */
export const MIXED_LOT = "__MISTO__";

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

/** SKU sem espaços (as quebras de linha da etiqueta não interferem). */
export const compact = (s: string) => fold(s).replace(/\s+/g, "");

/**
 * Identidade da variação: só letras e números. "GG - 8 a 10 Anos" e "GG (8 a 10 anos)"
 * são a mesma variação escrita de jeitos diferentes em cada loja.
 */
export const variationId = (s: string) =>
  fold(s)
    // "3 UNIDADE" e "3 UNIDADES" (singular/plural de cada loja) são a mesma coisa.
    .replace(/\b(UNIDADE|PECA|PC)S?\b/g, "$1")
    .replace(/\bPARES\b/g, "PAR")
    .replace(/[^A-Z0-9]/g, "");

/** Muda quando a regra que forma os lotes muda: lotes antigos são refeitos ao abrir. */
export const LOT_RULES_VERSION = 3;

/** Separa o código da loja do fim do SKU, quando reconhecido. */
export function splitStore(sku: string): { base: string; store: string | null } {
  const c = compact(sku);
  const m = c.match(/^(.+)-([A-Z]+)$/);
  if (m && (STORE_SUFFIXES as readonly string[]).includes(m[2])) return { base: m[1], store: m[2] };
  return { base: c, store: null };
}

export interface LotInfo {
  lotKey: string | null;
  store: string | null;
  itemCount: number;
  /** Soma das quantidades dos itens (unidades vendidas no pedido). */
  quantity: number | null;
  variation: string | null;
}

/** Calcula o lote de uma etiqueta a partir dos itens lidos da tabela. */
export function lotInfo(items: LabelItem[]): LotInfo {
  const quantity = items.length && items.every((i) => i.quantity != null)
    ? items.reduce((a, i) => a + (i.quantity ?? 0), 0)
    : null;
  const variation = items.map((i) => i.variation).filter(Boolean).join(" | ") || null;
  const stores = [...new Set(items.map((i) => (i.sku ? splitStore(i.sku).store : null)).filter(Boolean))] as string[];
  const store = stores.length === 1 ? stores[0] : null;
  if (items.length !== 1) return { lotKey: null, store, itemCount: items.length, quantity, variation };

  const [item] = items;
  // O produto é identificado pela descrição: o mesmo produto tem SKUs diferentes em
  // cada loja. Sem descrição lida, usa o SKU sem o código da loja.
  const productId = item.description ? compact(item.description) : item.sku ? splitStore(item.sku).base : null;
  if (!productId || item.quantity == null) return { lotKey: null, store, itemCount: 1, quantity, variation };
  const variation_ = item.variation ? variationId(item.variation) : "";
  return {
    lotKey: `${productId}|${variation_}|${item.quantity}`.slice(0, 400),
    store,
    itemCount: 1,
    quantity,
    variation,
  };
}

export interface LotLabel {
  id: string;
  lotKey: string | null;
  excluded: boolean;
  /** Código do pedido (UP): etiqueta + DANFE do mesmo pedido contam como um pedido. */
  orderRef?: string | null;
  docType?: string | null;
  pageIndex?: number;
}

export interface Lot<T extends LotLabel> {
  key: string;
  labels: T[];
  /** Pedidos distintos no lote (páginas do mesmo pedido contam uma vez). */
  orders: number;
}

/** Identificador do pedido de uma página (código UP, ou a própria página). */
export const orderOf = (l: LotLabel) => l.orderRef ?? l.id;

/** Quantos pedidos distintos há nas páginas. */
export function countOrders(labels: LotLabel[]) {
  return new Set(labels.map(orderOf)).size;
}

/** O que imprimir: tudo intercalado, só etiquetas ou só DANFE/declaração. */
export type DocFilter = "ALL" | "LABEL" | "DOC";

export function matchesDocFilter(l: { docType?: string | null }, filter: DocFilter) {
  if (filter === "ALL") return true;
  if (filter === "LABEL") return l.docType === "LABEL";
  return l.docType !== "LABEL"; // DANFE, declaração (ou páginas antigas sem tipo)
}

const DOC_RANK: Record<string, number> = { LABEL: 0, DANFE: 1, DECLARATION: 2 };

/**
 * Ordena as páginas de um lote para imprimir: pedido por pedido (na ordem em
 * que aparecem), e dentro de cada pedido a etiqueta primeiro, depois o DANFE e
 * a declaração.
 */
export function interleaveOrders<T extends LotLabel>(labels: T[]): T[] {
  const orders = new Map<string, T[]>();
  // Posição de cada pedido: a do primeiro DANFE/declaração (ou da primeira página,
  // se o pedido só tiver etiqueta). Assim "só etiquetas" e "só DANFE" saem na
  // mesma sequência e batem uma com a outra.
  const rank = new Map<string, number>();
  labels.forEach((l, i) => {
    const k = orderOf(l);
    const list = orders.get(k);
    if (list) list.push(l);
    else orders.set(k, [l]);
    if (l.docType !== "LABEL" && !rank.has(`doc:${k}`)) rank.set(`doc:${k}`, i);
    if (!rank.has(`any:${k}`)) rank.set(`any:${k}`, i);
  });
  const pos = (k: string) => rank.get(`doc:${k}`) ?? rank.get(`any:${k}`)!;
  return [...orders.entries()].sort((a, b) => pos(a[0]) - pos(b[0])).map(([, pages]) => pages).flatMap((pages) =>
    [...pages].sort(
      (a, b) => (DOC_RANK[a.docType ?? "DANFE"] ?? 1) - (DOC_RANK[b.docType ?? "DANFE"] ?? 1) || (a.pageIndex ?? 0) - (b.pageIndex ?? 0),
    ),
  );
}

/** Agrupa as etiquetas em lotes: mais pedidos primeiro, pedidos mistos por último. */
export function groupLots<T extends LotLabel>(labels: T[]): Lot<T>[] {
  const map = new Map<string, T[]>();
  for (const l of labels) {
    const key = l.lotKey ?? MIXED_LOT;
    const list = map.get(key);
    if (list) list.push(l);
    else map.set(key, [l]);
  }
  return [...map.entries()]
    .map(([key, list]) => ({ key, labels: list, orders: countOrders(list) }))
    .sort((a, b) => {
      if (a.key === MIXED_LOT) return 1;
      if (b.key === MIXED_LOT) return -1;
      return b.orders - a.orders || a.key.localeCompare(b.key);
    });
}

export interface MergeRow {
  id: string;
  lotKey: string | null;
  description: string | null;
  sku: string | null;
  variation: string | null;
  quantity: number | null;
}

/**
 * Junta lotes do mesmo produto: pedidos com a mesma variação e quantidade
 * ficam no mesmo lote quando a descrição é igual OU o SKU (sem o código da
 * loja) é igual. Cobre o mesmo produto com SKU diferente em cada loja e o
 * mesmo SKU com títulos levemente diferentes. Devolve o lote final de cada
 * linha (só para as que já tinham lote — pedidos mistos continuam mistos).
 */
export function mergeLotKeys(rows: MergeRow[]): Map<string, string> {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = k;
    while (parent.get(c) !== r) {
      const n = parent.get(c)!;
      parent.set(c, r);
      c = n;
    }
    return r;
  };
  const add = (k: string) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };

  const keysOf = (r: MergeRow) => {
    const tail = `|${r.variation ? variationId(r.variation) : ""}|${r.quantity ?? ""}`;
    const keys: string[] = [];
    if (r.description) keys.push(`d:${compact(r.description)}${tail}`);
    if (r.sku) keys.push(`s:${splitStore(r.sku.split(" | ")[0]).base}${tail}`);
    return keys;
  };

  const withLot = rows.filter((r) => r.lotKey);
  for (const r of withLot) {
    const keys = keysOf(r);
    keys.forEach(add);
    for (let i = 1; i < keys.length; i++) union(keys[0], keys[i]);
  }
  // Nome do lote: a chave de descrição mais frequente do grupo (estável entre envios).
  const count = new Map<string, number>();
  for (const r of withLot) {
    const d = keysOf(r).find((k) => k.startsWith("d:"));
    if (d) count.set(d, (count.get(d) ?? 0) + 1);
  }
  const best = new Map<string, string>();
  for (const [k, n] of count) {
    const root = find(k);
    const cur = best.get(root);
    if (!cur || n > (count.get(cur) ?? 0) || (n === count.get(cur) && k < cur)) best.set(root, k);
  }
  const out = new Map<string, string>();
  for (const r of withLot) {
    const keys = keysOf(r);
    if (!keys.length) {
      out.set(r.id, r.lotKey!);
      continue;
    }
    const root = find(keys[0]);
    out.set(r.id, (best.get(root) ?? root).slice(2, 402));
  }
  return out;
}

/** Tira os pedidos que já saíram em algum PDF (qualquer página impressa conta o pedido como impresso). */
type PrintedPage = { id: string; orderRef?: string | null; printedAt?: Date | string | null; docType?: string | null };
export function pendingOrdersOnly<T extends PrintedPage>(labels: T[], all: PrintedPage[] = labels, only?: DocFilter): T[] {
  // "all": todas as páginas do lote, para um pedido com páginas em outro grupo contar igual.
  // "only": conta como impresso só quem já saiu com esse tipo de página (ex.: o DANFE).
  const printed = new Set(
    all.filter((l) => l.printedAt && (!only || only === "ALL" || matchesDocFilter(l, only))).map((l) => l.orderRef ?? l.id),
  );
  return labels.filter((l) => !printed.has(l.orderRef ?? l.id));
}

/**
 * Ordenação e agrupamento de etiquetas. Compartilhado entre interface e worker.
 */
import { marketplaceName } from "./marketplaces";
import type { SortMode } from "./output-settings";

export interface SortableLabel {
  id: string;
  position: number;
  marketplace: string;
  fileName: string;
  uploadIndex: number;
  pageIndex: number;
  orderId: string | null;
  /** Chave de ordenação do SKU (ver skuSortKey). */
  skuKey?: string | null;
  /** Chave de ordenação da descrição (ver descriptionSortKey). */
  descriptionKey?: string | null;
  importedAt: string | Date;
  /** Arquivo de origem e código do pedido UpSeller: páginas do mesmo pedido ficam juntas. */
  fileId?: string;
  orderRef?: string | null;
}

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

function byUpload(a: SortableLabel, b: SortableLabel) {
  return a.uploadIndex - b.uploadIndex || a.pageIndex - b.pageIndex;
}

/**
 * Ordena as etiquetas. Fora da ordem personalizada, as páginas de um mesmo
 * pedido (mesmo arquivo e mesmo código UP no topo — DANFE que continua na
 * página seguinte) ficam sempre juntas, na ordem das páginas, no lugar da
 * primeira que aparecer na ordenação.
 */
export function sortLabels<T extends SortableLabel>(labels: T[], mode: SortMode): T[] {
  const sorted = sortRaw(labels, mode);
  if (mode === "CUSTOM") return sorted;
  return keepOrderPagesTogether(sorted);
}

function keepOrderPagesTogether<T extends SortableLabel>(sorted: T[]): T[] {
  const groupKey = (l: T) => (l.orderRef && l.fileId ? `${l.fileId}|${l.orderRef}` : null);
  const groups = new Map<string, T[]>();
  for (const l of sorted) {
    const k = groupKey(l);
    if (!k) continue;
    const g = groups.get(k);
    if (g) g.push(l);
    else groups.set(k, [l]);
  }
  if (![...groups.values()].some((g) => g.length > 1)) return sorted;
  for (const g of groups.values()) g.sort(byUpload);
  const out: T[] = [];
  const emitted = new Set<string>();
  for (const l of sorted) {
    const k = groupKey(l);
    const g = k ? groups.get(k) : undefined;
    if (!g || g.length < 2) {
      out.push(l);
    } else if (!emitted.has(k!)) {
      emitted.add(k!);
      out.push(...g);
    }
  }
  return out;
}

function sortRaw<T extends SortableLabel>(labels: T[], mode: SortMode): T[] {
  const list = [...labels];
  switch (mode) {
    case "CUSTOM":
      return list.sort((a, b) => a.position - b.position || byUpload(a, b));
    case "UPLOAD":
      return list.sort(byUpload);
    case "MARKETPLACE":
      return list.sort(
        (a, b) => collator.compare(marketplaceName(a.marketplace), marketplaceName(b.marketplace)) || byUpload(a, b),
      );
    case "FILENAME":
      return list.sort((a, b) => collator.compare(a.fileName, b.fileName) || a.pageIndex - b.pageIndex || byUpload(a, b));
    case "ORDER_ID":
      return list.sort((a, b) => {
        if (a.orderId && b.orderId) return collator.compare(a.orderId, b.orderId) || byUpload(a, b);
        if (a.orderId) return -1;
        if (b.orderId) return 1;
        return byUpload(a, b);
      });
    case "SKU":
      // Etiquetas sem SKU vão para o fim; mesmo SKU mantém a ordem de upload.
      return list.sort((a, b) => {
        if (a.skuKey && b.skuKey) return collator.compare(a.skuKey, b.skuKey) || byUpload(a, b);
        if (a.skuKey) return -1;
        if (b.skuKey) return 1;
        return byUpload(a, b);
      });
    case "DESCRIPTION":
      // Descrições iguais ficam em sequência (desempate por SKU e ordem de upload);
      // etiquetas sem descrição vão para o fim.
      return list.sort((a, b) => {
        if (a.descriptionKey && b.descriptionKey) {
          return (
            collator.compare(a.descriptionKey, b.descriptionKey) ||
            collator.compare(a.skuKey ?? "", b.skuKey ?? "") ||
            byUpload(a, b)
          );
        }
        if (a.descriptionKey) return -1;
        if (b.descriptionKey) return 1;
        return byUpload(a, b);
      });
    case "IMPORTED_AT":
      return list.sort(
        (a, b) => new Date(a.importedAt).getTime() - new Date(b.importedAt).getTime() || byUpload(a, b),
      );
    default:
      return list;
  }
}

/** Agrupa mantendo a ordem relativa; os grupos seguem a ordem de primeira aparição. */
export function groupByMarketplace<T extends { marketplace: string }>(labels: T[]) {
  const groups = new Map<string, T[]>();
  for (const l of labels) {
    const g = groups.get(l.marketplace);
    if (g) g.push(l);
    else groups.set(l.marketplace, [l]);
  }
  return [...groups.entries()].map(([marketplace, items]) => ({ marketplace, items }));
}

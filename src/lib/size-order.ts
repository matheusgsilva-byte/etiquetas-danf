/**
 * Ordem natural das variações: primeiro o kit (quantas unidades), depois o tamanho
 * (PP, P, M, G, GG, XG… ou a idade: 2 a 4, 4 a 6, 6 a 8…), depois o texto.
 */

const LETTER_SIZES = [
  "RN", "XPP", "PP", "XS", "P", "S", "M", "G", "L", "GG", "XL", "XG", "EG", "XXL", "XGG", "EGG", "XXG", "XXXL",
  "G1", "G2", "G3", "G4", "G5",
];
const LETTER_RANK = new Map(LETTER_SIZES.map((s, i) => [s, i]));

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

export interface SizeKey {
  /** Unidades do kit ("3 UNIDADES"), ou null. */
  kit: number | null;
  /** 0 = idade/numérico, 1 = letra, 2 = tamanho único, 3 = sem tamanho reconhecido. */
  kind: number;
  value: number;
}

export function sizeKey(variation: string | null | undefined): SizeKey {
  const v = fold(variation ?? "");
  const kitMatch = v.match(/(\d+)\s*(?:UNIDADES?|UNID\.?|UN\b|PARES?|PCS?|PECAS?)/);
  const kit = kitMatch ? Number(kitMatch[1]) : null;
  const rest = kitMatch ? v.replace(kitMatch[0], " ") : v;

  // Idade/numeração: "2 A 4 ANOS", "(6 A 8 ANOS)", "12 ANOS", "8Y", "6-7Y", "14ANOS", "38".
  const age =
    rest.match(/(\d+(?:[.,]\d+)?)\s*(?:A|-|–|\/|ATE)\s*\d+\s*(?:ANOS?|Y|M(?:ESES)?)?\b/) ??
    rest.match(/(\d+(?:[.,]\d+)?)\s*(?:ANOS?|Y|MESES)\b/);
  if (age) return { kit, kind: 0, value: Number(age[1].replace(",", ".")) };

  const tokens = rest.split(/[^A-Z0-9]+/).filter(Boolean);
  for (const t of tokens) {
    const r = LETTER_RANK.get(t);
    if (r != null) return { kit, kind: 1, value: r };
  }
  if (/TAMANHO\s+UNICO|\bUNICO\b|\bU\b/.test(rest)) return { kit, kind: 2, value: 0 };
  const num = tokens.find((t) => /^\d{1,3}$/.test(t));
  if (num) return { kit, kind: 0, value: Number(num) };
  return { kit, kind: 3, value: 0 };
}

const text = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").localeCompare(b ?? "", "pt-BR", { numeric: true, sensitivity: "base" });

/** Compara duas variações na ordem natural (kit, tamanho, texto). */
export function compareVariations(
  a: { variation: string | null; sku?: string | null },
  b: { variation: string | null; sku?: string | null },
): number {
  const ka = sizeKey(a.variation);
  const kb = sizeKey(b.variation);
  return (
    (ka.kit ?? 0) - (kb.kit ?? 0) ||
    ka.kind - kb.kind ||
    ka.value - kb.value ||
    text(a.variation, b.variation) ||
    text(a.sku, b.sku)
  );
}

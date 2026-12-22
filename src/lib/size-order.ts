/**
 * Ordem natural das variações: primeiro o kit (quantas unidades), depois o tamanho
 * (PP, P, M, G, GG, XG… ou a idade: 2 a 4, 4 a 6, 6 a 8…), depois o texto.
 */

const LETTER_SIZES = [
  "RN", "XPP", "PP", "XS", "P", "S", "M", "G", "L", "GG", "XL", "XG", "EG", "XXL", "XGG", "EGG", "XXG", "XXXL",
  "G1", "G2", "G3", "G4", "G5",
];
const LETTER_RANK = new Map(LETTER_SIZES.map((s, i) => [s, i]));

/** Peças que aparecem como "3 Calcinhas", "5 Cuecas"… nas variações. */
const ITEM_WORDS =
  "UNIDADE ?S|UNIDADE|UNID\\.?|UN|PARES?|PCS?|PE[ÇC]AS?|CALCINHAS?|CUECAS?|MEIAS?|SUTI[ÃA]S?|TOPS?|BERMUDAS?|SHORTS?|CAMISETAS?|BODIES|BODYS?|CAMISAS?|BLUSAS?|REGATAS?|PIJAMAS?|SHORTINHOS?";

/** Acha o kit na variação: "3 UNIDADES", "KIT 3", "Kit com 5", "3 Calcinhas". */
function matchKit(text: string): { kit: number; text: string; keep: string } | null {
  const unit = text.match(new RegExp(`(\\d+)\\s*(?:${ITEM_WORDS})\\b`, "i"));
  // "KIT 2 UNIDADES": a palavra "unidades" vai junto com o kit (não sobra na variação).
  const kitWord = text.match(/\bkit\s*(?:com|de)?\s*(\d+)(?:\s*(?:UNIDADE ?S|UNIDADES?|UNID\.?|UN|PE[ÇC]AS?|PCS?|PARES?)\b)?/i);
  if (kitWord) {
    // "KIT 3 Calcinhas": tira "KIT 3" e deixa a palavra da peça.
    return { kit: Number(kitWord[1]), text: kitWord[0], keep: " " };
  }
  if (unit) {
    const word = unit[0].replace(/^\d+\s*/, "");
    const isUnit = /^(unid|un\b|unidade|pares?|pcs?|pe[çc]a)/i.test(word);
    return { kit: Number(unit[1]), text: unit[0], keep: isUnit ? " " : ` ${word} ` };
  }
  return null;
}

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
  const kitMatch = matchKit(v);
  const kit = kitMatch ? kitMatch.kit : null;
  const rest = kitMatch ? v.replace(kitMatch.text, " ") : v;

  // Idade/numeração: "2 A 4 ANOS", "(6 A 8 ANOS)", "12 ANOS", "8Y", "6-7Y", "14ANOS", "38".
  // Com "anos"/"Y"/"meses" é idade, mesmo que tenha letra junto ("P - 2 A 4 ANOS").
  const age =
    rest.match(/(\d+(?:[.,]\d+)?)\s*(?:A|-|–|\/|ATE)\s*\d+\s*(?:ANOS?|Y|M(?:ESES)?)\b/) ??
    rest.match(/(\d+(?:[.,]\d+)?)\s*(?:ANOS?|Y|MESES)\b/);
  if (age) return { kit, kind: 0, value: Number(age[1].replace(",", ".")) };

  // Letra (P, M, G, GG) manda sobre numeração solta: "M - 38/40", "P - 36".
  const tokens = rest.split(/[^A-Z0-9]+/).filter(Boolean);
  for (const t of tokens) {
    const r = LETTER_RANK.get(t);
    if (r != null) return { kit, kind: 1, value: r };
  }
  const range = rest.match(/(\d+(?:[.,]\d+)?)\s*(?:A|-|–|\/|ATE)\s*\d+\b/);
  if (range) return { kit, kind: 0, value: Number(range[1].replace(",", ".")) };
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

export interface VariationParts {
  /** Unidades do kit ("5 UNIDADES" → 5). */
  kit: number | null;
  /** Tamanho em letra (P, M, G, GG…). */
  size: string | null;
  /** Idade ("4 a 6 anos", "8 anos"). */
  age: string | null;
  /** O que sobrou (cor, "Sortido", "Multicolorido"…), já limpo. */
  rest: string;
}

/** Separa a variação em kit, tamanho e idade para mostrar de forma simples. */
export function variationParts(variation: string | null | undefined): VariationParts {
  const raw = (variation ?? "").trim();
  let rest = raw;
  let kit: number | null = null;
  const kitM = matchKit(rest);
  if (kitM) {
    kit = kitM.kit;
    // "KIT 3 Calcinhas" → kit 3, e fica "Calcinhas" para mostrar.
    rest = rest.replace(kitM.text, kitM.keep);
  }
  let age: string | null = null;
  const range = rest.match(/(\d+)\s*(?:a|-|–|até)\s*(\d+)\s*(anos?|y|meses)?/i);
  const single = rest.match(/(\d+)\s*(anos?|y|meses)\b/i);
  if (range && (range[3] || /\banos?\b|\by\b/i.test(rest))) {
    age = `${range[1]} a ${range[2]} ${/mes/i.test(range[3] ?? "") ? "meses" : "anos"}`;
    rest = rest.replace(range[0], " ");
  } else if (single) {
    age = `${single[1]} ${/mes/i.test(single[2]) ? "meses" : "anos"}`;
    rest = rest.replace(single[0], " ");
  }
  let size: string | null = null;
  const pair = fold(rest).match(/(?:^|[^A-Z0-9])([A-Z]{1,3})\/([A-Z]{1,3})(?=[^A-Z0-9]|$)/);
  if (pair && LETTER_RANK.has(pair[1]) && LETTER_RANK.has(pair[2])) {
    size = `${pair[1]}/${pair[2]}`;
    rest = rest.replace(new RegExp(`${pair[1]}\\s*/\\s*${pair[2]}`, "i"), " ");
  }
  for (const t of size ? [] : fold(rest).split(/[^A-Z0-9]+/).filter(Boolean)) {
    if (LETTER_RANK.has(t)) {
      size = t;
      rest = rest.replace(new RegExp(`(^|[^A-Za-z0-9])${t}(?=[^A-Za-z0-9]|$)`, "i"), "$1 ");
      break;
    }
  }
  if (!size && /tamanho\s+[úu]nico/i.test(rest)) {
    size = "Único";
    rest = rest.replace(/tamanho\s+[úu]nico/i, " ");
  }
  rest = rest
    // Numeração "38/40" fica junta; o resto da pontuação sai.
    .replace(/(\d+)\s*\/\s*(\d+)/g, "$1§$2")
    .replace(/[(),\-–/|]+/g, " ")
    .replace(/§/g, "/")
    .replace(/\s+/g, " ")
    .trim();
  // "SORTIDO" → "Sortido" (mais fácil de ler).
  if (rest && rest === rest.toUpperCase()) rest = rest.charAt(0) + rest.slice(1).toLowerCase();
  return { kit, size, age, rest };
}

/**
 * Quando a variação não diz o kit ("P - 2 A 4 ANOS"), tenta achar no SKU
 * ("S-KIT 5 CUECA…-5-P-DETHALIE") ou no título ("Kit 5 Cueca…") e coloca
 * "KIT 5" na frente, para a lista agrupar e contar as peças certo.
 */
export function withKit(
  variation: string | null | undefined,
  sku: string | null | undefined,
  title: string | null | undefined,
): string | null {
  const v = variation ?? null;
  if (matchKit(fold(v ?? ""))) return v;
  const s = fold(sku ?? "").trim();
  const t = fold(title ?? "");
  const saysKit = /\bKIT/.test(s) || /\bKIT\b/.test(t);
  if (!saysKit) return v;
  // SKU "PRODUTO-5-P-LOJA": o número é a 3ª parte de trás para frente.
  const parts = s.split("-").map((p) => p.trim());
  let kit: number | null = null;
  if (parts.length >= 4 && /^\d{1,2}$/.test(parts[parts.length - 3])) kit = Number(parts[parts.length - 3]);
  if (kit == null) {
    // Título com um kit só ("Kit 5 Cueca"); "Kit 1 ou 2", "Kit 2, 4 ou 6" não dizem qual.
    const m = t.match(/\bKIT\s*(?:COM|DE)?\s*(\d{1,2})\b(?!\s*(?:,|OU|E|\/)\s*\d)/);
    if (m) kit = Number(m[1]);
  }
  if (kit == null || kit < 2 || kit > 30) return v;
  return `KIT ${kit} ${v ?? ""}`.trim();
}

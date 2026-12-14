/**
 * Extração do SKU impresso na etiqueta/DANFE.
 *
 * 1. Tabela com cabeçalho "SKU" (ex.: DANFE simplificada): lê a coluna SKU pela
 *    posição do texto e remonta as linhas quebradas. O texto quebra no meio da
 *    palavra quando ela não cabe na coluna (AMAMENT|AÇÃO) e entre palavras nos
 *    demais casos (BOJO COR|ÚNICA), então a junção segue essa regra.
 * 2. Sem tabela: procura "SKU: XXXX" no texto corrido.
 *
 * Com mais de um item na etiqueta, os SKUs vêm separados por " | " (o primeiro
 * é usado para ordenar).
 */

export interface TextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

/** Quantidade na coluna QTD: "1", ou destacada entre parênteses quando maior que 1 ("（2）"). */
const QTY_RE = /^[(（]?\s*(\d+(?:[.,]\d+)?)\s*[)）]?$/;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Palavras comuns nas colunas estreitas da DANFE. Quando a palavra não cabe, a
 * linha é cortada no meio ("UNIDA" / "DES"); se dois pedaços juntos formam uma
 * destas palavras, eles são colados.
 */
const WRAP_WORDS = new Set(
  [
    "unidade", "unidades", "sortido", "sortida", "sortidos", "sortidas", "multicolorido", "multicolorida",
    "multicoloridos", "colorido", "colorida", "coloridos", "coloridas", "tamanho", "tamanhos", "unico", "unica",
    "anos", "meses", "pares", "infantil", "infantis", "feminino", "feminina", "masculino", "masculina",
    "estampado", "estampada", "variado", "variada", "variados", "variadas", "calcinha", "calcinhas", "cueca", "cuecas",
  ],
);
const bare = (w: string) => w.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Cola palavras cortadas na quebra de linha ("UNIDA DES" → "UNIDADES"). Também serve para textos já salvos. */
export function fixBrokenWords(text: string): string {
  const tokens = text.split(" ");
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const cur = tokens[i];
    const next = tokens[i + 1];
    if (next !== undefined && /[A-Za-zÀ-ÿ]$/.test(cur) && !WRAP_WORDS.has(bare(cur))) {
      // Só a parte inicial do próximo pedaço (antes de vírgula ou parêntese) completa a palavra.
      const head = next.match(/^[A-Za-zÀ-ÿ]+/)?.[0] ?? "";
      const tail = cur.match(/[A-Za-zÀ-ÿ]+$/)?.[0] ?? "";
      if (head && WRAP_WORDS.has(bare(tail + head))) {
        tokens[i + 1] = cur + next;
        continue;
      }
    }
    out.push(cur);
  }
  return out.join(" ");
}

function joinWrapped(lines: TextItem[], columnWidth: number): string {
  let out = "";
  let prev: TextItem | null = null;
  for (const line of lines) {
    const text = line.str.trim();
    if (!text) continue;
    if (!prev) {
      out = text;
    } else {
      const p = prev.str.trim();
      // Palavra que não coube na coluna é cortada no meio ("UNIDADE" / "S"): a linha
      // anterior é uma palavra só e ocupa quase toda a largura útil da coluna.
      const brokeMidWord = p.endsWith("-") || (!/\s/.test(p) && prev.width >= columnWidth * 0.76);
      out += brokeMidWord ? text : ` ${text}`;
    }
    prev = line;
  }
  return fixBrokenWords(out.replace(/\s+/g, " ").trim());
}

/**
 * Alguns PDFs juntam o SKU e a descrição num mesmo trecho de texto
 * ("kit1sutiãinfantil 1 Sutiã Top..."): fica só a parte dentro da coluna.
 */
function clipToColumn(item: TextItem, columnEnd: number): TextItem {
  if (item.x + item.width <= columnEnd + 2) return item;
  const text = item.str.trim();
  const charW = item.width / Math.max(1, text.length);
  const fits = Math.max(1, Math.floor((columnEnd - item.x) / charW));
  const firstToken = text.split(/\s+/)[0];
  // A largura por caractere é só uma estimativa (fonte proporcional): tolerância de 50%.
  const clipped = firstToken.length <= Math.ceil(fits * 1.5) ? firstToken : text.slice(0, fits);
  return { ...item, str: clipped, width: clipped.length * charW };
}

/** Lê uma coluna de tabela pelo cabeçalho; retorna um texto por item (linha da tabela). */
export function readColumn(items: TextItem[], isHeader: (normalized: string) => boolean): string[] | null {
  const t = readTableColumn(items, isHeader);
  if (!t) return null;
  const values = t.values.filter(Boolean);
  return values.length ? values : null;
}

/**
 * Como readColumn, mas mantém uma posição por item da tabela (vazia quando a
 * célula não tem texto) e devolve também a quantidade (coluna QTD) de cada item.
 */
export function readTableColumn(
  items: TextItem[],
  isHeader: (normalized: string) => boolean,
): { values: string[]; quantities: (number | null)[] } | null {
  const header = items.find((i) => isHeader(norm(i.str)));
  if (!header) return null;
  const sameRow = (i: TextItem) => Math.abs(i.y - header.y) < 3 && i !== header;
  // Próxima coluna à direita (ex.: SKU → Descrição → Variação).
  const right = items.filter((i) => sameRow(i) && i.x > header.x).sort((a, b) => a.x - b.x);
  const nextX = right[0]?.x ?? header.x + 120;
  const columnWidth = nextX - header.x;

  // Fim da tabela: "Total" abaixo do cabeçalho, ou o fim da página.
  const total = items
    .filter((i) => i.y < header.y - 2 && /^total/.test(norm(i.str)))
    .sort((a, b) => b.y - a.y)[0];
  const bottom = total ? total.y + 2 : -Infinity;

  const inColumn = items
    .filter((i) => i.y < header.y - 2 && i.y > bottom && i.x >= header.x - 3 && i.x < nextX - 2 && i.str.trim())
    .map((i) => clipToColumn(i, nextX))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  if (!inColumn.length) return null;

  // Início de cada item da tabela: as linhas da coluna QTD (ou, sem ela, uma linha só).
  const qtyHeader = items.find(
    (i) => Math.abs(i.y - header.y) < 3 && /^(qtd|qtde|quant|quantidade)/.test(norm(i.str)),
  );
  let rowStarts: number[] = [];
  let quantities: (number | null)[] = [];
  if (qtyHeader) {
    const qtyCells = items
      .filter((i) => i.y < header.y - 2 && i.y > bottom && Math.abs(i.x - qtyHeader.x) < 15 && QTY_RE.test(i.str.trim()))
      .sort((a, b) => b.y - a.y);
    rowStarts = qtyCells.map((i) => i.y);
    quantities = qtyCells.map((i) => Number(i.str.trim().match(QTY_RE)![1].replace(",", ".")));
  }
  if (!rowStarts.length) {
    rowStarts = [inColumn[0].y];
    quantities = [null];
  }

  const rows: TextItem[][] = rowStarts.map(() => []);
  for (const it of inColumn) {
    // Acima do primeiro item: é o resto do cabeçalho quebrado ("ão" de "Variação").
    if (qtyHeader && it.y > rowStarts[0] + 1.5) continue;
    // Pertence ao último início de item que está na mesma altura ou acima dele.
    let idx = 0;
    for (let r = 0; r < rowStarts.length; r++) if (rowStarts[r] >= it.y - 1.5) idx = r;
    rows[idx].push(it);
  }
  return { values: rows.map((r) => joinWrapped(r, columnWidth)), quantities };
}

function fromInline(text: string): string[] | null {
  const found: string[] = [];
  const re = /\bSKU\s*[:#-]?\s*([A-Za-z0-9][\w./-]{1,59})/gi;
  for (const m of text.matchAll(re)) {
    const v = m[1];
    if (/^(descri|varia|qtd|quant)/i.test(norm(v))) continue;
    if (!found.includes(v)) found.push(v);
  }
  return found.length ? found : null;
}

export function extractSku(items: TextItem[], fullText: string): string | null {
  const skus = readColumn(items, (h) => h === "sku") ?? fromInline(fullText);
  if (!skus) return null;
  return skus.join(" | ").slice(0, 300);
}

/** Chave de ordenação: sem acentos, maiúsculas e sem espaços (as quebras de linha não interferem). */
export function skuSortKey(sku: string | null | undefined): string | null {
  if (!sku) return null;
  return sku.split(" | ")[0].normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, "").toUpperCase();
}

/**
 * Descrição do produto: coluna "Descrição"/"Produto" da tabela (ex.: DANFE
 * simplificada), ou "Produto: ..." / "Descrição: ..." no texto corrido.
 */
export function extractDescription(items: TextItem[], fullText: string): string | null {
  const values =
    readColumn(items, isDescriptionHeader) ??
    (() => {
      const m = fullText.match(/\b(?:Produto|Descri[çc][ãa]o)\s*:\s*(.{3,120}?)(?=\s+(?:SKU|Qtd|Quantidade|Varia[çc][ãa]o|Total|Pedido)\b|$)/i);
      return m ? [m[1].trim()] : null;
    })();
  if (!values) return null;
  return values.join(" | ").slice(0, 500);
}

/** Chave de ordenação da descrição: sem acentos, minúsculas, espaços simples. */
export function descriptionSortKey(description: string | null | undefined): string | null {
  if (!description) return null;
  return description.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export interface LabelItem {
  sku: string | null;
  description: string | null;
  variation: string | null;
  quantity: number | null;
}

// Cabeçalhos podem quebrar em duas linhas na coluna estreita ("Variaç" / "ão"):
// reconhece pelo começo da palavra.
const isSkuHeader = (h: string) => h === "sku";
const isDescriptionHeader = (h: string) => /^(descri|produto)/.test(h);
const isVariationHeader = (h: string) => /^(variac|varia$|tamanho|cor\/tamanho)/.test(h);

/**
 * Itens da tabela da etiqueta (SKU, descrição, variação e quantidade),
 * alinhados por linha. Vazio quando a etiqueta não tem a tabela.
 */
export function extractItems(items: TextItem[]): LabelItem[] {
  const sku = readTableColumn(items, isSkuHeader);
  const desc = readTableColumn(items, isDescriptionHeader);
  const variation = readTableColumn(items, isVariationHeader);
  const base = sku ?? desc ?? variation;
  if (!base) return [];
  const n = base.values.length;
  const at = (t: typeof sku, i: number) => (t && t.values.length === n ? t.values[i] || null : null);
  return Array.from({ length: n }, (_, i) => ({
    sku: at(sku, i),
    description: at(desc, i),
    variation: at(variation, i),
    quantity: base.quantities[i] ?? null,
  })).filter((it) => it.sku || it.description || it.variation);
}

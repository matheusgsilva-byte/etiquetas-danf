/**
 * Análise de um PDF de etiquetas (executada no worker).
 *
 * Para cada página: dimensões, rotação, texto, marketplace, nº do pedido,
 * código de rastreio, caixa de conteúdo (para recorte de margens em branco),
 * impressão digital visual (para duplicidades) e miniatura JPEG.
 */
import { createHash } from "node:crypto";
import type { PDFDocument } from "pdf-lib";
import {
  detectMarketplace,
  extractIdentifiers,
  type MarketplaceId,
} from "../marketplaces";
import { loadPdfForProcessing } from "./load";
import { openWithPdfJs } from "./pdfjs";
import { analyzeInThreads, analyzeThreads, MIN_PAGES_PER_THREAD } from "./analyze-threads";
import type { Box } from "./layout";
import { extractDescription, extractItems, extractSku, type LabelItem, type TextItem } from "./sku";

export type DocType = "LABEL" | "DANFE" | "DECLARATION";

/** Identifica o tipo do documento pelo texto da página. */
export function detectDocType(text: string): DocType {
  if (/DECLARA[ÇC][ÃA]O\s+DE\s+CONTE[ÚU]DO/i.test(text)) return "DECLARATION";
  // Etiquetas de envio: remetente (Correios, J&T, Shopee...), "Despachar" (Mercado
  // Livre) ou a etiqueta que já traz o DANFE simplificado embutido (J&T/Kwai).
  if (/REMETENTE|DESPACHAR|DANFE\s+SIMPLIFICAD[OA]\s*[-–]\s*ETIQUETA/i.test(text)) return "LABEL";
  if (/\bDANFE\b/i.test(text)) return "DANFE";
  return "LABEL";
}

export interface PageAnalysis {
  index: number;
  /** Dimensões exibidas (já considerando a rotação da página), em pontos. */
  widthPt: number;
  heightPt: number;
  rotation: 0 | 90 | 180 | 270;
  cropBox: Box;
  /** Área com conteúdo (sem margens brancas), em coordenadas do PDF. Null se não foi possível calcular. */
  contentBox: Box | null;
  text: string;
  marketplace: MarketplaceId;
  confidence: "alta" | "media" | "baixa";
  orderId: string | null;
  trackingCode: string | null;
  /** Chave de acesso da NF-e, quando a página é uma DANFE. */
  nfeKey: string | null;
  /** SKU(s) impresso(s) na etiqueta, quando houver (vários separados por " | "). */
  sku: string | null;
  /** Descrição do produto impressa na etiqueta, quando houver. */
  description: string | null;
  /** Itens da tabela da etiqueta (SKU, descrição, variação, quantidade). */
  items: LabelItem[];
  /** Código do pedido na UpSeller impresso no topo ("UP19FGF57616"); repete nas páginas de continuação. */
  orderRef: string | null;
  /** Tipo do documento: etiqueta de envio, DANFE ou declaração de conteúdo. */
  docType: DocType;
  fingerprint: string | null;
  thumbnail: Buffer | null;
  blank: boolean;
}

export interface FileAnalysis {
  pageCount: number;
  pages: PageAnalysis[];
  marketplace: MarketplaceId;
  repaired: boolean;
  /** Bytes normalizados (presente apenas quando o arquivo foi reparado). */
  normalizedBytes: Uint8Array | null;
}

export interface AnalyzeOptions {
  render?: boolean;
  onPage?: (done: number, total: number) => void | Promise<void>;
}

const INK_THRESHOLD = 235;
const RENDER_MAX_SIDE_PX = 640;
const THUMB_MAX_SIDE_PX = 320;

function normalizeRotation(angle: number): 0 | 90 | 180 | 270 {
  const r = ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
  return r as 0 | 90 | 180 | 270;
}

interface RenderResult {
  contentBox: Box | null;
  fingerprint: string;
  thumbnail: Buffer | null;
  blank: boolean;
}

type PdfJsDoc = Awaited<ReturnType<typeof openWithPdfJs>>;

async function renderPage(
  pdf: PdfJsDoc,
  pageNumber: number,
  rotation: number,
): Promise<RenderResult | null> {
  const page = await pdf.getPage(pageNumber);
  try {
    const [vx1, vy1, vx2, vy2] = page.view;
    const viewW = vx2 - vx1;
    const viewH = vy2 - vy1;
    const scale = Math.min(1.5, RENDER_MAX_SIDE_PX / Math.max(viewW, viewH));
    // Renderiza SEM a rotação da página para mapear pixels direto às coordenadas do PDF.
    const viewport = page.getViewport({ scale, rotation: 0 });
    const width = Math.max(1, Math.ceil(viewport.width));
    const height = Math.max(1, Math.ceil(viewport.height));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const factory = (pdf as any).canvasFactory;
    const { canvas, context } = factory.create(width, height);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    await page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" }).promise;

    const img = context.getImageData(0, 0, width, height).data as Uint8ClampedArray;
    const gray = Buffer.alloc(width * height);
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const lum = (img[i] * 299 + img[i + 1] * 587 + img[i + 2] * 114) / 1000;
        gray[y * width + x] = lum >> 4; // quantização reduz ruído de antisserrilhado
        if (lum < INK_THRESHOLD) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    const blank = maxX < 0;
    const fingerprint = createHash("sha256").update(`${width}x${height}:`).update(gray).digest("hex");

    let contentBox: Box | null = null;
    if (!blank) {
      const pad = 4; // pontos
      const left = Math.max(vx1, vx1 + minX / scale - pad);
      const right = Math.min(vx2, vx1 + (maxX + 1) / scale + pad);
      const top = Math.min(vy2, vy2 - minY / scale + pad);
      const bottom = Math.max(vy1, vy2 - (maxY + 1) / scale - pad);
      contentBox = { x: left, y: bottom, width: right - left, height: top - bottom };
    }

    // Miniatura com a rotação aplicada, como o usuário verá a etiqueta.
    let thumbnail: Buffer | null = null;
    try {
      const rot = normalizeRotation(rotation);
      const swap = rot === 90 || rot === 270;
      const tScale = Math.min(1, THUMB_MAX_SIDE_PX / Math.max(width, height));
      const tw = Math.max(1, Math.round((swap ? height : width) * tScale));
      const th = Math.max(1, Math.round((swap ? width : height) * tScale));
      const thumb = factory.create(tw, th);
      const ctx = thumb.context;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, tw, th);
      ctx.translate(tw / 2, th / 2);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(canvas, (-width * tScale) / 2, (-height * tScale) / 2, width * tScale, height * tScale);
      thumbnail = Buffer.from(await thumb.canvas.encode("jpeg", 82));
      factory.destroy?.(thumb);
    } catch {
      thumbnail = null;
    }
    factory.destroy?.({ canvas, context });
    return { contentBox, fingerprint, thumbnail, blank };
  } finally {
    page.cleanup();
  }
}

function dominant<T extends string>(values: T[], fallback: T): T {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (v === fallback) continue;
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

export async function analyzePdf(
  input: Uint8Array,
  filename: string,
  options: AnalyzeOptions = {},
): Promise<FileAnalysis> {
  const { doc, bytes, repaired } = await loadPdfForProcessing(input);
  return analyzeLoaded(doc, bytes, repaired, filename, options);
}

async function analyzeLoaded(
  doc: PDFDocument,
  bytes: Uint8Array,
  repaired: boolean,
  filename: string,
  options: AnalyzeOptions,
): Promise<FileAnalysis> {
  const pageCount = doc.getPageCount();
  // PDF grande: divide as páginas entre várias linhas de execução (mais rápido).
  const threads = options.onPage ? 1 : Math.min(analyzeThreads(), Math.ceil(pageCount / MIN_PAGES_PER_THREAD));
  let pages: PageAnalysis[] | null = null;
  if (threads > 1) {
    try {
      pages = await analyzeInThreads(bytes, pageCount, threads, filename, options.render !== false);
    } catch (err) {
      // Se as linhas extras falharem, lê do jeito normal (mais lento, mas sem perder o arquivo).
      console.warn("[analyze] leitura em paralelo falhou; seguindo em uma linha", err);
    }
  }
  pages ??= await analyzeRange(doc, bytes, 0, pageCount, filename, options);
  return finishAnalysis(pages, pageCount, filename, repaired, bytes);
}

/** Lê as páginas [start, end) do PDF (texto, identificadores, miniatura). */
export async function analyzeRange(
  doc: PDFDocument,
  bytes: Uint8Array,
  start: number,
  end: number,
  filename: string,
  options: AnalyzeOptions = {},
): Promise<PageAnalysis[]> {
  const render = options.render !== false;
  const pageCount = doc.getPageCount();
  let pdf: PdfJsDoc | null = null;
  try {
    pdf = await openWithPdfJs(bytes);
  } catch {
    pdf = null; // texto e miniaturas indisponíveis, mas a unificação continua possível
  }

  const pages: PageAnalysis[] = [];
  try {
    for (let i = start; i < end; i++) {
      const page = doc.getPage(i);
      const rotation = normalizeRotation(page.getRotation().angle);
      const crop = page.getCropBox();
      const cropBox: Box = { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
      const swap = rotation === 90 || rotation === 270;

      let text = "";
      let positioned: TextItem[] = [];
      let rendered: RenderResult | null = null;
      if (pdf) {
        try {
          const p = await pdf.getPage(i + 1);
          const content = await p.getTextContent();
          text = content.items
            .map((item) => ("str" in item ? item.str : ""))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 20_000);
          positioned = content.items.flatMap((item) =>
            "str" in item && item.str.trim()
              ? [{ str: item.str, x: item.transform[4], y: item.transform[5], width: item.width }]
              : [],
          );
          p.cleanup();
        } catch {
          text = "";
        }
        if (render) {
          try {
            rendered = await renderPage(pdf, i + 1, rotation);
          } catch {
            rendered = null;
          }
        }
      }

      const detection = detectMarketplace(text, filename);
      const ids = extractIdentifiers(text, detection.marketplace);
      const fingerprint =
        rendered?.fingerprint ??
        (text.length > 30 ? createHash("sha256").update("txt:").update(text).digest("hex") : null);

      pages.push({
        index: i,
        widthPt: swap ? cropBox.height : cropBox.width,
        heightPt: swap ? cropBox.width : cropBox.height,
        rotation,
        cropBox,
        contentBox: rendered?.contentBox ?? null,
        text,
        marketplace: detection.marketplace,
        confidence: detection.confidence,
        orderId: ids.orderId,
        trackingCode: ids.trackingCode,
        nfeKey: ids.nfeKey ?? null,
        sku: extractSku(positioned, text),
        description: extractDescription(positioned, text),
        items: extractItems(positioned),
        orderRef: text.match(/\b(UP[0-9A-Z]{8,16})\b/)?.[1] ?? null,
        docType: detectDocType(text),
        fingerprint,
        thumbnail: rendered?.thumbnail ?? null,
        blank: rendered?.blank ?? false,
      });
      // Libera fontes e objetos em cache do pdf.js periodicamente: PDFs com
      // fontes embutidas por página (comum em DANFEs) esgotariam a memória.
      if (pdf && (i + 1) % 5 === 0) await pdf.cleanup().catch(() => undefined);
      await options.onPage?.(i + 1, pageCount);
    }
  } finally {
    await pdf?.close();
  }
  return pages;
}

function finishAnalysis(
  pages: PageAnalysis[],
  pageCount: number,
  filename: string,
  repaired: boolean,
  bytes: Uint8Array,
): FileAnalysis {
  // Páginas sem texto reconhecível herdam o marketplace predominante do arquivo.
  const fileMarketplace = dominant(pages.map((p) => p.marketplace), "outros" as MarketplaceId);
  const filenameGuess = detectMarketplace("", filename).marketplace;
  const fallback = fileMarketplace !== "outros" ? fileMarketplace : filenameGuess;
  for (const p of pages) {
    if (p.marketplace === "outros" && fallback !== "outros") {
      p.marketplace = fallback;
      p.confidence = "baixa";
    }
  }

  // Continuação do DANFE (o resto da tabela, sem o cabeçalho "DANFE"): mesma
  // página de pedido que a anterior e sem sinais de etiqueta de envio.
  for (let i = 1; i < pages.length; i++) {
    const p = pages[i];
    const prev = pages[i - 1];
    if (
      p.docType === "LABEL" &&
      p.orderRef &&
      p.orderRef === prev.orderRef &&
      prev.docType !== "LABEL" &&
      !/REMETENTE|DESPACHAR|DESTINAT[ÁA]RIO/i.test(p.text)
    ) {
      p.docType = prev.docType;
    }
  }

  return {
    pageCount,
    pages,
    marketplace: fallback,
    repaired,
    normalizedBytes: repaired ? bytes : null,
  };
}

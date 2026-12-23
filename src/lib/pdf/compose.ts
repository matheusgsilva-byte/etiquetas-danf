/**
 * Montagem do PDF unificado.
 *
 * As páginas de origem são incorporadas como Form XObjects (pdf-lib
 * `embedPage`), o que preserva o conteúdo vetorial — textos, códigos de barras
 * e QR Codes não são rasterizados. No modo "Tamanho original" as páginas são
 * copiadas integralmente (`copyPages`).
 */
import fontkit from "@pdf-lib/fontkit";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { MIN_READABLE_SCALE, MM_TO_PT, type OutputSettings } from "../output-settings";
import { effectiveBox, pageGeometry, placeInCell, type Box } from "./layout";

export interface LabelEntry {
  kind: "label";
  /** Identificador da etiqueta (usado em avisos). */
  ref: string;
  /** Identificador do arquivo de origem. */
  sourceId: string;
  pageIndex: number;
  cropBox: Box;
  contentBox: Box | null;
  rotation: number;
  /** Marca do marketplace (ex.: "SHOPEE") carimbada embaixo da página. */
  badge?: string;
}

export interface SeparatorEntry {
  kind: "separator";
  title: string;
  subtitle: string;
  /** Separador de lote (máquina de embalar): número grande e linhas de detalhe. */
  /** perOrder: quantas unidades do item vão em cada pedido (aviso quando 2+). */
  lot?: { count: number; lines: string[]; perOrder?: number | null };
}

export type ComposeEntry = LabelEntry | SeparatorEntry;

export interface ComposeWarning {
  ref: string;
  message: string;
}

export interface ComposeResult {
  bytes: Uint8Array;
  pageCount: number;
  labelCount: number;
  warnings: ComposeWarning[];
  /** Tamanho esperado de cada página, para validação. */
  pageSizes: { width: number; height: number }[];
}

export interface ComposeOptions {
  settings: OutputSettings;
  loadSource: (sourceId: string) => Promise<PDFDocument>;
  onProgress?: (done: number, total: number) => void | Promise<void>;
  title?: string;
  /** Arquivos de origem já abertos: processados primeiro para evitar recarregar. */
  preferredSources?: string[];
  /**
   * Carimba "N/T" no canto de baixo de cada página (impressão em massa): se a
   * impressora parar, a última etiqueta que saiu diz onde continuar.
   */
  numbering?: { offset: number; total: number };
}

const SEPARATOR_SIZE = { width: 100 * MM_TO_PT, height: 150 * MM_TO_PT };

function winAnsi(text: string) {
  // Helvetica padrão usa WinAnsi: mantém acentos do português, troca o resto.
  return text.replace(/[^\x20-\x7E -ÿ]/g, "?");
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/\s+\S*$/, "")}...`;
  }
  return lines;
}

/** Folha de início de lote: quantas etiquetas vêm a seguir e qual produto. */
function drawLotSeparator(page: PDFPage, font: PDFFont, bold: PDFFont, entry: SeparatorEntry & { lot: NonNullable<SeparatorEntry["lot"]> }) {
  const { width, height } = page.getSize();
  const pad = 18;
  const inner = width - pad * 2;
  // Faixa preta no topo: fácil de ver no rolo, entre as etiquetas.
  page.drawRectangle({ x: 0, y: height - 56, width, height: 56, color: rgb(0, 0, 0) });
  const head = "INICIO DO LOTE";
  page.drawText(head, { x: pad, y: height - 36, size: 16, font: bold, color: rgb(1, 1, 1) });

  let y = height - 56 - 24;
  const count = String(entry.lot.count);
  let countSize = 120;
  while (countSize > 40 && bold.widthOfTextAtSize(count, countSize) > inner) countSize -= 4;
  y -= countSize * 0.75;
  page.drawText(count, { x: pad - 4, y, size: countSize, font: bold });
  y -= 22;
  page.drawText(entry.lot.count === 1 ? "pedido neste lote" : "pedidos neste lote", { x: pad, y, size: 13, font });

  // Pedido com 2+ do mesmo item: aviso em caixa preta, para não embalar só 1.
  const per = entry.lot.perOrder ?? 1;
  if (per > 1) {
    y -= 12;
    const boxH = 46;
    const top = y;
    page.drawRectangle({ x: pad, y: top - boxH, width: inner, height: boxH, color: rgb(0, 0, 0) });
    const warn = winAnsi(`ATENÇÃO: CADA PEDIDO LEVA ${per}`);
    let warnSize = 15;
    while (warnSize > 9 && bold.widthOfTextAtSize(warn, warnSize) > inner - 16) warnSize -= 0.5;
    page.drawText(warn, { x: pad + 8, y: top - 8 - warnSize * 0.75, size: warnSize, font: bold, color: rgb(1, 1, 1) });
    page.drawText(winAnsi(`Embale os ${per} juntos no mesmo pacote`), { x: pad + 8, y: top - boxH + 9, size: 10.5, font, color: rgb(1, 1, 1) });
    y = top - boxH;
  }

  y -= 18;
  page.drawLine({ start: { x: pad, y }, end: { x: width - pad, y }, thickness: 1.5 });
  y -= 22;
  for (const line of wrapText(winAnsi(entry.title), bold, 15, inner, 4)) {
    page.drawText(line, { x: pad, y, size: 15, font: bold });
    y -= 19;
  }
  y -= 6;
  for (const raw of entry.lot.lines) {
    for (const line of wrapText(winAnsi(raw), font, 11, inner, 2)) {
      if (y < 40) break;
      page.drawText(line, { x: pad, y, size: 11, font });
      y -= 15;
    }
  }
  const foot = winAnsi(entry.subtitle);
  page.drawText(foot, { x: pad, y: 20, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
}

function drawSeparator(page: PDFPage, font: PDFFont, bold: PDFFont, entry: SeparatorEntry) {
  if (entry.lot) return drawLotSeparator(page, font, bold, { ...entry, lot: entry.lot });
  const { width, height } = page.getSize();
  const title = winAnsi(entry.title);
  let size = Math.min(36, width / 8);
  while (size > 10 && bold.widthOfTextAtSize(title, size) > width - 40) size -= 1;
  page.drawRectangle({ x: 12, y: 12, width: width - 24, height: height - 24, borderColor: rgb(0, 0, 0), borderWidth: 2 });
  page.drawText(title, {
    x: (width - bold.widthOfTextAtSize(title, size)) / 2,
    y: height / 2 + 6,
    size,
    font: bold,
  });
  const sub = winAnsi(entry.subtitle);
  const subSize = Math.min(14, size * 0.5);
  page.drawText(sub, {
    x: (width - font.widthOfTextAtSize(sub, subSize)) / 2,
    y: height / 2 - subSize - 10,
    size: subSize,
    font,
  });
  const brand = "LabelHub Cloud - separador";
  page.drawText(brand, {
    x: (width - font.widthOfTextAtSize(brand, 8)) / 2,
    y: 24,
    size: 8,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
}

function drawCutLines(page: PDFPage, cells: Box[]) {
  const { width, height } = page.getSize();
  const style = { thickness: 0.4, color: rgb(0.6, 0.6, 0.6), dashArray: [4, 4] };
  // Linhas no meio do espaço entre células (as células já incluem margens).
  if (cells.length === 4) {
    page.drawLine({ start: { x: width / 2, y: 0 }, end: { x: width / 2, y: height }, ...style });
  }
  if (cells.length >= 2) {
    page.drawLine({ start: { x: 0, y: height / 2 }, end: { x: width, y: height / 2 }, ...style });
  }
}

export async function composeDocument(entries: ComposeEntry[], options: ComposeOptions): Promise<ComposeResult> {
  const { settings } = options;
  const out = await PDFDocument.create();
  out.setTitle(options.title ?? "Etiquetas unificadas");
  out.setProducer("LabelHub Cloud");
  out.setCreator("LabelHub Cloud");
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);

  const geometry = pageGeometry(settings);
  const warnings: { order: number; warning: ComposeWarning }[] = [];
  const pageSizes: ({ width: number; height: number } | null)[] = [];
  const total = entries.length;

  // ---------------------------------------------------------------- 1ª etapa
  // Monta todas as folhas e decide onde cada etiqueta vai, na ordem pedida.
  // Assim a 2ª etapa pode abrir cada PDF de origem uma única vez, mesmo quando
  // as etiquetas de vários arquivos aparecem intercaladas.
  interface Task {
    order: number;
    entry: LabelEntry;
    pageIndex: number; // posição da folha no PDF de saída
    cell: Box | null; // null = tamanho original (cópia da página)
  }
  const tasks: Task[] = [];
  let currentPage: number | null = null;
  let cellIndex = 0;

  entries.forEach((entry, order) => {
    if (entry.kind === "separator") {
      const size = geometry ? { width: geometry.width, height: geometry.height } : SEPARATOR_SIZE;
      drawSeparator(out.addPage([size.width, size.height]), font, bold, entry);
      pageSizes.push(size);
      currentPage = null; // a próxima etiqueta começa em folha nova
      return;
    }
    if (!geometry) {
      // Tamanho original: reserva a posição; a página é copiada na 2ª etapa.
      out.addPage([entry.cropBox.width || 100, entry.cropBox.height || 100]);
      pageSizes.push(null);
      tasks.push({ order, entry, pageIndex: out.getPageCount() - 1, cell: null });
      return;
    }
    if (currentPage === null || cellIndex >= geometry.cells.length) {
      const page = out.addPage([geometry.width, geometry.height]);
      pageSizes.push({ width: geometry.width, height: geometry.height });
      if (settings.cutLines && geometry.cells.length > 1) drawCutLines(page, geometry.cells);
      currentPage = out.getPageCount() - 1;
      cellIndex = 0;
    }
    tasks.push({ order, entry, pageIndex: currentPage, cell: geometry.cells[cellIndex++] });
  });

  // ---------------------------------------------------------------- 2ª etapa
  // Agrupa por arquivo de origem; os que já estão abertos vêm primeiro.
  const bySource = new Map<string, Task[]>();
  for (const t of tasks) {
    const list = bySource.get(t.entry.sourceId);
    if (list) list.push(t);
    else bySource.set(t.entry.sourceId, [t]);
  }
  const preferred = (options.preferredSources ?? []).filter((id) => bySource.has(id));
  const sourceOrder = [...preferred, ...[...bySource.keys()].filter((id) => !preferred.includes(id))];

  let done = entries.length - tasks.length; // separadores já prontos
  for (const sourceId of sourceOrder) {
    const list = bySource.get(sourceId)!;
    const source = await options.loadSource(sourceId);
    for (const t of list) {
      if (t.entry.pageIndex < 0 || t.entry.pageIndex >= source.getPageCount()) {
        throw new Error(`Página ${t.entry.pageIndex + 1} não encontrada no arquivo de origem (${t.entry.ref}).`);
      }
    }

    if (!geometry) {
      const copied = await out.copyPages(source, list.map((t) => t.entry.pageIndex));
      copied.forEach((page, i) => {
        const pos = list[i].pageIndex;
        out.removePage(pos);
        out.insertPage(pos, page);
        const { width, height } = page.getSize();
        const rot = (((page.getRotation().angle % 360) + 360) % 360);
        pageSizes[pos] = rot === 90 || rot === 270 ? { width: height, height: width } : { width, height };
      });
    } else {
      for (const t of list) {
        const box = effectiveBox(t.entry.cropBox, t.entry.contentBox, settings.trimWhitespace);
        const placement = placeInCell(box, t.entry.rotation, t.cell!, {
          scaleMode: settings.scaleMode,
          autoRotate: settings.autoRotate,
        });
        const embedded = await out.embedPage(source.getPage(t.entry.pageIndex), {
          left: box.x,
          bottom: box.y,
          right: box.x + box.width,
          top: box.y + box.height,
        });
        out.getPage(t.pageIndex).drawPage(embedded, {
          x: placement.x,
          y: placement.y,
          xScale: placement.scale,
          yScale: placement.scale,
          rotate: degrees(placement.rotate),
        });
        if (placement.scale < MIN_READABLE_SCALE) {
          warnings.push({
            order: t.order,
            warning: {
              ref: t.entry.ref,
              message: `Etiqueta reduzida para ${Math.round(placement.scale * 100)}% para caber no formato escolhido. Confira a leitura do código de barras ou use outro formato.`,
            },
          });
        }
      }
    }
    done += list.length;
    if (options.onProgress) await options.onProgress(done, total);
  }

  // Marca do marketplace: selo arredondado preto, com sacola de compras e o nome.
  const badgeTasks = tasks.filter((t) => t.entry.badge);
  if (badgeTasks.length) {
    out.registerFontkit(fontkit);
    const badgeFont = await out.embedFont(await badgeFontBytes(), { subset: true });
    for (const t of badgeTasks) {
      const page = out.getPage(t.pageIndex);
      const area = t.cell ?? { x: 0, y: 0, width: page.getSize().width, height: page.getSize().height };
      drawMarketBadge(page, badgeFont, t.entry.badge!, area);
    }
  }

  if (out.getPageCount() === 0) throw new Error("Nenhuma página foi gerada.");
  if (options.numbering) {
    const { offset, total: all } = options.numbering;
    out.getPages().forEach((page, i) => {
      const text = `${offset + i + 1}/${all}`;
      const size = 8;
      const w = bold.widthOfTextAtSize(text, size) + 6;
      const h = size + 4;
      const { width } = page.getSize();
      const x = width - w - 3;
      const y = 3;
      // Fundo branco com borda: lê bem mesmo se cair sobre algo da etiqueta.
      page.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 1, 1), borderColor: rgb(0, 0, 0), borderWidth: 0.6 });
      page.drawText(text, { x: x + 3, y: y + 3, size, font: bold, color: rgb(0, 0, 0) });
    });
  }
  const bytes = await out.save({ useObjectStreams: true });
  return {
    bytes,
    pageCount: out.getPageCount(),
    labelCount: tasks.length,
    warnings: warnings.sort((a, b) => a.order - b.order).map((w) => w.warning),
    pageSizes: pageSizes.map((p) => p ?? { width: 0, height: 0 }),
  };
}

/**
 * Confirma que o arquivo gerado é um PDF válido, com a quantidade e o tamanho
 * de páginas esperados. Lança erro se algo não confere — o resultado só é
 * disponibilizado depois desta verificação.
 */
export async function validateOutput(bytes: Uint8Array, expected: { pageCount: number; pageSizes: { width: number; height: number }[] }) {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    throw new Error(`O PDF gerado não pôde ser reaberto para validação: ${(err as Error).message}`);
  }
  const count = doc.getPageCount();
  if (count !== expected.pageCount) {
    throw new Error(`O PDF gerado tem ${count} páginas, mas eram esperadas ${expected.pageCount}.`);
  }
  doc.getPages().forEach((page, i) => {
    const { width, height } = page.getSize();
    const rot = (((page.getRotation().angle % 360) + 360) % 360);
    const shown = rot === 90 || rot === 270 ? { width: height, height: width } : { width, height };
    const exp = expected.pageSizes[i];
    if (exp && (Math.abs(shown.width - exp.width) > 0.5 || Math.abs(shown.height - exp.height) > 0.5)) {
      throw new Error(`A página ${i + 1} do PDF gerado tem tamanho inesperado.`);
    }
  });
  return { pageCount: count };
}

let badgeFontCache: Promise<Uint8Array> | null = null;
/** Fonte do selo (Poppins Bold, licença OFL), lida uma vez. */
function badgeFontBytes() {
  badgeFontCache ??= readFile(path.join(process.cwd(), "src/lib/pdf/fonts/Poppins-Bold.ttf")).then((b) => new Uint8Array(b));
  return badgeFontCache;
}

/** Selo do marketplace embaixo da página: pílula preta, ícone de sacola e o nome em branco. */
function drawMarketBadge(page: PDFPage, font: PDFFont, text: string, area: Box) {
  let size = 17;
  const icon = () => size * 1.05;
  const width = () => font.widthOfTextAtSize(text, size) + icon() + size * 0.5 + size * 1.6;
  while (size > 8 && width() > area.width * 0.75) size -= 0.5;
  const h = size * 2;
  const w = width();
  const x = area.x + (area.width - w) / 2;
  const y = area.y + 20; // acima do "N/T" do canto
  const r = h / 2;
  // Pílula: retângulo + dois círculos nas pontas.
  page.drawRectangle({ x: x + r, y, width: w - 2 * r, height: h, color: rgb(0, 0, 0) });
  page.drawCircle({ x: x + r, y: y + r, size: r, color: rgb(0, 0, 0) });
  page.drawCircle({ x: x + w - r, y: y + r, size: r, color: rgb(0, 0, 0) });
  // Sacola: corpo arredondado embaixo e alça em arco (desenho simples, genérico).
  const s = icon();
  const ix = x + size * 0.8;
  const iy = y + (h - s) / 2;
  const bag = `M0 ${s * 0.3} H${s} L${s * 0.92} ${s * 0.9} Q${s * 0.9} ${s} ${s * 0.8} ${s} H${s * 0.2} Q${s * 0.1} ${s} ${s * 0.08} ${s * 0.9} Z`;
  page.drawSvgPath(bag, { x: ix, y: iy + s, color: rgb(1, 1, 1) });
  const handle = `M${s * 0.3} ${s * 0.32} V${s * 0.22} A${s * 0.2} ${s * 0.2} 0 0 1 ${s * 0.7} ${s * 0.22} V${s * 0.32}`;
  page.drawSvgPath(handle, { x: ix, y: iy + s, borderColor: rgb(1, 1, 1), borderWidth: s * 0.09 });
  page.drawText(text, { x: ix + s + size * 0.45, y: y + (h - size * 0.72) / 2, size, font, color: rgb(1, 1, 1) });
}

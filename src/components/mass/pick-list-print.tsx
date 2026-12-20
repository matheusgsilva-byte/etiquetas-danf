"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { buildPickList, rowPieces, sizeTotals } from "@/lib/picking";
import { variationParts } from "@/lib/size-order";
import type { BatchDetail } from "../unify/types";

/** Lista de separação em folha A4, com caixinhas para ir marcando no estoque. */
export function PickListPrint({ batchId, all, format }: { batchId: string; all: boolean; format: "A4" | "10x15" | "lista" }) {
  const [data, setData] = useState<BatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<BatchDetail>(`/api/batches/${batchId}`)
      .then(setData)
      .catch((err) => setError((err as Error).message));
  }, [batchId]);
  const rule = data?.machine ?? { threshold: 30, countBy: "VARIATION" as const };
  const list = useMemo(() => (data ? buildPickList(data.labels, rule, { pendingOnly: !all }) : null), [data, rule, all]);
  useEffect(() => {
    if (!list?.products.length) return;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [list]);

  if (error) return <p className="p-8 text-danger">{error}</p>;
  if (!data || !list) return <p className="p-8 text-sm">Carregando a lista…</p>;

  if (format === "10x15") return <PickLabels name={data.batch.name} list={list} />;
  if (format === "lista") return <PickSheets name={data.batch.name} list={list} all={all} />;

  return (
    <div className="pick-sheet mx-auto max-w-[800px] bg-white p-8 text-[13px] text-black print:p-0">
      <style>{`
        @page { size: A4; margin: 12mm; }
        html, body { background: #fff !important; }
        .pick-sheet tbody { break-inside: avoid; }
      `}</style>
      <header className="mb-4 flex items-end justify-between gap-4 border-b-2 border-black pb-3">
        <div>
          <h1 className="text-xl font-bold">Lista de separação · máquina de embalar</h1>
          <p className="mt-0.5 text-[12px]">
            {data.batch.name} · {all ? "todos os pedidos" : "só pedidos a imprimir"} ·{" "}
            {rule.countBy === "PRODUCT" ? "produtos" : "variações"} com mais de {rule.threshold} pedidos
          </p>
        </div>
        <div className="text-right">
          <p className="text-2xl leading-none font-bold tabular-nums">{plural(list.units, "unidade", "unidades")}</p>
          <p className="mt-1 text-[12px] tabular-nums">
            {plural(list.orders, "pedido", "pedidos")} · {plural(list.variations, "variação", "variações")}
          </p>
        </div>
      </header>
      {list.products.length === 0 ? (
        <p>Nada a separar.</p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-black text-[11px]">
              <th className="w-8 py-1.5" />
              <th className="py-1.5 text-left">Variação</th>
              <th className="py-1.5 text-left">SKU</th>
              <th className="py-1.5 pl-3 text-right">Pedidos</th>
              <th className="py-1.5 pl-3 text-right">Separar</th>
            </tr>
          </thead>
          {list.products.map((p) => (
            <tbody key={p.title}>
              <tr className="border-t-2 border-black">
                <th colSpan={3} className="pt-2.5 pb-1 text-left text-[14px] font-bold">
                  {p.title}
                </th>
                <td className="pt-2.5 pb-1 text-right tabular-nums">{formatNumber(p.orders)}</td>
                <td className="pt-2.5 pb-1 text-right font-bold tabular-nums">{formatNumber(p.units)}</td>
              </tr>
              {p.rows.map((r) => (
                <tr key={r.key} className="border-t border-neutral-300">
                  <td className="py-1.5">
                    <span className="block size-4 border-[1.5px] border-black" aria-hidden />
                  </td>
                  <td className="py-1.5 font-semibold">{r.variation ?? "Sem variação"}</td>
                  <td className="py-1.5 pr-2 break-all">{r.sku ?? "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatNumber(r.orders)}</td>
                  <td className="py-1.5 text-right text-[15px] font-bold tabular-nums">{formatNumber(r.units)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
      <footer className="mt-6 flex justify-between border-t border-neutral-400 pt-2 text-[11px]">
        <span>LabelHub · gerada em {formatDateTime(new Date().toISOString())}</span>
        <span>Separado por: ____________________</span>
      </footer>
      <p className="mt-6 text-center text-sm print:hidden">
        <button type="button" onClick={() => window.print()} className="rounded-md border border-black px-4 py-2">
          Imprimir de novo
        </button>
      </p>
    </div>
  );
}

/** Uma etiqueta 10 × 15 por variação (igual à folha de início de lote), para impressora térmica. */
function PickLabels({ name, list }: { name: string; list: ReturnType<typeof buildPickList> }) {
  const rows = list.products.flatMap((p) => p.rows.map((r) => ({ ...r, title: p.title })));
  const total = rows.length + 1;
  const page = "pick-label flex h-[150mm] w-[100mm] flex-col overflow-hidden bg-white text-black";
  return (
    <div className="mx-auto w-[100mm] space-y-4 py-4 print:space-y-0 print:py-0" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      <style>{`
        @page { size: 100mm 150mm; margin: 0; }
        html, body { background: #fff !important; margin: 0; }
        .pick-label { break-after: page; box-shadow: 0 0 0 1px #ccc; }
        .pick-label:last-child { break-after: auto; }
        @media print { .pick-label { box-shadow: none; } }
      `}</style>
      <section className={page}>
        <div className="bg-black px-[5mm] py-[3mm] text-[22pt] leading-none font-bold text-white">SEPARAÇÃO</div>
        <div className="flex flex-1 flex-col px-[5mm] pt-[4mm]">
          <p className="text-[64pt] leading-none font-bold tabular-nums">{formatNumber(list.units)}</p>
          <p className="mt-[1mm] text-[15pt]">unidades para separar</p>
          <div className="my-[4mm] border-t-[0.8mm] border-black" />
          <p className="text-[15pt] leading-snug">
            {plural(list.orders, "pedido", "pedidos")}
            <br />
            {plural(list.variations, "variação", "variações")} · {plural(list.products.length, "produto", "produtos")}
          </p>
          <p className="mt-auto pb-[4mm] text-[9pt] text-neutral-600">
            LabelHub · {name} · 1/{total}
          </p>
        </div>
      </section>
      {rows.map((r, i) => (
        <section key={r.key} className={page}>
          <div className="flex items-center justify-between bg-black px-[5mm] py-[3mm] text-white">
            <span className="text-[22pt] leading-none font-bold">SEPARAR</span>
            <span className="size-[8mm] border-[0.7mm] border-white" aria-hidden />
          </div>
          <div className="flex flex-1 flex-col px-[5mm] pt-[3mm]">
            <p className="text-[96pt] leading-none font-bold tabular-nums">{formatNumber(r.units)}</p>
            <p className="mt-[1mm] text-[14pt]">
              {r.units === 1 ? "unidade" : "unidades"} · {plural(r.orders, "pedido", "pedidos")}
            </p>
            <div className="my-[3mm] border-t-[0.8mm] border-black" />
            <p className="text-[19pt] leading-tight font-bold">{r.variation ?? "Sem variação"}</p>
            <p className="mt-[2mm] line-clamp-4 text-[13pt] leading-snug font-bold">{r.title}</p>
            <p className="mt-[2mm] text-[11pt] leading-snug break-all">SKU: {r.sku ?? "—"}</p>
            <p className="mt-auto pb-[4mm] text-[9pt] text-neutral-600">
              LabelHub · {name} · {i + 2}/{total}
            </p>
          </div>
        </section>
      ))}
    </div>
  );
}

type PickList = ReturnType<typeof buildPickList>;
type PickProductT = PickList["products"][number];
type PickRowT = PickProductT["rows"][number];
type Line = { kind: "kit"; kit: number; key: string } | { kind: "row"; row: PickRowT; key: string };

/** Linhas de um produto na ordem de impressão: cabeçalho de kit e, embaixo, os tamanhos. */
function linesOf(p: PickProductT): Line[] {
  const out: Line[] = [];
  let kit: number | null | undefined;
  for (const r of p.rows) {
    const v = variationParts(r.variation);
    if (v.kit !== kit) {
      kit = v.kit;
      if (kit != null) out.push({ kind: "kit", kit, key: `${r.key}-kit` });
    }
    out.push({ kind: "row", row: r, key: r.key });
  }
  return out;
}

interface Sheet {
  product: PickProductT;
  productIndex: number;
  part: number;
  parts: number;
  lines: Line[];
  /** Kit que continua de uma etiqueta anterior (repetido no topo). */
  continuedKit: number | null;
}

const MM = 96 / 25.4;

function SheetHeader({ p, i, total, cont }: { p: PickProductT; i: number; total: number; cont: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-y-[0.9mm] border-black py-[1mm]">
      <span className="text-[12pt] leading-tight font-bold">
        {cont && <span className="mr-[1.5mm] inline-block border-[0.4mm] border-black px-[1mm] text-[8pt] align-middle">CONTINUAÇÃO</span>}
        {p.title}
      </span>
      <span className="shrink-0 text-right leading-none">
        <span className="block text-[18pt] font-bold tabular-nums">{formatNumber(p.units)}</span>
        <span className="text-[8pt]">unidades · {plural(p.orders, "pedido", "pedidos")}</span>
      </span>
      <span className="sr-only">
        Produto {i + 1} de {total}
      </span>
    </div>
  );
}

function KitLine({ kit, cont }: { kit: number; cont?: boolean }) {
  return (
    <div className="border-b-[0.3mm] border-black pt-[1.2mm] pb-[0.3mm] text-[10pt] font-bold">
      Kit com {plural(kit, "unidade", "unidades")}
      {cont && <span className="font-normal"> (continuação)</span>}
    </div>
  );
}

function RowLine({ r }: { r: PickRowT }) {
  const v = variationParts(r.variation);
  return (
    <div className="flex items-center gap-[2mm] border-b-[0.2mm] border-neutral-400 py-[0.35mm]">
      <span className="block size-[4.5mm] shrink-0 border-[0.35mm] border-black" aria-hidden />
      <span className="block min-w-[12mm] shrink-0 border-[0.4mm] border-black px-[1mm] text-center text-[12pt] leading-[1.25] font-bold">
        {v.size ?? "—"}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[10pt] leading-[1.1] font-bold">{v.age ?? (v.rest || r.variation || "Sem variação")}</span>
        <span className="block text-[7pt] leading-[1.15] [overflow-wrap:anywhere]">{r.sku ?? ""}</span>
      </span>
      <span className="w-[19mm] shrink-0 text-right text-[8.5pt] whitespace-nowrap">{plural(r.orders, "pedido", "pedidos")}</span>
      <span className="w-[18mm] shrink-0 text-right leading-none">
        <span className="block text-[17pt] font-bold tabular-nums">{formatNumber(r.units)}</span>
        {rowPieces(r) !== r.units && <span className="block text-[7.5pt] font-bold tabular-nums">= {formatNumber(rowPieces(r))} peças</span>}
      </span>
    </div>
  );
}

/** Total de peças de cada tamanho, já somando os kits (vai embaixo, na última etiqueta do produto). */
function SizeSummary({ p }: { p: PickProductT }) {
  const totals = sizeTotals(p.rows);
  return (
    <div className="border-[0.5mm] border-black px-[1.5mm] py-[0.8mm]">
      <div className="text-[7.5pt] font-bold">TOTAL DE PEÇAS POR TAMANHO (já somado)</div>
      <div className="mt-[0.5mm] flex flex-wrap gap-x-[4mm] gap-y-[0.5mm]">
        {totals.map((t) => (
          <span key={t.size} className="whitespace-nowrap">
            <span className="text-[11pt] font-bold">{t.size}</span>
            <span className="text-[9pt]"> = </span>
            <span className="text-[13pt] font-bold tabular-nums">{formatNumber(t.pieces)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Aviso no pé da etiqueta: lista completa, continua ou fim do produto. */
function StatusBox({ part, parts }: { part: number; parts: number }) {
  const text =
    parts === 1
      ? "✓ LISTA COMPLETA NESTA ETIQUETA"
      : part < parts
        ? `CONTINUA NA PRÓXIMA ETIQUETA →  (${part} de ${parts})`
        : `✓ FIM DO PRODUTO  (${part} de ${parts})`;
  return (
    <div
      className={
        part < parts
          ? "border-[0.8mm] border-double border-black px-[2mm] py-[0.8mm] text-center text-[10.5pt] font-bold"
          : "border-[0.4mm] border-black px-[2mm] py-[0.6mm] text-center text-[9pt] font-bold"
      }
    >
      {text}
    </div>
  );
}

/**
 * Lista deitada (15 × 10), um produto por etiqueta. O sistema mede o que cabe em cada
 * etiqueta e, quando o produto não cabe numa só, divide e avisa: "Etiqueta 1 de 2",
 * "CONTINUA NA PRÓXIMA ETIQUETA", "CONTINUAÇÃO" e "FIM DO PRODUTO".
 */
function PickSheets({ name, list, all }: { name: string; list: PickList; all: boolean }) {
  const when = formatDateTime(new Date().toISOString());
  const measure = useRef<HTMLDivElement>(null);
  const [sheets, setSheets] = useState<Sheet[] | null>(null);

  useLayoutEffect(() => {
    const root = measure.current;
    if (!root) return;
    const h = (sel: string) => (root.querySelector(sel) as HTMLElement | null)?.getBoundingClientRect().height ?? 0;
    const pageH = (100 - 8) * MM; // etiqueta menos o respiro de 4 mm em cima e embaixo
    const base = h("[data-m='meta']") + h("[data-m='foot']") + 2;
    const contStatus = h("[data-m='status']"); // "CONTINUA NA PRÓXIMA ETIQUETA" (borda dupla, maior)
    const endStatus = h("[data-m='status-end']"); // "LISTA COMPLETA" / "FIM DO PRODUTO"
    const kitH = h("[data-m='kit']");
    const out: Sheet[] = [];
    list.products.forEach((p, pi) => {
      const headH = h(`[data-m='head-${pi}']`);
      const availCont = pageH - base - headH - contStatus; // etiqueta que continua
      const availEnd = pageH - base - headH - endStatus - h(`[data-m='sum-${pi}']`); // última, com a soma
      const lines = linesOf(p);
      const lineH = (line: Line) => (line.kind === "kit" ? kitH : h(`[data-m='row-${line.key}']`));
      const total = lines.reduce((a, l) => a + lineH(l), 0);
      const parts: { lines: Line[]; continuedKit: number | null }[] = [];
      if (total <= availEnd) {
        parts.push({ lines, continuedKit: null });
      } else {
        // Divide: enche cada etiqueta e deixa na última espaço para a soma.
        let cur: Line[] = [];
        let used = 0;
        let kit: number | null = null;
        let continuedKit: number | null = null;
        lines.forEach((line, li) => {
          const lh = lineH(line);
          const rest = lines.slice(li).reduce((a, l) => a + lineH(l), 0);
          // O que falta cabe todo aqui como última etiqueta? Então não quebra.
          if (used + rest <= availEnd) {
            if (line.kind === "kit") kit = line.kit;
            cur.push(line);
            used += lh;
            return;
          }
          // Cabeçalho de kit não fica sozinho no fim: vai junto com a próxima linha.
          const need = line.kind === "kit" && lines[li + 1] ? lh + lineH(lines[li + 1]) : lh;
          if (cur.length && used + need > availCont) {
            parts.push({ lines: cur, continuedKit });
            cur = [];
            used = 0;
            continuedKit = line.kind === "row" ? kit : null;
            if (continuedKit != null) used += kitH;
          }
          if (line.kind === "kit") kit = line.kit;
          cur.push(line);
          used += lh;
        });
        if (cur.length) parts.push({ lines: cur, continuedKit });
        // Garantia: a última etiqueta precisa caber com a soma; senão, o fim vai para uma nova.
        const heightOf = (pt: { lines: Line[]; continuedKit: number | null }) =>
          pt.lines.reduce((a, l) => a + lineH(l), pt.continuedKit != null ? kitH : 0);
        const last = parts[parts.length - 1];
        if (heightOf(last) > availEnd && last.lines.length > 1) {
          // Passa a última linha (e o "Kit com…" dela, se ficar sozinho) para uma etiqueta final.
          const moved: Line[] = [last.lines.pop()!];
          if (last.lines.length > 1 && last.lines[last.lines.length - 1].kind === "kit") moved.unshift(last.lines.pop()!);
          let k: number | null = last.continuedKit;
          for (const l of last.lines) if (l.kind === "kit") k = l.kit;
          parts.push({ lines: moved, continuedKit: moved[0].kind === "row" ? k : null });
        }
      }
      parts.forEach((pt, k) =>
        out.push({ product: p, productIndex: pi, part: k + 1, parts: parts.length, lines: pt.lines, continuedKit: pt.continuedKit }),
      );
    });
    setSheets(out);
  }, [list]);

  const style = (
    <style>{`
      @page { size: 150mm 100mm; margin: 0; }
      html, body { background: #fff !important; margin: 0; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .sheet { width: 150mm; height: 100mm; padding: 4mm; overflow: hidden; break-after: page; background: #fff; box-shadow: 0 0 0 1px #ccc; }
      .sheet:last-child { break-after: auto; }
      @media print { .sheet { box-shadow: none; } }
      /* Celular: só para ver na tela, a etiqueta encolhe para caber. */
      @media screen and (max-width: 620px) { .sheets { zoom: 0.66; } }
    `}</style>
  );

  if (!sheets) {
    // Primeiro mede (fora da tela) a altura de cada parte; depois monta as etiquetas.
    return (
      <div ref={measure} className="absolute top-0 left-[-9999px] w-[150mm] p-[4mm] text-black" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
        {style}
        <div data-m="meta" className="pb-[0.6mm] text-[7.5pt]">
          Lista de separação
        </div>
        <div data-m="status" className="pt-[1.5mm]">
          <StatusBox part={1} parts={2} />
        </div>
        <div data-m="status-end" className="pt-[1.5mm]">
          <StatusBox part={1} parts={1} />
        </div>
        <div data-m="foot" className="pt-[1mm] text-[7pt]">
          LabelHub
        </div>
        <div data-m="kit">
          <KitLine kit={3} cont />
        </div>
        {list.products.map((p, pi) => (
          <div key={p.title}>
            <div data-m={`head-${pi}`}>
              <SheetHeader p={p} i={pi} total={list.products.length} cont />
            </div>
            <div data-m={`sum-${pi}`} className="pb-[1.5mm]">
              <SizeSummary p={p} />
            </div>
            {p.rows.map((r) => (
              <div key={r.key} data-m={`row-${r.key}`}>
                <RowLine r={r} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="sheets mx-auto w-[150mm] space-y-4 py-4 text-black print:space-y-0 print:py-0" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      {style}
      {sheets.map((sh, n) => (
        <section key={`${sh.product.title}-${sh.part}`} className="sheet flex flex-col">
          <div className="flex items-end justify-between gap-3 pb-[0.6mm] text-[7.5pt]">
            <span className="truncate">
              Lista de separação · {name} · {all ? "todos os pedidos" : "a imprimir"}
            </span>
            <span className="shrink-0 font-bold">
              Produto {sh.productIndex + 1} de {list.products.length} · Etiqueta {sh.part} de {sh.parts}
            </span>
          </div>
          <SheetHeader p={sh.product} i={sh.productIndex} total={list.products.length} cont={sh.part > 1} />
          {sh.continuedKit != null && <KitLine kit={sh.continuedKit} cont />}
          {sh.lines.map((l) => (l.kind === "kit" ? <KitLine key={l.key} kit={l.kit} /> : <RowLine key={l.key} r={l.row} />))}
          <div className="mt-auto pt-[1.5mm]">
            {sh.part === sh.parts && (
              <div className="mb-[1.5mm]">
                <SizeSummary p={sh.product} />
              </div>
            )}
            <StatusBox part={sh.part} parts={sh.parts} />
            <div className="flex justify-between pt-[1mm] text-[7pt] text-neutral-600">
              <span>
                LabelHub · {when} · Separado por: ______________
              </span>
              <span className="tabular-nums">
                {n + 1}/{sheets.length}
              </span>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

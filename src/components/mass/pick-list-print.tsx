"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { buildPickList } from "@/lib/picking";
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

/**
 * Lista deitada (15 × 10), um produto por etiqueta: faixa com o produto e o total,
 * dividido por kit, tamanho em destaque, SKU pequeno e o número para separar.
 * Produto com muitos tamanhos continua na etiqueta seguinte, repetindo o cabeçalho.
 */
function PickSheets({ name, list, all }: { name: string; list: ReturnType<typeof buildPickList>; all: boolean }) {
  const when = formatDateTime(new Date().toISOString());
  return (
    <div className="mx-auto w-[150mm] space-y-4 py-4 text-black print:space-y-0 print:py-0" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
      <style>{`
        @page { size: 150mm 100mm; margin: 4mm; }
        html, body { background: #fff !important; margin: 0; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .sheet { break-before: page; background: #fff; box-shadow: 0 0 0 1px #ccc; padding: 4mm; }
        .sheet:first-child { break-before: auto; }
        @media print { .sheet { box-shadow: none; padding: 0; } }
        .sheet thead { display: table-header-group; }
        .sheet tr { break-inside: avoid; }
      `}</style>
      {list.products.map((p, i) => {
        let kit: number | null | undefined;
        return (
          <table key={p.title} className="sheet w-full border-collapse">
            <thead>
              <tr>
                <th colSpan={5} className="p-0 text-left font-normal">
                  <div className="flex items-end justify-between gap-3 pb-[0.6mm] text-[7.5pt]">
                    <span>
                      Lista de separação · {name} · {all ? "todos os pedidos" : "a imprimir"}
                    </span>
                    <span className="shrink-0">
                      Produto {i + 1} de {list.products.length}
                    </span>
                  </div>
                  {/* Sem fundo preto: impressora térmica e o Chrome não imprimem fundos. */}
                  <div className="flex items-center justify-between gap-3 border-y-[0.9mm] border-black py-[1mm]">
                    <span className="text-[12pt] leading-tight font-bold">{p.title}</span>
                    <span className="shrink-0 text-right leading-none">
                      <span className="block text-[18pt] font-bold tabular-nums">{formatNumber(p.units)}</span>
                      <span className="text-[8pt]">unidades · {plural(p.orders, "pedido", "pedidos")}</span>
                    </span>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              {p.rows.flatMap((r) => {
                const v = variationParts(r.variation);
                const out = [];
                if (v.kit !== kit) {
                  kit = v.kit;
                  if (kit != null)
                    out.push(
                      <tr key={`${r.key}-kit`}>
                        <td colSpan={5} className="border-b-[0.3mm] border-black pt-[1.2mm] pb-[0.3mm] text-[10pt] font-bold">
                          Kit com {plural(kit, "unidade", "unidades")}
                        </td>
                      </tr>,
                    );
                }
                out.push(
                  <tr key={r.key} className="border-b-[0.2mm] border-neutral-400">
                    <td className="w-[7mm] py-[0.35mm]">
                      <span className="block size-[4.5mm] border-[0.35mm] border-black" aria-hidden />
                    </td>
                    <td className="w-[15mm] py-[0.35mm]">
                      <span className="block min-w-[12mm] border-[0.4mm] border-black px-[1mm] text-center text-[12pt] leading-[1.25] font-bold">
                        {v.size ?? "—"}
                      </span>
                    </td>
                    <td className="py-[0.35mm] pl-[2mm]">
                      <span className="block text-[10pt] leading-[1.1] font-bold">{v.age ?? (v.rest || r.variation || "Sem variação")}</span>
                      <span className="block text-[7.5pt] leading-[1.15] break-all">{r.sku ?? ""}</span>
                    </td>
                    <td className="w-[19mm] py-[0.35mm] text-right text-[8.5pt] whitespace-nowrap">{plural(r.orders, "pedido", "pedidos")}</td>
                    <td className="w-[16mm] py-[0.35mm] text-right text-[17pt] leading-none font-bold tabular-nums">{formatNumber(r.units)}</td>
                  </tr>,
                );
                return out;
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5} className="pt-[1mm] text-[7pt] text-neutral-600">
                  LabelHub · {when} · Separado por: ______________
                </td>
              </tr>
            </tfoot>
          </table>
        );
      })}
    </div>
  );
}

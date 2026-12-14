"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { buildPickList } from "@/lib/picking";
import type { BatchDetail } from "../unify/types";

/** Lista de separação em folha A4, com caixinhas para ir marcando no estoque. */
export function PickListPrint({ batchId, all, format }: { batchId: string; all: boolean; format: "A4" | "10x15" }) {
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
              <th className="py-1.5 pl-3 text-right">Qtd./pedido</th>
              <th className="py-1.5 pl-3 text-right">Pedidos</th>
              <th className="py-1.5 pl-3 text-right">Separar</th>
            </tr>
          </thead>
          {list.products.map((p) => (
            <tbody key={p.title}>
              <tr className="border-t-2 border-black">
                <th colSpan={4} className="pt-2.5 pb-1 text-left text-[14px] font-bold">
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
                  <td className="py-1.5 text-right tabular-nums">{r.quantity ?? "—"}</td>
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
            <p className="mt-[2mm] text-[11pt] leading-snug break-all">
              SKU: {r.sku ?? "—"}
              <br />
              Quantidade por pedido: {r.quantity ?? "—"}
            </p>
            <p className="mt-auto pb-[4mm] text-[9pt] text-neutral-600">
              LabelHub · {name} · {i + 2}/{total}
            </p>
          </div>
        </section>
      ))}
    </div>
  );
}

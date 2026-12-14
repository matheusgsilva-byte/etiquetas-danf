"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { buildPickList } from "@/lib/picking";
import type { BatchDetail } from "../unify/types";

/** Lista de separação em folha A4, com caixinhas para ir marcando no estoque. */
export function PickListPrint({ batchId, all }: { batchId: string; all: boolean }) {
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

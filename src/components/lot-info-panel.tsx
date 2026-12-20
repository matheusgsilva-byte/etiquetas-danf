"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { formatNumber, plural } from "@/lib/format";
import { groupLots, matchesDocFilter, MIXED_LOT } from "@/lib/lots";
import { fixBrokenWords } from "@/lib/pdf/sku";
import type { JobDto } from "@/lib/serializers";
import { variationParts } from "@/lib/size-order";
import type { BatchDetail } from "./unify/types";

interface LotInfo {
  key: string;
  orders: number;
  title: string;
  variation: string | null;
  sku: string | null;
  stores: string[];
  perOrder: number | null;
  /** Etiquetas deste lote no PDF (numeração que sai carimbada no canto). */
  pageFrom: number;
  pageTo: number;
}

/**
 * "Início do lote" na tela de impressão: as mesmas informações da folha de início
 * (quantos pedidos, produto, tamanho, SKU, aviso de 2+ por pedido), sem gastar etiqueta.
 */
export function LotInfoPanel({ job }: { job: JobDto }) {
  const [lots, setLots] = useState<LotInfo[] | null>(null);
  const keys = job.settings.lotKeys ?? [];
  const flat = job.settings.lotLayout === "FLAT";

  useEffect(() => {
    if (!keys.length || flat) return;
    api<BatchDetail>(`/api/batches/${job.batchId}`)
      .then((d) => {
        const wanted = new Set(keys);
        const rank = new Map(keys.map((k, i) => [k, i]));
        const filter = job.settings.docFilter ?? "ALL";
        const sep = job.settings.lotSeparators ? 1 : 0;
        let page = 0;
        const out = groupLots(d.labels.filter((l) => !l.excluded))
          .filter((g) => wanted.has(g.key))
          .sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0))
          .map((g) => {
            const first = g.labels.find((l) => l.docType !== "LABEL") ?? g.labels[0];
            const pages = g.labels.filter((l) => matchesDocFilter(l, filter)).length + sep;
            const pageFrom = page + 1;
            page += pages;
            return {
              pageFrom,
              pageTo: page,
              key: g.key,
              orders: g.orders,
              title:
                g.key === MIXED_LOT
                  ? "Pedidos com itens diferentes (embalar manualmente)"
                  : fixBrokenWords(first.description ?? first.sku ?? "Produto"),
              variation: first.variation ? fixBrokenWords(first.variation) : null,
              sku: first.sku,
              stores: [...new Set(g.labels.map((l) => l.store).filter((s): s is string => !!s))],
              perOrder: g.key === MIXED_LOT ? null : first.quantity,
            };
          });
        setLots(out);
      })
      .catch(() => setLots([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);

  if (!keys.length || flat || !lots?.length) return null;

  return (
    <aside className="max-h-[38dvh] shrink-0 overflow-auto border-b border-white/10 bg-white text-black lg:max-h-none lg:w-[340px] lg:border-r lg:border-b-0">
      {lots.map((l, i) => {
        const v = variationParts(l.variation);
        return (
          <section key={l.key} className={i > 0 ? "border-t-4 border-black" : undefined}>
            <div className="flex items-center justify-between bg-black px-4 py-2.5 text-white">
              <span className="text-lg font-bold">Início do lote</span>
              {lots.length > 1 && (
                <span className="text-sm tabular-nums">
                  {i + 1} de {lots.length}
                </span>
              )}
            </div>
            <div className="space-y-3 p-4">
              <div>
                <p className="text-6xl leading-none font-bold tabular-nums">{formatNumber(l.orders)}</p>
                <p className="mt-1 text-base">{l.orders === 1 ? "pedido neste lote" : "pedidos neste lote"}</p>
                {l.pageTo >= l.pageFrom && (
                  <p className="mt-2 inline-block border-2 border-black px-2 py-0.5 text-sm font-bold tabular-nums">
                    {l.pageFrom === l.pageTo ? `Etiqueta ${l.pageFrom}` : `Etiquetas ${l.pageFrom} a ${l.pageTo}`}
                  </p>
                )}
              </div>
              {l.perOrder != null && l.perOrder > 1 && (
                <div className="bg-black px-3 py-2 text-white">
                  <p className="text-base font-bold">ATENÇÃO: CADA PEDIDO LEVA {l.perOrder}</p>
                  <p className="text-sm">Embale os {l.perOrder} juntos no mesmo pacote</p>
                </div>
              )}
              <div className="border-t-2 border-black pt-3">
                <p className="text-lg leading-snug font-bold">{l.title}</p>
              </div>
              {(v.size || v.age || v.kit) && (
                <div className="flex flex-wrap items-center gap-2">
                  {v.size && <span className="border-2 border-black px-2.5 py-0.5 text-xl font-bold">{v.size}</span>}
                  {v.age && <span className="text-base font-semibold">{v.age}</span>}
                  {v.kit != null && <span className="text-sm">Kit com {plural(v.kit, "unidade", "unidades")}</span>}
                </div>
              )}
              <dl className="space-y-0.5 text-sm">
                {l.variation && (
                  <div>
                    <dt className="inline font-semibold">Variação: </dt>
                    <dd className="inline">{l.variation}</dd>
                  </div>
                )}
                {l.sku && (
                  <div className="break-all">
                    <dt className="inline font-semibold">SKU: </dt>
                    <dd className="inline">{l.sku}</dd>
                  </div>
                )}
                {l.stores.length > 0 && (
                  <div>
                    <dt className="inline font-semibold">Lojas: </dt>
                    <dd className="inline">{l.stores.join(", ")}</dd>
                  </div>
                )}
              </dl>
            </div>
          </section>
        );
      })}
    </aside>
  );
}

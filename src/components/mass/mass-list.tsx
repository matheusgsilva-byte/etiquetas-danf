"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { cx } from "../ui";

type Item = {
  id: string;
  name: string;
  title: string | null;
  status: string;
  updatedAt: string;
  files: number;
  labels: number;
  printedPages: number;
  activePages: number;
  orders: number;
  printedOrders: number;
};

/** Impressões em massa anteriores, para continuar imprimindo os lotes. */
export function MassList() {
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => {
    api<{ batches: Item[] }>("/api/batches?kind=MASS")
      .then((r) => setItems(r.batches))
      .catch(() => setItems([]));
  }, []);
  if (!items?.length) return null;
  return (
    <section>
      <h2 className="mb-3 text-base font-semibold">Impressões anteriores</h2>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map((b) => (
          <li key={b.id}>
            <Link
              href={`/massa/${b.id}`}
              className="glass flex h-full flex-col gap-3 rounded-xl border border-line px-5 py-4 transition-colors hover:border-action/60"
            >
              <span className="flex items-start justify-between gap-4">
                <span className="min-w-0">
                  {/* Todas começam com "Impressão em massa": mostra só a data, que é o que diferencia. */}
                  <span className="block truncate text-xs text-ink-faint">
                    {b.title ? b.name.replace(/^Impressão em massa\s*/i, "") : "Impressão em massa"}
                  </span>
                  <span className="block truncate font-semibold">{b.title ?? (b.name.replace(/^Impressão em massa\s*/i, "") || b.name)}</span>
                </span>
                <span className="shrink-0 text-right leading-none">
                  <span className="figure block text-2xl font-semibold tabular-nums">{formatNumber(b.orders)}</span>
                  <span className="mt-1 block text-xs text-ink-faint">{b.orders === 1 ? "pedido" : "pedidos"}</span>
                </span>
              </span>
              <Progress b={b} />
              <span className="text-xs text-ink-faint">Atualizada em {formatDateTime(b.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Barra do quanto já foi impresso (em pedidos), com o percentual. */
function Progress({ b }: { b: Item }) {
  const pct = b.orders ? Math.min(100, Math.round((b.printedOrders / b.orders) * 100)) : 0;
  const done = b.orders > 0 && b.printedOrders >= b.orders;
  const label =
    b.status === "GENERATING" ? "Gerando PDF…" : done ? "Toda impressa" : b.printedOrders ? `${pct}% impressa` : "Não impressa";
  return (
    <span className="block">
      <span className="flex items-baseline justify-between gap-3 text-xs">
        <span className={cx("font-semibold", done ? "text-ok" : b.printedOrders ? "text-ink" : "text-ink-faint")}>{label}</span>
        <span className="text-ink-faint tabular-nums">
          {formatNumber(b.printedOrders)} de {formatNumber(b.orders)}
        </span>
      </span>
      <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className={cx("block h-full rounded-full", done ? "bg-ok" : "bg-action")} style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

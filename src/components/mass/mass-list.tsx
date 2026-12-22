"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { Badge } from "../ui";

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
              className="glass flex items-center justify-between gap-4 rounded-xl border border-line px-5 py-4 transition-colors hover:border-action/60"
            >
              <span className="min-w-0">
                {/* Todas começam com "Impressão em massa": mostra só a data, que é o que diferencia. */}
                <span className="block truncate text-xs text-ink-faint">{b.title ? b.name.replace(/^Impressão em massa\s*/i, "") : "Impressão em massa"}</span>
                <span className="block truncate font-medium">{b.title ?? (b.name.replace(/^Impressão em massa\s*/i, "") || b.name)}</span>
                <span className="text-xs text-ink-faint">Atualizada em {formatDateTime(b.updatedAt)}</span>
              </span>
              <span className="text-right">
                <span className="figure block text-2xl font-semibold">{formatNumber(b.orders)}</span>
                <span className="block text-xs text-ink-faint">{b.orders === 1 ? "pedido" : "pedidos"}</span>
                {b.status === "GENERATING" ? (
                  <Badge tone="info">Gerando</Badge>
                ) : b.orders && b.printedOrders >= b.orders ? (
                  <Badge tone="ok">Toda impressa</Badge>
                ) : (
                  <Badge tone={b.printedOrders ? "warn" : "neutral"}>
                    {b.printedOrders ? `${Math.round((b.printedOrders / Math.max(1, b.orders)) * 100)}% impressa` : "Não impressa"}
                  </Badge>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

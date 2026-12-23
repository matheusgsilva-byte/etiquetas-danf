"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { api } from "@/lib/client/api";
import { massMarketplace } from "@/lib/mass-marketplace";
import { formatDateTime, formatNumber } from "@/lib/format";
import { cx } from "../ui";

type Item = {
  id: string;
  name: string;
  title: string | null;
  marketplace: string | null;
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
            <div
              className="glass relative flex h-full flex-col gap-3 overflow-hidden rounded-xl border border-line px-5 py-4 transition-colors hover:border-action/60"
              style={themeStyle(b.marketplace)}
            >
              {/* O card todo abre a impressão; o título fica por cima para poder editar. */}
              <Link href={`/massa/${b.id}`} className="absolute inset-0 rounded-xl" aria-label={`Abrir ${b.title ?? b.name}`} />
              <span className="pointer-events-none relative flex items-start justify-between gap-4">
                <span className="min-w-0 flex-1">
                  {/* Todas começam com "Impressão em massa": mostra só a data, que é o que diferencia. */}
                  {massMarketplace(b.marketplace) && (
                    <span
                      className="mb-2 inline-flex items-center rounded-md px-2.5 py-1 text-sm leading-none font-bold tracking-wide shadow-sm"
                      style={{ backgroundColor: massMarketplace(b.marketplace)!.bg, color: massMarketplace(b.marketplace)!.fg }}
                    >
                      {massMarketplace(b.marketplace)!.name}
                    </span>
                  )}
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-ink-faint">
                    <span className="truncate">{b.title ? b.name.replace(/^Impressão em massa\s*/i, "") : "Impressão em massa"}</span>
                  </span>
                  <TitleEdit item={b} onSaved={(title) => setItems((xs) => xs?.map((x) => (x.id === b.id ? { ...x, title } : x)) ?? xs)} />
                </span>
                <span className="shrink-0 text-right leading-none">
                  <span className="figure block text-2xl font-semibold tabular-nums">{formatNumber(b.orders)}</span>
                  <span className="mt-1 block text-xs text-ink-faint">{b.orders === 1 ? "pedido" : "pedidos"}</span>
                </span>
              </span>
              <span className="pointer-events-none relative">
                <Progress b={b} />
              </span>
              <span className="pointer-events-none relative text-xs text-ink-faint">Atualizada em {formatDateTime(b.updatedAt)}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Barra do quanto já foi impresso (em pedidos), com o percentual. */
function Progress({ b }: { b: Item }) {
  const pct = b.orders ? Math.floor((b.printedOrders / b.orders) * 100) : 0;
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

const DEFAULT_TITLE = "Impressão em massa";

/** Título do card: clicar abre um campo para renomear (Enter salva, Esc cancela). */
function TitleEdit({ item, onSaved }: { item: Item; onSaved: (title: string | null) => void }) {
  const shown = item.title ?? (item.name.replace(/^Impressão em massa\s*/i, "") || item.name);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const done = useRef(false);
  async function save() {
    // Enter e o "sair do campo" chegam juntos: salva uma vez só.
    if (done.current) return;
    done.current = true;
    const t = value.trim();
    const title = t && t !== DEFAULT_TITLE ? t : null;
    if (title === item.title) return setEditing(false);
    // Muda na hora; salva por trás (volta o nome antigo se der erro).
    const before = item.title;
    setSaving(true);
    onSaved(title);
    setEditing(false);
    try {
      await api(`/api/batches/${item.id}`, { method: "PATCH", json: { title } });
    } catch {
      onSaved(before);
    } finally {
      setSaving(false);
    }
  }

  if (editing)
    return (
      <form
        className="pointer-events-auto relative z-10 mt-0.5 flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          ref={input}
          value={value}
          maxLength={80}
          disabled={saving}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              done.current = true;
              setEditing(false);
            }
          }}
          onBlur={() => !saving && void save()}
          aria-label="Nome da impressão"
          className="h-8 min-w-0 flex-1 rounded-md border border-action bg-paper px-2 text-sm font-semibold text-ink outline-none focus:ring-2 focus:ring-action/30"
        />
      </form>
    );
  return (
    <button
      type="button"
      onClick={() => {
        done.current = false;
        setValue(item.title ?? DEFAULT_TITLE);
        setEditing(true);
      }}
      title="Clique para renomear"
      className="group pointer-events-auto relative z-10 -mx-1 mt-0.5 flex max-w-full items-center gap-1.5 rounded px-1 text-left font-semibold hover:bg-action-soft"
    >
      <span className="truncate">{shown}</span>
      <Pencil className="size-3.5 shrink-0 text-ink-faint opacity-60 group-hover:text-action group-hover:opacity-100" aria-hidden />
    </button>
  );
}

/** Card com o tema do marketplace: faixa no topo, borda e um fundo bem leve na cor dele. */
function themeStyle(id: string | null): React.CSSProperties | undefined {
  const m = massMarketplace(id);
  if (!m) return undefined;
  return {
    borderColor: `color-mix(in srgb, ${m.accent} 45%, transparent)`,
    boxShadow: `inset 0 4px 0 ${m.accent}`,
    backgroundImage: `linear-gradient(to bottom, color-mix(in srgb, ${m.accent} 12%, transparent), transparent 75%)`,
  };
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { api } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";
import { TRASH_DAYS } from "@/lib/trash";
import { Button, useToast } from "./ui";

type Item = { id: string; name: string; title: string | null; deletedAt: string; labels: number };

/** Lixeira: impressões excluídas nos últimos dias, com "Restaurar". */
export function TrashList({ kind }: { kind: "MASS" | "UNIFY" }) {
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState<Item[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    api<{ batches: Item[] }>(`/api/batches?kind=${kind}&lixeira=1`)
      .then((r) => setItems(r.batches))
      .catch(() => setItems([]));
  }, [kind]);
  if (!items?.length) return null;

  async function restore(id: string) {
    setBusy(id);
    try {
      await api(`/api/batches/${id}/restore`, { method: "POST" });
      toast("Restaurada. Ela voltou para a lista.");
      router.push(kind === "MASS" ? `/massa/${id}` : `/unificar/${id}`);
    } catch (err) {
      toast((err as Error).message, "danger");
      setBusy(null);
    }
  }

  return (
    <section className="glass rounded-xl border border-line">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-5 py-3.5 text-left"
      >
        <Trash2 className="size-4 text-ink-faint" aria-hidden />
        <span className="flex-1">
          <span className="font-medium">Lixeira</span>
          <span className="text-sm text-ink-soft">
            {" "}
            · {items.length} {items.length === 1 ? "excluída" : "excluídas"} · ficam {TRASH_DAYS} dias e depois são apagadas de vez
          </span>
        </span>
        <span className="text-sm text-action">{open ? "Esconder" : "Ver"}</span>
      </button>
      {open && (
        <ul className="divide-y divide-line border-t border-line">
          {items.map((b) => {
            const purge = new Date(new Date(b.deletedAt).getTime() + TRASH_DAYS * 86_400_000);
            return (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{b.title ? `${b.title} · ${b.name}` : b.name}</span>
                  <span className="text-xs text-ink-faint">
                    Excluída em {formatDateTime(b.deletedAt)} · apagada de vez em {formatDateTime(purge.toISOString())}
                  </span>
                </span>
                <Button size="sm" variant="secondary" onClick={() => restore(b.id)} loading={busy === b.id}>
                  <RotateCcw className="size-4" aria-hidden /> Restaurar
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

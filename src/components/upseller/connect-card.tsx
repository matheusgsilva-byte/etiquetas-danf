"use client";

import { useCallback, useEffect, useState } from "react";
import { Link2, PlugZap } from "lucide-react";
import { Badge, Button, Card, useToast } from "../ui";
import { api } from "@/lib/client/api";
import { formatDateTime } from "@/lib/format";

export interface UpsellerStatus {
  connected: boolean;
  expired: boolean;
  connectedAt: string | null;
  lastOkAt: string | null;
}

export function useUpsellerStatus() {
  const [status, setStatus] = useState<UpsellerStatus | null>(null);
  const reload = useCallback(() => {
    api<UpsellerStatus>("/api/org/upseller").then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(reload, [reload]);
  return { status, reload };
}

/** Conectar a UpSeller: a equipe cola o "Copiar como cURL" de qualquer chamada do site. */
export function UpsellerConnectCard({ status, onChange, compact }: { status: UpsellerStatus | null; onChange: () => void; compact?: boolean }) {
  const toast = useToast();
  const [paste, setPaste] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const needs = !status?.connected || status.expired;

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api("/api/org/upseller", { method: "PUT", json: { paste } });
      setPaste("");
      setOpen(false);
      toast("UpSeller conectada.");
      onChange();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  async function disconnect() {
    await api("/api/org/upseller", { method: "DELETE" }).catch(() => undefined);
    toast("UpSeller desconectada.");
    onChange();
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <PlugZap className="size-4 text-action" aria-hidden /> {status?.expired ? "Reconectar UpSeller" : "Conectar UpSeller"}
        </span>
      }
      description={compact ? undefined : "Para o LabelHub ler os pedidos e baixar etiquetas e DANFEs sozinho. Ele só lê: não muda nada nos pedidos."}
    >
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {!status ? null : status.expired ? (
          <Badge tone="danger">Conexão expirou</Badge>
        ) : status.connected ? (
          <Badge tone="ok">Conectada</Badge>
        ) : (
          <Badge tone="warn">Não conectada</Badge>
        )}
        {status?.lastOkAt && !status.expired && <span className="text-ink-faint">Funcionou pela última vez em {formatDateTime(status.lastOkAt)}</span>}
        {status?.connected && !needs && !open && (
          <span className="ml-auto flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
              Reconectar
            </Button>
            <Button variant="ghost" size="sm" onClick={disconnect}>
              Desconectar
            </Button>
          </span>
        )}
      </div>
      {(needs || open) && (
        <form onSubmit={connect} className="mt-4 grid gap-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-soft">
            <li>
              No Chrome, abra a <strong className="text-ink">UpSeller</strong> (já logada) e aperte <strong className="text-ink">F12</strong>.
            </li>
            <li>
              Na aba <strong className="text-ink">Rede</strong>, atualize a página (F5) e clique numa linha que comece com <code>/api/</code> (por exemplo{" "}
              <code>index</code> ou <code>get</code>).
            </li>
            <li>
              Botão direito nela → <strong className="text-ink">Copiar → Copiar como cURL</strong>, e cole aqui embaixo.
            </li>
          </ol>
          <textarea
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            rows={4}
            spellCheck={false}
            placeholder="curl 'https://app.upseller.com/api/…' -H 'cookie: …'"
            aria-label="Texto copiado da UpSeller"
            className="w-full rounded-lg border border-line bg-raised px-3 py-2 font-mono text-xs text-ink outline-none focus:border-action focus:ring-2 focus:ring-action/30"
          />
          <p className="text-xs text-ink-faint">O LabelHub guarda só a sessão, criptografada. Ninguém vê esse texto depois.</p>
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" loading={saving} disabled={paste.trim().length < 10}>
              <Link2 className="size-4" aria-hidden /> Conectar
            </Button>
            {open && (
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}

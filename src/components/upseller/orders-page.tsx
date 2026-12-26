"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Boxes, Check, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { Alert, Badge, Button, Input, Modal, PageHeader, Select, Spinner, cx, inputClass, useToast } from "../ui";
import { UpsellerConnectCard, useUpsellerStatus } from "./connect-card";
import { api } from "@/lib/client/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { MASS_MARKETPLACES } from "@/lib/mass-marketplace";

type StageId = "TODOS" | "EMITIR" | "ENVIAR" | "IMPRIMIR" | "RETIRADA";
const STAGES: { id: StageId; label: string }[] = [
  { id: "EMITIR", label: "Para Emitir" },
  { id: "ENVIAR", label: "Para Enviar" },
  { id: "IMPRIMIR", label: "Para Imprimir" },
  { id: "RETIRADA", label: "Para Retirada" },
  { id: "TODOS", label: "Todos" },
];
const PLATFORMS = [
  { id: "", label: "Plataformas" },
  { id: "shopee", label: "Shopee" },
  { id: "mercado", label: "Mercado Livre" },
  { id: "tiktok", label: "TikTok Shop" },
  { id: "shein", label: "Shein" },
  { id: "kwai", label: "Kwai" },
];
const SEARCH_TYPES = [
  { id: "0", label: "Nº do pedido", hint: "UP ou da plataforma; vários com vírgula" },
  { id: "4", label: "Nº de rastreio", hint: "Vários com vírgula" },
  { id: "8", label: "Nome do destinatário", hint: "Nome do cliente" },
  { id: "11", label: "SKU do anúncio / variante", hint: "SKU" },
  { id: "3", label: "ID do anúncio", hint: "ID do anúncio" },
  { id: "6", label: "ID da variante", hint: "ID da variante" },
  { id: "10", label: "SKU (armazém)", hint: "SKU do armazém" },
  { id: "13", label: "Código de barras", hint: "Código de barras do produto" },
  { id: "9", label: "Nº da NF-e", hint: "Número da nota" },
  { id: "7", label: "Chave da nota fiscal", hint: "Chave de acesso" },
  { id: "12", label: "Observações", hint: "Texto das observações" },
];
const TIME_TYPES = [
  { id: "0", label: "Hora do pedido" },
  { id: "1", label: "Hora do pagamento" },
  { id: "5", label: "Prazo de envio" },
  { id: "2", label: "Impressão da etiqueta" },
  { id: "6", label: "Horário da retirada" },
  { id: "7", label: "Horário de saída" },
  { id: "3", label: "Hora de envio" },
];
const PLATFORM_NAME: Record<string, string> = { shopee: "Shopee", mercado: "Mercado Livre", tiktok: "TikTok", shein: "Shein", kwai: "Kwai", physical: "Loja física" };

interface Item {
  name: string;
  sku: string | null;
  variation: string | null;
  qty: number;
  image: string | null;
}
interface Order {
  id: string;
  upCode: string;
  platformOrderId: string;
  platform: string;
  shopName: string;
  authId: string;
  buyerName: string;
  buyerPlace: string | null;
  shipping: string | null;
  createdAt: string | null;
  timeoutAt: string | null;
  printed: boolean;
  items: Item[];
  /** Situação no LabelHub (não muda nada na UpSeller). */
  labelhub: { batchId: string; batchName: string; printedAt: string | null } | null;
}
interface ListResp {
  total: number;
  pages: number;
  orders: Order[];
  printCounts: { printed: number; unPrinted: number } | null;
  pickupCounts: { to_pickup: number; pickup_exception: number; uploading: number } | null;
}
interface Opt {
  id: string;
  name: string;
  platform: string;
}
interface ImportRow {
  id: string;
  batchId: string;
  status: string;
  step: string | null;
  error: string | null;
  orderCount: number;
  createdAt: string;
}

const PAGE = 100;
const MAX_IMPORT = 6000;

export function UpsellerOrders() {
  const { status, reload: reloadStatus } = useUpsellerStatus();
  const ready = !!status?.connected && !status.expired;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Pedidos da UpSeller"
        description="Os pedidos da UpSeller, só para ver e mandar para a impressão em massa. Nada aqui muda os pedidos na UpSeller."
      />
      {status && !ready && <UpsellerConnectCard status={status} onChange={reloadStatus} compact />}
      {ready && <OrdersBrowser onAuthLost={reloadStatus} />}
      {!status && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      )}
    </div>
  );
}

function OrdersBrowser({ onAuthLost }: { onAuthLost: () => void }) {
  const toast = useToast();
  const [stage, setStage] = useState<StageId>("IMPRIMIR");
  const [printed, setPrinted] = useState<"0" | "1" | "">("0");
  const [pickup, setPickup] = useState<"to_pickup" | "pickup_exception" | "uploading">("to_pickup");
  const [platform, setPlatform] = useState("");
  const [shopIds, setShopIds] = useState<string[]>([]);
  const [authIds, setAuthIds] = useState<string[]>([]);
  const [productTypes, setProductTypes] = useState<string[]>([]);
  const [printState, setPrintState] = useState("");
  const [invoice, setInvoice] = useState("");
  const [options, setOptions] = useState<{ shops: Opt[]; shipping: Opt[] }>({ shops: [], shipping: [] });
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [search, setSearch] = useState("");
  const [searchType, setSearchType] = useState("0");
  const [timeType, setTimeType] = useState("0");
  const [searchInput, setSearchInput] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResp | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [counts, setCounts] = useState<Partial<Record<StageId, number>>>({});
  const [selected, setSelected] = useState<Map<string, Order>>(new Map());
  const [sending, setSending] = useState(false);
  const [imports, setImports] = useState<ImportRow[]>([]);
  const reqId = useRef(0);

  const query = useMemo(() => {
    const q = new URLSearchParams({ stage, page: String(page), pageSize: String(PAGE) });
    if (stage === "IMPRIMIR" && printed) q.set("printed", printed);
    if (stage === "RETIRADA") q.set("pickup", pickup);
    if (platform) q.set("platform", platform);
    if (shopIds.length) q.set("shopIds", shopIds.join(","));
    if (authIds.length) q.set("authIds", authIds.join(","));
    if (productTypes.length) q.set("productTypes", productTypes.join(","));
    if (printState) q.set("printState", printState);
    if (invoice) q.set("invoice", invoice);
    if (start || end) q.set("timeType", timeType);
    if (search) q.set("searchType", searchType);
    if (start) q.set("start", start);
    if (end) q.set("end", end);
    if (search) q.set("search", search);
    return q;
  }, [stage, printed, pickup, platform, shopIds, authIds, productTypes, printState, invoice, start, end, timeType, search, searchType, page]);

  useEffect(() => {
    api<{ shops: Opt[]; shipping: Opt[] }>("/api/upseller/filters")
      .then(setOptions)
      .catch(() => undefined);
  }, []);
  const shopOpts = options.shops.filter((o) => !platform || o.platform === platform);
  const shipOpts = options.shipping.filter((o) => !platform || o.platform === platform);
  const anyFilter = !!(search || platform || shopIds.length || authIds.length || productTypes.length || printState || invoice || start || end);
  const clearFilters = () => {
    setSearch("");
    setSearchInput("");
    setSearchType("0");
    setTimeType("0");
    setPlatform("");
    setShopIds([]);
    setAuthIds([]);
    setProductTypes([]);
    setPrintState("");
    setInvoice("");
    setStart("");
    setEnd("");
    reset();
  };

  const handleErr = useCallback(
    (err: unknown) => {
      const e = err as Error & { code?: string; status?: number };
      if (e.code === "UPSELLER_AUTH") onAuthLost();
      return e.message;
    },
    [onAuthLost],
  );

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const r = await api<ListResp>(`/api/upseller/orders?${query}`);
      if (id === reqId.current) setData(r);
    } catch (err) {
      if (id === reqId.current) setError(handleErr(err));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [query, handleErr]);
  useEffect(() => {
    void load();
  }, [load]);

  // Atualiza sozinha a cada 1 minuto (sem perder a seleção), enquanto a aba estiver aberta e visível.
  const busy = useRef(false);
  busy.current = loading || sending;
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible" || busy.current || document.querySelector("dialog[open]")) return;
      void load();
    }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const loadCounts = useCallback(() => {
    api<{ counts: Partial<Record<StageId, number>> }>("/api/upseller/stages")
      .then((r) => setCounts(r.counts))
      .catch(() => undefined);
  }, []);
  useEffect(loadCounts, [loadCounts]);

  // Andamento das buscas na UpSeller.
  const loadImports = useCallback(() => {
    api<{ imports: ImportRow[] }>("/api/upseller/import")
      .then((r) => setImports(r.imports))
      .catch(() => undefined);
  }, []);
  useEffect(loadImports, [loadImports]);
  const running = imports.some((i) => i.status === "QUEUED" || i.status === "RUNNING");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(loadImports, 2500);
    return () => clearInterval(t);
  }, [running, loadImports]);

  // Mudou filtro: volta para a página 1 e limpa a seleção.
  const reset = () => {
    setPage(1);
    setSelected(new Map());
  };

  // Ao entrar em "Para Retirada": se a aba atual está vazia, abre a que tem pedidos.
  const autoPickup = useRef(false);
  useEffect(() => {
    if (stage === "RETIRADA") autoPickup.current = true;
  }, [stage]);
  useEffect(() => {
    const c = data?.pickupCounts;
    if (!c || !autoPickup.current) return;
    autoPickup.current = false;
    if (c[pickup] === 0) {
      const other = (["to_pickup", "pickup_exception", "uploading"] as const).find((k) => c[k] > 0);
      if (other) setPickup(other);
    }
  }, [data, pickup]);

  const orders = data?.orders ?? [];
  // Só "Para Imprimir" tem nota emitida e envio programado: só ali dá para mandar.
  const canSend = stage === "IMPRIMIR";
  const allOnPage = orders.length > 0 && orders.every((o) => selected.has(o.id));
  const toggle = (o: Order) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(o.id)) n.delete(o.id);
      else n.set(o.id, o);
      return n;
    });
  const togglePage = () =>
    setSelected((m) => {
      const n = new Map(m);
      if (allOnPage) orders.forEach((o) => n.delete(o.id));
      else orders.forEach((o) => n.set(o.id, o));
      return n;
    });

  /** Seleciona todos os pedidos do filtro (todas as páginas), até o limite. */
  async function selectAll() {
    if (!data) return;
    setSending(true);
    try {
      const n = new Map<string, Order>();
      const pages = Math.min(Math.ceil(Math.min(data.total, MAX_IMPORT) / 300), 20);
      for (let p = 1; p <= pages; p++) {
        const q = new URLSearchParams(query);
        q.set("page", String(p));
        q.set("pageSize", "300");
        const r = await api<ListResp>(`/api/upseller/orders?${q}`);
        r.orders.forEach((o) => n.size < MAX_IMPORT && n.set(o.id, o));
      }
      setSelected(n);
      toast(`${formatNumber(n.size)} pedidos selecionados.`);
    } catch (err) {
      toast(handleErr(err), "danger");
    } finally {
      setSending(false);
    }
  }

  const [confirm, setConfirm] = useState(false);
  const total = data?.total ?? 0;

  return (
    <div className="grid gap-5 lg:grid-cols-[210px_minmax(0,1fr)]">
      {/* Etapas */}
      <nav aria-label="Etapas" className="glass h-max rounded-xl border border-line p-2">
        {STAGES.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => {
              setStage(s.id);
              reset();
            }}
            className={cx(
              "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors",
              stage === s.id ? "bg-action-soft font-semibold text-action" : "text-ink-soft hover:bg-paper hover:text-ink",
            )}
          >
            {s.label}
            {counts[s.id] !== undefined && <span className="text-xs tabular-nums text-ink-faint">{formatNumber(counts[s.id]!)}</span>}
          </button>
        ))}
      </nav>

      <div className="min-w-0 space-y-4">
        <ImportProgress imports={imports} />

        {/* Filtros (os mesmos da UpSeller) */}
        <div className="glass space-y-3 rounded-xl border border-line p-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <form
              className="flex min-w-0 sm:col-span-2"
              onSubmit={(e) => {
                e.preventDefault();
                setSearch(searchInput.trim());
                reset();
              }}
            >
              <select
                value={searchType}
                onChange={(e) => {
                  setSearchType(e.target.value);
                  if (search) reset();
                }}
                aria-label="Buscar por"
                className={cx(inputClass, "!w-[150px] shrink-0 rounded-r-none border-r-0 pr-6 text-sm")}
              >
                {SEARCH_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={SEARCH_TYPES.find((t) => t.id === searchType)?.hint}
                  className="rounded-l-none pl-9"
                  aria-label="Buscar"
                />
              </div>
            </form>
            <Select
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value);
                setShopIds([]);
                setAuthIds([]);
                reset();
              }}
              aria-label="Plataforma"
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
            <MultiSelect
              label="Lojas"
              options={shopOpts.map((o) => ({ id: o.id, label: o.name }))}
              value={shopIds}
              onChange={(v) => (setShopIds(v), reset())}
            />
            <MultiSelect
              label="Métodos de envio"
              options={shipOpts.map((o) => ({ id: o.id, label: o.name }))}
              value={authIds}
              onChange={(v) => (setAuthIds(v), reset())}
            />
            <MultiSelect
              label="Tipos de itens"
              options={[
                { id: "sku_item", label: "Item único (qtd. = 1)" },
                { id: "sku_items", label: "Item único (qtd. > 1)" },
                { id: "skus_items", label: "Vários itens" },
              ]}
              value={productTypes}
              onChange={(v) => (setProductTypes(v), reset())}
              searchable={false}
            />
            <Select value={printState} onChange={(e) => (setPrintState(e.target.value), reset())} aria-label="Estado de impressão">
              <option value="">Impressão</option>
              <option value="0-0">Etiqueta não impressa</option>
              <option value="0-1">Etiqueta impressa</option>
              <option value="1-0">Lista de separação não impressa</option>
              <option value="1-1">Lista de separação impressa</option>
            </Select>
            <Select value={invoice} onChange={(e) => (setInvoice(e.target.value), reset())} aria-label="Notas fiscais">
              <option value="">Notas fiscais</option>
              <option value="0">Não emitidas</option>
              <option value="1">Emitidas</option>
              <option value="2">Não enviadas</option>
              <option value="3">Enviadas</option>
            </Select>
            <div className="flex min-w-0 sm:col-span-2">
              <select
                value={timeType}
                onChange={(e) => {
                  setTimeType(e.target.value);
                  if (start || end) reset();
                }}
                aria-label="Tipo de data"
                className={cx(inputClass, "!w-[170px] shrink-0 rounded-r-none border-r-0 pr-6 text-sm")}
              >
                {TIME_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <div className={cx(inputClass, "flex min-w-0 flex-1 items-center gap-1 rounded-l-none px-2")}>
                <input type="date" value={start} onChange={(e) => (setStart(e.target.value), reset())} aria-label="De" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
                <span className="text-ink-faint">→</span>
                <input type="date" value={end} onChange={(e) => (setEnd(e.target.value), reset())} aria-label="Até" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
              </div>
            </div>
          </div>
          {anyFilter && (
            <button type="button" onClick={clearFilters} className="flex items-center gap-1 text-sm text-action hover:underline">
              <X className="size-3.5" aria-hidden /> Limpar filtros
            </button>
          )}
        </div>

        {/* Impressos / não impressos */}
        <div className="flex flex-wrap items-center gap-3">
          {stage === "IMPRIMIR" && (
            <div role="tablist" className="flex rounded-lg border border-line bg-raised p-0.5 text-sm">
              {(
                [
                  ["0", "Não impressos", data?.printCounts?.unPrinted],
                  ["1", "Impressos", data?.printCounts?.printed],
                  ["", "Todos", undefined],
                ] as const
              ).map(([v, label, n]) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={printed === v}
                  onClick={() => {
                    setPrinted(v);
                    reset();
                  }}
                  className={cx("rounded-md px-3 py-1.5", printed === v ? "bg-ink font-medium text-paper" : "text-ink-soft hover:text-ink")}
                >
                  {label}
                  {n !== undefined && <span className="ml-1.5 tabular-nums opacity-70">{formatNumber(n)}</span>}
                </button>
              ))}
            </div>
          )}
          {stage === "RETIRADA" && (
            <div role="tablist" className="flex rounded-lg border border-line bg-raised p-0.5 text-sm">
              {(
                [
                  ["to_pickup", "Para retirada"],
                  ["pickup_exception", "Problema de retirada"],
                  ["uploading", "Subindo rastreio"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={pickup === v}
                  onClick={() => {
                    setPickup(v);
                    reset();
                  }}
                  className={cx("rounded-md px-3 py-1.5", pickup === v ? "bg-ink font-medium text-paper" : "text-ink-soft hover:text-ink")}
                >
                  {label}
                  {data?.pickupCounts && <span className="ml-1.5 tabular-nums opacity-70">{formatNumber(data.pickupCounts[v])}</span>}
                </button>
              ))}
            </div>
          )}
          <span className="text-sm text-ink-soft">{data ? `${formatNumber(total)} pedidos` : ""}</span>
          <Button variant="ghost" size="sm" onClick={() => (load(), loadCounts())} disabled={loading} className="ml-auto">
            <RefreshCw className={cx("size-4", loading && "animate-spin")} aria-hidden /> Atualizar
          </Button>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}

        {/* Seleção */}
        {!canSend && (
          <Alert tone="info">
            {stage === "EMITIR" || stage === "ENVIAR"
              ? "Aqui é só para ver. Emita a nota e programe o envio na UpSeller: quando o pedido chegar em "
              : "Aqui é só para ver. Só os pedidos em "}
            <button type="button" className="font-semibold text-action hover:underline" onClick={() => (setStage("IMPRIMIR"), reset())}>
              Para Imprimir
            </button>
            {stage === "EMITIR" || stage === "ENVIAR" ? ", ele pode ir para a impressão em massa." : " podem ir para a impressão em massa."}
          </Alert>
        )}

        {canSend && selected.size > 0 && (
          <div className="sticky top-2 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-action/40 bg-surface px-4 py-3 shadow-lg">
            <Badge tone="info">{formatNumber(selected.size)} selecionados</Badge>
            {total > selected.size && selected.size < MAX_IMPORT && (
              <button type="button" onClick={selectAll} disabled={sending} className="text-sm text-action hover:underline disabled:opacity-50">
                Selecionar todos os {formatNumber(Math.min(total, MAX_IMPORT))} do filtro
              </button>
            )}
            <button type="button" onClick={() => setSelected(new Map())} className="text-sm text-ink-soft hover:underline">
              Limpar
            </button>
            <Button className="ml-auto" onClick={() => setConfirm(true)} disabled={sending}>
              <Boxes className="size-4" aria-hidden /> Mandar para impressão em massa
            </Button>
          </div>
        )}

        {/* Lista */}
        <div className="glass overflow-hidden rounded-xl border border-line">
          <div className="hidden grid-cols-[36px_minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)] gap-3 border-b border-line px-4 py-2.5 text-xs font-medium text-ink-faint md:grid">
            {canSend ? <input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Selecionar a página" className="size-4" /> : <span />}
            <span>Produtos</span>
            <span>Pedido</span>
            <span>Destinatário / envio</span>
            <span>Data</span>
          </div>
          {loading && !data && (
            <div className="flex justify-center py-12">
              <Spinner />
            </div>
          )}
          {data && orders.length === 0 && <p className="px-4 py-12 text-center text-sm text-ink-soft">Nenhum pedido com esses filtros.</p>}
          <ul className={cx("divide-y divide-line", loading && "opacity-60")}>
            {orders.map((o) => (
              <OrderRow key={o.id} order={o} checked={selected.has(o.id)} onToggle={canSend ? () => toggle(o) : undefined} />
            ))}
          </ul>
          {data && data.pages > 1 && (
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm">
              <span className="text-ink-soft">
                Página {page} de {formatNumber(data.pages)}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                  <ChevronLeft className="size-4" aria-hidden /> Anterior
                </Button>
                <Button variant="secondary" size="sm" disabled={page >= data.pages || loading} onClick={() => setPage((p) => p + 1)}>
                  Próxima <ChevronRight className="size-4" aria-hidden />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <SendModal
        open={confirm}
        onClose={() => setConfirm(false)}
        orders={[...selected.values()]}
        onSent={() => {
          setConfirm(false);
          setSelected(new Map());
          loadImports();
        }}
      />
    </div>
  );
}

function OrderRow({ order: o, checked, onToggle }: { order: Order; checked: boolean; onToggle?: () => void }) {
  return (
    <li
      className={cx(
        onToggle && "cursor-pointer",
        "grid grid-cols-[36px_minmax(0,1fr)] gap-3 px-4 py-3 text-sm md:grid-cols-[36px_minmax(0,2.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)]",
        checked ? "bg-action-soft/50" : onToggle && "hover:bg-paper/60",
      )}
      onClick={(e) => {
        if (!onToggle || (e.target as HTMLElement).closest("a,button,input")) return;
        onToggle();
      }}
    >
      {onToggle ? (
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Selecionar ${o.upCode}`} className="mt-1 size-4" />
      ) : (
        <span />
      )}
      <div className="min-w-0 space-y-2">
        {o.items.map((it, i) => (
          <div key={i} className="flex min-w-0 gap-3">
            {it.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={it.image} alt="" loading="lazy" className="size-11 shrink-0 rounded-md border border-line object-cover" />
            ) : (
              <span className="size-11 shrink-0 rounded-md border border-line bg-paper" />
            )}
            <div className="min-w-0">
              <p className="line-clamp-1 font-medium" title={it.name}>
                {it.name}
              </p>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-soft">
                {it.variation && <span>{it.variation}</span>}
                <span className={cx("font-semibold", it.qty > 1 ? "text-amber-600 dark:text-amber-300" : "text-ink")}>× {it.qty}</span>
              </p>
              {it.sku && <p className="truncate text-[11px] text-ink-faint">{it.sku}</p>}
            </div>
          </div>
        ))}
      </div>
      <div className="col-start-2 min-w-0 md:col-start-auto">
        <p className="font-medium">{o.upCode}</p>
        <p className="truncate text-xs text-ink-faint">{o.platformOrderId}</p>
        <p className="mt-1 flex flex-wrap gap-1">
          <Badge>{PLATFORM_NAME[o.platform] ?? o.platform}</Badge>
          {o.printed && <Badge tone="ok">Impresso na UpSeller</Badge>}
        </p>
        <p className="mt-1 truncate text-xs text-ink-soft">{o.shopName}</p>
        {o.labelhub && (
          // No LabelHub: em qual impressão em massa está e se já saiu na impressora.
          <div className="mt-2 space-y-1 text-xs">
            <Link
              href={`/massa/${o.labelhub.batchId}`}
              title={o.labelhub.batchName}
              className="flex items-center gap-1 font-medium text-action hover:underline"
            >
              <Boxes className="size-3.5 shrink-0" aria-hidden /> Na impressão em massa
            </Link>
            {o.labelhub.printedAt ? (
              <p className="flex items-center gap-1 font-medium text-ok">
                <Check className="size-3.5 shrink-0" aria-hidden /> Impresso em {formatDateTime(o.labelhub.printedAt)}
              </p>
            ) : (
              <p className="flex items-center gap-1 font-medium text-amber-600 dark:text-amber-300">
                <span className="size-2 shrink-0 rounded-full bg-current" aria-hidden /> Ainda não impresso
              </p>
            )}
          </div>
        )}
      </div>
      <div className="col-start-2 min-w-0 text-xs text-ink-soft md:col-start-auto">
        <p className="truncate text-sm text-ink">{o.buyerName}</p>
        {o.buyerPlace && <p className="truncate">{o.buyerPlace}</p>}
        {o.shipping && <p className="mt-1 truncate">{o.shipping}</p>}
      </div>
      <div className="col-start-2 text-xs text-ink-soft md:col-start-auto">
        {o.createdAt && <p>{formatDateTime(o.createdAt.replace(" ", "T"))}</p>}
        {o.timeoutAt && <p className="mt-1 text-ink-faint">Enviar até {o.timeoutAt}</p>}
      </div>
    </li>
  );
}

function SendModal({ open, onClose, orders, onSent }: { open: boolean; onClose: () => void; orders: Order[]; onSent: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [marketplace, setMarketplace] = useState<string>("auto");
  const [target, setTarget] = useState<string>("new");
  const [batches, setBatches] = useState<{ id: string; label: string }[]>([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    api<{ batches: { id: string; name: string; title: string | null }[] }>("/api/batches?kind=MASS")
      .then((r) => setBatches(r.batches.slice(0, 15).map((b) => ({ id: b.id, label: b.title ? `${b.title} · ${b.name.replace(/^Impressão em massa\s*/i, "")}` : b.name }))))
      .catch(() => setBatches([]));
  }, [open]);

  const platforms = new Set(orders.map((o) => o.platform));
  const already = orders.filter((o) => o.labelhub);
  const alreadyPrinted = already.filter((o) => o.labelhub?.printedAt);
  const shops = new Set(orders.map((o) => o.shopName));

  async function send() {
    setSending(true);
    try {
      const r = await api<{ importId: string; batchId: string }>("/api/upseller/import", {
        method: "POST",
        json: {
          orders: orders.map((o) => ({ id: o.id, authId: o.authId, platform: o.platform })),
          ...(target !== "new" ? { batchId: target } : {}),
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(marketplace === "auto" ? {} : { marketplace: marketplace || null }),
        },
      });
      toast("Buscando na UpSeller… os PDFs entram na impressão em massa sozinhos.");
      onSent();
      void r;
    } catch (err) {
      toast((err as Error).message, "danger");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Mandar para impressão em massa"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={send} loading={sending}>
            Buscar {formatNumber(orders.length)} pedidos <ArrowRight className="size-4" aria-hidden />
          </Button>
        </>
      }
    >
      <p>
        O LabelHub pede na UpSeller as <strong className="text-ink">etiquetas</strong> e os <strong className="text-ink">DANFEs</strong> de{" "}
        <strong className="text-ink">{formatNumber(orders.length)} pedidos</strong> ({[...platforms].map((p) => PLATFORM_NAME[p] ?? p).join(", ")} ·{" "}
        {shops.size} {shops.size === 1 ? "loja" : "lojas"}) e coloca tudo na impressão em massa. Nada muda nos pedidos da UpSeller.
      </p>
      <div className="mt-4 grid gap-3">
        <label className="grid gap-1">
          <span className="text-xs font-medium text-ink">Onde colocar</span>
          <Select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="new">Nova impressão em massa</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                Juntar em: {b.label}
              </option>
            ))}
          </Select>
        </label>
        {target === "new" && (
          <>
            <label className="grid gap-1">
              <span className="text-xs font-medium text-ink">Título (opcional)</span>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Ex.: Shopee corte das 13h" />
            </label>
            <label className="grid gap-1">
              <span className="text-xs font-medium text-ink">Marketplace</span>
              <Select value={marketplace} onChange={(e) => setMarketplace(e.target.value)}>
                <option value="auto">Automático (pela plataforma dos pedidos)</option>
                {MASS_MARKETPLACES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
                <option value="">Nenhum</option>
              </Select>
            </label>
          </>
        )}
        {already.length > 0 && (
          <Alert tone="warn">
            {formatNumber(already.length)} {already.length === 1 ? "pedido já está" : "pedidos já estão"} numa impressão em massa
            {alreadyPrinted.length > 0 && ` (${formatNumber(alreadyPrinted.length)} já ${alreadyPrinted.length === 1 ? "impresso" : "impressos"})`}. Se
            continuar, {already.length === 1 ? "ele vai" : "eles vão"} de novo.
          </Alert>
        )}
        {orders.length > 300 && (
          <p className="text-xs text-ink-faint">
            A UpSeller gera no máximo 300 por vez: serão {Math.ceil(orders.length / 300)} partes, uma depois da outra.
          </p>
        )}
      </div>
    </Modal>
  );
}

function ImportProgress({ imports }: { imports: ImportRow[] }) {
  const recent = imports.filter((i) => i.status !== "DONE" || Date.now() - new Date(i.createdAt).getTime() < 30 * 60_000).slice(0, 3);
  if (!recent.length) return null;
  return (
    <div className="space-y-2">
      {recent.map((i) => (
        <div
          key={i.id}
          className={cx(
            "flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm",
            i.status === "FAILED" ? "border-danger/40 bg-danger/5" : i.status === "DONE" ? "border-ok/40 bg-ok/5" : "border-action/40 bg-action-soft/40",
          )}
        >
          {(i.status === "QUEUED" || i.status === "RUNNING") && <Spinner />}
          <span className="font-medium">{formatNumber(i.orderCount)} pedidos</span>
          <span className="text-ink-soft">
            {i.status === "FAILED" ? i.error : i.status === "DONE" ? "Etiquetas e DANFEs na impressão em massa" : (i.step ?? "Na fila…")}
          </span>
          <Link href={`/massa/${i.batchId}`} className="ml-auto text-action hover:underline">
            Abrir impressão
          </Link>
        </div>
      ))}
    </div>
  );
}

/** Lista com caixinhas (como os filtros da UpSeller): marca, clica em Salvar. */
function MultiSelect({
  label,
  options,
  value,
  onChange,
  searchable = true,
}: {
  label: string;
  options: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  searchable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(value);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    setDraft(value);
    setQ("");
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open, value]);
  const shown = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()));
  const names = options.filter((o) => value.includes(o.id)).map((o) => o.label);
  const all = shown.length > 0 && shown.every((o) => draft.includes(o.id));
  return (
    <div ref={ref} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!options.length}
        aria-expanded={open}
        className={cx(inputClass, "flex items-center gap-2 text-left", value.length ? "border-action" : "text-ink-soft")}
      >
        <span className="min-w-0 flex-1 truncate">{value.length ? (names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`) : label}</span>
        <ChevronDown className="size-4 shrink-0 text-ink-faint" aria-hidden />
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-full min-w-[240px] rounded-lg border border-line bg-surface p-2 shadow-xl">
          {searchable && options.length > 6 && (
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" className="mb-2 h-8 text-sm" autoFocus />
          )}
          <div className="max-h-64 overflow-auto">
            <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm font-medium hover:bg-paper">
              <input
                type="checkbox"
                checked={all}
                onChange={() => setDraft(all ? draft.filter((d) => !shown.some((o) => o.id === d)) : [...new Set([...draft, ...shown.map((o) => o.id)])])}
                className="size-4"
              />
              Todos
            </label>
            {shown.map((o) => (
              <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-paper">
                <input
                  type="checkbox"
                  checked={draft.includes(o.id)}
                  onChange={() => setDraft((d) => (d.includes(o.id) ? d.filter((x) => x !== o.id) : [...d, o.id]))}
                  className="size-4"
                />
                <span className="truncate">{o.label}</span>
              </label>
            ))}
          </div>
          <div className="mt-2 flex justify-end gap-2 border-t border-line pt-2">
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              onClick={() => {
                onChange(draft);
                setOpen(false);
              }}
            >
              <Check className="size-3.5" aria-hidden /> Salvar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

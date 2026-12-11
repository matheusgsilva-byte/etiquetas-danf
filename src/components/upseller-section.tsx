"use client";

import { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, PlugZap, RefreshCw } from "lucide-react";
import { api } from "@/lib/client/api";
import { formatNumber } from "@/lib/format";
import { Alert, Button, Card, cx, Spinner } from "./ui";

interface Row {
  orderCount: number;
  amount: number;
  validOrders: number;
  validSales: number;
  canceledOrders: number;
  canceledSales: number;
  customers: number;
}
type Summary =
  | { configured: false; missing: string[] }
  | {
      configured: true;
      range: { begin: string; end: string };
      byDate: (Row & { date: string })[];
      previous: (Row & { date: string })[];
      byShop: (Row & { shopId: number; shopName: string; platform: string })[];
      topSkus: {
        total: number;
        list: { sku: string; productName: string; productImg: string | null; shopName: string | null; platform: string | null; validOrders: number; sales: number }[];
      };
      unsold: { total: number; list: { sku: string; title?: string; unsaleableDay?: number; saleCount?: number }[] };
      error: string | null;
    };

const brl = (n: number, compact = false) =>
  n.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: compact ? 0 : 2,
    ...(compact && n >= 100_000 ? { notation: "compact" as const, maximumFractionDigits: 1 } : {}),
  });

const PLATFORM: Record<string, string> = {
  shopee: "Shopee",
  tiktok: "TikTok Shop",
  mercado: "Mercado Livre",
  shein: "Shein",
  kwai: "Kwai",
  amazon: "Amazon",
  magalu: "Magalu",
  aliexpress: "AliExpress",
};
const platformName = (p: string | null) => (p ? (PLATFORM[p.toLowerCase()] ?? p) : "");

const sum = (rows: Row[], k: keyof Row) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);

function Delta({ now, before }: { now: number; before: number }) {
  if (!before) return null;
  const pct = ((now - before) / before) * 100;
  const up = pct >= 0;
  return (
    <span className={cx("inline-flex items-center gap-0.5 text-xs font-medium", up ? "text-ok" : "text-danger")}>
      {up ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
      {Math.abs(pct).toFixed(1).replace(".", ",")}% vs. semana anterior
    </span>
  );
}

function Figure({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="glass rounded-xl border border-line px-5 py-4">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="figure mt-1 text-3xl font-semibold">{value}</p>
      <div className="mt-0.5 min-h-4">{children}</div>
    </div>
  );
}

const weekday = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit" }).replace(".", "");

export function UpsellerSection() {
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [allShops, setAllShops] = useState(false);

  const fetchData = () => {
    setLoading(true);
    api<Summary>("/api/upseller/summary")
      .then((d) => {
        setData(d);
        setError(null);
        setUpdatedAt(new Date());
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchData();
    const t = setInterval(fetchData, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  if (!data) {
    return (
      <section className="glass flex items-center justify-center rounded-2xl border border-line py-12" aria-label="Vendas na UpSeller">
        {error ? <Alert tone="danger">{error}</Alert> : <Spinner className="size-6" />}
      </section>
    );
  }

  if (!data.configured) {
    return (
      <Card title="Vendas na UpSeller">
        <div className="space-y-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <PlugZap className="size-4 text-tape" aria-hidden /> Falta configurar a conexão
          </p>
          <p className="text-ink-soft">
            No Railway, abra o serviço do site, aba Variables, e crie: {data.missing.join(", ")}. Os valores ficam na UpSeller em Plataforma Aberta → API /
            MCP (conta principal).
          </p>
        </div>
      </Card>
    );
  }

  const valid = sum(data.byDate, "validOrders");
  const prevValid = sum(data.previous, "validOrders");
  const sales = sum(data.byDate, "validSales");
  const prevSales = sum(data.previous, "validSales");
  const canceled = sum(data.byDate, "canceledOrders");
  const orders = sum(data.byDate, "orderCount");
  const customers = sum(data.byDate, "customers");
  const maxDay = Math.max(1, ...data.byDate.map((d) => d.validSales));
  const shops = allShops ? data.byShop : data.byShop.slice(0, 10);
  const maxShop = Math.max(1, ...data.byShop.map((s) => s.validSales));
  const fmtRange = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

  return (
    <section className="space-y-4" aria-label="Vendas na UpSeller">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Vendas na UpSeller</h2>
          <p className="text-sm text-ink-soft">
            Últimos 7 dias ({fmtRange(data.range.begin)} a {fmtRange(data.range.end)}), todas as lojas
            {updatedAt && ` · atualizado às ${updatedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={fetchData} loading={loading}>
          {!loading && <RefreshCw className="size-4" aria-hidden />} Atualizar
        </Button>
      </div>

      {data.error && <Alert tone="warn">{data.error}</Alert>}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Figure label="Faturamento válido" value={brl(sales, true)}>
          <Delta now={sales} before={prevSales} />
        </Figure>
        <Figure label="Pedidos válidos" value={formatNumber(valid)}>
          <Delta now={valid} before={prevValid} />
        </Figure>
        <Figure label="Ticket médio por cliente" value={brl(customers ? sum(data.byDate, "amount") / customers : 0)}>
          <span className="text-xs text-ink-faint">{formatNumber(customers)} clientes</span>
        </Figure>
        <Figure label="Cancelados" value={formatNumber(canceled)}>
          <span className="text-xs text-ink-faint">
            {orders ? ((canceled / orders) * 100).toFixed(1).replace(".", ",") : "0"}% dos pedidos · {brl(sum(data.byDate, "canceledSales"), true)}
          </span>
        </Figure>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card title="Faturamento por dia">
          <div className="flex h-60 items-end gap-1.5 sm:gap-2" role="img" aria-label="Faturamento válido por dia">
            {data.byDate.map((d) => {
              const today = d.date === data.range.end;
              return (
                <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="figure text-[10px] leading-tight text-ink-soft sm:text-[11px]">
                    {(d.validSales / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil
                  </span>
                  <div
                    className={cx(
                      "w-full rounded-t-md",
                      today ? "border border-dashed border-action/70 bg-action/15" : "bg-gradient-to-t from-action/30 to-action",
                    )}
                    style={{ height: `${Math.max(3, (d.validSales / maxDay) * 76)}%` }}
                    title={`${brl(d.validSales)} · ${formatNumber(d.validOrders)} pedidos válidos`}
                  />
                  <span className="text-center text-[11px] leading-tight text-ink-faint capitalize">
                    {today ? "hoje" : weekday(d.date)}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-xs text-ink-faint">Valores em reais. Hoje ainda está em andamento.</p>
        </Card>

        <Card
          title="Lojas"
          description={`${data.byShop.length} lojas, ordenadas por faturamento`}
          actions={
            data.byShop.length > 10 && (
              <Button variant="ghost" size="sm" onClick={() => setAllShops((v) => !v)}>
                {allShops ? "Ver 10 maiores" : `Ver todas (${data.byShop.length})`}
              </Button>
            )
          }
          bodyClassName="px-5 py-2"
        >
          <ul className="divide-y divide-line">
            {shops.map((s) => (
              <li key={s.shopId} className="py-2">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{s.shopName}</span>{" "}
                    <span className="text-xs text-ink-faint">{platformName(s.platform)}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="figure font-semibold">{brl(s.validSales, true)}</span>
                    <span className="ml-2 text-xs text-ink-faint">{formatNumber(s.validOrders)} ped.</span>
                  </span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-line">
                  <div className="h-full rounded-full bg-glow" style={{ width: `${(s.validSales / maxShop) * 100}%` }} />
                </div>
              </li>
            ))}
            {shops.length === 0 && <li className="py-3 text-sm text-ink-faint">Sem vendas no período.</li>}
          </ul>
        </Card>
      </div>

      <Card title="Mais vendidos na semana" description="Por SKU, somando as lojas" bodyClassName="px-5 py-2">
        <ol className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
          {data.topSkus.list.map((p, i) => (
            <li key={`${p.sku}-${i}`} className="flex items-center gap-3 border-b border-line py-2.5 last:border-0">
              <span className="figure w-6 shrink-0 text-right text-lg font-semibold text-ink-faint">{i + 1}</span>
              <span className="size-12 shrink-0 overflow-hidden rounded-md border border-line bg-white">
                {p.productImg && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.productImg.replace(/^http:/, "https:")} alt="" loading="lazy" className="size-full object-cover" referrerPolicy="no-referrer" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium" title={p.productName}>
                  {p.productName}
                </span>
                <span className="block truncate text-xs text-ink-faint">
                  {p.sku || "sem SKU"}
                  {p.shopName ? ` · ${p.shopName}` : p.platform ? ` · ${platformName(p.platform)}` : ""}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="figure block font-semibold">{formatNumber(p.validOrders)}</span>
                <span className="text-xs text-ink-faint">{brl(p.sales, true)}</span>
              </span>
            </li>
          ))}
        </ol>
      </Card>

      {data.unsold.total > 0 && (
        <Card title="Produtos parados" description="Sem vendas relevantes nos últimos 30 dias">
          <ul className="space-y-1.5 text-sm">
            {data.unsold.list.map((u) => (
              <li key={u.sku} className="flex justify-between gap-3">
                <span className="truncate">{u.title ?? u.sku}</span>
                <span className="shrink-0 text-ink-faint">{u.unsaleableDay ? `${u.unsaleableDay} dias` : ""}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

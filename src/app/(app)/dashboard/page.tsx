"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Boxes, Download, Inbox, Layers } from "lucide-react";
import { JobStatusBadge } from "@/components/badges";
import { Alert, Badge, ButtonLink, Card, cx, EmptyState, ProgressBar, Spinner } from "@/components/ui";
import { api } from "@/lib/client/api";
import { formatDateTime, formatDuration, formatNumber, plural } from "@/lib/format";
import { fixBrokenWords } from "@/lib/pdf/sku";
import type { JobDto } from "@/lib/serializers";

interface Dashboard {
  days: number;
  totals: {
    filesImported: number;
    labelsIdentified: number;
    labelsPrinted: number;
    labelsDiscarded: number;
    pagesGenerated: number;
    pdfsGenerated: number;
    avgDurationMs: number | null;
    activeJobs: number;
  };
  daily: { date: string; labels: number }[];
  recent: (JobDto & { batchName: string })[];
  today: { labels: number; printed: number; massOpen: number };
  duplicatesBlocked: number;
  topProducts: { lotKey: string; count: number; description: string | null; variation: string | null; quantity: number | null }[];
  byStore: { store: string; count: number }[];
  mass: MassSummary;
}

interface MassSummary {
  pendingOrders: number;
  machineOrders: number;
  unifiedOrders: number;
  pendingLots: number;
  rule: { threshold: number; countBy: "VARIATION" | "PRODUCT" };
  printedToday: number;
  lotsPrintedToday: number;
  nextLots: {
    batchId: string;
    batchName: string;
    key: string;
    count: number;
    description: string | null;
    sku: string | null;
    variation: string | null;
    quantity: number | null;
    mixed: boolean;
  }[];
  batches: { id: string; name: string; updatedAt: string; orders: number; printed: number; lots: number; lotsPrinted: number; generating: boolean }[];
}

/** Fila da máquina de embalar: o que falta imprimir e o que já saiu hoje. */
function MachinePanel({ mass }: { mass: MassSummary }) {
  return (
    <section className="space-y-4" aria-label="Máquina de embalar">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Máquina de embalar</h2>
          <p className="text-sm text-ink-soft">Impressões em massa dos últimos 7 dias</p>
        </div>
        <ButtonLink href="/massa" size="sm">
          <Boxes className="size-4" aria-hidden /> Nova impressão em massa
        </ButtonLink>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <TodayFigure
          label="Pedidos a imprimir"
          value={mass.pendingOrders}
          note={`${formatNumber(mass.machineOrders)} na máquina · ${formatNumber(mass.unifiedOrders)} no PDF unificado`}
        />
        <TodayFigure
          label="Tamanhos para a máquina"
          value={mass.pendingLots}
          note={`${mass.rule.countBy === "PRODUCT" ? "produtos" : "variações"} com mais de ${mass.rule.threshold} pedidos`}
        />
        <TodayFigure label="Páginas impressas hoje" value={mass.printedToday} note="pela impressão em massa" />
        <TodayFigure label="Lotes impressos hoje" value={mass.lotsPrintedToday} note="enviados para a máquina" />
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card title="Próximos lotes da máquina" description="Maiores primeiro: rendem mais na máquina" bodyClassName="px-5 py-1">
          {mass.nextLots.length === 0 ? (
            <EmptyState icon={<Boxes className="size-7" />} title="Nenhum lote esperando a máquina">
              Envie os PDFs da UpSeller na Impressão em massa para montar a fila.
            </EmptyState>
          ) : (
            <ol className="divide-y divide-line">
              {mass.nextLots.map((l) => (
                <li key={`${l.batchId}-${l.key}`}>
                  <Link href={`/massa/${l.batchId}`} className="flex items-center gap-4 py-3 hover:opacity-90">
                    <span className={cx("figure w-14 shrink-0 text-right text-3xl font-semibold", l.mixed ? "text-tape-ink" : "text-action")}>
                      {formatNumber(l.count)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium" title={l.description ?? undefined}>
                        {l.mixed ? "Pedidos com itens diferentes (manual)" : (l.description ?? l.sku ?? "Produto")}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        {!l.mixed && l.variation && <Badge tone="info">{l.variation}</Badge>}
                        {!l.mixed && l.quantity != null && l.quantity > 1 && <Badge tone="warn">×{l.quantity} · cada pedido leva {l.quantity}</Badge>}
                        <span className="truncate text-xs text-ink-faint">{l.batchName}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title="Em andamento" description="Quanto de cada impressão já saiu" bodyClassName="px-5 py-1">
          {mass.batches.length === 0 ? (
            <p className="py-4 text-sm text-ink-faint">Nenhuma impressão em massa com pedidos pendentes.</p>
          ) : (
            <ul className="divide-y divide-line">
              {mass.batches.map((b) => {
                const pct = b.orders ? (b.printed / b.orders) * 100 : 0;
                return (
                  <li key={b.id}>
                    <Link href={`/massa/${b.id}`} className="block py-3 hover:opacity-90">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate font-medium">{b.name}</span>
                        <span className="figure shrink-0 font-semibold">{Math.round(pct)}%</span>
                      </div>
                      <div className="mt-1.5">
                        <ProgressBar value={pct} tone={pct >= 100 ? "ok" : "action"} label={`Impresso de ${b.name}`} />
                      </div>
                      <p className="mt-1 text-xs text-ink-faint">
                        {formatNumber(b.printed)} de {formatNumber(b.orders)} pedidos · {b.lotsPrinted} de {b.lots} lotes
                        {b.generating && " · gerando PDF"}
                      </p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </section>
  );
}

function TodayFigure({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="glass rounded-xl border border-line px-5 py-4">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="figure mt-1 text-4xl font-semibold">{formatNumber(value)}</p>
      <p className="text-xs text-ink-faint">{note}</p>
    </div>
  );
}

function PeriodFigure({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3">
      <p className="text-xs text-ink-faint">{label}</p>
      <p className="figure text-xl font-semibold">{value}</p>
    </div>
  );
}

const todayLabel = () =>
  new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" });

export default function DashboardPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const fetchData = () =>
      api<Dashboard>(`/api/dashboard?days=${days}`)
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e) => alive && setError(e.message));
    fetchData();
    const t = setInterval(fetchData, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [days]);

  const maxDaily = Math.max(1, ...(data?.daily.map((d) => d.labels) ?? [1]));
  const maxTop = Math.max(1, ...(data?.topProducts.map((p) => p.count) ?? [1]));
  const maxStore = Math.max(1, ...(data?.byStore.map((s) => s.count) ?? [1]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold sm:text-[28px]">Painel da expedição</h1>
          <p className="mt-1 text-ink-soft first-letter:uppercase">{todayLabel()}</p>
        </div>
      </div>

      {/* Atalhos das duas formas de imprimir */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Link
          href="/massa"
          className="group relative overflow-hidden rounded-2xl border border-action/40 bg-night p-6 text-white shadow-[0_24px_60px_-30px_var(--color-action)] transition-colors hover:border-action"
        >
          <div
            className="pointer-events-none absolute inset-0 opacity-60"
            style={{ background: "radial-gradient(500px 220px at 100% 0%, rgb(56 208 242 / 0.25), transparent 70%)" }}
            aria-hidden
          />
          <Boxes className="relative size-8 text-[#38d0f2]" aria-hidden />
          <p className="relative mt-4 font-display text-xl font-semibold">Impressão em massa</p>
          <p className="relative mt-1 max-w-md text-white/70">
            Pedidos iguais agrupados por produto, tamanho e quantidade, prontos para a máquina de embalar.
          </p>
          {data && data.today.massOpen > 0 && (
            <p className="relative mt-4 inline-flex rounded-full bg-white/10 px-3 py-1 text-sm">
              {plural(data.today.massOpen, "impressão em andamento", "impressões em andamento")}
            </p>
          )}
        </Link>
        <Link href="/unificar" className="glass group rounded-2xl border border-line p-6 transition-colors hover:border-action/60">
          <Layers className="size-8 text-action" aria-hidden />
          <p className="mt-4 font-display text-xl font-semibold">Unificador de etiquetas</p>
          <p className="mt-1 max-w-md text-ink-soft">Junte PDFs de vários marketplaces num só arquivo, na ordem que quiser.</p>
        </Link>
      </div>

      {data && <MachinePanel mass={data.mass} />}

      <div className="flex flex-wrap items-end justify-between gap-3 pt-2">
        <div>
          <h2 className="text-xl font-semibold">Expedição no LabelHub</h2>
          <p className="text-sm text-ink-soft">Etiquetas lidas e impressas pelo sistema</p>
        </div>
        <div className="inline-flex rounded-lg border border-line p-0.5 text-sm" role="tablist" aria-label="Período">
          {[0, 7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              role="tab"
              aria-selected={days === d}
              onClick={() => setDays(d)}
              className={cx("h-8 rounded-md px-3", days === d ? "bg-ink text-paper" : "text-ink-soft hover:text-ink")}
            >
              {d === 0 ? "Hoje" : `${d} dias`}
            </button>
          ))}
        </div>
      </div>

      {error && <Alert tone="danger">{error}</Alert>}
      {!data ? (
        <div className="flex justify-center py-16">
          <Spinner className="size-6" />
        </div>
      ) : (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Hoje">
            <TodayFigure label="Etiquetas lidas hoje" value={data.today.labels} note="dos PDFs enviados" />
            <TodayFigure label="Etiquetas impressas hoje" value={data.today.printed} note="em PDFs gerados" />
            <TodayFigure
              label="DANFE repetidas barradas"
              value={data.duplicatesBlocked}
              note={data.days === 0 ? "hoje" : `nos últimos ${data.days} dias`}
            />
          </section>

          <div className="glass grid grid-cols-2 divide-line rounded-xl border border-line sm:grid-cols-3 lg:grid-cols-5 lg:divide-x">
            <PeriodFigure label="Arquivos enviados" value={formatNumber(data.totals.filesImported)} />
            <PeriodFigure label="Etiquetas lidas" value={formatNumber(data.totals.labelsIdentified)} />
            <PeriodFigure label="Etiquetas impressas" value={formatNumber(data.totals.labelsPrinted)} />
            <PeriodFigure label="PDFs gerados" value={formatNumber(data.totals.pdfsGenerated)} />
            <PeriodFigure label="Tempo médio por PDF" value={formatDuration(data.totals.avgDurationMs)} />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <Card title={data.days === 0 ? "Etiquetas impressas hoje, por hora" : "Etiquetas impressas por dia"}>
              {data.totals.labelsPrinted === 0 ? (
                <EmptyState icon={<Inbox className="size-7" />} title="Nenhum PDF gerado no período" />
              ) : (
                <div className="flex h-52 items-end gap-[3px]" role="img" aria-label="Gráfico de etiquetas impressas por dia">
                  {data.daily.map((d) => (
                    <div key={d.date} className="group relative flex h-full flex-1 items-end">
                      <div
                        className={cx("w-full rounded-t-[3px]", d.labels ? "bg-gradient-to-t from-action/40 to-action" : "bg-line")}
                        style={{ height: d.labels ? `${Math.max(4, (d.labels / maxDaily) * 100)}%` : 2 }}
                      />
                      <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs whitespace-nowrap text-paper group-hover:block">
                        {data.days === 0 ? d.date : new Date(`${d.date}T12:00:00`).toLocaleDateString("pt-BR")}: {formatNumber(d.labels)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {data.days === 0 && data.totals.labelsPrinted > 0 && (
                <div className="mt-1.5 flex gap-[3px]" aria-hidden>
                  {data.daily.map((d, i) => (
                    <span key={d.date} className="flex-1 text-center text-[10px] text-ink-faint">
                      {i % 3 === 0 || i === data.daily.length - 1 ? d.date : ""}
                    </span>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Produtos que mais saem" description="Pedidos iguais no período">
              {data.topProducts.length === 0 ? (
                <p className="text-sm text-ink-faint">Aparecem aqui depois do primeiro envio de DANFEs.</p>
              ) : (
                <ol className="space-y-3">
                  {data.topProducts.map((p) => (
                    <li key={p.lotKey}>
                      <div className="flex items-end justify-between gap-3 text-sm">
                        <span className="min-w-0" title={p.description ?? p.lotKey}>
                          <span className="block truncate">{p.description ?? p.lotKey.split("|")[0]}</span>
                          <span className="block truncate text-xs text-action">
                            {p.variation ? fixBrokenWords(p.variation) : ""}
                          </span>
                        </span>
                        <span className="figure shrink-0 text-base font-semibold">{formatNumber(p.count)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-line">
                        <div className="h-full rounded-full bg-action" style={{ width: `${(p.count / maxTop) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card title="Pedidos por loja" description="Pelo código no fim do SKU">
              {data.byStore.length === 0 ? (
                <p className="text-sm text-ink-faint">Sem etiquetas no período.</p>
              ) : (
                <ul className="space-y-3">
                  {data.byStore.map((s) => (
                    <li key={s.store}>
                      <div className="flex justify-between text-sm">
                        <span>{s.store}</span>
                        <span className="figure font-semibold">{formatNumber(s.count)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-line">
                        <div className="h-full rounded-full bg-glow" style={{ width: `${(s.count / maxStore) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card
              title="Últimos PDFs"
              actions={
                <ButtonLink href="/historico" variant="ghost" size="sm">
                  Histórico
                </ButtonLink>
              }
              bodyClassName="px-5 py-1"
            >
              {data.recent.length === 0 ? (
                <EmptyState title="Nenhum PDF ainda" />
              ) : (
                <ul className="divide-y divide-line">
                  {data.recent.slice(0, 6).map((j) => (
                    <li key={j.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <Link href={`/historico/${j.id}`} className="block truncate text-sm font-medium hover:underline">
                          {j.batchName}
                        </Link>
                        <span className="text-xs text-ink-faint">
                          {formatDateTime(j.queuedAt)}
                          {j.status === "COMPLETED" && ` · ${plural(j.labelsIncluded ?? 0, "etiqueta", "etiquetas")}`}
                        </span>
                        {(j.status === "PROCESSING" || j.status === "QUEUED") && (
                          <div className="mt-1 w-28">
                            <ProgressBar value={j.progress} />
                          </div>
                        )}
                      </div>
                      {j.downloadable ? (
                        <a
                          href={`/api/jobs/${j.id}/download`}
                          className="inline-flex shrink-0 rounded-md p-2 text-ink-soft hover:bg-raised hover:text-ink"
                          aria-label={`Baixar ${j.outputName}`}
                        >
                          <Download className="size-4" />
                        </a>
                      ) : (
                        <JobStatusBadge status={j.status} />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

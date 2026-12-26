"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, ChevronRight, ClipboardList, Download, Eye, Layers, Lock, PackageOpen, Pencil, Printer, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, uploadWithProgress } from "@/lib/client/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { compact, countOrders, groupLots, matchesDocFilter, MIXED_LOT, pendingOrdersOnly, type DocFilter } from "@/lib/lots";
import { buildPickList, rowPieces, sizeTotals, type MachineRule } from "@/lib/picking";
import { fixBrokenWords } from "@/lib/pdf/sku";
import { MASS_MARKETPLACES } from "@/lib/mass-marketplace";
import { compareVariations, variationParts, withKit } from "@/lib/size-order";
import { LIMITS } from "@/lib/plans";
import { JobProgress } from "../job-result";
import { Alert, Badge, Button, buttonClass, Card, cx, EmptyState, Input, Modal, Select, Spinner, Toggle, useToast } from "../ui";
import { Dropzone } from "../unify/dropzone";
import { FilesTable } from "../unify/files-table";
import type { BatchDetail, JobDto, LabelDto, UploadItem } from "../unify/types";

const UPLOAD_CONCURRENCY = 3;
type SortBy = "SIZE" | "PRODUCT" | "SKU";

/** Ordem por SKU com números em ordem natural (KIT 3 < KIT 6 < KIT 9; 2A4 < 4A6 < 6A8 < 8A10). */
/** Variações na ordem natural: kit (unidades), tamanho (P, M, G, GG… / 2 a 4, 4 a 6…), SKU. */
const bySku = (a: LotView, b: LotView) => compareVariations(a.first, b.first);

/** Chave para comparar textos (sem acentos, espaços e maiúsculas). */
const norm = (s: string | null | undefined) => (s ? compact(s) : "");

/** Opções de um filtro: valor normalizado, texto exibido e total de pedidos. */
function optionsOf(lots: LotView[], pick: (l: LotView) => (string | null | undefined)[]) {
  const map = new Map<string, { label: string; orders: number }>();
  for (const l of lots) {
    for (const raw of new Set(pick(l))) {
      if (!raw) continue;
      const k = norm(raw);
      const cur = map.get(k);
      if (cur) cur.orders += l.orders;
      else map.set(k, { label: raw, orders: l.orders });
    }
  }
  return [...map.entries()]
    .map(([value, o]) => ({ value, ...o }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true }));
}
type Show = "TODO" | "PRINTED" | "ALL";

/** Impressão do lote pelas páginas: impresso quando todo pedido já saiu num PDF. */
/** Quando cada pedido saiu num PDF (qualquer página dele, em qualquer grupo). */
function orderPrintedMap(labels: LabelDto[]) {
  const m = new Map<string, string>();
  for (const l of labels) {
    if (!l.printedAt) continue;
    const k = l.orderRef ?? l.id;
    const at = String(l.printedAt);
    const cur = m.get(k);
    if (!cur || at > cur) m.set(k, at);
  }
  return m;
}

function printedInfo(labels: LabelDto[], printed: Map<string, string>) {
  const byOrder = new Map<string, string | null>();
  for (const l of labels) {
    const k = l.orderRef ?? l.id;
    byOrder.set(k, printed.get(k) ?? null);
  }
  const dates = [...byOrder.values()];
  const printedOrders = dates.filter(Boolean).length;
  return {
    printedOrders,
    printedAt: printedOrders === dates.length && dates.length ? dates.sort().at(-1)! : null,
  };
}

interface LotView {
  printedOrders: number;
  key: string;
  labels: LabelDto[];
  orders: number;
  hasLabel: boolean;
  hasDoc: boolean;
  first: LabelDto;
  mixed: boolean;
  stores: string[];
  printedAt: string | null;
}

/** Situação de impressão de um conjunto de pedidos. */
function PrintStatus({
  orders,
  printed,
  printedAt,
  onUnprint,
  disabled,
}: {
  orders: number;
  printed: number;
  printedAt: string | null;
  onUnprint?: () => void;
  disabled?: boolean;
}) {
  const unmark = onUnprint && printed > 0 && (
    <button
      type="button"
      onClick={onUnprint}
      disabled={disabled}
      className="mt-0.5 block text-[11px] text-ink-faint underline-offset-2 hover:text-action hover:underline disabled:opacity-50"
    >
      Desmarcar impresso
    </button>
  );
  if (printedAt && printed >= orders) {
    return (
      <span className="flex items-start gap-1 text-xs leading-tight text-ok">
        <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          Impresso
          <span className="block tabular-nums">{formatDateTime(printedAt)}</span>
          {unmark}
        </span>
      </span>
    );
  }
  if (printed > 0) {
    return (
      <span className="text-xs whitespace-nowrap text-tape-ink">
        {printed} de {orders} impressos
        {unmark}
      </span>
    );
  }
  return <span className="text-xs whitespace-nowrap text-ink-faint">Não impresso</span>;
}

/** Caixa de seleção com estado "parcial" (produto com algumas variações marcadas). */
function TriCheckbox({
  checked,
  partial,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  partial?: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!partial && !checked;
  }, [partial, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      disabled={disabled}
      className="size-[18px] shrink-0 accent-[var(--color-action)]"
      aria-label={label}
    />
  );
}

/** Campo de número que deixa apagar e digitar de novo (só aplica quando o valor é válido). */
function NumberInput({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(n) && n >= 1) onChange(n);
      }}
      onBlur={() => setDraft(String(value))}
      onFocus={(e) => e.target.select()}
      className="h-9 w-16 rounded-md border border-line-strong bg-raised px-2 text-center text-base font-semibold text-ink tabular-nums focus:border-action focus:outline-none"
      aria-label={label}
    />
  );
}

interface ProductGroup {
  key: string;
  title: string;
  lots: LotView[];
  orders: number;
  printed: number;
  printedAt: string | null;
  stores: string[];
  thumb: string | null;
}

/** Linha do produto (pai) com as variações (filhos) ao abrir. */
function ProductRow({
  group,
  open,
  onToggle,
  selected,
  onSelect,
  onPrint,
  onUnprint,
  printingKeys,
  disabled,
}: {
  group: ProductGroup;
  open: boolean;
  onToggle: () => void;
  selected: Set<string>;
  onSelect: (keys: string[], v: boolean) => void;
  onPrint: (keys: string[]) => void;
  onUnprint: (keys: string[]) => void;
  printingKeys: string[] | null;
  disabled: boolean;
}) {
  const keys = group.lots.map((l) => l.key);
  const nSel = keys.filter((k) => selected.has(k)).length;
  const printing = !!printingKeys && keys.some((k) => printingKeys.includes(k));
  return (
    <li className={cx("glass overflow-hidden rounded-xl border", nSel ? "border-action/70" : "border-line", printing && "scanline")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:flex-nowrap">
        <TriCheckbox
          checked={nSel === keys.length}
          partial={nSel > 0}
          onChange={(v) => onSelect(keys, v)}
          disabled={disabled}
          label={`Selecionar todas as variações de ${group.title}`}
        />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 basis-[calc(100%-3rem)] items-center gap-3 text-left sm:basis-auto"
        >
          <ChevronRight className={cx("size-5 shrink-0 text-ink-faint transition-transform", open && "rotate-90 text-action")} aria-hidden />
          <span className="hidden h-14 w-10 shrink-0 overflow-hidden rounded border border-line bg-white sm:block">
            {group.thumb && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={group.thumb} alt="" loading="lazy" className="size-full object-contain" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] leading-snug font-medium">{group.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-faint">
              <Badge tone="info">{plural(group.lots.length, "variação", "variações")}</Badge>
              {group.stores.map((st) => (
                <Badge key={st} tone="neutral">
                  {st}
                </Badge>
              ))}
            </span>
          </span>
        </button>
        <div className="ml-auto flex items-center gap-4 pl-8 sm:pl-0">
          <div className="min-w-14 text-right">
            <span className="figure block text-3xl leading-none font-semibold">{formatNumber(group.orders)}</span>
            <span className="text-xs text-ink-faint">{group.orders === 1 ? "pedido" : "pedidos"}</span>
          </div>
          <div className="hidden w-32 shrink-0 md:block">
            <PrintStatus
              orders={group.orders}
              printed={group.printed}
              printedAt={group.printedAt}
              onUnprint={() => onUnprint(keys)}
              disabled={disabled}
            />
          </div>
          {/* Imprime pela variação; o pai só imprime quando o produto tem uma variação só. */}
          {/* Coluna de ação com largura fixa: números e situação ficam alinhados em todas as linhas. */}
          <div className={cx("shrink-0 justify-end sm:flex sm:w-[112px]", group.lots.length === 1 ? "flex" : "hidden")}>
            {group.lots.length === 1 && (
              <Button size="sm" variant={group.printedAt ? "secondary" : "primary"} onClick={() => onPrint(keys)} disabled={disabled}>
                <Printer className="size-4" aria-hidden /> Imprimir
              </Button>
            )}
          </div>
        </div>
      </div>

      {open && (
        <ul className="border-t border-line bg-paper/40">
          {group.lots.map((lot, i) => {
            const f = lot.first;
            const parts = variationParts(f.variation ? fixBrokenWords(f.variation) : null);
            const prevKit = i > 0 ? variationParts(group.lots[i - 1].first.variation).kit : undefined;
            const kitHeader = parts.kit != null && parts.kit !== prevKit;
            const multi = f.quantity != null && f.quantity > 1;
            return (
              <Fragment key={lot.key}>
              {kitHeader && (
                <li className="border-b border-line bg-paper/60 py-2.5 pl-11 text-[15px] font-semibold text-ink">
                  Kit com {plural(parts.kit!, "unidade", "unidades")}
                </li>
              )}
              <li
                className={cx(
                  "flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line py-2.5 pr-4 pl-11 last:border-0 sm:flex-nowrap",
                  selected.has(lot.key) && "bg-action-soft/60",
                  multi && "border-l-4 border-l-tape bg-tape-soft/40 pl-10",
                )}
              >
                <TriCheckbox
                  checked={selected.has(lot.key)}
                  onChange={(v) => onSelect([lot.key], v)}
                  disabled={disabled}
                  label={`Selecionar ${f.variation ?? "variação"}`}
                />
                <span
                  className={cx(
                    "relative grid h-10 min-w-12 shrink-0 place-items-center rounded-lg px-2 text-lg font-bold",
                    parts.size ? "bg-action-soft text-action" : "bg-line/60 text-ink-faint",
                  )}
                  title={f.variation ?? undefined}
                >
                  {parts.size ?? "—"}
                  {multi && (
                    <span className="absolute -top-2 -right-2.5 rounded-full border-2 border-raised bg-tape px-1.5 text-xs leading-5 font-bold text-ink">
                      ×{f.quantity}
                    </span>
                  )}
                </span>
                <div className="min-w-0 flex-1 basis-[calc(100%-7rem)] sm:basis-auto">
                  <p className="text-[15px] font-medium">
                    {parts.age ?? (parts.size ? parts.rest || `Tamanho ${parts.size}` : f.variation ? fixBrokenWords(f.variation) : "Sem variação")}
                  </p>
                  {multi && (
                    // Pedido com 2+ do mesmo item: embala junto, por isso é um lote à parte.
                    <p className="mt-0.5 text-sm font-semibold text-tape-ink">
                      Cada pedido leva {f.quantity} deste item · embale os {f.quantity} juntos
                    </p>
                  )}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-faint">
                    {parts.age && parts.rest && <span>{parts.rest}</span>}
                    {f.sku && <span className="break-all">SKU {f.sku}</span>}
                    {lot.stores.length > 0 && <span>{lot.stores.join(", ")}</span>}
                    {lot.hasLabel && lot.hasDoc && <span className="text-ok">Etiqueta + DANFE</span>}
                  </p>
                </div>
                <div className="ml-auto flex items-center gap-4">
                  <div className="min-w-14 text-right">
                    <span className="figure block text-xl leading-none font-semibold">{formatNumber(lot.orders)}</span>
                    <span className="text-[11px] text-ink-faint">{lot.orders === 1 ? "pedido" : "pedidos"}</span>
                  </div>
                  <div className="hidden w-32 shrink-0 md:block">
                    <PrintStatus
                      orders={lot.orders}
                      printed={lot.printedOrders}
                      printedAt={lot.printedAt}
                      onUnprint={() => onUnprint([lot.key])}
                      disabled={disabled}
                    />
                  </div>
                  <div className={cx("shrink-0 justify-end sm:flex sm:w-[112px]", group.lots.length > 1 ? "flex" : "hidden")}>
                    {group.lots.length > 1 && (
                      <Button
                        size="sm"
                        variant={lot.printedOrders >= lot.orders ? "secondary" : "primary"}
                        onClick={() => onPrint([lot.key])}
                        disabled={disabled}
                      >
                        <Printer className="size-4" aria-hidden /> Imprimir
                      </Button>
                    )}
                  </div>
                </div>
              </li>
              </Fragment>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Hora curta: "Hoje, 21:12", "Ontem, 18:40" ou "12/12, 09:05". */
function shortWhen(d: string | Date) {
  const at = new Date(d);
  const time = at.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => x.toLocaleDateString("pt-BR");
  const now = new Date();
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(at) === day(now)) return `Hoje, ${time}`;
  if (day(at) === day(yesterday)) return `Ontem, ${time}`;
  return `${at.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}, ${time}`;
}

const DOC_LABEL = { ALL: "Intercalado", LABEL: "Só etiquetas", DOC: "Só DANFE" } as const;

function JobRow({ job }: { job: JobDto }) {
  const running = job.status === "QUEUED" || job.status === "PROCESSING";
  const failed = job.status === "FAILED";
  const flat = job.settings.lotLayout === "FLAT";
  const variations = (job.settings.lotKeys ?? []).filter((k) => k !== MIXED_LOT).length;
  const pages = job.pageCount ?? job.labelsIncluded ?? 0;
  const Icon = flat ? Layers : PackageOpen;
  return (
    <li className="py-2.5">
      <div className="flex items-center gap-3">
        <span
          className={cx(
            "grid size-9 shrink-0 place-items-center rounded-lg",
            failed ? "bg-danger-soft text-danger" : flat ? "bg-glow/10 text-glow" : "bg-action-soft text-action",
          )}
          aria-hidden
        >
          <Icon className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate font-medium">
              {flat ? "PDF unificado" : `Máquina · ${plural(variations || 1, "variação", "variações")}`}
            </span>
            <span className="shrink-0 text-xs text-ink-faint tabular-nums">{shortWhen(job.finishedAt ?? job.queuedAt)}</span>
          </p>
          <p className="truncate text-xs text-ink-soft tabular-nums">
            {running ? "Gerando…" : failed ? "Falhou" : plural(pages, "página", "páginas")} · {DOC_LABEL[job.settings.docFilter ?? "ALL"]}
          </p>
        </div>
        {job.downloadable && (
          <div className="flex shrink-0 gap-1">
            <a
              href={`/api/jobs/${job.id}/download?inline=1`}
              target="_blank"
              rel="noopener"
              title="Abrir para imprimir"
              aria-label="Abrir PDF"
              className="grid size-8 place-items-center rounded-md text-ink-soft hover:bg-raised hover:text-ink"
            >
              <Eye className="size-4" aria-hidden />
            </a>
            <a
              href={`/api/jobs/${job.id}/download`}
              title="Baixar PDF"
              aria-label="Baixar PDF"
              className="grid size-8 place-items-center rounded-md text-action hover:bg-action-soft"
            >
              <Download className="size-4" aria-hidden />
            </a>
          </div>
        )}
      </div>
      {running && (
        <div className="mt-2 pl-12">
          <JobProgress job={job} />
        </div>
      )}
      {failed && job.error && <p className="mt-1 pl-12 text-xs text-danger">{job.error}</p>}
    </li>
  );
}

function JobsCard({ jobs }: { jobs: JobDto[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? jobs : jobs.slice(0, 5);
  return (
    <Card title="PDFs gerados" description={plural(jobs.length, "PDF", "PDFs")} bodyClassName="px-4 py-1">
      <ul className="divide-y divide-line">
        {shown.map((j) => (
          <JobRow key={j.id} job={j} />
        ))}
      </ul>
      {jobs.length > 5 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t border-line py-2.5 text-sm text-action hover:underline">
          {all ? "Mostrar menos" : `Ver todos (${jobs.length})`}
        </button>
      )}
    </Card>
  );
}

/** Um dos dois caminhos de impressão: quanto falta, ajustes e o botão. */
function Lane({
  tone,
  icon,
  title,
  subtitle,
  pending,
  total,
  detail,
  controls,
  actions,
  warning,
  onUnprint,
  unprintDisabled,
}: {
  onUnprint?: () => void;
  unprintDisabled?: boolean;
  tone: "action" | "glow";
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  pending: number;
  total: number;
  detail: string;
  warning?: React.ReactNode;
  controls: React.ReactNode;
  actions: React.ReactNode;
}) {
  const done = total - pending;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="glass flex flex-col rounded-2xl border border-line">
      <div className="flex items-start gap-3 px-5 pt-5">
        <span
          className={cx(
            "grid size-10 shrink-0 place-items-center rounded-xl",
            tone === "action" ? "bg-action-soft text-action" : "bg-glow/15 text-glow",
          )}
          aria-hidden
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-tight">{title}</h2>
          <p className="text-sm text-ink-soft">{subtitle}</p>
        </div>
      </div>
      <div className="flex items-end justify-between gap-4 px-5 pt-4">
        <div>
          <p className="figure text-5xl leading-none font-semibold tabular-nums">{formatNumber(pending)}</p>
          <p className="mt-1.5 text-sm text-ink-soft">
            {pending === 1 ? "pedido a imprimir" : "pedidos a imprimir"}
            <span className="text-ink-faint"> · {detail}</span>
          </p>
        </div>
        <div className="shrink-0 text-right text-xs text-ink-faint tabular-nums">
          <p>
            {formatNumber(done)} de {formatNumber(total)} impressos
          </p>
          {onUnprint && (
            // Volta os impressos para a fila (para reimprimir). Pede a senha da máquina.
            <button
              type="button"
              onClick={onUnprint}
              disabled={unprintDisabled}
              title="Os pedidos voltam para a fila, para imprimir de novo (pede a senha da máquina)"
              className="mt-0.5 inline-flex items-center gap-1 text-action hover:underline disabled:opacity-50"
            >
              <Lock className="size-3" aria-hidden /> Desmarcar impressos
            </button>
          )}
        </div>
      </div>
      <div className="mx-5 mt-3 mb-5 h-2 overflow-hidden rounded-full bg-line" aria-hidden>
        <span
          className={cx("block h-full rounded-full", tone === "action" ? "bg-action" : "bg-glow")}
          style={{ width: `${pct}%` }}
        />
      </div>
      {warning}
      <div className="mt-auto flex min-h-[72px] flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
        {controls}
        <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
      </div>
    </div>
  );
}

/** Aviso de pedidos que não saem no PDF porque falta a página do tipo escolhido. */
function MissingNote({ items, docFilter, fixed }: { items: { ref: string; key: string; text: string }[]; docFilter: DocFilter; fixed?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const what = docFilter === "LABEL" ? "etiqueta" : "DANFE/declaração";
  return (
    <div className="mx-5 mb-4 rounded-lg border border-tape bg-tape-soft px-3 py-2 text-sm">
      <p className="flex flex-wrap items-center gap-x-2">
        <AlertTriangle className="size-4 shrink-0 text-tape-ink" aria-hidden />
        <span>
          <strong>{plural(items.length, "pedido", "pedidos")} sem {what}</strong> nos PDFs enviados: não {items.length === 1 ? "sai" : "saem"} neste
          PDF.
        </span>
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-action hover:underline">
          {open ? "Esconder" : "Ver quais"}
        </button>
      </p>
      <p className="mt-0.5 text-xs text-ink-soft">
        Envie o PDF {docFilter === "LABEL" ? "de etiquetas" : "de DANFE/declaração"} desses pedidos
        {fixed ? "." : <> ou escolha {docFilter === "LABEL" ? "“Só DANFE/declaração”" : "“Só etiquetas”"} em O que imprimir.</>}
      </p>
      {open && (
        <ul className="mt-2 max-h-48 space-y-0.5 overflow-auto text-xs">
          {items.map((m) => (
            <li key={m.key} className="flex gap-2">
              <span className="shrink-0 font-medium tabular-nums select-all">{m.ref}</span>
              <span className="truncate text-ink-soft">{m.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Mudar a regra da máquina: pede a senha (ou cria a primeira, se for admin). */
function MachineSettingsModal({
  current,
  onClose,
  onSaved,
}: {
  current: { threshold: number; countBy: "VARIATION" | "PRODUCT"; hasPin: boolean };
  onClose: () => void;
  onSaved: () => void;
}) {
  const [countBy, setCountBy] = useState(current.countBy);
  const [threshold, setThreshold] = useState(current.threshold);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const creating = !current.hasPin;
  async function save() {
    setError(null);
    if (creating && pin.trim().length < 4) return setError("A senha deve ter pelo menos 4 caracteres.");
    if (creating && pin !== pin2) return setError("As senhas não são iguais.");
    if (!creating && !pin) return setError("Digite a senha.");
    setSaving(true);
    try {
      await api("/api/org/machine", {
        method: "PUT",
        json: { threshold, countBy, ...(creating ? { newPin: pin } : { pin }) },
      });
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const field = "h-10 w-full rounded-lg border border-line-strong bg-raised px-3 text-[15px] focus:border-action focus:outline-none";
  return (
    <Modal
      open
      onClose={onClose}
      title="Regra da máquina de embalar"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={save} loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <p className="text-sm text-ink-soft">Vale para todas as impressões em massa da empresa.</p>
        <div className="space-y-2">
          <p className="text-sm font-medium">Contar pedidos</p>
          <div className="inline-flex rounded-lg border border-line bg-raised p-0.5 text-sm" role="radiogroup" aria-label="Contar pedidos por">
            {(
              [
                ["VARIATION", "Por variação"],
                ["PRODUCT", "Total do produto"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={countBy === v}
                onClick={() => setCountBy(v)}
                className={cx("h-8 rounded-md px-3", countBy === v ? "bg-ink text-paper" : "text-ink-soft hover:text-ink")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          Vai para a máquina com mais de
          <NumberInput value={threshold} onChange={setThreshold} label="Limite de pedidos para a máquina" />
          pedidos
        </label>
        <div className="space-y-2 border-t border-line pt-4">
          {creating ? (
            <>
              <p className="text-sm text-ink-soft">
                Crie uma senha para esta regra. Depois, só quem souber a senha consegue mudar.
              </p>
              <input type="password" autoComplete="new-password" placeholder="Nova senha (mínimo 4 caracteres)" value={pin} onChange={(e) => setPin(e.target.value)} className={field} aria-label="Nova senha" />
              <input type="password" autoComplete="new-password" placeholder="Repita a senha" value={pin2} onChange={(e) => setPin2(e.target.value)} className={field} aria-label="Repita a senha" />
            </>
          ) : (
            <input type="password" autoComplete="off" autoFocus placeholder="Senha da máquina" value={pin} onChange={(e) => setPin(e.target.value)} className={field} aria-label="Senha da máquina" />
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="submit" hidden />
        </div>
      </form>
    </Modal>
  );
}

/** Lista de separação: o que tirar do estoque para os lotes da máquina. */
function PickListCard({ labels, rule, batchId }: { labels: LabelDto[]; rule: MachineRule; batchId: string }) {
  const [pendingOnly, setPendingOnly] = useState(true);
  // Começa recolhida: mostra só o total; "Ver lista" abre.
  const [open, setOpen] = useState(false);
  const list = useMemo(() => buildPickList(labels, rule, { pendingOnly }), [labels, rule, pendingOnly]);

  // O que já foi separado (marcado na tela), guardado neste computador.
  const storeKey = `lh-pick-${batchId}`;
  const [done, setDone] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setDone(new Set(JSON.parse(localStorage.getItem(storeKey) ?? "[]") as string[]));
    } catch {}
  }, [storeKey]);
  const toggle = (key: string) =>
    setDone((cur) => {
      const n = new Set(cur);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      try {
        localStorage.setItem(storeKey, JSON.stringify([...n]));
      } catch {}
      return n;
    });
  const clearDone = () => {
    setDone(new Set());
    try {
      localStorage.removeItem(storeKey);
    } catch {}
  };
  const allRows = list.products.flatMap((p) => p.rows);
  const doneCount = allRows.filter((r) => done.has(r.key)).length;

  return (
    <section className="glass rounded-2xl border border-line" aria-label="Lista de separação">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          disabled={!list.products.length}
          className="flex min-w-[220px] flex-1 items-center gap-3 text-left"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ok/15 text-ok" aria-hidden>
            <ClipboardList className="size-5" />
          </span>
          <span className="min-w-0">
          <span className="flex items-center gap-1.5 text-lg leading-tight font-semibold">
            Lista de separação
            {list.products.length > 0 && (
              <ChevronRight className={cx("size-4 text-ink-faint transition-transform", open && "rotate-90")} aria-hidden />
            )}
          </span>
          <span className="block text-sm text-ink-soft">
            {list.products.length
              ? "Pegue no estoque a quantidade de cada tamanho e marque quando separar."
              : pendingOnly
                ? "Nada a separar: todos os lotes da máquina já foram impressos."
                : "Nenhum lote vai para a máquina com a regra atual."}
          </span>
          </span>
        </button>
        <div className="inline-flex rounded-lg border border-line bg-raised p-0.5 text-sm" role="tablist" aria-label="Quais pedidos">
          {(
            [
              [true, "A imprimir"],
              [false, "Todos"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected={pendingOnly === v}
              onClick={() => setPendingOnly(v)}
              className={cx("h-8 rounded-md px-3", pendingOnly === v ? "bg-ink text-paper" : "text-ink-soft hover:text-ink")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {list.products.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line bg-paper/40 px-5 py-3">
          <p className="text-sm">
            <span className="figure text-2xl font-semibold tabular-nums">{formatNumber(list.units)}</span>{" "}
            <span className="text-ink-soft">unidades para separar</span>
          </p>
          <p className="text-sm text-ink-soft tabular-nums">
            {plural(list.products.length, "produto", "produtos")} · {plural(list.variations, "tamanho", "tamanhos")} ·{" "}
            {plural(list.orders, "pedido", "pedidos")}
          </p>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="h-2 w-28 overflow-hidden rounded-full bg-line" aria-hidden>
              <span className="block h-full rounded-full bg-ok" style={{ width: `${allRows.length ? (doneCount / allRows.length) * 100 : 0}%` }} />
            </span>
            <span className="tabular-nums">
              <strong>{doneCount}</strong> de {allRows.length} separados
            </span>
            {doneCount > 0 && (
              <button type="button" onClick={clearDone} className="text-ink-soft hover:text-ink hover:underline">
                Desmarcar
              </button>
            )}
          </div>
        </div>
      )}

      {open && list.products.length > 0 && (
        <div className="max-h-[640px] space-y-4 overflow-auto border-t border-line p-4">
          {list.products.map((p) => {
            // Agrupa por kit (quantas unidades vêm no anúncio).
            const kits = new Map<string, { kit: number | null; rows: typeof p.rows }>();
            for (const r of p.rows) {
              const kit = variationParts(r.variation).kit;
              const k = String(kit ?? "");
              if (!kits.has(k)) kits.set(k, { kit, rows: [] });
              kits.get(k)!.rows.push(r);
            }
            return (
              <article key={p.title} className="overflow-hidden rounded-xl border border-line bg-raised">
                <header className="border-b border-line px-4 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h3 className="text-[15px] leading-snug font-semibold">{p.title}</h3>
                    <p className="shrink-0 text-sm text-ink-soft tabular-nums">
                      <strong className="text-ink">{formatNumber(p.units)}</strong> unidades
                    </p>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-xs text-ink-soft">Total de peças por tamanho:</span>
                    {sizeTotals(p.rows).map((t) => (
                      <span key={t.size} className="rounded-lg border border-line bg-paper/60 px-2 py-0.5 tabular-nums">
                        <strong className="text-action">{t.size}</strong> = <strong>{formatNumber(t.pieces)}</strong>
                      </span>
                    ))}
                  </div>
                </header>
                {[...kits.values()].map(({ kit, rows }) => (
                  <div key={String(kit)}>
                    {(kit != null || kits.size > 1) && (
                      <p className="border-b border-line bg-paper/40 px-4 py-2.5 text-[15px] font-semibold text-ink">
                        {kit != null ? `Kit com ${plural(kit, "unidade", "unidades")}` : "Sem kit"}
                      </p>
                    )}
                    <ul className="divide-y divide-line">
                      {rows.map((r) => {
                        const parts = variationParts(r.variation);
                        const isDone = done.has(r.key);
                        return (
                          <li key={r.key}>
                            <label
                              className={cx(
                                "flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-paper/50",
                                isDone && "opacity-50",
                              )}
                            >
                              <input
                                type="checkbox"
                                checked={isDone}
                                onChange={() => toggle(r.key)}
                                className="size-5 shrink-0 accent-[var(--color-ok)]"
                                aria-label={`Separado: ${r.variation ?? "sem variação"}`}
                              />
                              <span
                                className={cx(
                                  "grid h-10 min-w-12 shrink-0 place-items-center rounded-lg px-2 text-lg font-bold",
                                  parts.size ? "bg-action-soft text-action" : "bg-line/60 text-ink-faint",
                                )}
                              >
                                {parts.size ?? "—"}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className={cx("block text-[15px] font-medium", isDone && "line-through")}>
                                  {parts.age ?? (parts.size ? parts.rest || "Tamanho " + parts.size : r.variation ?? "Sem variação")}
                                </span>
                                <span className="block truncate text-xs text-ink-faint">
                                  {[parts.age ? parts.rest : null, r.sku].filter(Boolean).join(" · ")}
                                </span>
                              </span>
                              <span className="hidden text-right text-xs text-ink-faint sm:block">
                                {plural(r.orders, "pedido", "pedidos")}
                              </span>
                              <span className="w-24 shrink-0 text-right">
                                <span className="figure block text-2xl leading-none font-semibold tabular-nums">{formatNumber(r.units)}</span>
                                <span className="text-[11px] text-ink-faint">
                                  {rowPieces(r) !== r.units ? `= ${formatNumber(rowPieces(r))} peças` : r.units === 1 ? "unidade" : "unidades"}
                                </span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** De qual marketplace é esta impressão: vai como marca nos DANFEs do unificado e na lista de separação. */
function MarketplacePicker({
  batchId,
  value,
  disabled,
  onSaved,
}: {
  batchId: string;
  value: string | null;
  disabled: boolean;
  onSaved: (marketplace: string | null) => void;
}) {
  const toast = useToast();
  async function pick(id: string) {
    const next = value === id ? null : id; // clicar de novo tira
    const before = value;
    onSaved(next); // muda na hora; salva por trás
    try {
      await api(`/api/batches/${batchId}`, { method: "PATCH", json: { marketplace: next } });
    } catch (err) {
      onSaved(before);
      toast((err as Error).message, "danger");
    }
  }
  const current = value;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className="text-sm text-ink-soft">Marketplace:</span>
      <div role="radiogroup" aria-label="Marketplace da impressão" className="flex flex-wrap gap-1.5">
        {MASS_MARKETPLACES.map((m) => {
          const on = current === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => pick(m.id)}
              title={on ? "Clique de novo para tirar" : `Marcar como ${m.name}`}
              style={on ? { backgroundColor: m.bg, color: m.fg, borderColor: m.bg === "#000000" ? "#555" : m.bg } : undefined}
              className={cx(
                "flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold transition-colors disabled:opacity-60",
                !on && "border-line bg-raised text-ink-soft hover:border-action/60 hover:text-ink",
              )}
            >
              {on ? (
                <Check className="size-3.5" aria-hidden />
              ) : (
                <span className="size-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/50" style={{ backgroundColor: m.bg }} aria-hidden />
              )}
              {m.name}
            </button>
          );
        })}
      </div>
      {!current && <span className="text-xs text-ink-faint">nenhum escolhido</span>}
    </div>
  );
}

/** Título da impressão: a equipe dá um nome (ex.: "Black Friday"); a data e a hora continuam. */
function BatchTitle({ batchId, name, title, onSaved }: { batchId: string; name: string; title: string | null; onSaved: (title: string | null) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  // O campo já vem com o texto de hoje ("Impressão em massa"); a data e a hora ficam fixas.
  const DEFAULT = "Impressão em massa";
  const [value, setValue] = useState(title ?? DEFAULT);
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(title ?? DEFAULT), [title]);
  const when = name.replace(/^Impressão em massa\s*/i, "");
  async function save() {
    setSaving(true);
    try {
      const t = value.trim();
      const next = t && t !== DEFAULT ? t : null;
      await api(`/api/batches/${batchId}`, { method: "PATCH", json: { title: next } });
      setEditing(false);
      onSaved(next);
    } catch (err) {
      toast((err as Error).message, "danger");
    } finally {
      setSaving(false);
    }
  }
  if (editing) {
    return (
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          autoFocus
          value={value}
          maxLength={80}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
          placeholder="Ex.: Black Friday, Pedidos da manhã…"
          aria-label="Título da impressão"
          onFocus={(e) => e.target.select()}
          className="h-11 w-full max-w-md rounded-lg border border-action bg-raised px-3 text-xl font-semibold focus:outline-none"
        />
        <span className="text-xl font-normal text-ink-soft">{when}</span>
        <Button type="submit" size="sm" loading={saving}>
          Salvar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => (setValue(title ?? DEFAULT), setEditing(false))}>
          Cancelar
        </Button>
        <span className="w-full text-sm text-ink-faint">Edite o texto; a data e a hora ficam sempre junto.</span>
      </form>
    );
  }
  return (
    <div>
      <h1 className="flex flex-wrap items-baseline gap-x-3 text-2xl font-semibold sm:text-[28px]">
        {title ? (
          <>
            <span>{title}</span>
            <span className="text-lg font-normal text-ink-soft sm:text-xl">{when}</span>
          </>
        ) : (
          <span>{name}</span>
        )}
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="self-center text-sm font-normal text-action hover:underline"
        >
          <Pencil className="mr-1 inline size-3.5" aria-hidden />
          Editar título
        </button>
      </h1>
    </div>
  );
}

export function MassWorkspace({ initialBatchId, emptyExtra }: { initialBatchId: string | null; emptyExtra?: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [batchId, setBatchId] = useState<string | null>(initialBatchId);
  const [data, setData] = useState<BatchDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [busyFiles, setBusyFiles] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [fProduct, setFProduct] = useState("");
  const [fVariation, setFVariation] = useState("");
  const [fStore, setFStore] = useState("");
  const [fQty, setFQty] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("SIZE");
  const [show, setShow] = useState<Show>("TODO");
  // Folha de início de lote no PDF: desligada por padrão (as informações aparecem na tela de impressão).
  const [separators, setSeparatorsState] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem("lh-mass-separators") === "1") setSeparatorsState(true);
    } catch {}
  }, []);
  const setSeparators = (v: boolean) => {
    setSeparatorsState(v);
    try {
      localStorage.setItem("lh-mass-separators", v ? "1" : "0");
    } catch {}
  };
  const [restSort, setRestSort] = useState<"SKU" | "DESCRIPTION" | "UPLOAD">("DESCRIPTION");
  const [editMachine, setEditMachine] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  // Lista da máquina aberta ou recolhida (lembrado neste computador).
  const [listOpen, setListOpenState] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("lh-mass-list-open") === "0") setListOpenState(false);
    } catch {}
  }, []);
  const setListOpen = (v: boolean) => {
    setListOpenState(v);
    try {
      localStorage.setItem("lh-mass-list-open", v ? "1" : "0");
    } catch {}
  };
  const [docChoice, setDocChoice] = useState<DocFilter>("LABEL");
  const [printingKeys, setPrintingKeys] = useState<string[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showFiles, setShowFiles] = useState(false);

  const batchIdRef = useRef<string | null>(initialBatchId);
  const creating = useRef<Promise<string> | null>(null);
  const queue = useRef<UploadItem[]>([]);
  const active = useRef(0);
  const dataRef = useRef<BatchDetail | null>(null);
  const uploadsRef = useRef<UploadItem[]>([]);
  dataRef.current = data;
  uploadsRef.current = uploads;

  const load = useCallback(async (id: string) => {
    try {
      setData(await api<BatchDetail>(`/api/batches/${id}`));
      setLoadError(null);
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (initialBatchId) load(initialBatchId);
  }, [initialBatchId, load]);

  const files = data?.files ?? [];
  const labels = useMemo(() => data?.labels ?? [], [data]);
  // Regras da máquina: da empresa, iguais para todos (mudar exige senha).
  const machine = data?.machine ?? { threshold: 30, countBy: "VARIATION" as const, hasPin: false };
  const threshold = machine.threshold;
  const countBy = machine.countBy;
  const jobs = useMemo(() => data?.jobs ?? [], [data]);
  const runningJob = jobs.find((j) => j.status === "QUEUED" || j.status === "PROCESSING") ?? null;
  const analyzing = files.some((f) => f.status === "PENDING" || f.status === "ANALYZING");
  const uploading = uploads.some((u) => u.status !== "error");
  const locked = data?.batch.status === "GENERATING" || !!runningJob;

  useEffect(() => {
    if (!batchId || !(analyzing || uploading || locked)) return;
    const t = setInterval(() => load(batchId), labels.length > 1500 ? 4000 : 1500);
    return () => clearInterval(t);
  }, [batchId, analyzing, uploading, locked, labels.length, load]);

  // Aviso quando uma impressão termina.
  const lastRunning = useRef<string | null>(null);
  useEffect(() => {
    if (runningJob) {
      lastRunning.current = runningJob.id;
      return;
    }
    if (!lastRunning.current) return;
    const done = jobs.find((j) => j.id === lastRunning.current);
    lastRunning.current = null;
    setPrintingKeys(null);
    if (done?.status === "COMPLETED") toast("PDF do lote pronto. Clique em Baixar.");
    if (done?.status === "FAILED") toast("Não foi possível gerar o PDF.", "danger");
  }, [runningJob, jobs, toast]);

  // ------------------------------------------------------------------ envio
  const ensureBatch = useCallback(async () => {
    if (batchIdRef.current) return batchIdRef.current;
    creating.current ??= api<{ batch: { id: string } }>("/api/batches", { method: "POST", json: { kind: "MASS" } }).then((r) => {
      batchIdRef.current = r.batch.id;
      setBatchId(r.batch.id);
      window.history.replaceState(null, "", `/massa/${r.batch.id}`);
      return r.batch.id;
    });
    return creating.current;
  }, []);

  const pump = useCallback(async () => {
    while (active.current < UPLOAD_CONCURRENCY && queue.current.length) {
      const item = queue.current.shift()!;
      active.current++;
      (async () => {
        try {
          const id = await ensureBatch();
          setUploads((us) => us.map((u) => (u.key === item.key ? { ...u, status: "uploading" } : u)));
          await uploadWithProgress(`/api/batches/${id}/files`, item.file, (p) =>
            setUploads((us) => us.map((u) => (u.key === item.key ? { ...u, progress: p } : u))),
          );
          setUploads((us) => us.filter((u) => u.key !== item.key));
          await load(id);
        } catch (err) {
          setUploads((us) => us.map((u) => (u.key === item.key ? { ...u, status: "error", error: (err as Error).message } : u)));
        } finally {
          active.current--;
          pump();
        }
      })();
    }
  }, [ensureBatch, load]);

  const addFiles = useCallback(
    (list: File[]) => {
      const used = (dataRef.current?.files.length ?? 0) + uploadsRef.current.filter((u) => u.status !== "error").length;
      let free = Math.max(0, LIMITS.maxFilesPerBatch - used);
      const items: UploadItem[] = list.map((file) => {
        const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
        const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
        if (!isPdf) return { key, file, progress: 0, status: "error", error: "Não é um arquivo PDF." };
        if (file.size > LIMITS.maxFileSizeMb * 1024 * 1024) {
          return { key, file, progress: 0, status: "error", error: `Maior que ${LIMITS.maxFileSizeMb} MB. Divida o PDF em partes menores.` };
        }
        if (free <= 0) return { key, file, progress: 0, status: "error", error: `Limite de ${LIMITS.maxFilesPerBatch} arquivos atingido.` };
        free--;
        return { key, file, progress: 0, status: "queued" };
      });
      setUploads((us) => [...us, ...items]);
      queue.current.push(...items.filter((i) => i.status === "queued"));
      pump();
    },
    [pump],
  );

  const removeFile = async (fileId: string) => {
    if (!batchId) return;
    setBusyFiles((s) => new Set(s).add(fileId));
    try {
      await api(`/api/batches/${batchId}/files/${fileId}`, { method: "DELETE" });
    } catch (err) {
      toast((err as Error).message, "danger");
    } finally {
      setBusyFiles((s) => (s.delete(fileId), new Set(s)));
      load(batchId);
    }
  };

  const retryFile = async (fileId: string) => {
    if (!batchId) return;
    await api(`/api/batches/${batchId}/files/${fileId}`, { method: "POST" }).catch((err) => toast(err.message, "danger"));
    load(batchId);
  };

  const bulkDuplicates = async (bulk: "REMOVE_PENDING_DUPLICATES" | "KEEP_PENDING_DUPLICATES") => {
    if (!batchId) return;
    await api(`/api/batches/${batchId}/labels`, { method: "PATCH", json: { bulk } }).catch((err) => toast(err.message, "danger"));
    load(batchId);
  };

  // ------------------------------------------------------------------ lotes
  // Kit que só aparece no SKU/título ("Kit 5 Cueca…") entra na variação mostrada.
  const kitted = (l: LabelDto): LabelDto => ({ ...l, variation: withKit(l.variation, l.sku, l.description) });
  const lots: LotView[] = useMemo(() => {
    const printed = orderPrintedMap(labels.filter((l) => !l.excluded));
    return groupLots(labels.filter((l) => !l.excluded)).map((g) => ({
        key: g.key,
        labels: g.labels,
        orders: g.orders,
        hasLabel: g.labels.some((l) => l.docType === "LABEL"),
        hasDoc: g.labels.some((l) => l.docType !== "LABEL"),
        // Produto, tamanho e quantidade vêm do DANFE/declaração quando houver.
        first: kitted(g.labels.find((l) => l.docType !== "LABEL") ?? g.labels[0]),
        mixed: g.key === MIXED_LOT,
        stores: [...new Set(g.labels.map((l) => l.store).filter((s): s is string => !!s))],
        ...printedInfo(g.labels, printed),
      }));
  }, [labels]);

  // Opções dos filtros (lotes de produtos iguais; a variação depende do produto escolhido).
  const productLots = lots.filter((l) => !l.mixed);
  const productOptions = optionsOf(productLots, (l) => [l.first.description ?? l.first.sku]);
  const variationOptions = optionsOf(
    productLots.filter((l) => !fProduct || norm(l.first.description ?? l.first.sku) === fProduct),
    (l) => [l.first.variation],
  ).sort((a, b) => compareVariations({ variation: a.label }, { variation: b.label }));
  const storeOptions = optionsOf(productLots, (l) => l.stores);
  const qtyOptions = optionsOf(productLots, (l) => [l.first.quantity != null ? String(l.first.quantity) : null]);
  const filtersOn = !!(fProduct || fVariation || fStore || fQty || query.trim());
  const activeFilters = [fProduct, fVariation, fStore, fQty].filter(Boolean).length;
  const clearFilters = () => {
    setFProduct("");
    setFVariation("");
    setFStore("");
    setFQty("");
    setQuery("");
  };

  const q = query.trim().toLowerCase();
  const visible = lots
    .filter((l) => {
      if (show === "TODO" && l.printedAt) return false;
      if (show === "PRINTED" && !l.printedAt) return false;
      const f = l.first;
      const anySelect = fProduct || fVariation || fStore || fQty;
      if (anySelect && l.mixed) return false;
      if (fProduct && norm(f.description ?? f.sku) !== fProduct) return false;
      if (fVariation && norm(f.variation) !== fVariation) return false;
      if (fStore && !l.stores.some((st) => norm(st) === fStore)) return false;
      if (fQty && String(f.quantity) !== fQty) return false;
      if (!q) return true;
      return [f.description, f.sku, f.variation, ...l.stores].some((t) => t?.toLowerCase().includes(q));
    })
    // Variações de cada produto sempre pelo SKU: ficam agrupadas por kit e tamanho.
    .sort((a, b) => (a.mixed !== b.mixed ? (a.mixed ? 1 : -1) : bySku(a, b)));

  // O que dá para imprimir neste lote: só aparece a opção que existe nos PDFs enviados.
  const hasLabels = labels.some((l) => !l.excluded && l.docType === "LABEL");
  const hasDocs = labels.some((l) => !l.excluded && l.docType !== "LABEL");
  const docFilter: DocFilter = hasLabels && hasDocs ? docChoice : hasLabels ? "LABEL" : "DOC";
  // Produto (pai) → variações (filhos): agrupa os lotes visíveis pelo título.
  // Total de pedidos de cada produto (todas as variações, sem filtros).
  const productTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of lots) {
      if (l.mixed) continue;
      const k = norm(l.first.description ?? l.first.sku ?? "Produto sem descrição");
      m.set(k, (m.get(k) ?? 0) + l.orders);
    }
    return m;
  }, [lots]);
  const toMachine = (l: (typeof lots)[number]) =>
    !l.mixed &&
    (countBy === "PRODUCT"
      ? (productTotals.get(norm(l.first.description ?? l.first.sku ?? "Produto sem descrição")) ?? 0) > threshold
      : l.orders > threshold);
  const groups: ProductGroup[] = useMemo(() => {
    const map = new Map<string, ProductGroup>();
    for (const l of visible) {
      if (!toMachine(l)) continue;
      const title = fixBrokenWords(l.first.description ?? l.first.sku ?? "Produto sem descrição");
      const key = norm(title);
      let g = map.get(key);
      if (!g) {
        g = { key, title, lots: [], orders: 0, printed: 0, printedAt: null, stores: [], thumb: l.first.thumbnailUrl ?? null };
        map.set(key, g);
      }
      g.lots.push(l);
      g.orders += l.orders;
      g.printed += l.printedOrders;
      if (l.printedAt && (!g.printedAt || l.printedAt > g.printedAt)) g.printedAt = l.printedAt;
      for (const st of l.stores) if (!g.stores.includes(st)) g.stores.push(st);
    }
    const list = [...map.values()];
    for (const g of list) if (g.printed < g.orders) g.printedAt = null;
    if (sortBy === "PRODUCT") list.sort((a, b) => a.title.localeCompare(b.title, "pt-BR") || b.orders - a.orders);
    else if (sortBy === "SKU")
      list.sort(
        (a, b) =>
          (a.lots[0].first.sku ?? "￿").localeCompare(b.lots[0].first.sku ?? "￿", "pt-BR", { numeric: true, sensitivity: "base" }) ||
          b.orders - a.orders,
      );
    else list.sort((a, b) => b.orders - a.orders || a.title.localeCompare(b.title, "pt-BR"));
    return list;
  }, [visible, sortBy, threshold, countBy, productTotals]);
  // Restante (variações até o limite e pedidos com itens diferentes): PDF unificado.
  const restLots = lots.filter((l) => !toMachine(l));
  // PDF unificado: sempre só DANFE/declaração. "Impresso" aqui = o DANFE do pedido já saiu.
  const docPrinted = new Set(
    labels.filter((l) => !l.excluded && l.printedAt && l.docType !== "LABEL").map((l) => l.orderRef ?? l.id),
  );
  const restOrderPages = new Map<string, { lot: string; pages: LabelDto[] }>();
  for (const lot of restLots)
    for (const l of lot.labels) {
      const k = l.orderRef ?? l.id;
      const cur = restOrderPages.get(k) ?? { lot: lot.key, pages: [] };
      cur.pages.push(l);
      restOrderPages.set(k, cur);
    }
  const restPendingEntries = [...restOrderPages.entries()].filter(([k]) => !docPrinted.has(k));
  const restPendingWithDoc = restPendingEntries.filter(([, o]) => o.pages.some((p) => p.docType !== "LABEL"));
  const restPending = restLots.filter((lot) => restPendingWithDoc.some(([, o]) => o.lot === lot.key));
  const restOrders = restOrderPages.size;
  const restPendingOrders = restPendingWithDoc.length;
  const restPrinted = restLots.filter((l) => l.printedOrders > 0);
  const restPrintedOrders = restPrinted.reduce((a, l) => a + l.printedOrders, 0);
  // Páginas que vão sair no PDF unificado (um pedido pode ter DANFE de 2 ou mais páginas).
  const restPendingPages = restPendingWithDoc.reduce((a, [, o]) => a + o.pages.filter((p) => p.docType !== "LABEL").length, 0);
  const machineLots = lots.filter(toMachine);
  /** Pedidos a imprimir que não têm página do tipo escolhido (ex.: só o DANFE foi enviado, sem a etiqueta). */
  const missingFor = (list: LotView[]) => {
    if (docFilter === "ALL") return [];
    const printed = new Set(labels.filter((l) => !l.excluded && l.printedAt).map((l) => l.orderRef ?? l.id));
    const byOrder = new Map<string, LabelDto[]>();
    for (const l of list.flatMap((x) => x.labels)) {
      const k = l.orderRef ?? l.id;
      if (printed.has(k)) continue;
      byOrder.set(k, [...(byOrder.get(k) ?? []), l]);
    }
    return [...byOrder.entries()]
      .filter(([, pages]) => !pages.some((p) => matchesDocFilter(p, docFilter)))
      .map(([k, pages]) => {
        const f = pages.find((p) => p.docType !== "LABEL") ?? pages[0];
        return { ref: pages[0].orderRef ?? `${f.fileName ?? "arquivo"} pág. ${f.pageIndex + 1}`, key: k, text: [f.variation, f.description ?? f.sku].filter(Boolean).join(" · ") };
      });
  };
  // Pedidos do unificado sem DANFE/declaração enviado (só a etiqueta veio).
  const restMissing = restPendingEntries
    .filter(([, o]) => !o.pages.some((p) => p.docType !== "LABEL"))
    .map(([k, o]) => {
      const f = o.pages[0];
      return { ref: f.orderRef ?? `${f.fileName ?? "arquivo"} pág. ${f.pageIndex + 1}`, key: k, text: [f.variation, f.description ?? f.sku].filter(Boolean).join(" · ") };
    });
  const machineMissing = missingFor(machineLots);
  const machineProducts = new Set(machineLots.map((l) => norm(l.first.description ?? l.first.sku ?? ""))).size;
  const machineOrders = machineLots.reduce((a, l) => a + l.orders, 0);
  const machinePendingOrders = machineLots.reduce((a, l) => a + l.orders - l.printedOrders, 0);
  const machinePrinted = machineLots.filter((l) => l.printedOrders > 0);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  // Com um produto ou variação filtrados, as variações já aparecem abertas.
  const autoOpen = !!(fProduct || fVariation || query.trim());
  const allOpen = groups.length > 0 && groups.every((g) => openGroups.has(g.key));
  const selectKeys = (keys: string[], v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (v) n.add(k);
        else n.delete(k);
      }
      return n;
    });

  // Na ordem da tela (produto, kit, tamanho): é a ordem em que o PDF sai.
  const screenOrder = new Map(groups.flatMap((g) => g.lots).map((l, i) => [l.key, i]));
  const selectedLots = lots
    .filter((l) => selected.has(l.key))
    .sort((a, b) => (screenOrder.get(a.key) ?? 1e9) - (screenOrder.get(b.key) ?? 1e9));
  const selectedOrders = selectedLots.reduce((a, l) => a + l.orders, 0);
  const selectedLabels = selectedLots.reduce((a, l) => a + l.labels.filter((x) => matchesDocFilter(x, docFilter)).length, 0);
  const visibleLotKeys = groups.flatMap((g) => g.lots.map((l) => l.key));
  const allVisibleSelected = visibleLotKeys.length > 0 && visibleLotKeys.every((k) => selected.has(k));
  const someVisibleSelected = visibleLotKeys.some((k) => selected.has(k));
  const selectedPrinted = selectedLots.filter((l) => l.printedOrders > 0);
  const selectedPrintedOrders = selectedPrinted.reduce((a, l) => a + l.printedOrders, 0);
  const selectedPendingLots = selectedLots.filter((l) => l.printedOrders < l.orders);
  const selectedPendingOrders = selectedPendingLots.reduce((a, l) => a + (l.orders - l.printedOrders), 0);
  /** Seleciona as variações da lista (com os filtros atuais): todas, só as não impressas ou só as impressas. */
  const selectVisible = (which: "ALL" | "TODO" | "PRINTED") =>
    setSelected(() => {
      const all = groups.flatMap((g) => g.lots);
      const pick =
        which === "ALL"
          ? all
          : which === "TODO"
            ? all.filter((l) => l.printedOrders < l.orders)
            : all.filter((l) => l.printedOrders > 0);
      return new Set(pick.map((l) => l.key));
    });
  const pendingDup = labels.filter((l) => l.duplicateType && l.duplicateDecision === "PENDING");
  const totalOrders = countOrders(labels.filter((l) => !l.excluded));
  const realLots = lots.filter((l) => !l.mixed);
  const printedOrders = lots.reduce((a, l) => a + l.printedOrders, 0);

  const toggleSelect = (key: string, v: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (v) n.add(key);
      else n.delete(key);
      return n;
    });

  const [unprinting, setUnprinting] = useState(false);
  // Desmarcar pede a senha da máquina: desmarcar por engano faz perder o que já foi impresso.
  const [unprintKeys, setUnprintKeys] = useState<string[] | null>(null);
  // "unprint" volta para a fila; "mark" marca como impresso sem imprimir.
  const [pinMode, setPinMode] = useState<"unprint" | "mark">("unprint");
  const [historyTick, setHistoryTick] = useState(0);
  const [unprintPin, setUnprintPin] = useState("");
  const [unprintError, setUnprintError] = useState<string | null>(null);
  function markPrinted(keys: string[]) {
    if (!batchId || !keys.length) return;
    setPinMode("mark");
    setUnprintPin("");
    setUnprintError(null);
    setUnprintKeys(keys);
  }
  function unprint(keys: string[]) {
    if (!batchId || !keys.length) return;
    setPinMode("unprint");
    setUnprintPin("");
    setUnprintError(null);
    setUnprintKeys(keys);
  }
  async function confirmUnprint(e?: React.FormEvent) {
    e?.preventDefault();
    if (!batchId || !unprintKeys) return;
    setUnprinting(true);
    setUnprintError(null);
    try {
      await api(`/api/batches/${batchId}/${pinMode === "mark" ? "mark-printed" : "unprint"}`, {
        method: "POST",
        json: { lotKeys: unprintKeys, pin: unprintPin || undefined },
      });
      setUnprintKeys(null);
      await load(batchId);
      setHistoryTick((t) => t + 1);
      toast(pinMode === "mark" ? "Marcados como impressos." : "Marcação de impresso removida. Esses pedidos voltam para a fila.");
    } catch (err) {
      setUnprintError((err as Error).message);
    } finally {
      setUnprinting(false);
    }
  }

  async function print(keys: string[], opts: { flat?: boolean; all?: boolean; pendingOnly?: boolean; docOnly?: boolean } = {}) {
    if (!batchId || !keys.length) return;
    setPrintingKeys(keys);
    // Lote que recebeu pedidos novos depois de impresso: sai só o que falta.
    // Se algum lote escolhido já está todo impresso, é reimpressão: sai tudo.
    if (!opts.flat && !opts.pendingOnly) {
      const byKey = new Map(lots.map((l) => [l.key, l]));
      const chosen = keys.map((k) => byKey.get(k)).filter((l): l is LotView => !!l);
      if (chosen.length && chosen.every((l) => l.printedOrders < l.orders) && chosen.some((l) => l.printedOrders > 0)) opts = { ...opts, pendingOnly: true };
    }
    // A aba de impressão abre já no clique (senão o navegador bloqueia) e recebe o PDF quando ficar pronto.
    const tab = window.open("/imprimir", "_blank");
    try {
      const r = await api<{ job: { id: string } }>(`/api/batches/${batchId}/generate`, {
        method: "POST",
        json: {
          settings: {
            // Sempre em pé e sem recorte: a etiqueta sai igual à da UpSeller, na mesma posição em todo o rolo.
            format: "LABEL_100x150",
            scaleMode: "FIT",
            autoRotate: false,
            trimWhitespace: false,
            perSheet: 1,
            lotKeys: keys,
            lotSeparators: opts.flat ? false : separators,
            lotLayout: opts.flat ? "FLAT" : "LOTS",
            // PDF unificado: só os pedidos que ainda não saíram (os já impressos ficam de fora).
            onlyPending: (!!opts.flat && !opts.all) || !!opts.pendingOnly,
            sort: restSort,
            // O PDF unificado sai sempre só com DANFE/declaração; a escolha vale para a máquina.
            docFilter: opts.docOnly ? "DOC" : docFilter,
            groupByMarketplace: false,
          },
          // Sem pergunta na hora de imprimir: as repetidas são revisadas no aviso amarelo.
          confirmDuplicates: true,
        },
      });
      if (tab && !tab.closed) tab.location.href = `/imprimir/${r.job.id}`;
      else toast("O navegador bloqueou a aba de impressão. Use Abrir em 'PDFs gerados' ou permita pop-ups deste site.", "warn");
      setSelected(new Set());
      await load(batchId);
    } catch (err) {
      tab?.close();
      setPrintingKeys(null);
      toast((err as Error).message, "danger");
    }
  }

  async function deleteBatch() {
    if (!batchId || deleting) return;
    setDeleting(true);
    try {
      await api(`/api/batches/${batchId}`, { method: "DELETE" });
      toast("Impressão movida para a lixeira. Dá para restaurar por 3 dias.");
      router.replace("/massa");
      router.refresh();
    } catch (err) {
      toast((err as Error).message, "danger");
      setDeleting(false);
    }
  }

  const hasFiles = files.length > 0 || uploads.length > 0;
  const errors = files.filter((f) => f.status === "ERROR").length;

  if (initialBatchId && !data && !loadError) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6" />
      </div>
    );
  }
  if (loadError && !data) return <Alert tone="danger" title="Não foi possível abrir esta impressão">{loadError}</Alert>;

  return (
    <div className="space-y-6 pb-28">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {data && batchId ? (
            <BatchTitle
              batchId={batchId}
              name={data.batch.name}
              title={data.batch.title ?? null}
              onSaved={(title) => setData((d) => (d ? { ...d, batch: { ...d.batch, title } } : d))}
            />
          ) : (
            <h1 className="text-2xl font-semibold sm:text-[28px]">Impressão em massa</h1>
          )}
          {data && batchId && (
            <MarketplacePicker
              batchId={batchId}
              value={data.batch.marketplace ?? null}
              disabled={!!locked}
              // Só troca o campo na tela (sem recarregar todos os pedidos).
              onSaved={(marketplace) => setData((d) => (d ? { ...d, batch: { ...d.batch, marketplace } } : d))}
            />
          )}
          <p className="mt-1 max-w-2xl text-ink-soft">
            Pedidos iguais (mesmo produto, tamanho e quantidade) viram um lote. Imprima lote por lote na etiqueta 10 × 15 e passe na máquina de
            embalar.
          </p>
        </div>
        {data && (
          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} disabled={locked}>
            <Trash2 className="size-4" aria-hidden /> Excluir
          </Button>
        )}
      </div>

      <Dropzone onFiles={addFiles} compact={hasFiles} disabled={locked} maxFileSizeMb={LIMITS.maxFileSizeMb} />

      {!hasFiles && emptyExtra}

      {hasFiles && (
        <>
          {/* Os dois caminhos: máquina (lotes iguais) e PDF unificado (o restante) */}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
            <span>
              <strong className="figure text-ink">{formatNumber(totalOrders)}</strong> pedidos ·{" "}
              {analyzing ? "analisando…" : plural(files.length, "arquivo", "arquivos")}
            </span>
            <span className="h-1.5 w-40 overflow-hidden rounded-full bg-line" aria-hidden>
              <span className="block h-full rounded-full bg-ok" style={{ width: `${totalOrders ? (printedOrders / totalOrders) * 100 : 0}%` }} />
            </span>
            <span>
              {formatNumber(printedOrders)} impressos ({totalOrders ? Math.round((printedOrders / totalOrders) * 100) : 0}%)
            </span>
          </p>
          <section className="grid gap-4 lg:grid-cols-2" aria-label="Como imprimir">
            <Lane
              tone="action"
              icon={<PackageOpen className="size-5" />}
              title="Máquina de embalar"
              subtitle="Pedidos iguais, impressos tamanho por tamanho"
              pending={machinePendingOrders}
              total={machineOrders}
              detail={
                countBy === "PRODUCT"
                  ? plural(machineProducts, "produto", "produtos")
                  : plural(machineLots.length, "variação", "variações")
              }
              warning={<MissingNote items={machineMissing} docFilter={docFilter} />}
              onUnprint={machinePrinted.length > 0 ? () => unprint(machinePrinted.map((l) => l.key)) : undefined}
              unprintDisabled={!!locked || unprinting}
              controls={
                <div className="min-w-0 text-sm leading-snug text-ink-soft">
                  <p>
                    Mais de <strong className="figure text-base text-ink">{threshold}</strong> pedidos{" "}
                    {countBy === "PRODUCT" ? "por produto" : "por variação"}
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditMachine(true)}
                    className="mt-0.5 flex items-center gap-1 text-xs text-action hover:underline"
                    title="Mudar a regra da máquina (pede senha)"
                  >
                    <Lock className="size-3" aria-hidden /> Alterar regra
                  </button>
                </div>
              }
              actions={
                <>
                  {batchId && machineOrders > 0 && (
                    // Lista de separação 10×15: o que tirar do estoque para estes lotes.
                    <a
                      href={`/separacao/${batchId}?formato=lista${machinePendingOrders > 0 ? "" : "&todos=1"}`}
                      target="_blank"
                      rel="noopener"
                      title="Um produto por etiqueta 10×15, com todos os tamanhos a separar"
                      className={buttonClass("primary", "md", "gap-2")}
                    >
                      <ClipboardList className="size-4" aria-hidden /> Imprimir lista de separação
                    </a>
                  )}
                </>
              }
            />
            <Lane
              tone="glow"
              icon={<Layers className="size-5" />}
              title="PDF unificado"
              subtitle="Só DANFE/declaração de todo o restante, num PDF só"
              pending={restPendingOrders}
              total={restOrders}
              detail={plural(restPendingPages, "página", "páginas")}
              warning={<MissingNote items={restMissing} docFilter="DOC" fixed />}
              controls={
                <label className="flex items-center gap-2 text-sm text-ink-soft">
                  Ordem
                  <Select
                    value={restSort}
                    onChange={(e) => setRestSort(e.target.value as typeof restSort)}
                    className="h-9 w-44 text-sm"
                    disabled={!!locked}
                  >
                    <option value="DESCRIPTION">Descrição</option>
                    <option value="SKU">SKU</option>
                    <option value="UPLOAD">Ordem de envio</option>
                  </Select>
                </label>
              }
              onUnprint={restPrintedOrders > 0 ? () => unprint(restPrinted.map((l) => l.key)) : undefined}
              unprintDisabled={!!locked || unprinting}
              actions={
                <>
                  <Button
                    onClick={() => print(restPending.map((l) => l.key), { flat: true, docOnly: true })}
                    disabled={!restPendingPages || !!locked || analyzing}
                  >
                    <Printer className="size-4" aria-hidden /> Gerar PDF unificado
                  </Button>
                </>
              }
            />
          </section>

          {batchId && labels.length > 0 && <PickListCard labels={labels} rule={machine} batchId={batchId} />}

          {(uploads.length > 0 || errors > 0 || analyzing || showFiles) && (
            <Card
              title="Arquivos"
              description={`${plural(files.length, "arquivo", "arquivos")}${errors ? ` · ${errors} com erro` : ""}`}
              bodyClassName="px-5 py-2"
            >
              <FilesTable
                files={files}
                uploads={uploads}
                onRemove={removeFile}
                onRetry={retryFile}
                onDismissUpload={(key) => setUploads((us) => us.filter((u) => u.key !== key))}
                busyIds={busyFiles}
                locked={!!locked}
              />
            </Card>
          )}

          {pendingDup.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-tape bg-tape-soft" aria-label="DANFE repetida">
              <div className="tape-stripes h-2" aria-hidden />
              <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                <div className="flex min-w-0 gap-3">
                  <AlertTriangle className="mt-0.5 size-5 shrink-0 text-tape-ink" aria-hidden />
                  <div>
                    <p className="font-semibold">{plural(countOrders(pendingDup), "pedido repetido", "pedidos repetidos")}</p>
                    <p className="mt-0.5 text-sm text-ink-soft">
                      Mesma DANFE em outro arquivo ou pedido já impresso antes. Remover tira a etiqueta e o DANFE do pedido, para não embalar duas vezes.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={() => bulkDuplicates("KEEP_PENDING_DUPLICATES")} disabled={locked}>
                    Manter todas
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => bulkDuplicates("REMOVE_PENDING_DUPLICATES")} disabled={locked}>
                    Remover repetidas
                  </Button>
                </div>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_360px]">
            <section className="min-w-0 space-y-4" aria-label="Lotes">
              {/* Lista da máquina: título, busca, filtros e seleção num painel só */}
              <div className="glass @container rounded-2xl border border-line">
                <div className={cx("flex flex-wrap items-center justify-between gap-3 px-5 pt-4", !listOpen && "pb-4")}>
                  <button type="button" onClick={() => setListOpen(!listOpen)} className="flex min-w-0 items-center gap-3 text-left" aria-expanded={listOpen}>
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-action-soft text-action" aria-hidden>
                      <PackageOpen className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-lg leading-tight font-semibold">
                        Lotes da máquina
                        <ChevronRight className={cx("size-4 text-ink-faint transition-transform", listOpen && "rotate-90")} aria-hidden />
                      </span>
                      <span className="block text-sm text-ink-soft tabular-nums">
                        {`${plural(groups.length, "produto", "produtos")} · ${plural(visibleLotKeys.length, "tamanho", "tamanhos")} · ${plural(groups.reduce((a, g) => a + g.orders, 0), "pedido", "pedidos")}`}
                        {!listOpen && " · clique para abrir"}
                      </span>
                    </span>
                  </button>
                  <div className={cx("rounded-lg border border-line bg-raised p-0.5 text-sm", listOpen ? "inline-flex" : "hidden")} role="tablist" aria-label="Situação">
                    {(
                      [
                        ["TODO", "A imprimir"],
                        ["PRINTED", "Impressos"],
                        ["ALL", "Todos"],
                      ] as const
                    ).map(([v, label]) => (
                      <button
                        key={v}
                        type="button"
                        role="tab"
                        aria-selected={show === v}
                        onClick={() => setShow(v)}
                        className={cx("h-8 rounded-md px-3", show === v ? "bg-ink text-paper" : "text-ink-soft hover:text-ink")}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {listOpen && (
                <>
                <div className="space-y-2 px-5 py-4">
                  <div className="flex flex-wrap gap-2">
                    <label className="relative min-w-[220px] flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-faint" aria-hidden />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar produto, SKU, tamanho ou loja"
                        aria-label="Buscar"
                        className="h-10 w-full rounded-lg border border-line-strong bg-raised pr-3 pl-9 text-[15px] placeholder:text-ink-faint focus:border-action focus:outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowFilters(!showFilters)}
                      aria-expanded={showFilters}
                      className={cx(
                        buttonClass("secondary", "md"),
                        "h-10",
                        (showFilters || activeFilters > 0) && "border-action text-action",
                      )}
                    >
                      <SlidersHorizontal className="size-4" aria-hidden />
                      Filtros{activeFilters > 0 ? ` (${activeFilters})` : ""}
                    </button>
                  </div>
                  {showFilters && (
                    <div className="w-full @lg:w-56">
                      <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)} className="h-10 text-sm" aria-label="Ordenar por">
                        <option value="SIZE">Ordenar: mais pedidos</option>
                        <option value="PRODUCT">Ordenar: produto A–Z</option>
                        <option value="SKU">Ordenar: SKU A–Z</option>
                      </Select>
                    </div>
                  )}
                  {showFilters && productLots.length > 0 && (
                    <div className="grid grid-cols-1 gap-2 @md:grid-cols-2 @5xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
                      <Select
                        value={fProduct}
                        onChange={(e) => {
                          setFProduct(e.target.value);
                          setFVariation("");
                        }}
                        className={cx("h-10 text-sm", fProduct && "border-action")}
                        aria-label="Produto"
                      >
                        <option value="">Produto: todos ({productOptions.length})</option>
                        {productOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label.length > 70 ? `${o.label.slice(0, 70)}…` : o.label} · {o.orders}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={fVariation}
                        onChange={(e) => setFVariation(e.target.value)}
                        className={cx("h-10 text-sm", fVariation && "border-action")}
                        aria-label="Variação"
                      >
                        <option value="">Variação: todas ({variationOptions.length})</option>
                        {variationOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label} · {o.orders}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={fStore}
                        onChange={(e) => setFStore(e.target.value)}
                        className={cx("h-10 text-sm", fStore && "border-action")}
                        aria-label="Loja"
                      >
                        <option value="">Loja: todas</option>
                        {storeOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label} · {o.orders}
                          </option>
                        ))}
                      </Select>
                      <Select
                        value={fQty}
                        onChange={(e) => setFQty(e.target.value)}
                        className={cx("h-10 text-sm", fQty && "border-action")}
                        aria-label="Unidades por pedido"
                      >
                        <option value="">Unidades: todas</option>
                        {qtyOptions.map((o) => (
                          <option key={o.value} value={o.value}>
                            {plural(Number(o.label), "unidade", "unidades")} · {o.orders}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-b-2xl border-t border-line bg-paper/40 px-5 py-2.5 text-sm">
                  <label className="flex items-center gap-2 pr-1 font-medium">
                    <TriCheckbox
                      checked={allVisibleSelected}
                      partial={someVisibleSelected && !allVisibleSelected}
                      onChange={(v) => (v ? selectVisible("ALL") : setSelected(new Set()))}
                      disabled={!!locked || !visibleLotKeys.length}
                      label="Selecionar todos"
                    />
                    {selected.size ? plural(selected.size, "selecionado", "selecionados") : "Selecionar todos"}
                  </label>
                  {(
                    [
                      ["TODO", "Só não impressos"],
                      ["PRINTED", "Só impressos"],
                    ] as const
                  ).map(([v, label]) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => selectVisible(v)}
                      disabled={!!locked || !visibleLotKeys.length}
                      className="h-7 rounded-full border border-line px-3 text-xs text-ink-soft hover:border-action hover:text-action disabled:opacity-50"
                    >
                      {label}
                    </button>
                  ))}
                  <span className="ml-auto flex items-center gap-4">
                    {filtersOn && (
                      <button type="button" className="text-ink-soft hover:text-ink hover:underline" onClick={clearFilters}>
                        Limpar filtros
                      </button>
                    )}
                    {!autoOpen && groups.length > 0 && (
                      <button
                        type="button"
                        className="flex items-center gap-1 text-action hover:underline"
                        onClick={() => setOpenGroups(allOpen ? new Set() : new Set(groups.map((g) => g.key)))}
                      >
                        <ChevronRight className={cx("size-4 transition-transform", allOpen && "rotate-90")} aria-hidden />
                        {allOpen ? "Fechar todos" : "Abrir todos"}
                      </button>
                    )}
                  </span>
                </div>
                </>
                )}
              </div>

              {!listOpen ? null : labels.length === 0 ? (
                <div className="glass rounded-xl border border-line">
                  <EmptyState icon={<PackageOpen className="size-8" />} title={analyzing || uploading ? "Lendo as etiquetas…" : "Nenhuma etiqueta ainda"}>
                    {analyzing || uploading
                      ? "Os lotes aparecem aqui conforme cada PDF é lido."
                      : "Envie os PDFs de DANFE/etiquetas exportados da UpSeller."}
                  </EmptyState>
                </div>
              ) : groups.length === 0 ? (
                <div className="glass rounded-xl border border-line">
                  <EmptyState
                    title={
                      !machineLots.length
                        ? countBy === "PRODUCT" ? `Nenhum produto com mais de ${threshold} pedidos no total` : `Nenhuma variação com mais de ${threshold} pedidos`
                        : show === "TODO" && machineLots.every((l) => l.printedAt)
                          ? "Todos os lotes da máquina foram impressos"
                          : "Nenhum lote neste filtro"
                    }
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setShow("ALL");
                          clearFilters();
                        }}
                      >
                        Ver todos os lotes
                      </Button>
                    }
                  />
                </div>
              ) : (
                <>
                  <ul className="space-y-2.5">
                    {groups.map((g) => (
                      <ProductRow
                        key={g.key}
                        group={g}
                        open={autoOpen || openGroups.has(g.key)}
                        onToggle={() =>
                          setOpenGroups((s) => {
                            const n = new Set(s);
                            if (n.has(g.key)) n.delete(g.key);
                            else n.add(g.key);
                            return n;
                          })
                        }
                        selected={selected}
                        onSelect={selectKeys}
                        onPrint={(keys) => print(keys)}
                        onUnprint={(keys) => unprint(keys)}
                        printingKeys={runningJob ? printingKeys : null}
                        disabled={!!locked || analyzing}
                      />
                    ))}

                  </ul>
                </>
              )}
            </section>

            <aside className="space-y-4 2xl:sticky 2xl:top-6 2xl:self-start">
              <Card title="Impressão">
                <div className="space-y-4">
                  <p className="text-sm text-ink-soft">Etiqueta 10 × 15 cm, tamanho real, uma por página, na ordem do maior lote para o menor.</p>
                  <div>
                    <p className="mb-2 text-sm font-medium">O que imprimir</p>
                    <div className="grid grid-cols-1 gap-1.5" role="radiogroup" aria-label="O que imprimir">
                      {(
                        [
                          ["LABEL", "Só etiquetas", "Etiquetas de envio", hasLabels],
                          ["DOC", "Só DANFE/declaração", "DANFE ou declaração de conteúdo", hasDocs],
                          ["ALL", "Intercalado", "Etiqueta e logo depois o DANFE/declaração de cada pedido", hasLabels && hasDocs],
                        ] as const
                      ).map(([value, label, hint, available]) => (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={docFilter === value}
                          disabled={!available || !!locked}
                          onClick={() => setDocChoice(value)}
                          className={cx(
                            "rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                            docFilter === value ? "border-action bg-action-soft" : "border-line hover:border-line-strong",
                          )}
                        >
                          <span className="block text-sm font-medium">{label}</span>
                          <span className="block text-xs text-ink-faint">{available ? hint : "Envie o PDF correspondente para usar"}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <Toggle
                    checked={separators}
                    onChange={setSeparators}
                    label="Imprimir folha de início de lote"
                    description="Desligado: o início do lote (produto, tamanho e total) aparece só na tela de impressão, sem gastar etiqueta."
                  />
                  {!showFiles && files.length > 0 && (
                    <button type="button" className="text-sm text-action hover:underline" onClick={() => setShowFiles(true)}>
                      Ver arquivos enviados ({files.length})
                    </button>
                  )}
                </div>
              </Card>
              {jobs.length > 0 && (
                <JobsCard jobs={jobs} />
              )}
              {batchId && <HistoryCard batchId={batchId} refresh={`${historyTick}-${jobs.length}`} />}
            </aside>
          </div>
        </>
      )}

      {/* Barra de ação fixa: aparece quando há lotes selecionados */}
      {selectedLots.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 lg:pl-64">
          <div className="glass flex w-full flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl sm:w-auto border border-action/50 py-3 pr-3 pl-5 shadow-[0_20px_60px_-20px_var(--color-action)] sm:flex-nowrap">
            <div className="flex min-w-0 items-center gap-3">
              <span className="figure grid size-10 shrink-0 place-items-center rounded-xl bg-action text-lg font-semibold text-paper tabular-nums">
                {selectedLots.length}
              </span>
              <p className="text-sm leading-tight whitespace-nowrap">
                <strong className="block">{selectedLots.length === 1 ? "tamanho selecionado" : "tamanhos selecionados"}</strong>
                <span className="text-ink-soft tabular-nums">
                  {plural(selectedOrders, "pedido", "pedidos")} · {plural(selectedLabels, "página", "páginas")}
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0 sm:flex-nowrap">
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                Limpar
              </Button>
              {selectedPrintedOrders > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => unprint(selectedPrinted.map((l) => l.key))}
                  disabled={!!locked || analyzing || unprinting}
                  title="Os pedidos voltam para a fila, para imprimir de novo"
                >
                  <Lock className="size-3.5" aria-hidden /> Desmarcar impressos ({formatNumber(selectedPrintedOrders)})
                </Button>
              )}
              {selectedPendingOrders > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => markPrinted(selectedPendingLots.map((l) => l.key))}
                  disabled={!!locked || analyzing || unprinting}
                  title="Conta como impresso sem imprimir (pede a senha da máquina)"
                >
                  <Lock className="size-3.5" aria-hidden /> Marcar como impresso ({formatNumber(selectedPendingOrders)})
                </Button>
              )}
              <Button onClick={() => print(selectedLots.map((l) => l.key))} disabled={!!locked || analyzing}>
                <Printer className="size-4" aria-hidden /> Imprimir
              </Button>
            </div>
          </div>
        </div>
      )}

      {editMachine && (
        <MachineSettingsModal
          current={machine}
          onClose={() => setEditMachine(false)}
          onSaved={() => {
            setEditMachine(false);
            if (batchId) load(batchId);
            toast("Regra da máquina atualizada.");
          }}
        />
      )}

      <Modal
        open={!!unprintKeys}
        onClose={() => !unprinting && setUnprintKeys(null)}
        title={pinMode === "mark" ? "Marcar como impresso" : "Desmarcar impressos"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setUnprintKeys(null)} disabled={unprinting}>
              Cancelar
            </Button>
            <Button onClick={() => confirmUnprint()} loading={unprinting} disabled={machine.hasPin && !unprintPin}>
              {pinMode === "mark" ? "Marcar como impresso" : "Desmarcar"}
            </Button>
          </>
        }
      >
        <form onSubmit={confirmUnprint} className="space-y-3">
          {pinMode === "mark" ? (
            <p>
              Esses pedidos passam a contar como <strong className="text-ink">impressos</strong>, sem imprimir nada. Use quando já saíram na
              impressora (por exemplo, depois de desmarcar por engano).
            </p>
          ) : (
            <p>
              Esses pedidos voltam para <strong className="text-ink">"a imprimir"</strong> e saem de novo na próxima impressão. Só faça isso se eles
              precisam mesmo ser reimpressos.
            </p>
          )}
          {machine.hasPin ? (
            <label className="grid gap-1">
              <span className="text-xs font-medium text-ink">Senha da máquina</span>
              <Input type="password" autoComplete="off" autoFocus value={unprintPin} onChange={(e) => setUnprintPin(e.target.value)} />
            </label>
          ) : (
            <p className="text-xs text-ink-faint">Sem senha da máquina criada: só administradores podem desmarcar. Crie a senha em Configurações.</p>
          )}
          {unprintError && <p className="text-sm text-danger">{unprintError}</p>}
        </form>
      </Modal>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Excluir impressão em massa"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={deleting}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={deleteBatch} loading={deleting}>
              {deleting ? "Excluindo…" : "Excluir"}
            </Button>
          </>
        }
      >
        A impressão vai para a lixeira, embaixo da lista, e pode ser restaurada por 3 dias. Depois disso é apagada de vez, com os PDFs enviados e gerados.
      </Modal>
    </div>
  );
}

interface HistoryEvent {
  id: string;
  at: string;
  kind: "PRINT" | "UNPRINT" | "MARK";
  user: string;
  what: string | null;
  pages: number | null;
  orders: number | null;
  lots: string[];
  lotCount: number;
}

/** Quem imprimiu, desmarcou ou marcou como impresso, e quando (para não perder o que já saiu). */
function HistoryCard({ batchId, refresh }: { batchId: string; refresh: string }) {
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => {
    api<{ events: HistoryEvent[] }>(`/api/batches/${batchId}/history`)
      .then((r) => setEvents(r.events))
      .catch(() => setEvents([]));
  }, [batchId, refresh]);
  if (!events?.length) return null;
  const shown = open ? events : events.slice(0, 4);
  const label = { PRINT: "imprimiu", UNPRINT: "desmarcou", MARK: "marcou como impresso" } as const;
  const tone = { PRINT: "bg-action", UNPRINT: "bg-danger", MARK: "bg-ok" } as const;
  return (
    <Card title="Histórico de impressões" bodyClassName="p-0">
      <ul className="divide-y divide-line">
        {shown.map((e) => (
          <li key={e.id} className="px-5 py-3 text-sm">
            <button type="button" className="flex w-full items-start gap-3 text-left" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
              <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", tone[e.kind])} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block">
                  <strong>{e.user}</strong> {label[e.kind]}
                  {e.what && <span className="text-ink-soft"> · {e.what}</span>}
                </span>
                <span className="block text-xs text-ink-faint">
                  {formatDateTime(e.at)}
                  {e.lotCount > 0 && ` · ${plural(e.lotCount, "tamanho", "tamanhos")}`}
                  {e.orders != null && ` · ${plural(e.orders, "pedido", "pedidos")}`}
                  {e.pages != null && e.kind === "PRINT" && ` · ${plural(e.pages, "página", "páginas")}`}
                </span>
              </span>
              {e.lots.length > 0 && (
                <ChevronRight className={cx("mt-1 size-4 shrink-0 text-ink-faint transition-transform", expanded === e.id && "rotate-90")} aria-hidden />
              )}
            </button>
            {expanded === e.id && e.lots.length > 0 && (
              <ul className="mt-2 ml-5 space-y-0.5 text-xs text-ink-soft">
                {e.lots.map((n, i) => (
                  <li key={i} className="truncate" title={n}>
                    {n}
                  </li>
                ))}
                {e.lotCount > e.lots.length && <li className="text-ink-faint">e mais {e.lotCount - e.lots.length}</li>}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {events.length > 4 && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="w-full border-t border-line px-5 py-2.5 text-sm text-action hover:underline">
          {open ? "Mostrar menos" : `Ver tudo (${events.length})`}
        </button>
      )}
    </Card>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Printer } from "lucide-react";
import { api } from "@/lib/client/api";
import type { JobDto } from "@/lib/serializers";
import { LotInfoPanel } from "./lot-info-panel";
import { LogoMark } from "./logo";
import { Alert, Button, buttonClass, ProgressBar, Spinner } from "./ui";

/**
 * Página de impressão: acompanha a geração do PDF e, quando fica pronto, abre o
 * PDF e chama a janela de impressão do navegador.
 */
export function PrintPage({ jobId }: { jobId: string | null }) {
  const [job, setJob] = useState<JobDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const printed = useRef(false);

  useEffect(() => {
    if (!jobId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await api<{ job: JobDto }>(`/api/jobs/${jobId}`);
        if (!alive) return;
        setJob(r.job);
        if (r.job.status === "QUEUED" || r.job.status === "PROCESSING") timer = setTimeout(tick, 1000);
      } catch (err) {
        if (alive) setError((err as Error).message);
      }
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [jobId]);

  useEffect(() => {
    document.title = job?.status === "COMPLETED" ? `Imprimir · ${job.outputName ?? "etiquetas"}` : "Gerando PDF…";
  }, [job]);

  const printNow = () => {
    try {
      frame.current?.contentWindow?.focus();
      frame.current?.contentWindow?.print();
    } catch {
      window.open(`/api/jobs/${jobId}/download?inline=1`, "_self");
    }
  };

  const ready = job?.status === "COMPLETED" && job.downloadable;
  // "Parou no meio?": imprime de novo só a partir da etiqueta N.
  const [from, setFrom] = useState("");
  const [startAt, setStartAt] = useState(1);
  const pdfSrc = `/api/jobs/${jobId}/download?inline=1${startAt > 1 ? `&from=${startAt}` : ""}`;
  const resume = () => {
    const n = Math.floor(Number(from));
    if (!job?.pageCount || !Number.isFinite(n) || n < 1 || n > job.pageCount) return;
    printed.current = false;
    setStartAt(n);
  };

  if (ready) {
    return (
      <div className="flex h-dvh flex-col bg-night">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 text-white">
          <div className="flex min-w-0 items-center gap-3">
            <LogoMark className="size-7" />
            <span className="truncate text-sm">
              {job.outputName} · {job.pageCount} {job.pageCount === 1 ? "página" : "páginas"}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(job.pageCount ?? 0) > 1 && (
              <form
                className="flex items-center gap-2 rounded-lg border border-white/15 px-2 py-1 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  resume();
                }}
              >
                <span className="text-white/80">{startAt > 1 ? `Imprimindo da ${startAt} em diante ·` : "Parou no meio?"} Continuar da etiqueta</span>
                <input
                  type="number"
                  min={1}
                  max={job.pageCount ?? undefined}
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                  placeholder="nº"
                  aria-label="Número da etiqueta para continuar"
                  className="h-7 w-16 rounded-md border border-white/20 bg-white/10 px-2 text-center text-white tabular-nums placeholder:text-white/40"
                />
                <span className="text-white/60">de {job.pageCount}</span>
                <Button size="sm" variant="secondary" type="submit" disabled={!from}>
                  Continuar
                </Button>
              </form>
            )}
            <a href={`/api/jobs/${jobId}/download`} className={buttonClass("secondary", "sm")}>
              <Download className="size-4" aria-hidden /> Baixar
            </a>
            <Button size="sm" onClick={printNow}>
              <Printer className="size-4" aria-hidden /> Imprimir
            </Button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <LotInfoPanel job={job} />
        <iframe
          ref={frame}
          key={startAt}
          src={pdfSrc}
          title="PDF para impressão"
          className="min-h-0 w-full flex-1 border-0 bg-white"
          onLoad={() => {
            if (printed.current) return;
            printed.current = true;
            // Espera o leitor de PDF do navegador terminar de abrir antes de imprimir.
            setTimeout(printNow, 600);
          }}
        />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <div className="glass w-full max-w-md space-y-5 rounded-2xl border border-line p-6">
        <div className="flex items-center gap-3">
          <LogoMark className="size-8" />
          <h1 className="text-lg font-semibold">{job?.status === "FAILED" ? "Não foi possível gerar o PDF" : "Gerando o PDF para imprimir"}</h1>
        </div>
        {error ? (
          <Alert tone="danger">{error}</Alert>
        ) : job?.status === "FAILED" ? (
          <Alert tone="danger">{job.error ?? "Tente gerar de novo na impressão em massa."}</Alert>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>{job?.stage ?? "Preparando…"}</span>
                <span className="tabular-nums text-ink-soft">{job?.progress ?? 0}%</span>
              </div>
              <ProgressBar value={job?.progress ?? 0} label="Andamento da geração" />
            </div>
            <p className="flex items-center gap-2 text-sm text-ink-soft">
              <Spinner /> A janela de impressão abre sozinha quando o PDF ficar pronto.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

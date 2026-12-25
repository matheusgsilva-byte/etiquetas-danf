/**
 * Análise de PDFs grandes em paralelo: as páginas são divididas em faixas e cada
 * faixa é lida numa linha de execução (worker_threads) própria.
 * ANALYZE_THREADS controla quantas (padrão 4; 1 desliga).
 */
import { Worker } from "node:worker_threads";
import type { PageAnalysis } from "./analyze";

/** Abaixo disso não compensa abrir outra linha de execução. */
export const MIN_PAGES_PER_THREAD = 120;

export function analyzeThreads(): number {
  const n = Number(process.env.ANALYZE_THREADS ?? 4);
  return Number.isFinite(n) && n >= 1 ? Math.min(8, Math.floor(n)) : 1;
}

export interface RangeRequest {
  bytes: Uint8Array;
  start: number;
  end: number;
  filename: string;
  render: boolean;
}

export async function analyzeInThreads(
  bytes: Uint8Array,
  pageCount: number,
  threads: number,
  filename: string,
  render: boolean,
): Promise<PageAnalysis[]> {
  const size = Math.ceil(pageCount / threads);
  const ranges: [number, number][] = [];
  for (let s = 0; s < pageCount; s += size) ranges.push([s, Math.min(pageCount, s + size)]);
  const parts = await Promise.all(ranges.map(([start, end]) => runRange({ bytes, start, end, filename, render })));
  return parts.flat().map((p) => ({ ...p, thumbnail: p.thumbnail ? Buffer.from(p.thumbnail) : null }));
}

function runRange(req: RangeRequest): Promise<PageAnalysis[]> {
  // O worker roda TypeScript via tsx (o mesmo usado por "npm run worker").
  const entry = new URL("./analyze-thread.ts", import.meta.url);
  return new Promise((resolve, reject) => {
    const w = new Worker(entry, { workerData: req, execArgv: ["--import", "tsx"] });
    w.once("message", (m: { ok: true; pages: PageAnalysis[] } | { ok: false; error: string }) => {
      if (m.ok) resolve(m.pages);
      else reject(new Error(m.error));
      void w.terminate();
    });
    w.once("error", reject);
    w.once("exit", (code) => code !== 0 && reject(new Error(`Leitura do PDF parou (código ${code}).`)));
  });
}

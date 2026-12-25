/** Linha de execução que lê uma faixa de páginas (ver analyze-threads.ts). */
import { parentPort, workerData } from "node:worker_threads";
import { PDFDocument } from "pdf-lib";
import { analyzeRange } from "./analyze";
import type { RangeRequest } from "./analyze-threads";

const req = workerData as RangeRequest;
try {
  const doc = await PDFDocument.load(req.bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = await analyzeRange(doc, req.bytes, req.start, req.end, req.filename, { render: req.render });
  parentPort!.postMessage({ ok: true, pages });
} catch (err) {
  parentPort!.postMessage({ ok: false, error: (err as Error).message });
}

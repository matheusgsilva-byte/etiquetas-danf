/**
 * Busca as etiquetas e os DANFEs dos pedidos escolhidos no site da UpSeller e
 * coloca os PDFs na impressão em massa (que segue o fluxo normal de análise).
 * Só pede os PDFs: não muda nenhum estado do pedido na UpSeller.
 */
import { db } from "../../lib/db";
import { refreshBatchStatus } from "../../lib/batch-service";
import { addSourceFile } from "../../lib/source-files";
import {
  downloadPdf,
  invoicePdfUrl,
  labelPdfUrl,
  orgSession,
  trackSession,
  UpsellerAuthError,
  UpsellerWebError,
} from "../../lib/upseller-web";

const CHUNK = 300; // limite da UpSeller por pedido de impressão

export async function processUpsellerImport(importId: string) {
  const imp = await db.upsellerImport.findUnique({ where: { id: importId }, include: { org: true } });
  if (!imp || imp.status === "DONE") return;
  const step = (text: string) => db.upsellerImport.update({ where: { id: importId }, data: { status: "RUNNING", step: text } });
  try {
    const session = orgSession(imp.org);
    const chunks: { ids: string[]; auths: string[] }[] = [];
    for (let i = 0; i < imp.orderIds.length; i += CHUNK) {
      const ids = imp.orderIds.slice(i, i + CHUNK);
      const auths = [...new Set(imp.authIds.slice(i, i + CHUNK).filter(Boolean))];
      chunks.push({ ids, auths });
    }
    const stamp = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).replace(/[/:]/g, "-");
    await trackSession(imp.orgId, async () => {
      for (const [n, c] of chunks.entries()) {
        const part = chunks.length > 1 ? ` ${n + 1} de ${chunks.length}` : "";
        await step(`Gerando etiquetas${part} na UpSeller…`);
        const labelUrl = await labelPdfUrl(session, c.ids, c.auths);
        await step(`Baixando etiquetas${part}…`);
        await addSourceFile(imp.orgId, imp.batchId, `UpSeller etiquetas ${stamp}${part ? ` (${n + 1})` : ""}.pdf`, await downloadPdf(labelUrl));

        await step(`Gerando DANFEs${part} na UpSeller…`);
        const invUrl = await invoicePdfUrl(session, c.ids);
        await step(`Baixando DANFEs${part}…`);
        await addSourceFile(imp.orgId, imp.batchId, `UpSeller DANFE ${stamp}${part ? ` (${n + 1})` : ""}.pdf`, await downloadPdf(invUrl));
      }
    });
    await db.upsellerImport.update({ where: { id: importId }, data: { status: "DONE", step: "Pronto", error: null } });
  } catch (err) {
    const msg =
      err instanceof UpsellerAuthError || err instanceof UpsellerWebError
        ? err.message
        : "Não foi possível buscar os PDFs na UpSeller. Tente de novo.";
    if (!(err instanceof UpsellerAuthError || err instanceof UpsellerWebError)) console.error("[upseller-import]", importId, err);
    await db.upsellerImport.update({ where: { id: importId }, data: { status: "FAILED", error: msg } });
    await refreshBatchStatus(imp.batchId).catch(() => undefined);
  }
}

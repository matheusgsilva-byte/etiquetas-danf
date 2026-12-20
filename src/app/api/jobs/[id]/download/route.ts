import { PDFDocument } from "pdf-lib";
import { ApiError, requireSession, route, type IdParams } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientInfo } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { assertOrgKey, storage } from "@/lib/storage";
import { contentDisposition } from "@/lib/storage/signing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Entrega o PDF gerado direto pelo servidor (em fluxo, sem carregar na memória).
 * Antes era um redirecionamento para um link pré-assinado do armazenamento, que
 * o provedor passou a recusar (SignatureDoesNotMatch).
 * ?inline=1 abre no navegador para visualização.
 */
export const GET = route(async (req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const job = await db.job.findFirst({ where: { id, orgId: s.org.id, deletedAt: null } });
  if (!job) throw new ApiError(404, "Processamento não encontrado.");
  if (job.status === "EXPIRED") throw new ApiError(410, "Este PDF expirou pela política de retenção e foi excluído.");
  if (job.status !== "COMPLETED" || !job.outputKey) throw new ApiError(409, "O PDF ainda não está disponível.");
  assertOrgKey(s.org.id, job.outputKey);

  const url = new URL(req.url);
  const inline = url.searchParams.get("inline") === "1";
  // ?from=N: só da página N em diante (a impressora parou no meio e vai continuar dali).
  const from = Number(url.searchParams.get("from") ?? "");
  if (Number.isInteger(from) && from > 1) {
    const src = await PDFDocument.load(await storage().get(job.outputKey), { updateMetadata: false });
    const count = src.getPageCount();
    if (from > count) throw new ApiError(400, `Este PDF tem ${count} páginas.`);
    const out = await PDFDocument.create();
    const pages = await out.copyPages(src, Array.from({ length: count - from + 1 }, (_, i) => from - 1 + i));
    for (const page of pages) out.addPage(page);
    const bytes = await out.save({ useObjectStreams: true });
    const name = (job.outputName ?? "etiquetas.pdf").replace(/\.pdf$/i, `_a-partir-da-${from}.pdf`);
    return new Response(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(bytes.length),
        "Content-Disposition": contentDisposition(name, inline),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const file = await storage().stream(job.outputKey);
  if (!file) throw new ApiError(410, "O arquivo deste PDF não foi encontrado no armazenamento. Gere o PDF novamente.");
  const { ip } = await clientInfo();
  await audit(s.org.id, s.user.id, inline ? "job.viewed" : "job.downloaded", id, undefined, ip);
  return new Response(file.body, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      ...(file.size ? { "Content-Length": String(file.size) } : {}),
      "Content-Disposition": contentDisposition(job.outputName ?? "etiquetas.pdf", inline),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

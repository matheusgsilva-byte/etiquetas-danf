import { z } from "zod";
import { ApiError, json, parseBody, requireSession, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { encryptSession, parseSessionPaste, testSession, UpsellerAuthError, UpsellerWebError } from "@/lib/upseller-web";

/** Situação da conexão com o site da UpSeller (nunca devolve a sessão). */
export const GET = route(async () => {
  const s = await requireSession();
  const o = s.org;
  return json({
    connected: !!o.upsellerSessionEnc,
    expired: o.upsellerSessionError === "EXPIRED",
    connectedAt: o.upsellerSessionAt,
    lastOkAt: o.upsellerSessionOkAt,
  });
});

const schema = z.object({ paste: z.string().min(10, "Cole o texto copiado da UpSeller.").max(100_000) });

/** Conecta (ou reconecta): testa a sessão com uma consulta de leitura e guarda criptografada. */
export const PUT = route(async (req) => {
  const s = await requireSession();
  await rateLimit(`upseller-connect:${s.org.id}`, 20, 900);
  const { paste } = await parseBody(req, schema);
  let session;
  try {
    session = parseSessionPaste(paste);
  } catch (err) {
    throw new ApiError(400, (err as Error).message);
  }
  let test;
  try {
    test = await testSession(session);
  } catch (err) {
    if (err instanceof UpsellerAuthError)
      throw new ApiError(400, "A UpSeller não aceitou essa sessão. Entre na UpSeller de novo e copie outra vez.");
    if (err instanceof UpsellerWebError) throw new ApiError(502, err.message);
    throw new ApiError(502, "Não consegui falar com a UpSeller agora. Tente em instantes.");
  }
  const now = new Date();
  await db.organization.update({
    where: { id: s.org.id },
    data: { upsellerSessionEnc: encryptSession(session), upsellerSessionAt: now, upsellerSessionOkAt: now, upsellerSessionError: null },
  });
  await audit(s.org.id, s.user.id, "org.upseller_connect", s.org.id, {});
  return json({ connected: true, expired: false, connectedAt: now, lastOkAt: now, test });
});

export const DELETE = route(async () => {
  const s = await requireSession();
  await db.organization.update({
    where: { id: s.org.id },
    data: { upsellerSessionEnc: null, upsellerSessionAt: null, upsellerSessionOkAt: null, upsellerSessionError: null },
  });
  await audit(s.org.id, s.user.id, "org.upseller_disconnect", s.org.id, {});
  return json({ connected: false });
});

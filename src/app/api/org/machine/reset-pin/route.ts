import { z } from "zod";
import { ApiError, json, parseBody, requireRole, requireSession, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { hashPassword, verifyPassword } from "@/lib/auth/crypto";
import { db } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";

const schema = z.object({
  /** Senha de login de quem está trocando (confirma que é o administrador). */
  accountPassword: z.string().min(1).max(128),
  newPin: z.string().trim().min(4, "A senha deve ter pelo menos 4 caracteres.").max(64),
});

/** Cria ou troca a senha da máquina (admin, confirmando a própria senha de login). */
export const POST = route(async (req) => {
  const s = await requireSession();
  requireRole(s, ["OWNER", "ADMIN"]);
  const body = await parseBody(req, schema);
  await rateLimit(`machine-pin-reset:${s.user.id}`, 10, 900);
  const user = await db.user.findUnique({ where: { id: s.user.id }, select: { passwordHash: true } });
  if (!user || !(await verifyPassword(body.accountPassword, user.passwordHash))) {
    throw new ApiError(403, "Senha de login incorreta.");
  }
  await db.organization.update({ where: { id: s.org.id }, data: { massPinHash: await hashPassword(body.newPin) } });
  await audit(s.org.id, s.user.id, "org.machine_pin_changed", s.org.id);
  return json({ ok: true });
});

import { z } from "zod";
import { ApiError, json, parseBody, requireRole, requireSession, route } from "@/lib/api";
import { audit } from "@/lib/audit";
import { hashPassword, verifyPassword } from "@/lib/auth/crypto";
import { db } from "@/lib/db";
import { machineSettings } from "@/lib/machine-settings";
import { rateLimit } from "@/lib/rate-limit";

export const GET = route(async () => {
  const s = await requireSession();
  return json(machineSettings(s.org));
});

const schema = z.object({
  threshold: z.number().int().min(1).max(9999),
  countBy: z.enum(["VARIATION", "PRODUCT"]),
  /** Senha atual da máquina (obrigatória quando já existe). */
  pin: z.string().max(64).optional(),
  /** Primeira senha (quando ainda não existe; só admin). */
  newPin: z.string().trim().min(4, "A senha deve ter pelo menos 4 caracteres.").max(64).optional(),
});

/** Muda as regras da máquina de embalar: exige a senha da máquina. */
export const PUT = route(async (req) => {
  const s = await requireSession();
  const body = await parseBody(req, schema);
  let pinHash: string | undefined;
  if (s.org.massPinHash) {
    await rateLimit(`machine-pin:${s.org.id}`, 10, 900);
    if (!body.pin || !(await verifyPassword(body.pin, s.org.massPinHash))) {
      throw new ApiError(403, "Senha incorreta.", "WRONG_PIN");
    }
  } else {
    requireRole(s, ["OWNER", "ADMIN"]);
    if (!body.newPin) throw new ApiError(400, "Crie uma senha para proteger essas regras.");
    pinHash = await hashPassword(body.newPin);
  }
  const org = await db.organization.update({
    where: { id: s.org.id },
    data: { massThreshold: body.threshold, massCountBy: body.countBy, ...(pinHash ? { massPinHash: pinHash } : {}) },
  });
  await audit(s.org.id, s.user.id, "org.machine_settings", s.org.id, { threshold: body.threshold, countBy: body.countBy });
  return json(machineSettings(org));
});

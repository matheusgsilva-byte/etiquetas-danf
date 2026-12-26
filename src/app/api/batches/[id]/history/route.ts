import { ApiError, json, requireSession, route, type IdParams } from "@/lib/api";
import { db } from "@/lib/db";
import { lotNames } from "@/lib/print-history";

/**
 * Histórico da impressão em massa: cada PDF gerado (quem, quando, quais lotes)
 * e cada vez que alguém desmarcou ou marcou como impresso.
 */
export const GET = route(async (_req, { params }: IdParams) => {
  const s = await requireSession();
  const { id } = await params;
  const batch = await db.batch.findFirst({ where: { id, orgId: s.org.id }, select: { id: true } });
  if (!batch) throw new ApiError(404, "Impressão não encontrada.");

  const [jobs, logs, names] = await Promise.all([
    db.job.findMany({
      where: { batchId: id, status: "COMPLETED" },
      orderBy: { queuedAt: "desc" },
      take: 200,
      select: { id: true, queuedAt: true, finishedAt: true, createdById: true, settings: true, pageCount: true },
    }),
    db.auditLog.findMany({
      where: { orgId: s.org.id, targetId: id, action: { in: ["mass.unprint", "mass.mark_printed"] } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    lotNames(id),
  ]);
  const userIds = [...new Set([...jobs.map((j) => j.createdById), ...logs.map((l) => l.userId).filter((u): u is string => !!u)])];
  const users = new Map((await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  const events = [
    ...jobs.map((j) => {
      const st = (j.settings ?? {}) as { lotKeys?: string[]; docFilter?: string };
      const keys = st.lotKeys ?? [];
      return {
        id: j.id,
        at: (j.finishedAt ?? j.queuedAt).toISOString(),
        kind: "PRINT" as const,
        user: users.get(j.createdById) ?? "—",
        what: st.docFilter === "DOC" ? "DANFE/declaração" : st.docFilter === "LABEL" ? "Etiquetas" : "Etiqueta + DANFE",
        pages: j.pageCount ?? null,
        orders: null as number | null,
        lots: keys.slice(0, 30).map((k) => names.get(k) ?? k),
        lotCount: keys.length,
      };
    }),
    ...logs.map((l) => {
      const m = (l.meta ?? {}) as { pages?: number; orders?: number; lots?: string[]; lotCount?: number };
      return {
        id: l.id,
        at: l.createdAt.toISOString(),
        kind: l.action === "mass.unprint" ? ("UNPRINT" as const) : ("MARK" as const),
        user: (l.userId && users.get(l.userId)) || "—",
        what: null as string | null,
        pages: m.pages ?? null,
        orders: m.orders ?? null,
        lots: m.lots ?? [],
        lotCount: m.lotCount ?? m.lots?.length ?? 0,
      };
    }),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return json({ events });
});

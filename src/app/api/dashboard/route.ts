import { json, requireSession, route } from "@/lib/api";
import { machineSettings } from "@/lib/machine-settings";
import { batchLabel } from "@/lib/batch-name";
import { db } from "@/lib/db";
import { serializeJob } from "@/lib/serializers";
import { massSummary } from "@/lib/mass-summary";
import { getUsage } from "@/lib/usage";

/** Indicadores do painel. ?days=0 (hoje)|7|30|90 (padrão 30). */
export const GET = route(async (req) => {
  const s = await requireSession();
  const daysParam = Number(new URL(req.url).searchParams.get("days") ?? 30);
  const days = [0, 7, 30, 90].includes(daysParam) ? daysParam : 30;
  // Dia de hoje no fuso de São Paulo.
  const todayKey = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const startOfToday = new Date(`${todayKey}T00:00:00-03:00`);
  const since = days === 0 ? startOfToday : new Date(Date.now() - days * 86_400_000);
  const orgId = s.org.id;

  const [filesImported, labelsIdentified, completedJobs, statusCounts, recent, active, usage] = await Promise.all([
    db.sourceFile.count({ where: { orgId, createdAt: { gte: since } } }),
    db.label.count({ where: { batch: { orgId }, createdAt: { gte: since } } }),
    db.job.findMany({
      where: { orgId, status: { in: ["COMPLETED", "EXPIRED"] }, finishedAt: { gte: since } },
      select: { pageCount: true, labelsIncluded: true, labelsDiscarded: true, marketplaceCounts: true, durationMs: true, finishedAt: true },
    }),
    db.job.groupBy({ by: ["status"], where: { orgId, queuedAt: { gte: since } }, _count: true }),
    db.job.findMany({
      where: { orgId, deletedAt: null },
      orderBy: { queuedAt: "desc" },
      take: 8,
      include: { batch: { select: { name: true, title: true } } },
    }),
    db.job.count({ where: { orgId, status: { in: ["QUEUED", "PROCESSING"] } } }),
    getUsage(orgId),
  ]);

  // Expedição de hoje (fuso de São Paulo) e produtos/lojas do período.
  const [labelsToday, printedTodayJobs, duplicatesBlocked, topProducts, byStoreRows, massOpen, mass] = await Promise.all([
    db.label.count({ where: { batch: { orgId }, createdAt: { gte: startOfToday } } }),
    db.job.findMany({ where: { orgId, status: "COMPLETED", finishedAt: { gte: startOfToday } }, select: { labelsIncluded: true } }),
    db.label.count({ where: { batch: { orgId }, createdAt: { gte: since }, duplicateType: { not: null }, excluded: true } }),
    db.$queryRaw<{ lotKey: string; n: bigint; description: string | null; variation: string | null; quantity: number | null }[]>`
      SELECT l."lotKey", count(DISTINCT coalesce(l."orderRef", l."id")) AS n, max(l."description") AS description, max(l."variation") AS variation, max(l."quantity") AS quantity
      FROM "Label" l JOIN "Batch" b ON b."id" = l."batchId"
      WHERE b."orgId" = ${orgId} AND l."createdAt" >= ${since} AND l."lotKey" IS NOT NULL AND l."excluded" = false
      GROUP BY l."lotKey" ORDER BY n DESC LIMIT 8`,
    db.$queryRaw<{ store: string | null; n: bigint }[]>`
      SELECT l."store", count(DISTINCT coalesce(l."orderRef", l."id")) AS n
      FROM "Label" l JOIN "Batch" b ON b."id" = l."batchId"
      WHERE b."orgId" = ${orgId} AND l."createdAt" >= ${since} AND l."excluded" = false
      GROUP BY l."store"`,
    db.batch.count({ where: { orgId, kind: "MASS", deletedAt: null, status: { notIn: ["COMPLETED"] }, files: { some: {} } } }),
    massSummary(orgId, startOfToday, machineSettings(s.org)),
  ]);

  const byMarketplace: Record<string, number> = {};
  let pagesGenerated = 0;
  let labelsPrinted = 0;
  let labelsDiscarded = 0;
  let durationSum = 0;
  let durationCount = 0;
  // Gráfico: por dia, ou hora a hora quando o período é "hoje".
  const daily = new Map<string, number>();
  const hourOf = (d: Date) => Number(d.toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false })) % 24;
  if (days === 0) {
    for (let h = 0; h <= hourOf(new Date()); h++) daily.set(`${String(h).padStart(2, "0")}h`, 0);
  } else {
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86_400_000);
      daily.set(d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }), 0);
    }
  }
  for (const j of completedJobs) {
    pagesGenerated += j.pageCount ?? 0;
    labelsPrinted += j.labelsIncluded;
    labelsDiscarded += j.labelsDiscarded;
    if (j.durationMs) {
      durationSum += j.durationMs;
      durationCount++;
    }
    for (const [mp, n] of Object.entries((j.marketplaceCounts as Record<string, number>) ?? {})) {
      byMarketplace[mp] = (byMarketplace[mp] ?? 0) + n;
    }
    if (j.finishedAt) {
      const key =
        days === 0
          ? `${String(hourOf(j.finishedAt)).padStart(2, "0")}h`
          : j.finishedAt.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
      if (daily.has(key)) daily.set(key, daily.get(key)! + j.labelsIncluded);
    }
  }

  return json({
    days,
    totals: {
      filesImported,
      labelsIdentified,
      labelsPrinted,
      labelsDiscarded,
      pagesGenerated,
      pdfsGenerated: completedJobs.length,
      avgDurationMs: durationCount ? Math.round(durationSum / durationCount) : null,
      activeJobs: active,
    },
    byMarketplace,
    statusCounts: Object.fromEntries(statusCounts.map((c) => [c.status, c._count])),
    daily: [...daily.entries()].map(([date, labels]) => ({ date, labels })),
    recent: recent.map((j) => ({ ...serializeJob(j), batchName: batchLabel(j.batch) })),
    usage,
    today: {
      labels: labelsToday,
      printed: printedTodayJobs.reduce((a, j) => a + j.labelsIncluded, 0),
      massOpen,
    },
    duplicatesBlocked,
    topProducts: topProducts.map((p) => ({
      lotKey: p.lotKey,
      count: Number(p.n),
      description: p.description,
      variation: p.variation,
      quantity: p.quantity,
    })),
    byStore: byStoreRows
      .map((r) => ({ store: r.store ?? "Sem código", count: Number(r.n) }))
      .sort((a, b) => b.count - a.count),
    mass,
  });
});

import { json, requireRole, requireSession, route } from "@/lib/api";
import { salesByDate, salesByShop, spDate, topSkus, unsold, upsellerStatus } from "@/lib/upseller";

export const dynamic = "force-dynamic";

const reason = (r: PromiseSettledResult<unknown>) =>
  r.status === "rejected" ? ((r.reason as Error)?.message ?? "Erro ao consultar a UpSeller.") : null;

/**
 * Vendas da UpSeller para o Painel: últimos 7 dias (limite da UpSeller por
 * consulta), por dia e por loja, SKUs mais vendidos e produtos parados.
 * Restrito ao proprietário da conta.
 */
export const GET = route(async () => {
  const s = await requireSession();
  // Dados financeiros: só o proprietário da conta vê (funcionários não).
  requireRole(s, ["OWNER"]);
  const status = upsellerStatus();
  if (!status.configured) return json({ configured: false, missing: status.missing });

  const begin = spDate(6);
  const end = spDate(0);
  const prevBegin = spDate(13);
  const prevEnd = spDate(7);
  const [byDate, prevByDate, byShop, skus, stale] = await Promise.allSettled([
    salesByDate(begin, end),
    salesByDate(prevBegin, prevEnd),
    salesByShop(begin, end),
    topSkus(begin, end, 10),
    unsold(2, 8),
  ]);
  const value = <T,>(r: PromiseSettledResult<T>, fallback: T) => (r.status === "fulfilled" ? r.value : fallback);
  const errors = [byDate, byShop, skus, stale].map(reason).filter(Boolean);

  return json({
    configured: true,
    range: { begin, end },
    byDate: value(byDate, []),
    previous: value(prevByDate, []),
    byShop: value(byShop, []),
    topSkus: value(skus, { list: [], total: 0 }),
    unsold: value(stale, { list: [], total: 0 }),
    error: errors.length ? errors[0] : null,
  });
});

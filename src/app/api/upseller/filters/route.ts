import { json, requireSession, route } from "@/lib/api";
import { upsellerCall } from "@/lib/upseller-route";
import { filterOptions, orgSession, trackSession } from "@/lib/upseller-web";

export const runtime = "nodejs";

/** Lojas e métodos de envio da UpSeller, para os filtros da página Pedidos. */
export const GET = route(async () => {
  const s = await requireSession();
  const session = await upsellerCall(async () => orgSession(s.org));
  return json(await upsellerCall(() => trackSession(s.org.id, () => filterOptions(session))));
});

/**
 * Integração com a UpSeller (somente leitura).
 *
 * - API aberta (REST, https://openapi.upseller.com/erp/...): estoque, pedidos
 *   manuais e produtos. Cabeçalhos X-Upseller-Client-Id e X-Upseller-Api-Token.
 * - MCP (https://openapi.upseller.com/mcp, JSON-RPC por HTTP): as análises de
 *   vendas (por dia, por loja, por SKU e produtos parados) só existem aqui.
 *   Autenticação "Authorization: Bearer <token MCP>".
 *
 * Não há etiquetas, NF-e/DANFE nem declaração de conteúdo na API: esses
 * continuam vindo dos PDFs exportados da UpSeller. O LabelHub só consulta —
 * nenhuma ferramenta de criação é chamada.
 *
 * Limites: consultas de vendas aceitam no máximo 7 dias (inclusive). As
 * respostas ficam 5 minutos em cache para respeitar o limite por minuto.
 */
import { env } from "./env";

const BASE = "https://openapi.upseller.com";
const CACHE_MS = 5 * 60_000;

export class UpsellerError extends Error {}

export function upsellerStatus() {
  const e = env();
  return {
    configured: !!(e.UPSELLER_CLIENT_ID && e.UPSELLER_API_TOKEN && e.UPSELLER_MCP_TOKEN),
    missing: [
      !e.UPSELLER_CLIENT_ID && "UPSELLER_CLIENT_ID",
      !e.UPSELLER_API_TOKEN && "UPSELLER_API_TOKEN",
      !e.UPSELLER_MCP_TOKEN && "UPSELLER_MCP_TOKEN",
    ].filter(Boolean) as string[],
  };
}

// ---------------------------------------------------------------- cache
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as Promise<T>;
  const value = fn().catch((err) => {
    cache.delete(key); // erro não fica em cache
    throw err;
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

function unwrap<T>(body: { code?: number; message?: string; data?: T }): T {
  if (body.code !== 0) {
    if (body.code === 4003) throw new UpsellerError("A UpSeller recusou o token (código 4003). Confira se ele não foi redefinido.");
    throw new UpsellerError(`A UpSeller respondeu com erro ${body.code ?? "?"}: ${body.message ?? "sem detalhes"}.`);
  }
  return body.data as T;
}

// ---------------------------------------------------------------- REST
export async function restPost<T>(path: string, body: unknown): Promise<T> {
  const e = env();
  if (!e.UPSELLER_CLIENT_ID || !e.UPSELLER_API_TOKEN) throw new UpsellerError("API da UpSeller não configurada.");
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Upseller-Client-Id": e.UPSELLER_CLIENT_ID,
      "X-Upseller-Api-Token": e.UPSELLER_API_TOKEN,
      "X-Upseller-Language": "pt",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new UpsellerError(`A UpSeller não respondeu (HTTP ${res.status}).`);
  return unwrap<T>(await res.json());
}

// ---------------------------------------------------------------- MCP
let mcpSession: { id: string | null; at: number } | null = null;
let rpcId = 0;

async function mcpRequest(method: string, params: unknown, notify = false): Promise<unknown> {
  const e = env();
  if (!e.UPSELLER_MCP_TOKEN) throw new UpsellerError("Token MCP da UpSeller não configurado.");
  const res = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${e.UPSELLER_MCP_TOKEN}`,
      "X-Upseller-Language": "pt",
      ...(mcpSession?.id ? { "Mcp-Session-Id": mcpSession.id } : {}),
    },
    body: JSON.stringify(notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++rpcId, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  const sid = res.headers.get("mcp-session-id");
  if (sid && mcpSession) mcpSession.id = sid;
  if (notify) return null;
  if (res.status === 401 || res.status === 403) throw new UpsellerError("A UpSeller recusou o token MCP. Confira se ele não foi redefinido.");
  if (res.status === 404 && mcpSession) {
    mcpSession = null; // sessão expirada
    throw new UpsellerError("Sessão expirada");
  }
  if (!res.ok) throw new UpsellerError(`A UpSeller não respondeu (HTTP ${res.status}).`);
  const text = await res.text();
  // Resposta em JSON direto ou em evento SSE ("data: {...}").
  const payload = text.trim().startsWith("{")
    ? text
    : text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .pop() ?? "{}";
  const json = JSON.parse(payload) as { result?: unknown; error?: { message?: string } };
  if (json.error) throw new UpsellerError(`Erro da UpSeller: ${json.error.message ?? "desconhecido"}.`);
  return json.result;
}

let initializing: Promise<void> | null = null;

async function ensureMcpSession() {
  // Renova a sessão a cada 20 minutos; consultas simultâneas esperam a mesma abertura.
  if (mcpSession?.id && Date.now() - mcpSession.at < 20 * 60_000) return;
  initializing ??= (async () => {
    mcpSession = { id: null, at: Date.now() };
    try {
      await mcpRequest("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "labelhub", version: "1.0" },
      });
      await mcpRequest("notifications/initialized", {}, true);
    } catch (err) {
      mcpSession = null;
      throw err;
    }
  })().finally(() => {
    initializing = null;
  });
  return initializing;
}

/** Chama uma ferramenta de consulta do MCP da UpSeller. */
async function mcpTool<T>(name: string, request: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await ensureMcpSession();
    try {
      const result = (await mcpRequest("tools/call", { name, arguments: { request } })) as {
        content?: { type: string; text?: string }[];
        isError?: boolean;
      };
      const text = result?.content?.find((c) => c.type === "text")?.text ?? "{}";
      let body: { code?: number; message?: string; data?: T };
      try {
        body = JSON.parse(text);
      } catch {
        throw new UpsellerError(result?.isError ? `Erro da UpSeller: ${text.slice(0, 200)}` : "Resposta inesperada da UpSeller.");
      }
      return unwrap<T>(body);
    } catch (err) {
      if (attempt === 0 && err instanceof UpsellerError && err.message === "Sessão expirada") continue;
      throw err;
    }
  }
  throw new UpsellerError("Não foi possível falar com a UpSeller.");
}

// ---------------------------------------------------------------- consultas
export interface SalesRow {
  orderCount: number;
  amount: number;
  validOrders: number;
  validSales: number;
  canceledOrders: number;
  canceledSales: number;
  customers: number;
  salesPerCustomer: number;
}
export type DaySales = SalesRow & { date: string };
export type ShopSales = SalesRow & { shopId: number; shopName: string; platform: string };
export interface SkuSales {
  sku: string;
  productName: string;
  productImg: string | null;
  shopName: string | null;
  platform: string | null;
  validOrders: number;
  sales: number;
  averagePrice: number;
}
export interface UnsoldItem {
  sku: string;
  title?: string;
  productImg?: string | null;
  img?: string | null;
  unsaleableDay?: number;
  saleCount?: number;
  warehouseName?: string;
}

/** Data em yyyy-MM-dd no fuso de São Paulo, `offset` dias atrás. */
export function spDate(offset = 0) {
  return new Date(Date.now() - offset * 86_400_000).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

export function salesByDate(beginDate: string, endDate: string) {
  return cached(`date:${beginDate}:${endDate}`, () =>
    mcpTool<{ list: DaySales[] }>("page_sales_performance_by_date", { beginDate, endDate }).then((d) => d.list ?? []),
  );
}

export function salesByShop(beginDate: string, endDate: string) {
  return cached(`shop:${beginDate}:${endDate}`, async () => {
    const all: ShopSales[] = [];
    for (let page = 1; page <= 6; page++) {
      const d = await mcpTool<{ list: ShopSales[]; total: number }>("page_sales_performance_by_shop", {
        beginDate,
        endDate,
        pageNum: page,
        pageSize: 50,
        sortName: "validSales",
        sortValue: "desc",
      });
      all.push(...(d.list ?? []));
      if (all.length >= (d.total ?? 0) || !d.list?.length) break;
    }
    return all;
  });
}

export function topSkus(beginDate: string, endDate: string, limit = 10) {
  return cached(`sku:${beginDate}:${endDate}:${limit}`, () =>
    mcpTool<{ list: SkuSales[]; total: number }>("page_product_sales_by_variation_sku", {
      beginDate,
      endDate,
      pageSize: Math.min(50, limit),
      sortName: "unitsSold",
      sortValue: "desc",
    }).then((d) => ({ list: d.list ?? [], total: d.total ?? 0 })),
  );
}

/** Produtos parados: windowType 1..6 = 15/30/60/90/180/360 dias. */
export function unsold(windowType = 2, limit = 8) {
  return cached(`unsold:${windowType}:${limit}`, () =>
    mcpTool<{ list: UnsoldItem[]; total: number }>("page_warehouse_unsold_sales", {
      timeType: windowType,
      pageSize: Math.min(50, limit),
      sortName: "unsaleableDay",
      sortValue: "desc",
    }).then((d) => ({ list: d.list ?? [], total: d.total ?? 0 })),
  );
}

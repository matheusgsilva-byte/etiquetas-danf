/**
 * Site da UpSeller (app.upseller.com) usado com a sessão de quem está logado.
 *
 * A API oficial não tem pedidos de marketplace nem etiquetas/DANFE; o site tem.
 * O LabelHub só LÊ pedidos e pede os PDFs de etiqueta e DANFE (que não mudam o
 * estado do pedido na UpSeller). Nada de emitir nota, organizar envio etc.
 *
 * A sessão (cookies) chega colada pela equipe ("Copiar como cURL" no Chrome) e
 * fica criptografada com APP_SECRET (AES-256-GCM).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Organization } from "@prisma/client";
import { db } from "./db";
import { env } from "./env";

const BASE = process.env.UPSELLER_WEB_BASE || "https://app.upseller.com"; // trocar só em testes

export class UpsellerAuthError extends Error {
  constructor(message = "A conexão com a UpSeller expirou. Reconecte em Configurações.") {
    super(message);
  }
}
export class UpsellerWebError extends Error {}

export interface UpsellerSession {
  cookie: string;
  userAgent?: string;
  deviceId?: string;
}

// ------------------------------------------------------------ criptografia
function key() {
  return createHash("sha256").update(`upseller-session:${env().APP_SECRET}`).digest();
}
export function encryptSession(s: UpsellerSession): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(JSON.stringify(s), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
}
export function decryptSession(enc: string): UpsellerSession {
  const [iv, tag, data] = enc.split(".").map((p) => Buffer.from(p, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8"));
}

/**
 * Lê o texto colado: "Copiar como cURL" (bash ou cmd do Windows), "Copiar
 * cabeçalhos de solicitação" ou só os cookies ("a=1; b=2").
 */
export function parseSessionPaste(text: string): UpsellerSession {
  const t = text.replace(/\^(["^&|<>])/g, "$1").replace(/\^\r?\n/g, " ").replace(/\\\r?\n/g, " ");
  const header = (name: string) => {
    const re = new RegExp(`(?:-H|--header)\\s+(['"])\\s*${name}\\s*:\\s*([\\s\\S]*?)\\1`, "i");
    const m = t.match(re);
    if (m) return m[2].trim();
    const line = t.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+)$`, "im"));
    return line ? line[1].trim() : undefined;
  };
  let cookie = header("cookie");
  if (!cookie) {
    const b = t.match(/(?:-b|--cookie)\s+(['"])([\s\S]*?)\1/);
    if (b) cookie = b[2].trim();
  }
  if (!cookie && /^[^\s=;]+=[^;]*(;\s*[^\s=;]+=[^;]*)+;?$/.test(t.trim())) cookie = t.trim();
  if (!cookie) throw new UpsellerWebError("Não encontrei a sessão nesse texto. Copie de novo com \"Copiar como cURL\".");
  return { cookie, userAgent: header("user-agent"), deviceId: header("deviceid") };
}

// ------------------------------------------------------------ chamadas
type Form = Record<string, string | number | undefined | null>;

async function call<T = unknown>(s: UpsellerSession, method: "GET" | "POST", path: string, form?: Form): Promise<T> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(form ?? {})) if (v !== undefined && v !== null) params.set(k, String(v));
  const url = method === "GET" && form ? `${BASE}${path}?${params}` : `${BASE}${path}`;
  const res = await fetch(url, {
    method,
    redirect: "manual",
    headers: {
      cookie: s.cookie,
      accept: "application/json, text/plain, */*",
      "accept-language": "pt-BR,pt;q=0.9",
      origin: BASE,
      referer: `${BASE}/pt/order/in-process`,
      "user-agent": s.userAgent ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      ...(s.deviceId ? { deviceid: s.deviceId } : {}),
      ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: method === "POST" ? params.toString() : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) throw new UpsellerAuthError();
  const text = await res.text();
  let j: { code?: number; msg?: string | null; data?: unknown };
  try {
    j = JSON.parse(text);
  } catch {
    // Página HTML no lugar do JSON = mandou para o login.
    if (/<html/i.test(text)) throw new UpsellerAuthError();
    throw new UpsellerWebError(`A UpSeller respondeu de um jeito inesperado (HTTP ${res.status}).`);
  }
  if (j.code !== 0) {
    const msg = j.msg ?? "";
    if (j.code === 401 || j.code === 403 || /login|logar|sess[ãa]o|token|expir|登录|未登录/i.test(msg)) throw new UpsellerAuthError();
    throw new UpsellerWebError(msg || `A UpSeller recusou o pedido (código ${j.code}).`);
  }
  return j.data as T;
}

/** Sessão da organização (ou erro pedindo para conectar). */
export function orgSession(org: Pick<Organization, "upsellerSessionEnc">): UpsellerSession {
  if (!org.upsellerSessionEnc) throw new UpsellerAuthError("Conecte a UpSeller em Configurações para buscar os pedidos.");
  try {
    return decryptSession(org.upsellerSessionEnc);
  } catch {
    throw new UpsellerAuthError("A conexão com a UpSeller precisa ser refeita em Configurações.");
  }
}

/** Marca na organização se a sessão funcionou ou expirou. */
export async function trackSession<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  try {
    const out = await fn();
    await db.organization.update({ where: { id: orgId }, data: { upsellerSessionOkAt: new Date(), upsellerSessionError: null } }).catch(() => undefined);
    return out;
  } catch (err) {
    if (err instanceof UpsellerAuthError) {
      await db.organization.update({ where: { id: orgId }, data: { upsellerSessionError: "EXPIRED" } }).catch(() => undefined);
    }
    throw err;
  }
}

// ------------------------------------------------------------ pedidos
/** Etapas da UpSeller (mesmos parâmetros que o site usa). */
export const STAGES = {
  TODOS: { label: "Todos", form: { orderState: "" } },
  EMITIR: { label: "Para Emitir", form: { orderState: "invoice_pending", isVoided: 0, invoiceStatus: "to_issue" } },
  ENVIAR: { label: "Para Enviar", form: { orderState: "to_ship", isVoided: 0, arrangeStatus: "to_arrange" } },
  IMPRIMIR: { label: "Para Imprimir", form: { orderState: "in_process", isVoided: 0, labelStatus: "success", warehouseType: 0 } },
  RETIRADA: { label: "Para Retirada", form: { orderState: "to_pickup", isVoided: 0 } },
} as const;
export type StageId = keyof typeof STAGES;

/** Valores que o site da UpSeller usa (descobertos no próprio site). */
export const TIME_TYPES = [0, 1, 5, 2, 6, 7, 3] as const;
export const SEARCH_TYPES = [0, 4, 8, 11, 3, 6, 10, 13, 9, 7, 12] as const;

export interface OrderFilters {
  stage: StageId;
  /** Só em "Para Retirada": to_pickup, pickup_exception (problema de retirada) ou uploading (subindo rastreio). */
  pickup?: string;
  /** Só em "Para Imprimir": 0 = não impressos, 1 = impressos. */
  printed?: 0 | 1;
  platform?: string;
  /** Lojas (id da loja na UpSeller). */
  shopIds?: string[];
  /** Métodos de envio (authId do canal logístico). */
  authIds?: string[];
  /** sku_item (1 item, qtd 1), sku_items (1 item, qtd > 1), skus_items (vários itens). */
  productTypes?: string[];
  /** "0-0" etiqueta não impressa, "0-1" etiqueta impressa, "1-0"/"1-1" lista de separação. */
  printState?: string;
  /** Nota: 0 não emitida, 1 emitida, 2 não enviada, 3 enviada. */
  invoice?: string;
  /** Tipo de data do período (ver TIME_TYPES). */
  timeType?: number;
  /** Tipo de busca (ver SEARCH_TYPES). */
  searchType?: number;
  start?: string; // "AAAA-MM-DD"
  end?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface UpsellerOrderItem {
  name: string;
  sku: string | null;
  variation: string | null;
  qty: number;
  image: string | null;
}
export interface UpsellerOrder {
  id: string;
  upCode: string;
  platformOrderId: string;
  platform: string;
  shopName: string;
  authId: string;
  buyerName: string;
  buyerPlace: string | null;
  shipping: string | null;
  trackingNumber: string | null;
  createdAt: string | null;
  timeoutAt: string | null;
  state: string;
  printed: boolean;
  printedAt: string | null;
  items: UpsellerOrderItem[];
}

interface RawItem {
  productName?: string;
  productSku?: string;
  variationSku?: string;
  productAttr?: string;
  productCount?: number;
  productImg?: string;
  warehouseSkuImgUrl?: string;
  isCancel?: number;
}
interface RawOrder {
  idStr: string;
  orderNumber: string;
  orderId: string;
  platform: string;
  shopName: string;
  authIdStr: string;
  buyerName?: string;
  buyerCountry?: string;
  providerName?: string;
  buyerSelectProvider?: string;
  trackingNumber?: string | null;
  orderCreateTime?: string;
  orderTimeoutTimeStr?: string;
  orderState: string;
  isPrintLabel?: number;
  labelPrintTime?: string | null;
  orderItemList?: RawItem[];
}

/** Só o que a equipe precisa ver (sem valores do pedido). */
function mapOrder(o: RawOrder): UpsellerOrder {
  return {
    id: o.idStr,
    upCode: o.orderNumber,
    platformOrderId: o.orderId,
    platform: o.platform,
    shopName: o.shopName,
    authId: o.authIdStr,
    buyerName: o.buyerName ?? "",
    buyerPlace: o.buyerCountry ?? null,
    shipping: o.providerName ?? o.buyerSelectProvider ?? null,
    trackingNumber: o.trackingNumber ?? null,
    createdAt: o.orderCreateTime ?? null,
    timeoutAt: o.orderTimeoutTimeStr ?? null,
    state: o.orderState,
    printed: o.isPrintLabel === 1,
    printedAt: o.labelPrintTime ?? null,
    items: (o.orderItemList ?? [])
      .filter((i) => !i.isCancel)
      .map((i) => ({
        name: i.productName ?? "",
        sku: i.variationSku || i.productSku || null,
        variation: i.productAttr || null,
        qty: i.productCount ?? 1,
        image: i.productImg || i.warehouseSkuImgUrl || null,
      })),
  };
}

function filterForm(f: OrderFilters): Form {
  return {
    ...(f.platform ? { platform: f.platform } : {}),
    ...(f.shopIds?.length ? { shopIdList: f.shopIds.join(",") } : {}),
    ...(f.authIds?.length ? { authIdList: f.authIds.join(",") } : {}),
    ...(f.productTypes?.length ? { productTypes: f.productTypes.join(",") } : {}),
    ...(f.printState ? { printType: f.printState.split("-")[0], printState: f.printState.split("-")[1] } : {}),
    ...(f.invoice ? { isOpenOrUploadInvoice: f.invoice } : {}),
    timeType: f.timeType ?? 0,
    ...(f.start ? { startTime: `${f.start} 00:00:00` } : {}),
    ...(f.end ? { endTime: `${f.end} 23:59:59` } : {}),
    searchType: f.searchType ?? 0,
    searchValue: f.search ?? "",
    sortName: f.stage === "IMPRIMIR" ? 8 : 1,
    sortValue: 1,
    ...STAGES[f.stage].form,
    ...(f.stage === "IMPRIMIR" && f.printed !== undefined ? { printCount: f.printed } : {}),
    ...(f.stage === "RETIRADA" ? { pickupStatus: f.pickup ?? "to_pickup" } : {}),
  };
}

export async function listOrders(s: UpsellerSession, f: OrderFilters) {
  const data = await call<{ total: number; list: RawOrder[]; pages: number }>(s, "POST", "/api/order/index", {
    ...filterForm(f),
    pageNum: f.page ?? 1,
    pageSize: Math.min(300, f.pageSize ?? 100),
  });
  return { total: data.total, pages: data.pages, orders: data.list.map(mapOrder) };
}

/** Contagem de impressos / não impressos em "Para Imprimir" (com os mesmos filtros). */
export async function printCounts(s: UpsellerSession, f: OrderFilters) {
  return call<{ allProcess: number; printed: number; unPrinted: number; canceled: number }>(
    s,
    "POST",
    "/api/order/process-print-state-count",
    { ...filterForm({ ...f, stage: "IMPRIMIR", printed: undefined }), pageNum: 1, pageSize: 1 },
  );
}

/** Contagem das abas de "Para Retirada". */
export async function pickupCounts(s: UpsellerSession, f: OrderFilters) {
  const c = await call<{ toPickup: number; pickupException: number; uploading: number }>(s, "POST", "/api/order/pickup-state-count", {
    ...filterForm({ ...f, stage: "RETIRADA", pickup: "to_pickup" }),
    pageNum: 1,
    pageSize: 1,
  });
  return { to_pickup: c.toPickup, pickup_exception: c.pickupException, uploading: c.uploading };
}

/** Quantos pedidos em cada etapa (o site calcula em segundo plano). */
export async function stageCounts(s: UpsellerSession) {
  const uuid = await call<string>(s, "POST", "/api/order/all-state-count");
  const data = await waitProcess<{ pendingInvoice: number; toShip: number; inProcess: number; toPickup: number }>(s, uuid, 30_000, (m) =>
    m.code === 1 ? (m.data as never) : null,
  );
  return { EMITIR: data.pendingInvoice, ENVIAR: data.toShip, IMPRIMIR: data.inProcess, RETIRADA: data.toPickup };
}

interface ProcessMsg {
  code: number;
  msg: string;
  data: unknown;
  num: number;
  totalNum: number;
}

async function waitProcess<T>(
  s: UpsellerSession,
  uuid: string,
  timeoutMs: number,
  done: (m: ProcessMsg) => T | null,
  onProgress?: (m: ProcessMsg) => void,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const r = await call<{ processMsg: ProcessMsg }>(s, "GET", "/api/check-process", { uuid });
    const m = r.processMsg;
    const out = done(m);
    if (out !== null) return out;
    if (m.code !== 0 && m.code !== 1) throw new UpsellerWebError(m.msg || "A UpSeller não conseguiu gerar o arquivo.");
    onProgress?.(m);
    if (Date.now() > until) throw new UpsellerWebError("A UpSeller demorou demais para gerar o arquivo. Tente de novo.");
    await new Promise((r2) => setTimeout(r2, 1500));
  }
}

const PDF_HOST = /^https:\/\/[\w.-]*upseller\.(cn|com)\//;
const pdfUrl = (m: ProcessMsg) =>
  m.code === 1 && (PDF_HOST.test(m.msg) || (process.env.UPSELLER_WEB_BASE && m.msg.startsWith(process.env.UPSELLER_WEB_BASE))) ? m.msg : null;

/** Gera o PDF das etiquetas (até 300 pedidos) e devolve o endereço. Não marca como impresso. */
export async function labelPdfUrl(s: UpsellerSession, orderIds: string[], authIds: string[], onProgress?: (done: number, total: number) => void) {
  const uuid = await call<string>(s, "POST", "/api/print-label", {
    isCos: 1,
    printIdStr: orderIds.join(","),
    authIdStr: authIds.join(","),
    isBatchPrint: 1,
  });
  return waitProcess(s, uuid, 5 * 60_000, pdfUrl, (m) => onProgress?.(m.num, m.totalNum));
}

/** Gera o PDF dos DANFEs (até 300 pedidos) e devolve o endereço. */
export async function invoicePdfUrl(s: UpsellerSession, orderIds: string[]) {
  const uuid = await call<string>(s, "GET", "/api/print-invoice", { printIdStr: orderIds.join(","), type: 1, history: 0 });
  return waitProcess(s, uuid, 5 * 60_000, pdfUrl);
}

export async function downloadPdf(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new UpsellerWebError(`Não foi possível baixar o PDF da UpSeller (HTTP ${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Teste da conexão: uma consulta de leitura bem pequena. */
export async function testSession(s: UpsellerSession) {
  const c = await printCounts(s, { stage: "IMPRIMIR" });
  return { unPrinted: c.unPrinted, printed: c.printed };
}

// ------------------------------------------------------------ opções dos filtros
export interface FilterOptions {
  shops: { id: string; name: string; platform: string }[];
  shipping: { id: string; name: string; platform: string }[];
}

/** Lojas e métodos de envio da conta (para os filtros). */
export async function filterOptions(s: UpsellerSession): Promise<FilterOptions> {
  const [byPlatform, logistics] = await Promise.all([
    call<Record<string, { id: number | string; name: string; platform: string }[]>>(s, "POST", "/api/shop/platform-list"),
    call<{ name: string; platform: string; authIdStr: string; isEnable: number }[]>(s, "GET", "/api/logistics/index", { type: 1 }),
  ]);
  const shops = Object.values(byPlatform ?? {})
    .flat()
    .map((x) => ({ id: String(x.id), name: x.name, platform: x.platform }));
  const seen = new Set<string>();
  const shipping = (logistics ?? [])
    .filter((l) => l.isEnable && l.authIdStr && !seen.has(l.authIdStr) && seen.add(l.authIdStr))
    .map((l) => ({ id: l.authIdStr, name: l.name, platform: l.platform }));
  return { shops, shipping };
}

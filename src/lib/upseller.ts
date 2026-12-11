/**
 * Integração com a API aberta da UpSeller.
 *
 * A API (Plataforma Aberta → API / MCP, só a conta principal gera o token)
 * oferece consulta de estoque por SKU, análises de vendas (por data, loja,
 * anúncio e produto, até 7 dias por consulta) e produtos. Não oferece
 * etiquetas, NF-e/DANFE nem declaração de conteúdo: esses continuam vindo dos
 * PDFs exportados da UpSeller.
 *
 * Autenticação: cabeçalho X-Upseller-Api-Token (e X-Upseller-Language: pt).
 * Os endereços das consultas serão ligados quando o token e a documentação
 * técnica da conta estiverem disponíveis.
 */
import { env } from "./env";

export function upsellerStatus() {
  const e = env();
  return {
    configured: !!(e.UPSELLER_API_TOKEN && e.UPSELLER_CLIENT_ID),
  };
}

export function upsellerHeaders() {
  const e = env();
  if (!e.UPSELLER_API_TOKEN) throw new Error("Token da API UpSeller não configurado.");
  return {
    "X-Upseller-Api-Token": e.UPSELLER_API_TOKEN,
    "X-Upseller-Language": "pt",
    Accept: "application/json",
  };
}

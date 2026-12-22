/**
 * Marketplace de uma impressão em massa (escolhido pela equipe). Vai como
 * marca nos DANFEs do PDF unificado e no topo da lista de separação.
 */
export const MASS_MARKETPLACES = [
  { id: "mercado_livre", name: "Mercado Livre", mark: "MERCADO LIVRE" },
  { id: "shopee", name: "Shopee", mark: "SHOPEE" },
  { id: "tiktok_shop", name: "TikTok Shop", mark: "TIKTOK SHOP" },
] as const;

export type MassMarketplaceId = (typeof MASS_MARKETPLACES)[number]["id"];
export const MASS_MARKETPLACE_IDS = MASS_MARKETPLACES.map((m) => m.id) as [MassMarketplaceId, ...MassMarketplaceId[]];

export function massMarketplace(id: string | null | undefined) {
  return MASS_MARKETPLACES.find((m) => m.id === id) ?? null;
}

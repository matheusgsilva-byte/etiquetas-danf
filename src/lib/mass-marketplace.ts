/**
 * Marketplace de uma impressão em massa (escolhido pela equipe). Vai como
 * marca nos DANFEs do PDF unificado e no topo da lista de separação.
 */
export const MASS_MARKETPLACES = [
  // Cor de cada marketplace (só na tela; na térmica tudo sai em preto).
  { id: "mercado_livre", name: "Mercado Livre", mark: "MERCADO LIVRE", bg: "#FFE600", fg: "#2D3277", accent: "#FFD100" },
  { id: "shopee", name: "Shopee", mark: "SHOPEE", bg: "#EE4D2D", fg: "#FFFFFF", accent: "#EE4D2D" },
  { id: "tiktok_shop", name: "TikTok Shop", mark: "TIKTOK SHOP", bg: "#000000", fg: "#FFFFFF", accent: "#FE2C55" },
] as const;

export type MassMarketplaceId = (typeof MASS_MARKETPLACES)[number]["id"];
export const MASS_MARKETPLACE_IDS = MASS_MARKETPLACES.map((m) => m.id) as [MassMarketplaceId, ...MassMarketplaceId[]];

export function massMarketplace(id: string | null | undefined) {
  return MASS_MARKETPLACES.find((m) => m.id === id) ?? null;
}

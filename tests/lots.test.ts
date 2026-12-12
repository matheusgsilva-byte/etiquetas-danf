import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupLots, lotInfo, MIXED_LOT, splitStore } from "../src/lib/lots";
import { extractItems, type TextItem } from "../src/lib/pdf/sku";

const t = (str: string, x: number, y: number, width = str.length * 4.5): TextItem => ({ str, x, y, width });

/** Tabela da DANFE simplificada da UpSeller (posições reais). */
function danfe(rows: { sku: string[]; desc: string[]; variation: string[]; qty: string; y: number }[]) {
  const items: TextItem[] = [t("SKU", 8, 278), t("Descrição", 58, 278), t("Variação", 212, 278), t("QTD", 262, 278)];
  for (const r of rows) {
    r.sku.forEach((s, i) => items.push(t(s, 8, r.y - i * 12, Math.min(48, s.length * 4.5))));
    r.desc.forEach((s, i) => items.push(t(s, 58, r.y - i * 12)));
    r.variation.forEach((s, i) => items.push(t(s, 212, r.y - i * 12, Math.min(48, s.length * 4.5))));
    items.push(t(r.qty, 261, r.y, 10));
  }
  items.push(t("Total", 8, 120));
  return items;
}

describe("Lotes da impressão em massa", () => {
  it("lê SKU, descrição, variação e quantidade (inclusive '（2）')", () => {
    const items = extractItems(
      danfe([{ sku: ["BUNDEX-1-", "P-MAX"], desc: ["Kit 1 ou 2 Calcinha Modeladora"], variation: ["SORTIDO,", "P, 1", "UNIDADE"], qty: "（2）", y: 257 }]),
    );
    assert.equal(items.length, 1);
    assert.equal(items[0].sku, "BUNDEX-1-P-MAX");
    assert.equal(items[0].variation, "SORTIDO, P, 1 UNIDADE");
    assert.equal(items[0].quantity, 2);
  });

  it("separa vários itens do mesmo pedido", () => {
    const items = extractItems(
      danfe([
        { sku: ["S-KIT 6", "CUECA-MAX"], desc: ["Cueca Boxer"], variation: ["P - 2 A 4"], qty: "1", y: 257 },
        { sku: ["S-KIT 9", "CAL-MAX"], desc: ["Calcinha Tanga"], variation: ["M"], qty: "1", y: 200 },
      ]),
    );
    assert.equal(items.length, 2);
    assert.equal(lotInfo(items).lotKey, null);
    assert.equal(lotInfo(items).quantity, 2);
  });

  it("tira o código da loja do fim do SKU: mesmo produto, mesmo lote", () => {
    assert.deepEqual(splitStore("BUNDEX-1-P-MAX"), { base: "BUNDEX-1-P", store: "MAX" });
    assert.deepEqual(splitStore("bundex-1-p-dethalie"), { base: "BUNDEX-1-P", store: "DETHALIE" });
    assert.deepEqual(splitStore("kit6meiaANTImenino"), { base: "KIT6MEIAANTIMENINO", store: null });
    const a = lotInfo([{ sku: "BUNDEX-1-P-MAX", description: "x", variation: "SORTIDO, P", quantity: 1 }]);
    const b = lotInfo([{ sku: "BUNDEX-1-P-DETHALIE", description: "y", variation: "SORTIDO,P", quantity: 1 }]);
    assert.equal(a.lotKey, b.lotKey);
    assert.equal(a.store, "MAX");
  });

  it("tamanho e quantidade diferentes são lotes diferentes", () => {
    const base = { sku: "kit6meiaANTImenino", description: "Meia", quantity: 1 };
    const k10 = lotInfo([{ ...base, variation: "Multicolorido-10Y" }]).lotKey;
    const k12 = lotInfo([{ ...base, variation: "Multicolorido-12Y" }]).lotKey;
    const k10x2 = lotInfo([{ ...base, variation: "Multicolorido-10Y", quantity: 2 }]).lotKey;
    assert.notEqual(k10, k12);
    assert.notEqual(k10, k10x2);
    // Acentos e quebras de linha não separam o mesmo produto.
    assert.equal(
      lotInfo([{ sku: "kit3sutiãinfantil", description: "", variation: "Multicolori do-12Y", quantity: 1 }]).lotKey,
      lotInfo([{ sku: "kit3sutiáinfantil", description: "", variation: "Multicolorido-12Y", quantity: 1 }]).lotKey,
    );
  });

  it("agrupa do maior lote para o menor, mistos por último", () => {
    const labels = [
      { id: "1", lotKey: "A", excluded: false },
      { id: "2", lotKey: null, excluded: false },
      { id: "3", lotKey: "B", excluded: false },
      { id: "4", lotKey: "B", excluded: false },
    ];
    assert.deepEqual(
      groupLots(labels).map((l) => [l.key, l.labels.length]),
      [["B", 2], ["A", 1], [MIXED_LOT, 1]],
    );
  });
});

import { sortLabels } from "../src/lib/labels";

describe("Pedidos com várias páginas", () => {
  const base = { marketplace: "outros", fileName: "a.pdf", uploadIndex: 0, orderId: null, importedAt: new Date(0), fileId: "f1" };
  const labels = [
    { ...base, id: "p0", position: 0, pageIndex: 0, orderRef: "UP1", descriptionKey: "zeta", skuKey: "Z" },
    { ...base, id: "p1", position: 1, pageIndex: 1, orderRef: "UP2", descriptionKey: "alfa", skuKey: "A" },
    { ...base, id: "p2", position: 2, pageIndex: 2, orderRef: "UP2", descriptionKey: null, skuKey: null }, // continuação
    { ...base, id: "p3", position: 3, pageIndex: 3, orderRef: "UP3", descriptionKey: "beta", skuKey: "B" },
  ];
  it("a continuação fica logo depois da primeira página em qualquer ordenação", () => {
    assert.deepEqual(sortLabels(labels, "DESCRIPTION").map((l) => l.id), ["p1", "p2", "p3", "p0"]);
    assert.deepEqual(sortLabels(labels, "SKU").map((l) => l.id), ["p1", "p2", "p3", "p0"]);
  });
  it("na ordem personalizada respeita o que foi arrastado", () => {
    const custom = labels.map((l, i) => ({ ...l, position: [0, 3, 1, 2][i] }));
    assert.deepEqual(sortLabels(custom, "CUSTOM").map((l) => l.id), ["p0", "p2", "p3", "p1"]);
  });
  it("mesmo código em arquivos diferentes não junta (é duplicidade, não continuação)", () => {
    const two = [labels[1], { ...labels[2], fileId: "f2", uploadIndex: 1 }];
    assert.deepEqual(sortLabels(two, "DESCRIPTION").map((l) => l.id), ["p1", "p2"]);
  });
});

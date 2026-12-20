import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { groupLots, lotInfo, mergeLotKeys, MIXED_LOT, splitStore } from "../src/lib/lots";
import { buildPickList } from "../src/lib/picking";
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
    const a = lotInfo([{ sku: "BUNDEX-1-P-MAX", description: null, variation: "SORTIDO, P", quantity: 1 }]);
    const b = lotInfo([{ sku: "BUNDEX-1-P-DETHALIE", description: null, variation: "SORTIDO,P", quantity: 1 }]);
    assert.equal(a.lotKey, b.lotKey);
    assert.equal(a.store, "MAX");
  });

  it("mesma descrição e variação com SKUs diferentes (outra loja) é o mesmo lote", () => {
    const d = "Kit 3 Bermuda Dryfit Short Infantil Masculino";
    const a = lotInfo([{ sku: "MLB4612450437", description: d, variation: "sortido,12 ANOS", quantity: 1 }]);
    const b = lotInfo([{ sku: "K-BERMUDA-3UN-12ANOS-SHOPDE", description: d, variation: "Sortido, 12 anos", quantity: 1 }]);
    const c = lotInfo([{ sku: "K-BERMUDA-3UN-14ANOS-SHOPDE", description: d, variation: "Sortido, 14 anos", quantity: 1 }]);
    assert.equal(a.lotKey, b.lotKey);
    assert.notEqual(a.lotKey, c.lotKey);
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
      lotInfo([{ sku: "kit3sutiãinfantil", description: "Kit 3 Sutiã", variation: "Multicolori do-12Y", quantity: 1 }]).lotKey,
      lotInfo([{ sku: "kit3sutiáinfantil", description: "Kit 3 Sutia", variation: "Multicolorido-12Y", quantity: 1 }]).lotKey,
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

import { detectDuplicates } from "../src/lib/duplicates";
import { interleaveOrders } from "../src/lib/lots";

describe("Etiqueta + DANFE do mesmo pedido", () => {
  const files = [{ id: "e", sha256: "1", uploadIndex: 1 }, { id: "d", sha256: "2", uploadIndex: 2 }];
  const K = "nfe:35261045407157000174550090004317861395110725";
  const labels = [
    { id: "e1", fileId: "e", pageIndex: 0, fingerprint: "a", shipmentKey: K, blank: false, docType: "LABEL", orderRef: "UP1" },
    { id: "d1", fileId: "d", pageIndex: 0, fingerprint: "b", shipmentKey: K, blank: false, docType: "DANFE", orderRef: "UP1" },
    { id: "e2", fileId: "e", pageIndex: 1, fingerprint: "c", shipmentKey: null, blank: false, docType: "LABEL", orderRef: "UP2" },
    { id: "d2", fileId: "d", pageIndex: 1, fingerprint: "d", shipmentKey: "nfe:x", blank: false, docType: "DANFE", orderRef: "UP2" },
  ];
  it("a etiqueta e o DANFE com a mesma chave não são repetidos", () => {
    assert.equal(detectDuplicates(files, labels, new Map()).labels.size, 0);
  });
  it("pedido já impresso marca a etiqueta junto com o DANFE", () => {
    const r = detectDuplicates(files, labels, new Map([["nfe:x", "DANFE já impressa"]]));
    assert.equal(r.labels.get("d2")?.type, "HISTORY");
    assert.equal(r.labels.get("e2")?.type, "HISTORY");
    assert.equal(r.labels.has("e1"), false);
  });
  it("intercala etiqueta e DANFE, na ordem dos DANFEs", () => {
    const pages = [
      { id: "eB", lotKey: "L", excluded: false, orderRef: "B", docType: "LABEL", pageIndex: 0 },
      { id: "eA", lotKey: "L", excluded: false, orderRef: "A", docType: "LABEL", pageIndex: 1 },
      { id: "dA", lotKey: "L", excluded: false, orderRef: "A", docType: "DANFE", pageIndex: 0 },
      { id: "dB", lotKey: "L", excluded: false, orderRef: "B", docType: "DANFE", pageIndex: 1 },
    ];
    assert.deepEqual(interleaveOrders(pages).map((p) => p.id), ["eA", "dA", "eB", "dB"]);
  });
});


describe("Juntar lotes do mesmo produto", () => {
  const row = (id: string, description: string | null, sku: string | null, variation = "Sortido, 12 anos", quantity = 1) => ({
    id, lotKey: "x", description, sku, variation, quantity,
  });
  it("junta por descrição igual (SKU de outra loja) e por SKU igual (título diferente)", () => {
    const m = mergeLotKeys([
      row("a", "Kit 3 Bermuda Dryfit", "MLB4612450437"),
      row("b", "Kit 3 Bermuda Dryfit", "K-BERMUDA-3UN-12ANOS-SHOPDE"),
      row("c", "Kit 3 Bermudas Dry Fit Infantil", "K-BERMUDA-3UN-12ANOS-MAX"),
      row("d", "Kit 3 Bermuda Dryfit", "MLB4612450437", "Sortido, 14 anos"),
      row("e", "Kit 3 Bermuda Dryfit", "MLB4612450437", "Sortido, 12 anos", 2),
    ]);
    assert.equal(m.get("a"), m.get("b"));
    assert.equal(m.get("a"), m.get("c")); // a~b pela descrição, b~c pelo SKU sem a loja
    assert.notEqual(m.get("a"), m.get("d")); // outro tamanho
    assert.notEqual(m.get("a"), m.get("e")); // outra quantidade
  });
  it("pedido misto continua fora", () => {
    const m = mergeLotKeys([{ id: "z", lotKey: null, description: "X", sku: "Y", variation: null, quantity: 2 }]);
    assert.equal(m.has("z"), false);
  });
});

describe("lista de separação", () => it("lista de separação: só os lotes da máquina, unidades = pedidos × quantidade", () => {
  const page = (id: string, lotKey: string | null, extra: Partial<Record<string, unknown>> = {}) => ({
    id, lotKey, excluded: false, orderRef: id, docType: "DANFE",
    description: "Kit Calcinha", sku: "K-1-M-MAX", variation: "M", quantity: 2, store: "MAX", printedAt: null, ...extra,
  });
  const labels = [
    ...Array.from({ length: 4 }, (_, i) => page(`A${i}`, "kit|m|2")),
    page("A9", "kit|m|2", { printedAt: "2026-12-13T10:00:00Z" }),
    ...Array.from({ length: 2 }, (_, i) => page(`B${i}`, "kit|g|2", { variation: "G", sku: "K-1-G-MAX" })),
    page("C0", null),
  ];
  const byVar = buildPickList(labels, { threshold: 3, countBy: "VARIATION" }, { pendingOnly: true });
  assert.equal(byVar.products.length, 1);
  assert.deepEqual(byVar.products[0].rows.map((r) => [r.variation, r.orders, r.units]), [["M", 4, 8]]);
  const byProduct = buildPickList(labels, { threshold: 3, countBy: "PRODUCT" });
  assert.equal(byProduct.variations, 2);
  assert.equal(byProduct.units, 14);
}));

describe("lista de separação junta a mesma variação", () =>
  it("pedidos com 1 e com 2 unidades da mesma variação viram uma linha", () => {
    const page = (id: string, lotKey: string, quantity: number) => ({
      id, lotKey, excluded: false, orderRef: id, docType: "DANFE",
      description: "Kit Bundex", sku: "BUNDEX-1-P-MAX", variation: "SORTIDO,P, 1 UNIDADE", quantity, store: "MAX", printedAt: null,
    });
    const labels = [page("A", "kit|p|1", 1), page("B", "kit|p|1", 1), page("C", "kit|p|2", 2)];
    const list = buildPickList(labels, { threshold: 1, countBy: "PRODUCT" });
    assert.equal(list.variations, 1);
    assert.deepEqual([list.products[0].rows[0].orders, list.products[0].rows[0].units], [3, 4]);
  }));

describe("variação escrita diferente em cada loja", () =>
  it("'GG - 8 a 10 Anos' e 'GG (8 a 10 anos)' do mesmo SKU base viram o mesmo lote", () => {
    const rows = [
      { id: "a", lotKey: "x", description: "Kit Tanga Infantil", sku: "TANGA INFANTIL-3-GG-ALLTH", variation: "Sortido, GG - 8 a 10 Anos, 3 UNIDADES", quantity: 1 },
      { id: "b", lotKey: "y", description: "Kit Tanga Infantil", sku: "TANGA INFANTIL-3-GG-MAXG", variation: "Sortido, GG (8 a 10 anos), 3 UNIDADES", quantity: 1 },
    ];
    const m = mergeLotKeys(rows);
    assert.equal(m.get("a"), m.get("b"));
  }));

import { compareVariations } from "../src/lib/size-order";

describe("ordem das variações por tamanho", () =>
  it("kit, depois P, M, G, GG e idades 2 a 4, 4 a 6…", () => {
    const v = ["SORTIDO,GG, 1 UNIDADE", "SORTIDO,P, 1 UNIDADE", "Sortido, G (6 a 8 anos), 5 UNIDADES", "SORTIDO,G, 1 UNIDADE", "Sortido, M - 4 a 6 Anos, 5 UNIDADES", "SORTIDO,M, 1 UNIDADE", "Sortido, GG - 8 a 10 Anos, 5 UNIDADES"];
    assert.deepEqual(
      v.map((variation) => ({ variation })).sort(compareVariations).map((x) => x.variation),
      ["SORTIDO,P, 1 UNIDADE", "SORTIDO,M, 1 UNIDADE", "SORTIDO,G, 1 UNIDADE", "SORTIDO,GG, 1 UNIDADE", "Sortido, M - 4 a 6 Anos, 5 UNIDADES", "Sortido, G (6 a 8 anos), 5 UNIDADES", "Sortido, GG - 8 a 10 Anos, 5 UNIDADES"],
    );
  }));

describe("kit escrito como 'KIT 3 Calcinhas'", () =>
  it("agrupa por kit e ordena P, M, G, GG dentro de cada kit", () => {
    const v = ["KIT 9 Calcinhas,P", "KIT 3 Calcinhas,M", "KIT 5 Calcinhas,P", "KIT 3 Calcinhas,P", "KIT 3 Calcinhas,GG"];
    assert.deepEqual(
      v.map((variation) => ({ variation })).sort(compareVariations).map((x) => x.variation),
      ["KIT 3 Calcinhas,P", "KIT 3 Calcinhas,M", "KIT 3 Calcinhas,GG", "KIT 5 Calcinhas,P", "KIT 9 Calcinhas,P"],
    );
  }));

import { sizeTotals } from "../src/lib/picking";

describe("total de peças por tamanho", () =>
  it("soma unidades × kit entre os kits", () => {
    const row = (variation: string, units: number) => ({ key: variation, variation, sku: null, quantity: 1, orders: units, units, stores: [] });
    const t = sizeTotals([row("Sortido, P, 3 UNIDADES", 18), row("Sortido, P, 6 UNIDADES", 42), row("Sortido, M, 3 UNIDADES", 18), row("KIT 9 Calcinhas,P", 29)]);
    assert.deepEqual(t, [{ size: "P", pieces: 3 * 18 + 6 * 42 + 9 * 29 }, { size: "M", pieces: 54 }]);
  }));

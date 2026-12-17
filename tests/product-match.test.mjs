/* 添加产品 · 编码自动匹配 + 货架字段落库（v163 需求②④，v164 恢复需求③）
   node --test tests/product-match.test.mjs
   守四件事：登记编码最优先（货架无登记编码字段）；产品代码优先命中微众货架（主渠道，
   需求③）、本机档案仅兜底；匹配池含「本机产品」即含云端档案（同步并入）；
   货架静态字段含 agents 代销行（微众银行代销哪个银行）。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchProductByCode, matchProductTiered, shelfFields } from "../js/domain/product-match.js";

const products = [
  { id: "p1", name: "甲产品", prodCode: "A001", regCode: "Z7008926000006", inst: "交银理财" },
  { id: "p2", name: "乙产品", prodCode: "B002", regCode: "C7008926000009", inst: "华夏理财" },
];
const shelf = { byCode: {
  A001: { product_name: "货架甲", bank_name: "交银理财", product_period: "7天", risk_level: "2",
    plus_flag: 0, fix_plus_prod_flag: "0", start_buy_min: 1,
    agents: [{ name: "微众银行", via: "净值瞭望列表行" }, { name: "招商银行", via: "详情页" }] },
  S003: { product_name: "货架丙", bank_short_name: "北银理财", days_of_product_period: 14,
    fix_plus_prod_flag: "1", agents: [{ name: "微众银行", vias: ["列表行", "详情页"] }] },
} };

test("matchProductByCode：登记编码优先，命中本机产品（含云端档案）", () => {
  const r = matchProductByCode({ regCode: "z7008926000006", prodCode: "" }, products, shelf);
  assert.equal(r.hit, true);
  assert.equal(r.source, "local-reg");
  assert.equal(r.by, "regCode");
  assert.equal(r.product.id, "p1", "小写登记编码规范化后命中");
});

test("matchProductByCode：两个编码指向不同产品时，登记编码优先（v164 仍压过货架）", () => {
  /* regCode 命中本机 p2(C...)，prodCode=A001 命中货架；登记编码仍最优先 → p2。
     与需求③不冲突：登记编码是理财登记编码，货架无该字段，仍最唯一。 */
  const r = matchProductByCode({ regCode: "C7008926000009", prodCode: "A001" }, products, shelf);
  assert.equal(r.source, "local-reg");
  assert.equal(r.product.id, "p2", "登记编码 C... 优先于产品代码 A001（含其货架命中）");
});

test("matchProductByCode：产品代码命中本机产品", () => {
  const r = matchProductByCode({ regCode: "", prodCode: "b002" }, products, shelf);
  assert.equal(r.hit, true);
  assert.equal(r.source, "local-code");
  assert.equal(r.product.id, "p2");
});

test("matchProductByCode（v164需求③）：产品代码两边都有时【货架优先于本机】", () => {
  /* A001 同时在本机 products(p1=甲产品) 和货架(byCode.A001=货架甲)。
     v163 是本机优先，v164 恢复需求③后货架为主渠道 → 必须命中货架。 */
  const r = matchProductByCode({ regCode: "", prodCode: "A001" }, products, shelf);
  assert.equal(r.hit, true);
  assert.equal(r.source, "shelf", "需求③：微众货架优先于本机档案");
  assert.equal(r.fields.name, "货架甲", "回填的是货架静态字段，不是本机 p1 的「甲产品」");
  assert.deepEqual(r.fields.agents.map(a => a.name), ["微众银行", "招商银行"], "含货架代销行");
});

test("matchProductByCode：本机没有则命中微众货架，带落库字段", () => {
  const r = matchProductByCode({ regCode: "", prodCode: "S003" }, products, shelf);
  assert.equal(r.hit, true);
  assert.equal(r.source, "shelf");
  assert.equal(r.fields.name, "货架丙");
  assert.equal(r.fields.cls, "fixplus");
  assert.equal(r.fields.periodDays, 14);
  assert.deepEqual(r.fields.agents, [{ name: "微众银行", vias: ["列表行", "详情页"] }],
    "含微众银行代销行，vias 归并保留");
});

test("matchProductByCode：都没命中返回空，不臆造", () => {
  const r = matchProductByCode({ regCode: "Z0000000000000", prodCode: "NOPE" }, products, shelf);
  assert.equal(r.hit, false);
  assert.equal(r.source, "");
  assert.equal(r.fields, null);
});

test("shelfFields：agents 去重保序、缺值不臆造", () => {
  const f = shelfFields(shelf.byCode.A001, "a001");
  assert.equal(f.code, "A001", "产品代码规范化大写");
  assert.deepEqual(f.agents.map(a => a.name), ["微众银行", "招商银行"]);
  assert.equal(f.minBuy, 1);
  assert.equal(f.risk, "2");
  assert.ok(!("establishDate" in f), "没有的字段不写进落库对象");
});

/* ---- v165 任务一①：分级匹配引擎 matchProductTiered ---- */
const sources = { products, shelf, regHints: {} };

test("matchProductTiered T0/T1/T2：精确码置信度 1.0，优先级与 matchProductByCode 一致", () => {
  const t0 = matchProductTiered({ regCode: "z7008926000006" }, sources);
  assert.equal(t0.tier, "exact-reg"); assert.equal(t0.score, 1); assert.equal(t0.hit, true);
  assert.equal(t0.product.id, "p1");
  const t1 = matchProductTiered({ prodCode: "A001" }, sources);
  assert.equal(t1.tier, "exact-shelf"); assert.equal(t1.source, "shelf");
  assert.equal(t1.fields.name, "货架甲", "产品代码命中货架优先，取货架静态字段");
  const t2 = matchProductTiered({ prodCode: "B002" }, sources);
  assert.equal(t2.tier, "exact-local"); assert.equal(t2.source, "local-code");
  assert.equal(t2.product.id, "p2");
});

test("matchProductTiered T3：名称精确命中唯一 → 0.8 自动回填", () => {
  /* 「甲产品」精确匹配本机 p1，无同名的其它产品 → alias 自动回填。 */
  const r = matchProductTiered({ name: "甲产品" }, sources);
  assert.equal(r.tier, "alias"); assert.equal(r.score, 0.8); assert.equal(r.hit, true);
  assert.equal(r.product.id, "p1");
});

test("matchProductTiered T3 多候选：同名多个 → 只出候选不自动写", () => {
  const s2 = { products: [...products, { id: "p3", name: "甲产品", inst: "南银理财" }], shelf, regHints: {} };
  const r = matchProductTiered({ name: "甲产品" }, s2);
  assert.equal(r.tier, "alias-multi"); assert.equal(r.hit, false);
  assert.ok(r.candidates.length >= 2, "同名多个进候选列表");
});

test("matchProductTiered T4：名称包含 + 机构佐证 → 只出候选，绝不自动写", () => {
  /* 「甲产」包含于「甲产品」，给本机 p1；带机构「交银」佐证 score 0.6，仍 < 0.8。 */
  const r = matchProductTiered({ name: "甲产", inst: "交银理财" }, sources);
  assert.equal(r.tier, "fuzzy"); assert.equal(r.matched, true); assert.equal(r.hit, false);
  assert.ok(r.candidates.length >= 1);
  assert.ok(r.candidates[0].score >= 0.6, "机构佐证提高置信但仍不自动写");
  assert.equal(r.product, null, "低置信不返回自动回填对象");
});

test("matchProductTiered T5：什么都不给 → none，冷启动不臆造", () => {
  const r = matchProductTiered({}, sources);
  assert.equal(r.tier, "none"); assert.equal(r.score, 0); assert.equal(r.hit, false);
  assert.equal(r.matched, false); assert.equal(r.candidates.length, 0);
  const r2 = matchProductTiered({ name: "完全不相干的秒杀产品XYZ" }, sources);
  assert.equal(r2.tier, "none", "无包含关系不臆造候选");
});

test("matchProductTiered：T0 压过同给的产品代码（登记编码优先，v164 语义延续）", () => {
  const r = matchProductTiered({ regCode: "C7008926000009", prodCode: "A001" }, sources);
  assert.equal(r.tier, "exact-reg"); assert.equal(r.product.id, "p2", "登记编码优先于产品代码的货架命中");
});

/* 货架排行 · 数据合成与筛选/排序纯函数（P0）
     node --test tests/shelf-rank.test.mjs
   这一层守住三件「看了会拿错结论」的事：
     ① 货架静态索引没有收益率，年化/万收必须来自账本净值，缺则 null；
     ② 销售状态/额度来自匿名快照，缺快照要诚实标「App 内可查」而非伪装实时；
     ③ 排序把「—」顶到最前会让人以为那只收益最高 —— 无值恒排最后。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { saleText, quotaText, shelfCls, periodBucket, shelfRows, shelfFullRows, shelfTakeTopPerGroup,
  shelfClassChips, shelfPeriodChips, shelfFilter, shelfSort,
  CLS_LABEL, PERIOD_LABEL } from "../js/domain/shelf-rank.js";

const shelf = {
  meta: { captured_at: "2026-11-07", shelf_rows: 3, byCode_note: "test" },
  byCode: {
    A001: { product_name: "诚享7天34号A", bank_short_name: "交银理财", days_of_product_period: 7,
      risk_level: "1", plus_flag: 0, fix_plus_prod_flag: "0", product_period: "7天" },
    A002: { product_name: "灵动利57号", bank_short_name: "交银理财", days_of_product_period: 7,
      risk_level: "2", plus_flag: 1, plus_period: "满7天随用随转" },
    A003: { product_name: "固收增强", bank_short_name: "华夏理财", days_of_product_period: 30,
      risk_level: "3", plus_flag: 0, fix_plus_prod_flag: "1" },
  },
};
const products = [
  { id: "p1", name: "诚享7天34号A", prodCode: "A001", inst: "交银理财" },
  { id: "p2", name: "灵动利57号", prodCode: "A002", inst: "交银理财" },
  { id: "p3", name: "未上货架的产品", prodCode: "ZZZ999", inst: "某理财" },
];
const metrics = (p) => ({
  a7: p.id === "p1" ? 0.1097 : (p.id === "p2" ? 0.0197 : null),
  a14: p.id === "p1" ? 0.0617 : null,
  a30: p.id === "p1" ? 0.0734 : null,
  wan: p.id === "p1" ? 3.0 : (p.id === "p2" ? 0 : null),
});
const label = (p) => p.name;
const snapshot = { ok: true, products: [
  { code: "A001", saleStatus: "13", availQuota: 0 },
  { code: "A002", saleStatus: "12", availQuota: 600000 },
] };

/* ---- 状态码与额度文案：口径与 quota.js 同源 ---- */
test("saleText：12在售 / 13售罄 / 其余原值 / 空值—", () => {
  assert.equal(saleText("12"), "在售·可购买");
  assert.equal(saleText(13), "已售罄");
  assert.equal(saleText("14"), "状态 14");
  assert.equal(saleText(""), "—");
  assert.equal(saleText(null), "—");
});

test("quotaText：不限额度 / 万级缩写 / 0元 / 非法值", () => {
  assert.equal(quotaText(null), "不限额度");
  assert.equal(quotaText(600000), "60万");
  assert.equal(quotaText(0), "0 元");
  assert.equal(quotaText(15000), "1.5万");
  assert.equal(quotaText(999), "999 元");
  assert.equal(quotaText(-1), "—");
  assert.equal(quotaText("x"), "—");
});

/* ---- 分类与期限分桶 ---- */
test("shelfCls / periodBucket：plus优先、固收+次、期限按天数", () => {
  assert.equal(shelfCls(shelf.byCode.A002), "plus", "plus_flag 优先");
  assert.equal(shelfCls(shelf.byCode.A003), "fixplus");
  assert.equal(shelfCls(shelf.byCode.A001), "steady");
  assert.equal(shelfCls(null), "other");
  assert.equal(periodBucket(shelf.byCode.A002), "plus");
  assert.equal(periodBucket(shelf.byCode.A001), "d7");
  assert.equal(periodBucket(shelf.byCode.A003), "d30");
  assert.equal(periodBucket(null), "other");
  assert.ok(CLS_LABEL.plus && PERIOD_LABEL.d7, "两个标签表都要有对应键");
});

/* ---- 合成行：核心正确性 ---- */
test("shelfRows：收益只从账本来，缺值null；静态字段做增强", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics, label });
  assert.equal(rows.length, 3);
  const p1 = rows.find(r => r.id === "p1");
  assert.equal(p1.a7, 0.1097);
  assert.equal(p1.wan, 3.0);
  assert.equal(p1.inst, "交银理财", "机构取货架简称");
  assert.equal(p1.periodText, "7天");
  assert.equal(p1.riskText, "风险1");
  assert.equal(p1.cls, "steady");
  const p3 = rows.find(r => r.id === "p3");
  assert.equal(p3.a7, null, "未上货架且无净值的产品收益必须是 null，不许臆造");
  assert.equal(p3.inst, "某理财", "货架没命中时回退账本机构");
});

test("shelfRows：销售状态/额度只从快照来，缺快照诚实标注", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics, label });
  const p1 = rows.find(r => r.id === "p1"), p2 = rows.find(r => r.id === "p2"), p3 = rows.find(r => r.id === "p3");
  assert.equal(p1.statusText, "已售罄");
  assert.equal(p1.availQuota, 0);
  assert.equal(p1.quotaText, "0 元");
  assert.equal(p1.hasSnap, true);
  assert.equal(p2.statusText, "在售·可购买");
  assert.equal(p2.availQuota, 600000);
  assert.equal(p3.statusText, "App 内可查", "快照没命中不伪装实时");
  assert.equal(p3.hasSnap, false);
  /* 无快照时全表都不能带假状态 */
  const noSnap = shelfRows({ shelf, products, snapshot: null, watch: [], metrics, label });
  assert.ok(noSnap.every(r => !r.hasSnap && r.statusText === "App 内可查"));
});

test("shelfRows：关注状态来自 watch，代码大小写不敏感", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: ["a001"], metrics, label });
  assert.equal(rows.find(r => r.id === "p1").watched, true);
  assert.equal(rows.find(r => r.id === "p2").watched, false);
});

test("shelfRows：metric 非数值/NaN 一律归 null，不漏进排序", () => {
  const bad = () => ({ a7: NaN, a14: "0.05", a30: undefined, wan: Infinity });
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics: bad, label });
  assert.ok(rows.every(r => r.a7 === null && r.a14 === null && r.a30 === null && r.wan === null));
});

/* ---- chips 计数 ---- */
test("chips：全部在首，形态/期限分组计数正确", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics, label });
  const cc = shelfClassChips(rows);
  assert.equal(cc[0].key, "all");
  assert.equal(cc[0].n, 3);
  assert.equal(cc.find(c => c.key === "plus").n, 1);
  const pc = shelfPeriodChips(rows);
  assert.equal(pc.find(c => c.key === "d7").n, 1, "A001 落在 7天持有桶");
  assert.equal(pc.find(c => c.key === "plus").n, 1, "A002 落在活期+桶");
  /* p3(未上货架) 落到 other 桶；A003 的 d30 分桶在前一个测试已单独验证，
     它没进 products 所以不在这里的 chips 里 —— 两个维度互不干扰 */
  assert.ok(pc.some(c => c.key === "other"));
});

/* ---- 筛选 ---- */
test("shelfFilter：分类/搜索/仅在售/隐藏零收益可叠加", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics, label });
  assert.equal(shelfFilter(rows, { cls: "plus" }).length, 1);
  assert.equal(shelfFilter(rows, { q: "灵动" }).length, 1, "按名字搜");
  assert.equal(shelfFilter(rows, { q: "A002" }).length, 1, "按代码搜");
  assert.equal(shelfFilter(rows, { q: "交银" }).length, 2, "按机构搜");
  assert.equal(shelfFilter(rows, { onlyOnSale: true }).length, 1, "只有 A002 在售");
  assert.equal(shelfFilter(rows, { hideZero: true }).length, 2, "A002 万收=0 被隐藏");
  /* 叠加：活跃形态 + 在售 */
  assert.equal(shelfFilter(rows, { cls: "plus", onlyOnSale: true }).length, 1);
  /* 期限维度 */
  assert.equal(shelfFilter(rows, { dim: "period", cls: "d7" }).length, 1);
});

/* ---- 排序：无值恒后排 ---- */
test("shelfSort：有值按方向排，无值恒最后且不翻转", () => {
  const rows = shelfRows({ shelf, products, snapshot, watch: [], metrics, label });
  const desc = shelfSort(rows, "a7", false);
  assert.equal(desc[0].id, "p1", "a7 最高的在前");
  assert.equal(desc[desc.length - 1].a7, null, "无值垫底");
  const asc = shelfSort(rows, "a7", true);
  assert.equal(asc[asc.length - 1].a7, null, "升序时无值仍在最后，不翻到最前");
  /* 同值/全无值时按名字稳定排序，不抖 */
  const allNull = shelfSort(rows, "a7", false).filter(r => r.a7 === null);
  assert.deepEqual(allNull.map(r => r.name), [...allNull.map(r => r.name)].sort((a, b) => a.localeCompare(b, "zh-CN")));
});

/* ---- v163②c：全量货架行 + 每分类热门前20 ---- */
test("shelfFullRows：以货架索引为骨架（含账本外产品），收益只从账本来、缺则—", () => {
  const rows = shelfFullRows({ shelf, products, snapshot, watch: ["A001"], metrics, label });
  assert.equal(rows.length, 3, "骨架=货架索引3只，不是账本3只（账本含未上货架的 ZZZ999）");
  const codes = rows.map(r => r.prodCode).sort();
  assert.deepEqual(codes, ["A001", "A002", "A003"], "三只货架产品都在，账本外产品不在");
  const a1 = rows.find(r => r.prodCode === "A001");
  assert.equal(a1.inLedger, true, "账本内产品 inLedger=true");
  assert.equal(a1.name, "诚享7天34号A", "账本内产品名用账本 label");
  assert.equal(a1.a7, 0.1097, "A001 在账本且有净值 → 收益从账本来（0.1097）");
  const a3 = rows.find(r => r.prodCode === "A003");
  assert.equal(a3.inLedger, false, "账本外产品 inLedger=false");
  assert.ok(a3.id.startsWith("shelf:"), "账本外产品 id 用 shelf: 前缀（渲染层改添加入口）");
  assert.equal(a3.a7, null, "账本外一律无收益，绝不臆造");
  assert.equal(a1.watched, true, "关注命中 A001");
  const a2 = rows.find(r => r.prodCode === "A002");
  assert.equal(a2.statusText, "在售·可购买", "快照状态叠加");
});

test("shelfTakeTopPerGroup：每类有净值的按 a7 降序在前、无净值按索引序补足", () => {
  /* 构造一个货架：同类 4 只，其中 2 只账本有净值 */
  const s = { byCode: {
    X1: { product_name: "无净值1", days_of_product_period: 7, plus_flag: 0, fix_plus_prod_flag: "0" },
    X2: { product_name: "有净值低", days_of_product_period: 7, plus_flag: 0, fix_plus_prod_flag: "0" },
    X3: { product_name: "无净值2", days_of_product_period: 7, plus_flag: 0, fix_plus_prod_flag: "0" },
    X4: { product_name: "有净值高", days_of_product_period: 7, plus_flag: 0, fix_plus_prod_flag: "0" },
  } };
  const ps = [
    { id: "x2", prodCode: "X2", name: "有净值低" },
    { id: "x4", prodCode: "X4", name: "有净值高" },
  ];
  const m = (p) => ({ a7: p.id === "x4" ? 0.09 : 0.02, a14: null, a30: null, wan: null });
  const full = shelfFullRows({ shelf: s, products: ps, snapshot: null, watch: [], metrics: m, label: p => p.name });
  const top = shelfTakeTopPerGroup(full, "cls", 20);
  assert.equal(top.length, 4);
  assert.equal(top[0].prodCode, "X4", "有净值且 a7 最高打头");
  assert.equal(top[1].prodCode, "X2", "有净值的次之");
  assert.deepEqual(top.slice(2).map(r => r.prodCode), ["X1", "X3"], "无净值按货架索引序补足");
  /* perGroup 截断：每类只留前 2 */
  const top2 = shelfTakeTopPerGroup(full, "cls", 2);
  assert.equal(top2.length, 2, "每类热门前2");
  assert.deepEqual(top2.map(r => r.prodCode), ["X4", "X2"], "截断点只留有净值的两只");
});

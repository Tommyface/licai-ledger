/* 货架排行 · 数据合成与筛选/排序纯函数（P0）
     node --test tests/shelf-rank.test.mjs
   这一层守住三件「看了会拿错结论」的事：
     ① 货架静态索引没有收益率，年化/万收必须来自账本净值，缺则 null；
     ② 销售状态/额度来自匿名快照，缺快照要诚实标「App 内可查」而非伪装实时；
     ③ 排序把「—」顶到最前会让人以为那只收益最高 —— 无值恒排最后。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { saleText, quotaText, shelfCls, periodBucket, shelfRows, shelfFullRows, shelfTakeTopPerGroup,
  shelfClassChips, shelfPeriodChips, shelfFilter, shelfSort, displayAnnual, annualCut, withAnnualSort,
  ANNUAL_SHELF_KEY, ANNUAL_LABEL, CLS_LABEL, PERIOD_LABEL } from "../js/domain/shelf-rank.js";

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

/* ---- v169 全量货架披露年化快照（P1 数据贯通） ---- */
test("v169 shelfFullRows：披露年化按代码叠加到账本外产品，账本口径 a7 不被污染", () => {
  const rates = {
    asOf: "2026-12-17", source: "微众披露",
    rates: {
      A001: { a7: 2.61, a1m: 3.04, a12m: 1.44, nav: 1.0428, navDate: "2026-12-16" },
      A003: { a7: 4.12, a12m: 5.01, benchmark: "活期+0.2%" },  // 账本外产品也有披露年化
    },
  };
  const rows = shelfFullRows({ shelf, products, snapshot, watch: [], metrics, label, shelfRates: rates });
  const a1 = rows.find(r => r.prodCode === "A001");
  assert.equal(a1.a7, 0.1097, "账本口径 a7 仍是账本净值算的，不被披露值覆盖");
  assert.equal(a1.shelfA7, 2.61, "披露口径单独放 shelfA7");
  assert.equal(a1.rateAsOf, "2026-12-17");
  const a3 = rows.find(r => r.prodCode === "A003");
  assert.equal(a3.inLedger, false, "账外产品仍是账外");
  assert.equal(a3.a7, null, "账外账本口径仍 null（既有断言不破）");
  assert.equal(a3.shelfA7, 4.12, "账外产品现在有了可比的披露年化 ← 需求核心");
  assert.equal(a3.hasShelfRate, true);
  assert.equal(a3.shelfBenchmark, "活期+0.2%");
  const a2 = rows.find(r => r.prodCode === "A002");
  assert.equal(a2.shelfA7, null, "快照没有的产品仍留缺，不臆造");
  assert.equal(a2.hasShelfRate, false);
});

test("v169 displayAnnual：默认近1月、披露优先账本兜底、来源标注、无值null", () => {
  const both = { shelfA1m: 3.04, shelfA7: 2.61, a30: 0.0734, rateAsOf: "2026-12-17" };
  assert.deepEqual(displayAnnual(both), { value: 3.04, source: "披露", asOf: "2026-12-17" },
    "默认取近1月年化（覆盖478只），不是7日");
  const ledgerOnly = { a30: 0.0734, shelfA1m: null };
  assert.deepEqual(displayAnnual(ledgerOnly), { value: 7.34, source: "账本", asOf: "" },
    "无披露时账本 a30(近1月)兜底，单位统一成百分数 7.34（P2 修正口径混用）");
  const none = { a30: null, shelfA1m: null };
  assert.deepEqual(displayAnnual(none), { value: null, source: null, asOf: "" });
  /* 账本外产品披露值照常取到（这是全量选品的关键） */
  assert.deepEqual(displayAnnual({ shelfA1m: 4.12, a30: null }),
    { value: 4.12, source: "披露", asOf: "" });
  /* 指定 horizon 取对应披露口径 */
  assert.equal(displayAnnual({ shelfA7: 2.61, shelfA12m: 5.0 }, "a12m").value, 5.0);
  assert.equal(displayAnnual({ shelfA7: 2.61, shelfA1m: 3.04 }, "a7").value, 2.61, "7日仍可显式取");
});

test("v169 无 shelfRates 入参：行为与旧版一致，披露字段全空、账本口径照常", () => {
  const rows = shelfFullRows({ shelf, products, snapshot, watch: [], metrics, label });
  assert.ok(rows.every(r => r.shelfA7 === null && r.hasShelfRate === false && r.rateAsOf === ""));
  assert.equal(rows.find(r => r.prodCode === "A001").a7, 0.1097, "账本口径不受影响");
});

test("v169 shelfSort 可按披露年化 shelfA7 排序，无值恒最后", () => {
  const rates = { asOf: "2026-12-17", rates: { A001: { a7: 2.61 }, A003: { a7: 9.99 } } };
  const rows = shelfFullRows({ shelf, products, snapshot, watch: [], metrics, label, shelfRates: rates });
  const sorted = shelfSort(rows, "shelfA7", false);
  assert.equal(sorted[0].prodCode, "A003", "披露 9.99 的排最前");
  assert.equal(sorted[sorted.length - 1].prodCode, "A002", "无披露年化的恒最后");
});

/* ---- P2 选品体验：仅看有年化 / 年化阈值 / 展示口径排序 / 高年化强调 / 截断修正 ---- */
test("P2 shelfFilter：onlyRated 只看有年化、minAnnual 按百分数阈值筛（披露优先账本兜底）", () => {
  const rates = { asOf: "2026-12-17", rates: {
    A001: { a1m: 3.04 }, A003: { a1m: 4.5 },  // A002 无披露，靠账本 a30=7.34 兜底
  } };
  /* 自定义 metrics：让 A002(p2) 账本有 a30=0.0734→7.34，A001(p1) 也有；A003 账本外 */
  const m = (p) => ({ a7: 0.02, a14: null, a30: (p.id === "p2" ? 0.0734 : null), wan: null });
  const rows = shelfFullRows({ shelf, products, snapshot, watch: [], metrics: m, label, shelfRates: rates });
  assert.equal(shelfFilter(rows, { onlyRated: true, horizon: "a1m" }).length, 3,
    "三只都有年化（含账本兜底的 A002）");
  const ge4 = shelfFilter(rows, { onlyRated: true, minAnnual: 4, horizon: "a1m" });
  assert.deepEqual(ge4.map(r => r.prodCode).sort(), ["A002", "A003"], "年化≥4%：A002(7.34账本) 与 A003(4.5披露)");
  const bare = [{ name: "空", a30: null, shelfA1m: null }];
  assert.equal(shelfFilter(bare, { onlyRated: true }).length, 0, "无披露无账本被排除");
  assert.equal(shelfFilter(rows, { minAnnual: "abc", horizon: "a1m" }).length, 3, "非法阈值不生效");
});

test("P2 displayAnnual：账本兜底单位与披露统一成百分数，不混用", () => {
  assert.equal(displayAnnual({ shelfA1m: 3.04, a30: 0.0734 }).value, 3.04, "披露优先");
  assert.equal(displayAnnual({ shelfA1m: null, a30: 0.0734 }).value, 7.34, "账本兜底×100");
  assert.equal(displayAnnual({ shelfA7: null, a7: 0.1097 }, "a7").value, 10.97, "7日账本兜底也统一");
  assert.equal(displayAnnual({ shelfA12m: null }, "a12m").value, null, "账本无12月口径不臆造");
  assert.deepEqual(ANNUAL_SHELF_KEY, { a7: "shelfA7", a1m: "shelfA1m", a3m: "shelfA3m", a12m: "shelfA12m", inc: "shelfInc" });
  assert.equal(ANNUAL_LABEL.inc, "成立以来");
});

test("P2 withAnnualSort + shelfSort：按展示年化口径排序，披露优先账本兜底", () => {
  const rates = { asOf: "2026-12-17", rates: { A001: { a1m: 3.04 }, A003: { a1m: 4.5 } } };
  const m = (p) => ({ a7: 0.02, a14: null, a30: (p.id === "p2" ? 0.0734 : null), wan: null });
  const rows = shelfFullRows({ shelf, products, snapshot, watch: [], metrics: m, label, shelfRates: rates });
  const decorated = withAnnualSort(rows, "a1m");
  const sorted = shelfSort(decorated, "annualValue", false);
  assert.equal(sorted[0].prodCode, "A002", "账本兜底 7.34 最高排第一");
  assert.equal(sorted[0].annualSource, "账本");
  assert.equal(sorted[1].prodCode, "A003", "披露 4.5 次之");
  assert.equal(sorted[1].annualSource, "披露");
});

test("P2 annualCut：前10%高年化阈值，全无值返回null", () => {
  const rows = [
    { shelfA1m: 5 }, { shelfA1m: 4 }, { shelfA1m: 3 }, { shelfA1m: 2 },
    { shelfA1m: null }, { shelfA1m: null },
  ];
  assert.equal(annualCut(rows, "a1m", 0.1), 5, "4只有值，前10%向上取整1只→5");
  assert.equal(annualCut(rows, "a1m", 0.5), 4, "前50%→2只，第2高是4");
  assert.equal(annualCut([{ shelfA1m: null }]), null, "全无值null");
});

test("P2 shelfTakeTopPerGroup：传 horizon 时按披露年化取每组前N，账外高年化产品入池", () => {
  const s = { byCode: {
    X1: { product_name: "账外高年化", days_of_product_period: 7 },
    X2: { product_name: "账内有净值低", days_of_product_period: 7 },
  } };
  const ps = [{ id: "x2", prodCode: "X2", name: "账内有净值低" }];
  const m = (p) => ({ a7: 0.02, a14: null, a30: null, wan: null });  // 账内 a7 只有 2%
  const rates = { asOf: "2026-12-17", rates: { X1: { a1m: 9.9 } } };  // 账外产品披露 9.9%
  const full = shelfFullRows({ shelf: s, products: ps, snapshot: null, watch: [], metrics: m, label: p => p.name, shelfRates: rates });
  const oldTop = shelfTakeTopPerGroup(full, "cls", 2);
  assert.equal(oldTop[0].prodCode, "X2", "旧行为（无opts）：只认账本 a7，账内 X2 排前");
  const newTop = shelfTakeTopPerGroup(full, "cls", 2, { horizon: "a1m" });
  assert.equal(newTop[0].prodCode, "X1", "P2 行为：账外高年化(9.9)入池打头 ← 截断修正核心");
  assert.equal(newTop[1].prodCode, "X2");
});

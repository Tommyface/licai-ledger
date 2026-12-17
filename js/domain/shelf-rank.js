// @ts-check
/* 货架排行 · 数据合成与筛选/排序纯函数（P0）。
   零 DOM、零 localStorage、零原生桥 —— 输入全部由调用方传入，node --test 直接可执行。

   为什么单独成模块：这一层最容易出错的三件事恰好都是「看了会拿错结论」的地方 ——
     ① 货架静态索引只有慢变字段（名称/期限/风险/形态），没有收益率。年化/万收必须
        叠加账本动态净值，缺则显示「—」，绝不臆造（铁律 10）。
     ② 销售状态/额度来自匿名货架快照，是参考值 ≠ 登录个人可买额度；缺快照时诚实标「App 内可查」。
     ③ 排序把「—」顶到最前会让人以为那只收益最高 —— 无值恒排最后且不随方向翻转。

   参考图（别人的项目）展示的是「全量货架排行」，但我们的收益数据只有账本里添加了、
   且有净值序列的产品才有。所以合成以账本产品为主（有数据才排收益），货架索引做字段增强：
   这是比参考图更诚实的取舍 —— 没有净值的全量货架只显示静态信息、收益列留「—」。 */

/**
 * 状态码 → 展示文案。与原项目 quota.js 的 saleText 同口径（12 在售 / 13 售罄 / 其余原值），
 * 这里复刻一份纯函数以免引入跨层依赖；两段口径若改需同步（有测试盯着关键三态）。
 * @param {string|number|null|undefined} s
 */
export function saleText(s) {
  const v = String(s == null ? "" : s).trim();
  if (v === "12") return "在售·可购买";
  if (v === "13") return "已售罄";
  if (!v) return "—";
  return `状态 ${v}`;
}

/** 额度元值 → 简短文案（排行卡片宽度有限：60万 / 不限额度 / —） */
export function quotaText(q) {
  if (q === null || q === undefined) return "不限额度";
  const n = Number(q);
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n === 0) return "0 元";
  if (n >= 10000) {
    const w = n / 10000;
    return (Number.isInteger(w) ? w : w.toFixed(1)) + "万";
  }
  return Math.round(n) + " 元";
}

/** 形态分类 → chip key。与 webank.js shelfClass 同口径，但只给排行分组用。 */
export function shelfCls(rec) {
  if (!rec) return "other";
  if (rec.plus_flag) return "plus";
  if (String(rec.fix_plus_prod_flag) === "1") return "fixplus";
  return "steady";
}

export const CLS_LABEL = {
  all: "全部", plus: "活期+Plus", fixplus: "固收+", steady: "普通稳健", other: "未分类",
};

/** 期限分桶：按天数把产品归到参考图那种「7天持有 / 14天持有 / 日开 / 活期+」档。 */
export function periodBucket(rec) {
  if (!rec) return "other";
  if (rec.plus_flag) return "plus";
  const d = Number(rec.days_of_product_period);
  if (Number.isFinite(d) && d > 0) {
    if (d <= 1) return "daily";
    if (d <= 7) return "d7";
    if (d <= 14) return "d14";
    if (d <= 30) return "d30";
    return "long";
  }
  const p = String(rec.product_period || rec.trd_product_period || "");
  if (/活期|随用随取|每日/.test(p)) return "daily";
  if (/7\s*天|七天/.test(p)) return "d7";
  if (/14\s*天|十四天/.test(p)) return "d14";
  if (/月/.test(p)) return "d30";
  return "other";
}

export const PERIOD_LABEL = {
  daily: "日开/活期", d7: "7天持有", d14: "14天持有", d30: "30天持有",
  long: "长期", plus: "活期+", other: "其他期限",
};

/**
 * 合成一行货架项。
 * @param {object} args
 * @param {any}  args.shelf     webank-shelf.js 的 default 导出（{meta, byCode}）
 * @param {any[]} args.products DATA.products（账本产品，含净值序列）
 * @param {any|null} args.snapshot parseWebank 的结果（{ok, products:[{code,...}]}）或 null
 * @param {string[]} args.watch   cfg.watch（关注的货架代码数组）
 * @param {(p:any)=>{a7:number|null,a14:number|null,a30:number|null,wan:number|null}} args.metrics
 *                              账本算指标的函数（app 侧传 navStats+lastNum 的封装）
 * @param {(p:any)=>string} args.label 产品显示名函数（app 侧 prodLabel）
 * @returns {any[]}
 */
export function shelfRows({ shelf, products, snapshot, watch, metrics, label }) {
  const byCode = (shelf && shelf.byCode) || {};
  const watchSet = new Set((watch || []).map(c => String(c).trim().toUpperCase()));
  const snap = (snapshot && snapshot.ok) ? snapshot.products : [];
  const snapBy = new Map();
  for (const s of snap) snapBy.set(String(s.code || "").trim().toUpperCase(), s);
  const list = Array.isArray(products) ? products : [];

  return list.map((p, idx) => {
    const prodCode = String(p.prodCode || "").trim().toUpperCase();
    const rec = prodCode ? (byCode[prodCode] || byCode[String(p.prodCode || "").trim()] || null) : null;
    const hit = snapBy.get(prodCode) || null;
    /** @type {{a7?:number|null,a14?:number|null,a30?:number|null,wan?:number|null}} */
    const m = metrics(p) || {};
    const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      id: String(p.id != null ? p.id : idx),
      name: label ? label(p) : String(p.name || ""),
      prodCode,
      inst: String(rec ? (rec.bank_short_name || rec.bank_name || "") : (p.inst || "")),
      rec,
      cls: shelfCls(rec),
      period: periodBucket(rec),
      periodText: rec ? String(rec.product_period || rec.trd_product_period || rec.plus_period || "") : "",
      riskText: rec && rec.risk_level ? "风险" + rec.risk_level : "",
      /* 收益：只从账本动态净值来；没有就 null（渲染成「—」），绝不拿货架静态字段冒充 */
      a7: numOrNull(m.a7), a14: numOrNull(m.a14), a30: numOrNull(m.a30), wan: numOrNull(m.wan),
      /* 销售状态/额度：只从匿名快照来（参考值） */
      saleStatus: hit ? String(hit.saleStatus || "") : "",
      statusText: hit ? saleText(hit.saleStatus) : "App 内可查",
      availQuota: hit ? (hit.availQuota === null ? null : Number(hit.availQuota)) : null,
      quotaText: hit ? quotaText(hit.availQuota) : "—",
      hasSnap: !!hit,
      watched: watchSet.has(prodCode),
    };
  });
}

/**
 * v163②c：全量货架行——以微众货架静态索引为骨架（459 只，而非只有账本产品）。
 * 每只按产品代码去账本找净值：有则算收益指标、无则留「—」（铁律：不臆造）；
 * 销售状态/额度叠加匿名快照，关注来自 cfg.watch。
 * inLedger 标记是否在账本——账本外产品没有净值曲线，渲染层改为「添加」入口，避免死链。
 * @param {object} args
 * @param {any}    args.shelf     webank-shelf.js default（{meta, byCode}）
 * @param {any[]}  args.products  DATA.products（账本产品，含净值序列）
 * @param {any|null} args.snapshot parseWebank 结果或 null
 * @param {string[]} args.watch   cfg.watch
 * @param {(p:any)=>{a7:number|null,a14:number|null,a30:number|null,wan:number|null}} args.metrics
 * @param {(p:any)=>string} args.label
 * @returns {any[]}
 */
export function shelfFullRows({ shelf, products, snapshot, watch, metrics, label }) {
  const byCode = (shelf && shelf.byCode) || {};
  const watchSet = new Set((watch || []).map(c => String(c).trim().toUpperCase()));
  const snap = (snapshot && snapshot.ok) ? snapshot.products : [];
  const snapBy = new Map();
  for (const s of snap) snapBy.set(String(s.code || "").trim().toUpperCase(), s);
  /* 账本产品按规范化产品代码建索引：全量货架按同一代码回查净值与 id */
  const ledgerBy = new Map();
  for (const p of (Array.isArray(products) ? products : [])) {
    const c = String(p.prodCode || "").trim().toUpperCase();
    if (c && !ledgerBy.has(c)) ledgerBy.set(c, p);
  }
  const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const codes = Object.keys(byCode);
  return codes.map((code, idx) => {
    const rec = byCode[code];
    const prodCode = String(code).trim().toUpperCase();
    const p = ledgerBy.get(prodCode) || null;
    /** @type {{a7?:number|null,a14?:number|null,a30?:number|null,wan?:number|null}} */
    const m = p ? (metrics(p) || {}) : {};
    const hit = snapBy.get(prodCode) || null;
    return {
      id: p ? String(p.id != null ? p.id : idx) : ("shelf:" + prodCode),
      inLedger: !!p,
      name: p ? (label ? label(p) : String(p.name || ""))
        : String(rec.product_name || rec.bank_short_name || rec.bank_name || code),
      prodCode,
      inst: String(rec.bank_short_name || rec.bank_name || ""),
      rec,
      cls: shelfCls(rec),
      period: periodBucket(rec),
      periodText: String(rec.product_period || rec.trd_product_period || rec.plus_period || ""),
      riskText: rec && rec.risk_level ? "风险" + rec.risk_level : "",
      /* 收益：只有账本内有净值才算，账本外一律 null → 渲染「—」 */
      a7: numOrNull(m.a7), a14: numOrNull(m.a14), a30: numOrNull(m.a30), wan: numOrNull(m.wan),
      saleStatus: hit ? String(hit.saleStatus || "") : "",
      statusText: hit ? saleText(hit.saleStatus) : "App 内可查",
      availQuota: hit ? (hit.availQuota === null ? null : Number(hit.availQuota)) : null,
      quotaText: hit ? quotaText(hit.availQuota) : "—",
      hasSnap: !!hit,
      watched: watchSet.has(prodCode),
      _idx: idx,   /* 货架索引原始序：无净值产品的「热门」兜底排序依据 */
    };
  });
}

/**
 * v163②c「热门前 20」截断（方案 A）：按指定维度分桶，每桶内
 *   有账本 7 日年化的按 a7 降序在前，无净值的按货架索引序（_idx）补足到 perGroup。
 * 缺值不臆造、只排位；返回各桶截断后的并集（顺序：先有值桶内降序、再无值按索引序）。
 * @param {any[]} rows  shelfFullRows 的输出
 * @param {"cls"|"period"} dim 分类维度
 * @param {number} perGroup 每类保留上限（默认 20）
 */
export function shelfTakeTopPerGroup(rows, dim, perGroup = 20) {
  const groups = new Map();
  for (const r of rows) {
    const k = dim === "period" ? r.period : r.cls;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), "zh-CN");
  const out = [];
  for (const arr of groups.values()) {
    const withY = arr.filter(r => typeof r.a7 === "number" && Number.isFinite(r.a7));
    const noY = arr.filter(r => !(typeof r.a7 === "number" && Number.isFinite(r.a7)));
    withY.sort((a, b) => (b.a7 - a.a7) || byName(a, b));
    noY.sort((a, b) => (a._idx - b._idx) || byName(a, b));
    out.push(...[...withY, ...noY].slice(0, perGroup));
  }
  return out;
}

/** 分类 chips：按形态聚合计数，固定「全部」在首。 */
export function shelfClassChips(rows) {
  const cnt = {};
  for (const r of rows) cnt[r.cls] = (cnt[r.cls] || 0) + 1;
  const order = ["plus", "fixplus", "steady", "other"];
  const chips = [{ key: "all", n: rows.length }];
  for (const k of order) if (cnt[k]) chips.push({ key: k, n: cnt[k] });
  return chips;
}

/** 期限 chips（按持有期分桶），只给有分桶的行计数。 */
export function shelfPeriodChips(rows) {
  const cnt = {};
  for (const r of rows) cnt[r.period] = (cnt[r.period] || 0) + 1;
  const order = ["daily", "plus", "d7", "d14", "d30", "long", "other"];
  return order.filter(k => cnt[k]).map(k => ({ key: k, n: cnt[k] }));
}

/**
 * 筛选：分类（形态或期限二选一，由 dim 决定）+ 搜索 + 仅在售 + 隐藏零收益。
 * q 匹配产品名 / 代码 / 机构。搜索大小写不敏感。
 */
export function shelfFilter(rows, opts) {
  const o = opts || {};
  let out = rows;
  if (o.dim === "period" && o.cls) out = out.filter(r => r.period === o.cls);
  else if (o.dim !== "period" && o.cls && o.cls !== "all") out = out.filter(r => r.cls === o.cls);
  const q = String(o.q || "").trim().toLowerCase();
  if (q) {
    out = out.filter(r => [r.name, r.prodCode, r.inst, (r.rec && r.rec.bank_name)]
      .some(v => String(v == null ? "" : v).toLowerCase().includes(q)));
  }
  if (o.onlyOnSale) out = out.filter(r => r.saleStatus === "12");
  if (o.hideZero) out = out.filter(r => !(r.wan !== null && Math.abs(r.wan) < 1e-6));
  return out;
}

/** 无值恒排最后且不随升降序翻转；同值按产品名升序，保证多次渲染稳定。 */
export function shelfSort(rows, key, asc) {
  const missing = (v) => v === null || v === undefined || v === "";
  return [...rows].sort((a, b) => {
    const va = a[key], vb = b[key];
    const na = missing(va), nb = missing(vb);
    if (na && nb) return String(a.name).localeCompare(String(b.name), "zh-CN");
    if (na) return 1;
    if (nb) return -1;
    const d = (typeof va === "string" || typeof vb === "string")
      ? String(va).localeCompare(String(vb), "zh-CN") : (va - vb);
    return d === 0 ? String(a.name).localeCompare(String(b.name), "zh-CN") : (asc ? d : -d);
  });
}

// @ts-check
/* 添加产品 · 编码自动匹配 + 货架静态字段落库（v163 需求②④，v164 恢复需求③）。
   零 DOM、零 localStorage、零桥，输入全部传入，node --test 直接可执行。

   v164：恢复需求③「主要从微众银行购买产品」——产品代码优先命中【微众货架】
   静态索引（主渠道），命中即取货架全静态字段回填；只有货架没有，才退回本机
   产品档案兜底。货架 key 是微众产品代码，与账本 prodCode 同域。

   匹配优先级（v164 调整）：
     ① 登记编码 → 本机产品（Z/C 开头，货架无登记编码字段，仍最唯一、最优先）；
     ② 产品代码 → 微众货架（主渠道，需求③，回填全静态字段含 agents 代销行）；
     ③ 产品代码 → 本机产品（含云端同步档案 syncPull 合并，兜底）。
   命中来源如实回传（source），app 层据此回填与提示；只填空字段、手工值优先。

   需求②：货架静态字段（含代销行 agents：微众银行代销哪个银行）落进产品结构，
   供货架排行 / 详情页复用，避免二次匹配。 */
/** 规范化编码：去空格、大写。 */
function norm(s) {
  return String(s == null ? "" : s).trim().toUpperCase();
}

/**
 * 货架静态记录 → 落库字段（含 agents 代销行）。
 * 只取真实存在的字段，缺值不臆造（铁律）；agents 直接保留归并后的银行名与出处。
 * @param {any} rec webank-shelf 的记录
 * @param {string} code 命中的产品代码（规范化）
 * @returns {any|null}
 */
export function shelfFields(rec, code) {
  if (!rec) return null;
  const out = { code: norm(code), capturedAt: "" };
  const put = (k, v) => { if (v !== undefined && v !== null && String(v) !== "") out[k] = v; };
  put("name", rec.product_name);
  put("bankName", rec.bank_name);
  put("bankShort", rec.bank_short_name);
  put("period", rec.product_period || rec.trd_product_period || rec.plus_period);
  put("periodDays", rec.days_of_product_period);
  put("risk", rec.risk_level);
  put("cls", rec.plus_flag ? "plus" : (String(rec.fix_plus_prod_flag) === "1" ? "fixplus" : "steady"));
  put("minBuy", rec.start_buy_min);
  put("minBuyDesc", rec.min_amount_desc);
  /* 代销行：微众银行代销哪个银行——保序、去重，保留出处 vias */
  const seen = new Set();
  const agents = [];
  for (const a of (Array.isArray(rec.agents) ? rec.agents : [])) {
    const name = String((a && a.name) || "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const vias = Array.isArray(a.vias) ? a.vias.slice() : [a.via || "净值瞭望"];
    agents.push({ name, vias });
  }
  if (agents.length) out.agents = agents;
  return out;
}

/**
 * 按登记编码 / 产品代码匹配产品档案。
 * @param {{regCode?:string, prodCode?:string}} input
 * @param {any[]} products 本机产品池（含云端同步档案）
 * @param {any} shelf webank-shelf default（{byCode}）
 * @returns {{hit:boolean, source:""|"local-reg"|"local-code"|"shelf", product:any|null,
 *            rec:any|null, fields:any|null, by:""|"regCode"|"prodCode"}}
 *   fields：命中货架时的落库静态字段；命中本机产品时为空（产品本身已带信息）。
 */
export function matchProductByCode(input, products, shelf) {
  const reg = norm(input && input.regCode);
  const code = norm(input && input.prodCode);
  /** @type {{hit:boolean, source:""|"local-code"|"local-reg"|"shelf", product:any, rec:any, fields:any, by:""|"prodCode"|"regCode"}} */
  const empty = { hit: false, source: "", product: null, rec: null, fields: null, by: "" };
  const list = Array.isArray(products) ? products : [];
  /* ① 登记编码：本机产品（含云端档案）。Z/C 开头理财登记编码，货架无此字段，
     故仍最唯一、最优先；命中即返回，不被产品代码的货架命中抢走。 */
  if (reg) {
    const p = list.find(x => norm(x && (x.regCode || x.code)) === reg);
    if (p) return { hit: true, source: "local-reg", product: p, rec: null, fields: null, by: "regCode" };
  }
  /* ② 产品代码：微众货架静态索引（v164 恢复需求③，主渠道优先于本机档案）。
     用户主要从微众买，手上的多是微众产品代码，货架能给出全静态字段（含代销行），
     故先查货架；命中即回填，不再走本机兜底。 */
  if (code) {
    const by = shelf && shelf.byCode;
    const rec = by && Object.prototype.hasOwnProperty.call(by, code) ? by[code] : null;
    if (rec) return { hit: true, source: "shelf", product: null, rec, fields: shelfFields(rec, code), by: "prodCode" };
  }
  /* ③ 产品代码：本机产品（含云端档案），货架没命中时的兜底 */
  if (code) {
    const p = list.find(x => norm(x && x.prodCode) === code);
    if (p) return { hit: true, source: "local-code", product: p, rec: null, fields: null, by: "prodCode" };
  }
  return empty;
}

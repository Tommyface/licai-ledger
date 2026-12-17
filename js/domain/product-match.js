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

/* ============================================================
   v165 任务一①：分级匹配引擎 matchProductTiered
   ------------------------------------------------------------
   在 matchProductByCode（精确码单一判据）之上叠置信度分级：
     T0 exact-reg   登记编码精确 → 本机（含云端档案）      score 1.0 自动回填
     T1 exact-shelf 产品代码精确 → 微众货架（v164 主渠道）  score 1.0 自动回填+落库
     T2 exact-local 产品代码精确 → 本机档案                score 1.0 自动回填
     T3 alias       名称/机构精确（规范化）→ 唯一候选        score 0.8 自动回填唯一；多候选→出候选
     T4 fuzzy       名称包含 + 机构佐证 → 本机/货架          score 0.5 只出候选，绝不自动写
     T5 none        未命中                                score 0   引导填代码/走抓取
   score >= AUTO_THRESHOLD(0.8) 自动回填；0<score<0.8 只出 candidates 供点选。
   铁律：T4 低置信不猜码、不臆造；点选后视为用户手工值（app 层负责）。
   纯函数、零 DOM、零 IO，node --test 直接可执行。
   ============================================================ */

/** 名称规范化：去空白/括号/常见后缀，用于 alias/fuzzy；只对中文名做轻量归一。 */
function normName(s) {
  return String(s == null ? "" : s).toUpperCase()
    .replace(/[\s（）()·・\-—_]/g, "")
    .replace(/理财产品|理财|持有期|持有|号|人民币|第/g, "");
}
/** 机构规范化：取前若干字、去「有限责任公司/理财」等尾巴。 */
function normInst(s) {
  return String(s == null ? "" : s).toUpperCase()
    .replace(/[\s（）()·・\-—_]/g, "")
    .replace(/有限责任公司|有限公司|股份|理财有限责任公司|理财/g, "");
}

/** 把匹配结果规整成统一形状（Tiered 对外契约）。 */
function pack(tier, score, source, by, product, rec, fields, candidates) {
  const hit = score >= 0.8;
  return {
    tier, score, source, by,
    hit,                                  // 是否可自动回填（score>=0.8）
    matched: score > 0,                   // 是否有任何命中（含仅供候选的低置信）
    product: product || null, rec: rec || null, fields: fields || null,
    candidates: candidates || [],
  };
}

/**
 * 分级匹配。输入允许只给部分字段（登记编码/产品代码/名称/机构）。
 * @param {{regCode?:string, prodCode?:string, name?:string, inst?:string}} input
 * @param {{products?:any[], shelf?:any, regHints?:any}} sources
 *   regHints: 云端按名称反查的登记编码候选 { [productId]: {regCode?, candidates?:string[], why?} }
 * @returns {{tier:string, score:number, source:string, by:string, hit:boolean, matched:boolean,
 *            product:any, rec:any, fields:any, candidates:any[]}}
 */
export function matchProductTiered(input, sources) {
  const src = sources || {};
  const reg = norm(input && input.regCode);
  const code = norm(input && input.prodCode);
  const name = String((input && input.name) || "").trim();
  const inst = String((input && input.inst) || "").trim();
  const list = Array.isArray(src.products) ? src.products : [];
  const shelfBy = src.shelf && src.shelf.byCode;

  /* T0：登记编码精确 → 本机（含云端档案），最唯一。 */
  if (reg) {
    const p = list.find(x => norm(x && (x.regCode || x.code)) === reg);
    if (p) return pack("exact-reg", 1.0, "local-reg", "regCode", p, null, null, null);
  }
  /* T1：产品代码精确 → 微众货架（主渠道，v164 需求③），回填全静态字段含 agents。 */
  if (code && shelfBy && Object.prototype.hasOwnProperty.call(shelfBy, code)) {
    const rec = shelfBy[code];
    return pack("exact-shelf", 1.0, "shelf", "prodCode", null, rec, shelfFields(rec, code), null);
  }
  /* T2：产品代码精确 → 本机档案兜底。 */
  if (code) {
    const p = list.find(x => norm(x && x.prodCode) === code);
    if (p) return pack("exact-local", 1.0, "local-code", "prodCode", p, null, null, null);
  }

  /* 名称/机构都没给 → 无从做 alias/fuzzy。 */
  const nk = normName(name);
  const ik = normInst(inst);
  if (nk.length < 2) return pack("none", 0, "", "", null, null, null, null);

  /* T3 alias：规范化名称完全相等 → 本机唯一候选可自动回填；多候选降级为候选列表。 */
  const exactNameHits = [];
  for (const p of list) {
    if (normName(p && p.name) === nk) {
      exactNameHits.push({ product: p, source: "local-alias", rec: null, fields: null });
    }
  }
  if (shelfBy) {
    for (const c of Object.keys(shelfBy)) {
      const rec = shelfBy[c];
      if (rec && normName(rec.product_name) === nk) {
        exactNameHits.push({ product: null, source: "shelf-alias", rec, fields: shelfFields(rec, c) });
      }
    }
  }
  if (exactNameHits.length === 1) {
    const h = exactNameHits[0];
    return pack("alias", 0.8, h.source, "name", h.product, h.rec, h.fields, null);
  }

  /* T4 fuzzy：名称互相包含（近名）或「名称包含 + 机构佐证」→ 只出候选，绝不自动写。
     机构一致时给略高分（0.6），仅名称包含 0.5；都低于自动阈值 0.8。 */
  const fuzzy = [];
  const consider = (label, product, rec, fields) => fuzzy.push({ label, product, rec, fields });
  for (const p of list) {
    const pn = normName(p && p.name);
    if (!pn || pn.length < 2) continue;
    const contains = pn.includes(nk) || nk.includes(pn);
    if (!contains) continue;
    const instOk = ik && normInst(p && p.inst).includes(ik);
    consider(String((p && p.name) || "未命名"), p, null, null);
    fuzzy[fuzzy.length - 1].score = instOk ? 0.6 : 0.5;
    fuzzy[fuzzy.length - 1].source = instOk ? "local-fuzzy+inst" : "local-fuzzy";
  }
  if (shelfBy) {
    for (const c of Object.keys(shelfBy)) {
      const rec = shelfBy[c];
      const rn = normName(rec && rec.product_name);
      if (!rn || rn.length < 2) continue;
      if (!(rn.includes(nk) || nk.includes(rn))) continue;
      consider(String(rec.product_name), null, rec, shelfFields(rec, c));
      fuzzy[fuzzy.length - 1].score = 0.5;
      fuzzy[fuzzy.length - 1].source = "shelf-fuzzy";
    }
  }

  /* T3 多候选 / T4 候选：都作为「仅供点选」返回。T3 多候选分 0.7（低于自动阈值）。 */
  const candidates = exactNameHits.length > 1
    ? exactNameHits.map(h => ({ ...h, score: 0.7 }))
    : fuzzy;
  if (candidates.length) {
    candidates.sort((a, b) => (b.score || 0) - (a.score || 0));
    const top = candidates.slice(0, 12);
    return pack(exactNameHits.length > 1 ? "alias-multi" : "fuzzy", top[0].score || 0.5,
      "candidate", "name", null, null, null, top);
  }
  return pack("none", 0, "", "", null, null, null, null);
}

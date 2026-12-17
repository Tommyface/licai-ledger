// @ts-check
/* 货架排行 · 渲染层（P1）。纯模板：输入合成好的 rows 与格式化函数，输出 HTML 字符串。
   不碰 DOM、不碰 localStorage —— app.js 负责取数、注入格式化函数、绑定事件、挂 window。

   两种视图：
     · cards 卡片流（默认，手机友好）：每卡三行（主行 / 数字带 / 状态行）；
     · table 紧凑表格（对齐参考图排行感）：复用 boardtbl 的两行表头 + sticky 首列，横滑看全列。
   收益缺值一律走 fmt.pct(null) → 「—」，售罄/无快照如实务标注，绝不臆造。 */

/**
 * @typedef {object} Fmt  渲染层依赖的格式化函数（由 app.js 注入，保持口径单一）
 * @property {(v:any)=>string} pct     年化：null→「—」，红涨绿跌由 cls 决定
 * @property {(v:any)=>string} wan     万收：null→「—」
 * @property {(v:number)=>string} cls  涨跌颜色类名（app 的 cls()）
 * @property {(s:string)=>string} esc  HTML 转义
 */

/**
 * P2 选品年化条：展示「展示年化」（披露优先/账本兜底，单位百分数），带来源角标、
 * 披露日期与高年化强调。annualValue 由 app 侧 withAnnualSort 派生挂到行上。
 * - 无值显示「—」，不臆造；来源「披露」/「账本」如实标注（铁律10：披露≠个人收益）。
 * - 高年化（fmt.hot(v) 为真）加 .hot 类，沿用红涨绿跌，不引新色。
 * @param {any} r 行（含 annualValue/annualSource/annualAsOf）
 * @param {any} f fmt（pctAnnual(v) 把百分数数值格式化；esc；hot(v)；label 口径名）
 */
function annualBar(r, f) {
  const v = r.annualValue;
  const has = typeof v === "number" && Number.isFinite(v);
  const hot = has && typeof f.hot === "function" && f.hot(v);
  const src = r.annualSource === "披露" ? "披露" : (r.annualSource === "账本" ? "账本" : "");
  const label = f.label || "近1月年化";
  const asOf = r.annualAsOf ? ` · ${f.esc(String(r.annualAsOf))}` : "";
  const valText = has ? f.annual(v) : "—";
  const valCls = has ? (hot ? "up hot" : "up") : "muted";
  return `<div class="shelf-annual${hot ? " hi" : ""}">`
    + `<span class="sa-k">${f.esc(label)}</span>`
    + `<b class="sa-v ${valCls}">${valText}</b>`
    + (src ? `<span class="sa-src">${src}${src === "披露" ? asOf : ""}</span>` : "")
    + (hot ? `<span class="sa-tag">高年化</span>` : "")
    + `</div>`;
}

/** 状态徽章：在售=绿、售罄=灰、其它/无快照=中性。用 app 既有语义，不另起颜色。 */
function statusBadge(r, esc) {
  if (!r.hasSnap) return `<span class="shelf-st muted">App 内可查</span>`;
  if (r.saleStatus === "12") return `<span class="shelf-st on">在售·可购买</span>`;
  if (r.saleStatus === "13") return `<span class="shelf-st off">已售罄</span>`;
  return `<span class="shelf-st">${esc(String(r.statusText))}</span>`;
}

/** 卡片流：每卡三行。★ 关注按钮、产品名（点进详情）、数字带、状态行 + 曲线入口。 */
export function shelfCardsHtml(rows, fmt) {
  if (!rows.length) return `<div class="empty">没有匹配的产品，点「清除」重置筛选</div>`;
  const { pct, wan, cls, esc } = fmt;
  return rows.map(r => {
    const star = r.watched ? "★" : "☆";
    const tags = [r.inst, r.periodText, r.riskText].filter(Boolean).map(t => esc(String(t))).join(" · ");
    const num = (v, key) => `<div class="shelf-num"><span class="k">${key}</span><b class="${v === null ? "muted" : cls(v)}">${key === "万收" ? wan(v) : pct(v)}</b></div>`;
    /* v163②c：账本内产品进详情看曲线；账本外（全量货架）产品没有净值曲线，
       点名字/曲线改为「添加」——预填产品代码走编码匹配，避免 openProdDetail 死链。 */
    /* 字面量形式写 onclick 属性：内联桥的静态扫描（handlers.test）据此核对 window 挂载。 */
    const nameAttr = r.inLedger
      ? `onclick="openProdDetail('${esc(r.id)}')"`
      : `onclick="addFromShelf('${esc(r.prodCode)}')"`;
    const curveAttr = nameAttr;
    const openTitle = r.inLedger ? esc(r.name) : "未在账本中 · 点此添加";
    const curveLabel = r.inLedger ? "曲线 ›" : "＋添加";
    /* P2：选品年化条（仅当 app 侧派生了 annualValue 时渲染，兼容旧调用方/测试） */
    const annual = (r && typeof r.annualValue !== "undefined") ? annualBar(r, fmt) : "";
    return `<div class="shelf-card">`
      + `<div class="shelf-hd">`
      + `<button class="shelf-star ${r.watched ? "on" : ""}" title="${r.watched ? "取消关注" : "加入关注"}" onclick="shelfToggleWatch('${esc(r.prodCode)}')">${star}</button>`
      + `<button class="link shelf-nm" title="${openTitle}" ${nameAttr}>${esc(r.name)}</button>`
      + `</div>`
      + `<div class="shelf-sub">${tags || "未上货架 · 无静态信息"}${r.inLedger ? "" : " · <span class='muted'>全量货架</span>"}</div>`
      + annual
      + `<div class="shelf-nums">`
      + num(r.a30, "近1月") + num(r.a7, "7日年化") + num(r.a14, "14日年化") + num(r.wan, "万收")
      + `</div>`
      + `<div class="shelf-ft">${statusBadge(r, esc)}<span class="shelf-quota">${esc(r.quotaText)}</span>`
      + `<button class="link shelf-curve" ${curveAttr}>${curveLabel}</button></div>`
      + `</div>`;
  }).join("");
}

/* 紧凑表格列：key、两行表头（l1/l2）、取值函数、CSS 类。首列产品名 sticky。 */
const TCols = [
  { key: "name", l1: "产品", l2: "名称", cl: "c-nm", cell: (r, f) =>
    `<button class="link" title="${f.esc(r.name)}" onclick="openProdDetail('${f.esc(r.id)}')">${f.esc(r.name)}</button>` },
  { key: "a30", l1: "近1月", l2: "年化", cl: "c-a", cell: (r, f) =>
    `<span class="${r.a30 === null ? "muted" : f.cls(r.a30)}">${f.pct(r.a30)}</span>` },
  { key: "a7", l1: "7日", l2: "年化", cl: "c-a", cell: (r, f) =>
    `<span class="${r.a7 === null ? "muted" : f.cls(r.a7)}">${f.pct(r.a7)}</span>` },
  { key: "a14", l1: "14日", l2: "年化", cl: "c-a", cell: (r, f) =>
    `<span class="${r.a14 === null ? "muted" : f.cls(r.a14)}">${f.pct(r.a14)}</span>` },
  { key: "wan", l1: "万份", l2: "收益", cl: "c-wan", cell: (r, f) =>
    `<span class="${r.wan === null ? "muted" : f.cls(r.wan)}">${f.wan(r.wan)}</span>` },
  { key: "status", l1: "销售", l2: "状态", cl: "c-st", cell: (r, f) => statusBadge(r, f.esc) },
  { key: "quota", l1: "参考", l2: "额度", cl: "c-q", cell: (r, f) => `<span class="muted">${f.esc(r.quotaText)}</span>` },
];

/** 紧凑表格：对齐参考图排行感，横滑查看。sortKey 决定表头高亮与点击排序。 */
export function shelfTableHtml(rows, fmt, sortKey, asc) {
  if (!rows.length) return `<div class="empty">没有匹配的产品，点「清除」重置筛选</div>`;
  const f = fmt;
  const mark = (k) => (sortKey === k ? `<span class="mk ${asc ? "u" : "d"}"></span>` : "");
  const head = TCols.map(c => `<th class="${c.cl} ${c.key === sortKey || c.key === "a7" ? "srt" : ""}" `
    + `onclick="setShelfSort('${c.key}')"><span class="l1">${c.l1}</span><span class="l2">${c.l2}${mark(c.key)}</span></th>`).join("");
  const body = rows.map(r => `<tr>` + TCols.map(c => `<td class="${c.cl}">${c.cell(r, f)}</td>`).join("") + `</tr>`).join("");
  return `<table class="boardtbl shelftbl"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** 关注卡区：只放关注的少数产品，一张一行（参考图区块①的手机降维）。 */
export function shelfWatchHtml(rows, fmt) {
  if (!rows.length) return `<div class="muted" style="font-size:12px">还没有关注的产品。在下方排行里点 ☆ 加入关注。</div>`;
  const { pct, wan, cls, esc } = fmt;
  return rows.filter(r => r.watched).slice(0, 12).map(r => {
    const nameAttr = r.inLedger
      ? `onclick="openProdDetail('${esc(r.id)}')"`
      : `onclick="addFromShelf('${esc(r.prodCode)}')"`;
    return `<div class="shelf-wrow">`
      + `<button class="link shelf-nm" title="${esc(r.name)}" ${nameAttr}>${esc(r.name)}</button>`
      + `<div class="shelf-wmetrics">`
      + `<span>7日 <b class="${r.a7 === null ? "muted" : cls(r.a7)}">${pct(r.a7)}</b></span>`
      + `<span>万收 <b class="${r.wan === null ? "muted" : cls(r.wan)}">${wan(r.wan)}</b></span>`
      + `</div>`
      + `<div class="shelf-wst">${statusBadge(r, esc)} <span class="muted">${esc(r.quotaText)}</span></div>`
      + `</div>`;
  }).join("") || `<div class="muted" style="font-size:12px">还没有关注的产品。在下方排行里点 ☆ 加入关注。</div>`;
}

/** 表格列 key → 数据字段名（排序映射：status/quota/name 也能排）。 */
export const TABLE_SORT_KEY = { status: "saleStatus", quota: "availQuota" };

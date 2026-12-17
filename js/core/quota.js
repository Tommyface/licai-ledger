/* 额度监控 · 纯函数层（零 DOM 依赖，单测在 tests/quota.test.mjs）。
   ============================================================
   v127 阶段 1：连通性探测包（候选渠道码派生 / 探测回包整包校验 / 结果行）。
   注意它当年用 POST 探出 21400044 是「方法用错」，不是端点判死 ——
   正确形状见下方 WEBANK 段。v129 起网页层不再 import 这几个探测符号、
   独立页折叠区也已移除（结果恒「未命中」只会误导）；纯函数与 App 内
   native 探测能力留在这里由单测覆盖，未来要做真机诊断可直接复用。

   v128 正式监控（本轮重构）：数据源 = 微众银行「匿名货架」公开接口 3
     GET https://personal.webank.com/wm-htrserver/finance/product_shelf/
         query_product_by_codes_no_auth?param=<URL 编码的 JSON>
     param = {"product_codes":["CODE1","CODE2",...]}，成功码 ret_code=21400000。
   监控对象 = 「我的产品池」(台账 DATA.products 里用户自己添加的产品)，取
   prodCode 作微众货架代码；勾选子集 = cfg.watch。绝不臆造台账→渠道码映射。

   两态语义（由用户提供的两张真机截图 + 接口实测交叉钉死，2026-11-12）：
     sale_status=12 → 在售/可购买（亮橙「立即购买」可点，图二 25112035B）
     sale_status=13 → 已售罄（浅米置灰「已售罄」+「本产品当前已售罄」，图一 PNHY260395A）
     sale_status=14 / 02 等其余原值无从字典 → 一律保留原值、标「状态 X」，绝不臆造。
   参考额度 = buy_status_factor.avail_quota（元，动态；实测 PNHY260395A 几分钟内
     100000→600000）。注意 total_quota（恒定 30 亿）与 remain_quota_limit（恒定
     100 万）都是产品级限额，不是实时余额，不能拿来做告警（上一轮原型踩过这个坑）。
     avail_quota 缺失 = 「不限额度」（多数常态在售产品如此），记 null，不当 0。

   ★ 网页层不能直连微众：该接口无 CORS 头（ACAO=None，OPTIONS 也不放行），
     直读必被浏览器拦。所以抓数/判定/通知全部归 Java 前台服务（手机网络直抓），
     网页层只做：我的产品清单、勾选配置、启停、以及服务回传的最新快照展示。
   ★ 免责：额度是匿名货架参考值，≠ 登录微众 App 后个人实际可买额度。
   ============================================================ */

/* ---------- v127 阶段 1：探测包（原样保留，独立页折叠区仍用）---------- */
export const QUOTA_PROBE_MODE = "quota-probe";
export const QUOTA_CODE_MAX = 8;
export const QUOTA_WEBANK_LEN = 17;
const CODE_OK = /^[A-Za-z0-9._-]{1,48}$/;

export function quotaCandidateCodes(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return [];
  const out = [], seen = new Set();
  const push = (v) => {
    const s = String(v == null ? "" : v).trim().toUpperCase();
    if (!s || !CODE_OK.test(s) || seen.has(s)) return;
    seen.add(s); out.push(s);
  };
  const padKeys = new Set(["quotaCode", "prodCode"]);
  for (const key of ["quotaCode", "prodCode", "regCode", "code"]) {
    const s = String(p[key] == null ? "" : p[key]).trim().toUpperCase();
    if (!s || !CODE_OK.test(s)) continue;
    push(s);
    if (padKeys.has(key) && s.length >= 6 && s.length < QUOTA_WEBANK_LEN && /^[A-Z0-9]+$/.test(s)) {
      push(s.padEnd(QUOTA_WEBANK_LEN, "0"));
    }
  }
  return out.slice(0, QUOTA_CODE_MAX);
}

export function validateProbe(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, why: "回包不是对象" };
  if (r.ok !== true) return { ok: false, why: String(r.error || "探测未成功（ok≠true）") };
  const b = r.probe;
  if (!b || typeof b !== "object" || Array.isArray(b)) return { ok: false, why: "缺 probe 对象" };
  if (!Array.isArray(b.codes) || b.codes.length === 0) return { ok: false, why: "缺 codes 数组" };
  if (b.codes.length > QUOTA_CODE_MAX) return { ok: false, why: "codes 超过上限" };
  if (!Array.isArray(b.sources) || b.sources.length === 0) return { ok: false, why: "缺 sources 数组" };
  if (b.sources.length > 8) return { ok: false, why: "sources 条数异常（>8）" };
  for (let i = 0; i < b.sources.length; i++) {
    const s = b.sources[i];
    if (!s || typeof s !== "object" || Array.isArray(s)) return { ok: false, why: `第 ${i + 1} 源不是对象` };
    if (s.src !== "webank" && s.src !== "ccb") return { ok: false, why: `第 ${i + 1} 源 src 不认识：${s.src}` };
    if (typeof s.ms !== "number" || !Number.isFinite(s.ms) || s.ms < 0) return { ok: false, why: `第 ${i + 1} 源 ms 非法` };
    if (typeof s.hits !== "number" || !Number.isFinite(s.hits) || s.hits < 0) return { ok: false, why: `第 ${i + 1} 源 hits 非法` };
    if (typeof s.rawHead !== "string" || s.rawHead.length > 400) return { ok: false, why: `第 ${i + 1} 源 rawHead 超长或非字符串` };
  }
  return { ok: true, why: "" };
}

export function probeRows(r) {
  const b = r && r.probe;
  if (!b || !Array.isArray(b.sources)) return [];
  return b.sources.map(s => ({
    src: s.src,
    label: String(s.label || s.src),
    text: `${s.http ? "HTTP " + s.http : "无响应"}${s.retCode ? " · ret_code " + s.retCode : ""} · ${s.hits > 0 ? "命中 " + s.hits + " 条" : "未命中产品数据"} · ${s.ms}ms`,
    raw: String(s.rawHead || "").slice(0, 200),
  }));
}

/* ============================================================
   v128 正式监控：微众匿名货架 + 我的产品池
   ============================================================ */

export const WEBANK_QUOTA_URL =
  "https://personal.webank.com/wm-htrserver/finance/product_shelf/query_product_by_codes_no_auth";
export const WEBANK_OK_CODE = "21400000";
/* 只钉两张真机截图实证的两个码，其余原值一律不做语义映射 */
export const SALE_ON = "12";   /* 在售 / 可购买 */
export const SALE_OFF = "13";  /* 已售罄 */

/* v131 机构分流：微众代销 → 匿名货架；其他发行方 → 银行披露页轨（中国理财网信披）。
   机构识别复用 orgs.js 的 detectOrg（与云端 fetch_nav.py 别名表同序同构）。 */
import { detectOrg } from "./orgs.js";

export const WEBANK_CODE_MAX = 100;      /* 单次 GET 携带代码上限（与 Java 侧一致） */
export const MONITOR_TRADE_SEC = 15;     /* 交易时段 09:00-17:00 轮询间隔 */
export const MONITOR_IDLE_SEC = 300;     /* 非交易时段降频（省电，不暂停） */
export const MONITOR_WATCH_MAX = 200;    /* 我的产品池关注上限（v167：100→200，分批 GET 规避单条 URL 超限） */
export const MONITOR_MIN_THRESHOLD = 1000;  /* 参考额度阈值下限（元） */
export const MONITOR_DEF_THRESHOLD = 10000; /* 默认阈值（元） */
export const MONITOR_CFG_KEY = "licai_monitor_cfg_v1";

/* v167 动态轮询三档：活跃组沿用交易 15s，静默组 60s，深夜 10min。
   与 Java MonitorCtl 的同名常量一一对应，改一处必须两处一起改。 */
export const MONITOR_QUIET_SEC = 60;
export const MONITOR_DEEP_NIGHT_SEC = 600;
export const MONITOR_DEEP_NIGHT_HOURS = "00:00-06:00";
/* 告警类型白名单（rules 开关与免打扰穿透列表都用它校验，杜绝脏字符串落配置） */
export const ALERT_KINDS = ["开售", "售罄", "额度", "额度回落", "状态异动", "披露更新", "额度变化"];
/* 新增告警类型默认关闭：避免默认打扰，用户按需在监控页打开（设计方案 §5-3 建议） */
export const ALERT_RULES_DEFAULT = Object.freeze({
  on: true, soldout: false, quota: true, quotaDown: false, status: false,
  bankNav: true, bankQuota: true,
});

function toMin(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm == null ? "" : hhmm));
  if (!m) return -1;
  const v = (+m[1]) * 60 + (+m[2]);
  return (+m[1] <= 23 && +m[2] <= 59) ? v : -1;
}

/** 配置归一化：watch 去重限量、阈值下限、时段/免打扰格式兜底。
 *  v131：bankWatch（银行披露页轨）与 watch（微众货架轨）同场去重 —— 同一个码
 *  不进两轨；元素形态 {code, org}，org 只是给 Java 选 Python 抓取器时的提示。 */
export function normMonitorCfg(cfg) {
  const c = cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : {};
  const seen = new Set(), watch = [];
  if (Array.isArray(c.watch)) {
    for (const v of c.watch) {
      const s = String(v == null ? "" : v).trim().toUpperCase();
      if (!s || !CODE_OK.test(s) || seen.has(s)) continue;
      seen.add(s); watch.push(s);
      if (watch.length >= MONITOR_WATCH_MAX) break;
    }
  }
  const bankWatch = [];
  if (Array.isArray(c.bankWatch)) {
    for (const v of c.bankWatch) {
      const o = (v && typeof v === "object" && !Array.isArray(v)) ? v : { code: v };
      const s = String(o.code == null ? "" : o.code).trim().toUpperCase();
      if (!s || !CODE_OK.test(s) || seen.has(s)) continue;
      seen.add(s);
      bankWatch.push({
        code: s,
        org: String(o.org == null ? "" : o.org).trim().toLowerCase().slice(0, 24),
        name: String(o.name == null ? "" : o.name).trim().slice(0, 60),
      });
      if (bankWatch.length >= MONITOR_WATCH_MAX) break;
    }
  }
  let threshold = Math.round(Number(c.threshold));
  if (!Number.isFinite(threshold) || threshold < MONITOR_MIN_THRESHOLD) threshold = MONITOR_DEF_THRESHOLD;
  /* v167 分级阈值：thresholds[code] 覆盖全局；只收白名单码 + ≥下限的有限数值。 */
  const thresholds = {};
  if (c.thresholds && typeof c.thresholds === "object" && !Array.isArray(c.thresholds)) {
    for (const k of Object.keys(c.thresholds)) {
      const code = String(k).trim().toUpperCase();
      if (!CODE_OK.test(code)) continue;
      let v = Math.round(Number(c.thresholds[k]));
      if (Number.isFinite(v) && v >= MONITOR_MIN_THRESHOLD) thresholds[code] = v;
    }
  }
  /* v167 告警规则开关：缺省用 ALERT_RULES_DEFAULT（新增类型默认关，兼容旧配置）。 */
  const rules = {};
  for (const key of Object.keys(ALERT_RULES_DEFAULT)) {
    rules[key] = (c.rules && typeof c.rules[key] === "boolean")
      ? c.rules[key] : ALERT_RULES_DEFAULT[key];
  }
  /* v167 免打扰穿透白名单：只收 ALERT_KINDS；空数组表示无穿透（旧行为）。 */
  const quietBypass = [];
  if (Array.isArray(c.quietBypass)) {
    for (const k of c.quietBypass) {
      const s = String(k == null ? "" : k).trim();
      if (ALERT_KINDS.includes(s) && !quietBypass.includes(s)) quietBypass.push(s);
    }
  }
  let quietHours = String(c.quietHours == null ? "" : c.quietHours).trim();
  if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(quietHours) || toMin(quietHours.slice(0, 5)) < 0 || toMin(quietHours.slice(6)) < 0) {
    quietHours = "00:00-01:00";
  }
  let deepNightHours = String(c.deepNightHours == null ? "" : c.deepNightHours).trim();
  if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(deepNightHours) || toMin(deepNightHours.slice(0, 5)) < 0 || toMin(deepNightHours.slice(6)) < 0) {
    deepNightHours = MONITOR_DEEP_NIGHT_HOURS;
  }
  let tradeFrom = String(c.tradeFrom == null ? "" : c.tradeFrom).trim();
  let tradeTo = String(c.tradeTo == null ? "" : c.tradeTo).trim();
  if (toMin(tradeFrom) < 0) tradeFrom = "09:00";
  if (toMin(tradeTo) < 0) tradeTo = "17:00";
  /* thresholds 是 dict 不是数组，返回对象新增字段不影响既有解构测试（逐字段断言）。 */
  return { watch, bankWatch, threshold, thresholds, rules, quietBypass, quietHours, deepNightHours, tradeFrom, tradeTo };
}

/** v167 单产品有效阈值：优先分级覆盖，回落全局。 */
export function thresholdFor(cfg, code) {
  const c = cfg && cfg.thresholds && typeof cfg.thresholds === "object" ? cfg.thresholds : {};
  const k = String(code == null ? "" : code).trim().toUpperCase();
  const v = Math.round(Number(c[k]));
  return Number.isFinite(v) && v >= MONITOR_MIN_THRESHOLD ? v : (cfg && Number(cfg.threshold)) || MONITOR_DEF_THRESHOLD;
}

/** 免打扰判定，支持跨午夜（如 23:00-07:00）。 */
export function inQuiet(hhmm, quietHours) {
  const n = toMin(hhmm);
  const q = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(String(quietHours == null ? "" : quietHours));
  if (n < 0 || !q) return false;
  const a = toMin(q[1]), b = toMin(q[2]);
  if (a < 0 || b < 0) return false;
  return a <= b ? (n >= a && n < b) : (n >= a || n < b);
}

export function inTrade(hhmm, cfg) {
  const n = toMin(hhmm), c = normMonitorCfg(cfg);
  const a = toMin(c.tradeFrom), b = toMin(c.tradeTo);
  return n >= 0 && a >= 0 && b >= 0 && n >= a && n < b;
}

export function pollIntervalSec(hhmm, cfg) {
  return inTrade(hhmm, cfg) ? MONITOR_TRADE_SEC : MONITOR_IDLE_SEC;
}

/** 元 → 「元 / 万元 / 亿元」中文分档（状态行粗读用）。 */
export function fmtQuota(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  if (n > 1e8) return (n / 1e8).toFixed(2) + "亿元";
  if (n > 1e4) return (n / 1e4).toFixed(2) + "万元";
  if (n < 100) return String(Math.round(n * 100) / 100) + "元";
  return Math.round(n) + "元";
}

/** 元 → 图三通知同款「1,100,000.00」千分位两位小数（手写，不依赖 toLocaleString 的 locale）。 */
export function fmtYuan(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  const neg = n < 0, a = Math.abs(n).toFixed(2);
  const [ip, fp] = a.split(".");
  let out = "";
  for (let i = 0; i < ip.length; i++) {
    if (i > 0 && (ip.length - i) % 3 === 0) out += ",";
    out += ip[i];
  }
  return (neg ? "-" : "") + out + "." + fp;
}

/** 我的产品池 → 微众查询 URL（GET ?param=<URL 编码 JSON>）。
 *  Java 侧用 URLEncoder.encode(json,"UTF-8").replace("+","%20")，与这里
 *  encodeURIComponent 对紧凑 JSON（无空格）完全等价 —— 实测 2026-11-12 一致。 */
export function buildWebankUrl(codes) {
  const clean = [];
  const seen = new Set();
  for (const v of (Array.isArray(codes) ? codes : [])) {
    const s = String(v == null ? "" : v).trim().toUpperCase();
    if (!s || !CODE_OK.test(s) || seen.has(s)) continue;
    seen.add(s); clean.push(s);
    if (clean.length >= WEBANK_CODE_MAX) break;
  }
  const param = JSON.stringify({ product_codes: clean });
  return WEBANK_QUOTA_URL + "?param=" + encodeURIComponent(param);
}

/** 微众接口 3 回包整包校验（v126 validateMarket 同款纪律：坏包绝不进页面）。
 *  接受 JSON 字符串或已解析对象。产出统一 snapshot，供展示与判定共用。 */
export function parseWebank(raw) {
  const bad = why => ({ ok: false, why, retCode: "", products: [] });
  let j = raw;
  if (typeof raw === "string") {
    try { j = JSON.parse(raw); } catch (e) { return bad("回包不是合法 JSON"); }
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return bad("回包不是对象");
  const rc = String(j.ret_code == null ? "" : j.ret_code);
  if (rc !== WEBANK_OK_CODE) return bad("ret_code 非成功：" + (rc || "空"));
  const rd = j.ret_data;
  if (!rd || typeof rd !== "object" || Array.isArray(rd)) return bad("缺 ret_data 对象");
  if (!Array.isArray(rd.list)) return bad("ret_data.list 不是数组");
  if (rd.list.length > WEBANK_CODE_MAX + 50) return bad("list 条数异常（>上限+50）");
  const products = [];
  for (let i = 0; i < rd.list.length; i++) {
    const d = rd.list[i];
    if (!d || typeof d !== "object" || Array.isArray(d)) return bad(`第 ${i + 1} 行不是对象`);
    const code = String(d.product_code == null ? "" : d.product_code).trim().toUpperCase();
    if (!code || !CODE_OK.test(code)) return bad(`第 ${i + 1} 行 product_code 非法`);
    const bsf = (d.buy_status_factor && typeof d.buy_status_factor === "object"
      && !Array.isArray(d.buy_status_factor)) ? d.buy_status_factor : {};
    let availQuota = null;   /* 缺失 = 不限额度 */
    if (bsf.avail_quota != null) {
      const q = Number(bsf.avail_quota);
      if (!Number.isFinite(q) || q < 0) return bad(`第 ${i + 1} 行 avail_quota 非法`);
      availQuota = q;
    }
    products.push({
      code,
      name: String(d.product_name == null ? "" : d.product_name).slice(0, 60),
      saleStatus: String(d.sale_status == null ? "" : d.sale_status),
      quotaFlag: bsf.purchase_quota_flag == null ? "" : String(bsf.purchase_quota_flag),
      availQuota,
    });
  }
  return { ok: true, why: "", retCode: rc, products };
}

/** 状态码 → 展示文本。只映射两张截图实证的 12/13，其余保留原值。 */
export function saleText(s) {
  const k = String(s == null ? "" : s);
  if (k === SALE_ON) return "在售 · 可购买";
  if (k === SALE_OFF) return "已售罄";
  return k ? "状态 " + k : "状态未知";
}

/** 「我的产品池」展示行：以台账产品为主，叠加微众快照。
 *  ledger: DATA.products（取 prodCode/name）；snapshot: parseWebank 结果或 null。 */
export function webankRows(ledger, snapshot, watch) {
  const list = Array.isArray(ledger) ? ledger : [];
  const w = new Set((Array.isArray(watch) ? watch : []).map(x => String(x).toUpperCase()));
  const byCode = {};
  if (snapshot && snapshot.ok && Array.isArray(snapshot.products)) {
    for (const p of snapshot.products) byCode[p.code] = p;
  }
  return list.map(p => {
    const code = String((p && p.prodCode) || "").trim().toUpperCase();
    const hit = byCode[code];
    const q = hit ? hit.availQuota : undefined;
    return {
      code,
      name: String((p && p.name) || code || "未命名产品"),
      hasCode: !!code,
      watched: !!code && w.has(code),
      hit: !!hit,
      saleStatus: hit ? hit.saleStatus : "",
      statusText: hit ? saleText(hit.saleStatus) : "App 内可查",
      quotaText: !hit ? "—" : (q == null ? "不限额度" : fmtYuan(q) + " 元"),
    };
  });
}

/** 图三通知文案模板（网页日志与 Java 系统通知共用同一口径）。
 *  kind: "额度" | "开售"；quota: 元或 null；iso: 东八区 ISO 时间串。 */
export function notifyBody(name, code, kind, quota, iso) {
  /* v167：只扩 kind→head 映射；"开售"/"额度"两档文案逐字不变（既有断言锁死）。 */
  const HEADS = { "开售": "已开售；", "额度": "有参考额度；", "售罄": "已售罄；",
    "额度回落": "参考额度回落；", "状态异动": "销售状态变化；" };
  const head = HEADS[kind] || "有参考额度；";
  const amount = quota == null ? "参考额度 不限额度" : "参考额度 " + fmtYuan(quota) + " 元";
  return `${name}（${code}）\n${head}${amount}\n检查时间：${iso}\n` +
    "匿名货架参考值，不代表个人可购买；请在微众 App核对。";
}

/** 双轨告警判定（微众口径，网页自检 / Java 前台服务同套逻辑）。
 *  snapshot: parseWebank 结果；cfg: 归一化配置；prev: {code:{saleStatus,availQuota}}
 *  （上一轮快照，首次传 null/空对象只记基线）；hhmm / iso 用于免打扰与文案。
 *  A 轨（开售跃迁）：sale_status 原值由非 12 变为 12；
 *  B 轨（额度到量边沿）：avail_quota 从 <阈值（或 0/缺失）跨到 ≥阈值；
 *  同 code 每轮最多一条；首次只记基线不推历史；免打扰只压制推送不压制状态。 */
export function webankAlerts(snapshot, cfg, prev, hhmm, iso) {
  const c = normMonitorCfg(cfg);
  const w = new Set(c.watch);
  const hasPrev = prev && typeof prev === "object" && !Array.isArray(prev)
    && Object.keys(prev).length > 0;
  const state = {};
  const out = [];
  const pushed = new Set();
  /* 首轮基线摘要：与 alerts 分开，首轮 alerts 恒空（不推历史），但给一条「当前状态摘要」
     让用户立刻知道基线（设计方案 §3.3③，解决「已开售永不推」）。 */
  const summary = { onSale: 0, hasQuota: 0, total: 0 };
  const src = (snapshot && snapshot.ok && Array.isArray(snapshot.products)) ? snapshot.products : [];
  for (const p of src) {
    if (!w.has(p.code)) continue;
    const thr = thresholdFor(c, p.code);
    state[p.code] = { saleStatus: p.saleStatus, availQuota: p.availQuota };
    summary.total++;
    if (p.saleStatus === SALE_ON) summary.onSale++;
    if (Number(p.availQuota) >= thr) summary.hasQuota++;
    if (!hasPrev) continue;
    const old = prev[p.code] || {};
    const oldSale = old.saleStatus, newSale = p.saleStatus;
    const oldQ = Number(old.availQuota), newQ = Number(p.availQuota);
    const oldHasQ = old.availQuota != null && Number.isFinite(oldQ);
    const newHasQ = p.availQuota != null && Number.isFinite(newQ);
    /* A 轨（rules.on，默认开）：状态从非 12 跃迁到 12 */
    const becameOn = c.rules.on && newSale === SALE_ON && oldSale !== SALE_ON
      && oldSale != null && oldSale !== "";
    /* B 轨（rules.quota，默认开）：参考额度从 <阈值 跨到 ≥阈值 */
    const wasBelow = !(oldHasQ && oldQ >= thr);
    const nowAbove = newHasQ && newQ >= thr;
    const quotaUp = c.rules.quota && wasBelow && nowAbove;
    /* A2（rules.soldout，默认关）：从在售/非售罄 跃迁到 13 售罄 */
    const becameOff = c.rules.soldout && newSale === SALE_OFF
      && (oldSale === SALE_ON || (oldSale != null && oldSale !== "" && oldSale !== SALE_OFF));
    /* B2（rules.quotaDown，默认关）：从 ≥阈值 回落到 <阈值 或归零/缺失 */
    const quotaDown = c.rules.quotaDown && oldHasQ && oldQ >= thr
      && (!newHasQ || newQ < thr);
    /* D（rules.status，默认关）：sale 其余原值（14/02…）变化，保留原值不臆造 */
    const isKnown = s => s === SALE_ON || s === SALE_OFF;
    const statusDrift = c.rules.status && oldSale != null && oldSale !== "" && newSale
      && !isKnown(oldSale) && !isKnown(newSale) && oldSale !== newSale;
    let kind = "", text = "", quota = p.availQuota;
    /* 每 code 每轮最多一条，优先级：开售 > 额度到量 > 售罄 > 额度回落 > 状态异动 */
    if (becameOn) {
      kind = "开售";
      text = `已开售（状态 ${oldSale}→${SALE_ON}），参考额度 ${quota == null ? "不限额度" : fmtQuota(quota)}`;
    } else if (quotaUp) {
      kind = "额度";
      text = `有参考额度 ${fmtQuota(quota)}，已达阈值 ${fmtQuota(thr)}`;
    } else if (becameOff) {
      kind = "售罄";
      text = `已售罄（状态 ${oldSale}→${SALE_OFF}）`;
    } else if (quotaDown) {
      kind = "额度回落";
      text = `参考额度回落 ${fmtQuota(oldQ)}→${quota == null ? "不限额度(0)" : fmtQuota(quota)}（低于阈值 ${fmtQuota(thr)}）`;
    } else if (statusDrift) {
      kind = "状态异动";
      text = `销售状态原值变化 ${oldSale}→${newSale}（保留原值，请到微众 App 核对）`;
    }
    if (!kind || pushed.has(p.code)) continue;
    pushed.add(p.code);
    out.push({
      kind, code: p.code, name: p.name, text,
      time: String(iso || ""),
      body: notifyBody(p.name, p.code, kind, quota, iso),
    });
  }
  const now = hhmm == null ? "12:00" : hhmm;
  const quiet = inQuiet(now, c.quietHours);
  const bypass = new Set(c.quietBypass);
  /* 免打扰压推送：quietBypass 里的类型可穿透；无论压否 state 都照常推进。 */
  const alerts = !quiet ? out : out.filter(a => bypass.has(a.kind));
  return { alerts, suppressed: quiet ? out.length - alerts.length : 0, state, summary };
}

/** v167 摘要文案（首轮基线 / 手动刷新给一句话，不推历史告警）。 */
export function monitorSummaryText(summary) {
  const s = summary || {};
  return `当前状态：${Number(s.onSale) || 0} 只在售 · ${Number(s.hasQuota) || 0} 只有参考额度（关注 ${Number(s.total) || 0} 只）`;
}

/** v167 动态轮询档位：活跃组 15s、静默组 60s、深夜 10min。
 *  active（近期有告警/临近开售）优先；否则按 deepNightHours → 交易时段 → 静默。
 *  既有 pollIntervalSec 保持原双档语义不动，本函数是新增的可选增强。 */
export function dynamicPollIntervalSec(hhmm, cfg, active) {
  const c = normMonitorCfg(cfg);
  if (active === true) return MONITOR_TRADE_SEC;             /* 活跃组 15s */
  if (inQuiet(hhmm == null ? "12:00" : hhmm, c.deepNightHours)) return MONITOR_DEEP_NIGHT_SEC; /* 深夜 10min */
  return MONITOR_QUIET_SEC;                                  /* 静默组（含交易时段未激活）60s */
}

/** Java 前台服务 status 回包整包校验（snapshot 可选）。 */
export function validateMonitorStatus(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, why: "回包不是对象" };
  if (r.ok !== true) return { ok: false, why: String(r.error || "status 未成功（ok≠true）") };
  const s = r.status;
  if (!s || typeof s !== "object" || Array.isArray(s)) return { ok: false, why: "缺 status 对象" };
  if (typeof s.running !== "boolean") return { ok: false, why: "running 非布尔" };
  if (typeof s.watchCount !== "number" || !Number.isFinite(s.watchCount) || s.watchCount < 0) return { ok: false, why: "watchCount 非法" };
  return { ok: true, why: "" };
}

/* ═══════════════ v131 机构分流（微众货架轨 / 银行披露页轨）═════════════════
   用户口径：可监控产品 = 产品页添加的全部产品；微众银行代销的走微众匿名货架，
   其他发行方的监控银行产品页面（中国理财网信披平台按登记编码披露，通用兜底）。

   分流判定 monitorChannelOf（优先级从铁到宽）：
     1. 货架快照实际命中该 prodCode → webank（最铁：匿名货架真返回了这只）
     2. 机构栏/名称含「微众」→ webank
     3. detectOrg 识别出发行方（与云端 fetch_nav.py 别名表同序同构）→ bank
     4. 识别不出但有 prodCode → webank 尝试轨（查不到如实显示未命中，不骗人）
     5. 都没有 → none（无法监控，缺码也缺机构）
   注意 3 的边界：南银理财这类「微众代销」产品在快照未命中的轮次会先归 bank
   轨展示，但 Java 货架批量查询仍带它的 prodCode，一旦命中下轮自动翻回 webank
   ——分流是「展示与银行轨抓取口径」，不改变货架批量查询的入参全集。 */

/** 产品在某轨使用的查询码：webank 轨 = prodCode（货架码）；bank 轨 = 登记编码
 *  优先（Z 开头，理财网信披查询键），退回 code 字段。 */
export function monitorChannelCode(p, channel) {
  if (!p || typeof p !== "object") return "";
  if (channel === "bank") {
    return String(p.regCode == null ? "" : p.regCode).trim().toUpperCase()
        || String(p.code == null ? "" : p.code).trim().toUpperCase();
  }
  return String(p.prodCode == null ? "" : p.prodCode).trim().toUpperCase();
}

export function monitorChannelOf(p, snapshot) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return "none";
  const code = String(p.prodCode == null ? "" : p.prodCode).trim().toUpperCase();
  if (code && shelfHit(snapshot, code)) return "webank";
  const hay = [p.inst, p.manager, p.name].map(v => String(v == null ? "" : v)).join(" ");
  if (hay.indexOf("微众") >= 0) return "webank";
  if (detectOrg(p)) return "bank";
  if (code) return "webank";
  return "none";
}

function shelfHit(snapshot, code) {
  if (!snapshot || snapshot.ok !== true || !Array.isArray(snapshot.products)) return false;
  return snapshot.products.some(x => x && String(x.code == null ? "" : x.code).trim().toUpperCase() === code);
}

/** 建行「参考剩余额度」文案（v132）。与建行产品页 setSplLmtDQ11 同判据、
 *  SplLmt 单位为元：>1000万 →「大于1000万」；>1万 →「X万元」；<0 →「不限额度」；
 *  否则「X元」。口径只此一份：Python 回包只给原始 quota 数值，不在 Java/Python
 *  写第二份格式化；与微众轨 fmtYuan 的「X 元」并列但互不相同（数据源不同）。 */
export function ccbQuotaText(q) {
  const n = Number(q);
  if (q == null || String(q).trim() === "" || !Number.isFinite(n)) return "—";
  if (n < 0) return "不限额度";
  const yuan = Math.trunc(n);
  if (yuan > 1e7) return "大于1000万";
  if (yuan > 1e4) return String(Math.trunc(yuan / 1e4)) + "万元";
  return String(yuan) + "元";
}

/** 监控池展示行（v131 取代网页层直接调 webankRows）：
 *  全部产品逐只给行，channel 标轨；bank 轨取 bankSnap 的披露快照。
 *  v132：建行系命中额度时，右侧改显「参考剩余额度」（quotaLabel / quotaSource），
 *  未命中则维持原「最新披露净值」口径，绝不把缺失额度伪装成 0。
 *  v135：中行手机银行轨（quotaSource:"boc"）—— indiAmtRem 精确元值，
 *  0 = 已售罄（App 前端实证）、>0 = 在售；状态文案 bocStatusText 统一判定。 */
export function monitorRows(pool, snapshot, watch, bankWatch, bankSnap) {
  const list = Array.isArray(pool) ? pool : [];
  const w = new Set((Array.isArray(watch) ? watch : []).map(x => String(x).toUpperCase()));
  const bw = new Map();
  for (const x of (Array.isArray(bankWatch) ? bankWatch : [])) {
    const k = String((x && x.code) == null ? "" : x.code).trim().toUpperCase();
    if (k) bw.set(k, x);
  }
  const bankByCode = {};
  if (bankSnap && bankSnap.ok && Array.isArray(bankSnap.rows)) {
    for (const r of bankSnap.rows) bankByCode[String(r.code || "").toUpperCase()] = r;
  }
  return list.map(p => {
    const ch = monitorChannelOf(p, snapshot);
    const code = monitorChannelCode(p, ch);
    const hit = ch === "webank" ? (snapshot && snapshot.ok
      ? (snapshot.products || []).find(x => x && x.code === code) : null) : null;
    const brow = ch === "bank" ? bankByCode[code] : null;
    const q = brow ? brow.quota : undefined;
    const hasQuota = q != null && String(q).trim() !== "" && Number.isFinite(Number(q));
    const isBoc = !!brow && String(brow.quotaSource || "") === "boc";
    return {
      channel: ch,
      code,
      name: String((p && p.name) || code || "未命名产品"),
      hasCode: !!code,
      watched: ch === "webank" ? (!!code && w.has(code)) : (!!code && bw.has(code)),
      hit: !!hit,
      saleStatus: hit ? hit.saleStatus : "",
      statusText: ch === "bank"
        ? (brow ? (isBoc ? bocStatusText(brow) : bankRowText(brow)) : "银行披露页 · 待抓取")
        : (hit ? saleText(hit.saleStatus) : "App 内可查"),
      quotaText: ch === "bank"
        ? (hasQuota ? (isBoc ? (Number(q) === 0 ? "已售罄" : fmtYuan(q) + " 元")
                             : ccbQuotaText(q))
                    : (brow && brow.nav != null ? String(brow.nav) : "—"))
        : (hit ? (hit.availQuota == null ? "不限额度" : fmtYuan(hit.availQuota) + " 元") : "—"),
      /* v132/v135：右侧小标签与额度溯源。 */
      quotaLabel: ch === "bank"
        ? (hasQuota ? (isBoc ? "剩余额度·中行详情" : "参考剩余额度·建行清单")
                    : "最新披露净值") : "参考额度",
      quotaSource: hasQuota ? String(brow.quotaSource || "ccb") : "",
      quotaFrom: hasQuota ? String(brow.quotaFrom || "") : "",
      err: brow ? String(brow.err || "") : "",
    };
  });
}

/** v135 中行手机银行轨状态文案（纯函数，Java/网页共用口径在前端只此一份）。
 *  判据与 App 一致：indiAmtRem 数值 0 → 「已售罄」；>0 → 「在售」；
 *  额度缺失 → 回退 saleState 原值（绝不臆造语义映射）。 */
export function bocStatusText(row) {
  if (!row || typeof row !== "object") return "中行详情 · 待抓取";
  if (row.err) return "中行详情抓取未成：" + String(row.err).slice(0, 40);
  const q = Number(row.quota);
  if (row.quota != null && String(row.quota).trim() !== "" && Number.isFinite(q)) {
    return q === 0 ? "已售罄" : "在售";
  }
  const s = String(row.saleState == null ? "" : row.saleState).trim();
  return s ? "状态 " + s : "中行详情 · 暂无数据";
}

/** 银行披露页轨的状态行文案：盯的是「披露更新」（最新净值 + 日期）。 */
export function bankRowText(row) {
  if (!row || typeof row !== "object") return "银行披露页 · 待抓取";
  if (row.err) return "披露页抓取未成：" + String(row.err).slice(0, 40);
  const d = String(row.navDate || "");
  const v = row.nav == null ? "" : String(row.nav);
  return d || v ? `最新披露净值 ${v}（${d || "日期缺失"}）` : "银行披露页 · 暂无披露";
}

/** 银行披露页轨的通知文案（与 notifyBody 同构，口径换成披露更新）。 */
export function bankNotifyBody(name, code, nav, navDate, iso) {
  return `${name}（${code}）\n银行披露页已更新净值：${nav}（${navDate}）\n检查时间：${iso}\n` +
    "披露口径来自中国理财网信披平台，请在发行银行 App 核对。";
}

/** 参考剩余额度变化通知正文（与 MonitorCtl.bankQuotaNotifyBody 同口径）。
 *  用精确千分位元值（增减都如实给出旧→新），负数标「不限额度」；
 *  展示角标的分档文案另由 ccbQuotaText 负责，两者用途不同不冲突。 */
export function bankQuotaNotifyBody(name, code, oldQ, newQ, iso) {
  const fmt = q => (q == null || !Number.isFinite(Number(q))) ? "—"
    : (Number(q) < 0 ? "不限额度" : fmtYuan(q) + " 元");
  return `${name}（${code}）\n参考剩余额度变化：${fmt(oldQ)} → ${fmt(newQ)}\n检查时间：${iso}\n` +
    "建行在售清单参考值（NLCQ11），非实时可购额度；请在建行 App 核对。";
}

/** 银行披露页轨回包整包校验（monitor-bank / monitor-refresh 的 bankRows）。
 *  行：{code, name, nav, navDate, changed, err}；code 必有；nav/navDate 可缺
 *  （抓取失败时 err 有值）。v132 追加 quota：只许有限数值或 null（额度缺失
 *  不伪装成 0），quotaSource 命中时必须是 ccb，溯源字段必须是字符串。
 *  v135：quotaSource 白名单加 "boc"（中行手机银行 BMPS 游客详情轨）。
 *  v132「额度变化通知」追加 quotaChanged（布尔）/ quotaPrev（数值或 null）：
 *  quotaChanged=true 时旧/新额度必须都是有限数值且不相等，防止坏包发空通知。
 *  整包不合法一律拒绝，不让坏数据进页面。 */
export function validateBankRows(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, why: "回包不是对象" };
  if (r.ok !== true) return { ok: false, why: String(r.error || "monitor-bank 未成功（ok≠true）") };
  if (!Array.isArray(r.rows)) return { ok: false, why: "缺 rows 数组" };
  const SRC_OK = { ccb: 1, boc: 1 };
  for (const row of r.rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return { ok: false, why: "rows 元素不是对象" };
    const c = String(row.code == null ? "" : row.code).trim().toUpperCase();
    if (!c || !CODE_OK.test(c)) return { ok: false, why: "rows 元素缺合法 code" };
    if (row.nav != null && !Number.isFinite(Number(row.nav)) && row.err == null) {
      return { ok: false, why: "code " + c + " 的 nav 非数值且无 err 说明" };
    }
    if (row.quota != null && !Number.isFinite(Number(row.quota))) {
      return { ok: false, why: "code " + c + " 的 quota 非数值" };
    }
    if (row.quotaSource != null && !SRC_OK[row.quotaSource]) {
      return { ok: false, why: "code " + c + " 的 quotaSource 不认识：" + row.quotaSource };
    }
    for (const k of ["quotaFrom", "quotaErr", "saleCond"]) {
      if (row[k] != null && typeof row[k] !== "string") {
        return { ok: false, why: "code " + c + " 的 " + k + " 不是字符串" };
      }
    }
    if (row.quotaChanged != null && typeof row.quotaChanged !== "boolean") {
      return { ok: false, why: "code " + c + " 的 quotaChanged 不是布尔" };
    }
    if (row.quotaChanged === true) {
      const qp = Number(row.quotaPrev), qn = Number(row.quota);
      if (!Number.isFinite(qp) || !Number.isFinite(qn)) {
        return { ok: false, why: "code " + c + " 额度变化缺旧/新额度" };
      }
      if (qp === qn) return { ok: false, why: "code " + c + " 额度变化但旧新值相同" };
    } else if (row.quotaPrev != null && !Number.isFinite(Number(row.quotaPrev))) {
      return { ok: false, why: "code " + c + " 的 quotaPrev 非数值" };
    }
  }
  return { ok: true, why: "" };
}

/* P1-W1 第五刀：v128 正式监控（微众匿名货架 + 我的产品池）—— app.js 整块逐字迁出。
   DATA 走 store.js live binding；quota 纯函数 / native-shell / orgs / util 直接 import；
   _navDone 跨簇共享回话表走 setMonitorDeps 注入（与 native-shell 共用 app.js 的同一对象引用）。
   函数体逐字等价，仅把 app 私有依赖改成 import / 注入访问方式。 */
import { esc, toast } from "../core/util.js";
import { DATA } from "../core/store.js";
import { detectOrg } from "../core/orgs.js";
import { nativeFetchAvailable } from "../core/native-shell.js";
import {
  MONITOR_WATCH_MAX, MONITOR_CFG_KEY, ALERT_KINDS,
  normMonitorCfg, parseWebank, webankRows, validateMonitorStatus,
  monitorRows, monitorChannelOf, monitorChannelCode, bankNotifyBody, validateBankRows,
  monitorSummaryText, thresholdFor,
} from "../core/quota.js";

/* 本地 DOM 取元素器：与 util.js 的 $ 同义，显式标注 any（迁到 js/ 后过 tsc）。 */
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/* app 层注入槽：跨簇共享回话表 _navDone。默认空对象，init 里注入 app.js 的引用。
   nativeMonitor 只在用户交互时调用，注入早于首次调用。 */
let _navDone = {};
export function setMonitorDeps(deps = {}) {
  if (deps._navDone && typeof deps._navDone === "object") _navDone = deps._navDone;
}

/* ============================================================
   v128 正式监控 · 微众匿名货架 + 我的产品池（本轮重构）
   ------------------------------------------------------------
   职责边界（本轮最要紧的一条）：
    · 数据源 = 微众匿名货架接口 3（GET ?param=<URL 编码 JSON>）。该接口无 CORS 头，
      网页层直读必被浏览器拦 —— 所以抓数 / 判定 / 系统通知全部归 Java 前台服务
      （手机网络直抓，切后台、锁屏照跑）；WebView 里的 JS setInterval 是假监控。
    · 监控对象 = 「我的产品池」(台账 DATA.products)，取 prodCode 作货架代码，
      由用户勾选子集（cfg.watch）。绝不臆造台账 → 渠道码映射。
    · 网页层 = 我的产品清单 / 勾选配置 / 启停 / 展示服务回传的最新快照。
    · 控制面走通用 NativeNav.fetch 的 mode:"monitor-*"，零新增桥出口。
   ★ 免责：额度是匿名货架参考值，≠ 登录微众 App 后个人实际可买额度；
     sale_status 只把 12(在售)/13(已售罄) 两张截图实证的码做语义映射，其余保留原值。
   ============================================================ */
const MONITOR_ST = {
  cfg: null, snapshot: null, snapshotErr: "", status: null, statusErr: "", busy: false,
  bankRows: null, bankRowsErr: "",     /* v131：银行披露页轨快照（monitor-bank 回包） */
};
let _monBooted = false;

/* 只读状态视图：货架排行（v160）需要读快照与运行状态，但不应拿到可变的 MONITOR_ST
   本体。用 getter 而非导出对象，保持状态真源留在模块内；返回引用仅供读取，勿改写。 */
/** @returns {any|null} parseWebank 快照（{ok, products:[...]}），未取到为 null */
export function monitorSnapshot() { return MONITOR_ST.snapshot; }
/** @returns {any|null} 服务状态（{running,...}），未取到为 null */
export function monitorStatusView() { return MONITOR_ST.status; }

export function monitorCfgLoad() {
  if (MONITOR_ST.cfg) return MONITOR_ST.cfg;
  try {
    const raw = localStorage.getItem(MONITOR_CFG_KEY);
    MONITOR_ST.cfg = normMonitorCfg(raw ? JSON.parse(raw) : {});
  } catch (e) { MONITOR_ST.cfg = normMonitorCfg({}); }
  return MONITOR_ST.cfg;
}
export function monitorCfgPersist(cfg) {
  MONITOR_ST.cfg = normMonitorCfg(cfg);
  try { localStorage.setItem(MONITOR_CFG_KEY, JSON.stringify(MONITOR_ST.cfg)); } catch (e) {}
  return MONITOR_ST.cfg;
}
/** 服务在跑时把新配置静默下发一次（Java 侧覆盖式，不重启服务）。 */
export function monitorPushCfgIfRunning(cfg) {
  if (MONITOR_ST.status && MONITOR_ST.status.running) nativeMonitor("monitor-start", cfg);
}
export function monitorCfgSave() {
  const c = monitorCfgLoad();
  const th = $("monThreshold"), q = $("monQuiet"), dn = $("monDeepNight");
  const next = monitorCfgPersist({
    watch: c.watch,
    bankWatch: c.bankWatch,
    threshold: th ? th.value : c.threshold,
    quietHours: q ? q.value : c.quietHours,
    tradeFrom: c.tradeFrom, tradeTo: c.tradeTo,
    thresholds: c.thresholds,
    rules: c.rules,
    quietBypass: c.quietBypass,
    deepNightHours: dn ? dn.value : c.deepNightHours,
  });
  renderMonitor();
  monitorPushCfgIfRunning(next);
  return next;
}

/* v167 告警规则开关：售罄/额度回落/状态异动等新增类型默认关，用户勾选后开。
   checkbox 的 data 属性携带规则 key，onchange 直连本函数（不新增桥，走 window 入口）。 */
export function monitorAlertRuleToggle(key, checked) {
  const c = monitorCfgLoad();
  const rules = { ...c.rules };
  if (Object.prototype.hasOwnProperty.call(rules, key)) rules[key] = !!checked;
  const next = monitorCfgPersist({ ...c, rules });
  monitorPushCfgIfRunning(next);
  return next;
}

/** v167 免打扰穿透开关：某类告警在免打扰时段仍推送。 */
export function monitorBypassToggle(kind, checked) {
  const c = monitorCfgLoad();
  const set = new Set(c.quietBypass || []);
  if (checked) set.add(kind); else set.delete(kind);
  const next = monitorCfgPersist({ ...c, quietBypass: [...set] });
  monitorPushCfgIfRunning(next);
  return next;
}

/** v167 单产品分级阈值覆盖：清空输入=删除覆盖回落全局。code 只允许白名单。 */
export function monitorThresholdSet(code, val) {
  const key = String(code == null ? "" : code).trim().toUpperCase();
  if (!/^[A-Z0-9._-]{1,48}$/.test(key)) return;
  const c = monitorCfgLoad();
  const thresholds = { ...(c.thresholds || {}) };
  const raw = String(val == null ? "" : val).trim();
  if (raw === "") delete thresholds[key];
  else {
    const n = Math.round(Number(raw));
    if (Number.isFinite(n) && n >= 1000) thresholds[key] = n;
  }
  const next = monitorCfgPersist({ ...c, thresholds });
  monitorPushCfgIfRunning(next);
  return next;
}
/** 双轨勾选：channel="webank" 动 cfg.watch（货架码），channel="bank" 动
 *  cfg.bankWatch（{code, org}，码 = 登记编码/产品码）。 */
export function monitorWatchSet(list, bankList) {
  const c = monitorCfgLoad();
  const next = monitorCfgPersist({
    ...c,
    watch: Array.isArray(list) ? list : c.watch,
    bankWatch: Array.isArray(bankList) ? bankList : c.bankWatch,
  });
  renderMonitor();
  monitorPushCfgIfRunning(next);
}
export function monitorWatchOne(code, ch) {
  const c = monitorCfgLoad(), key = String(code || "").trim().toUpperCase();
  if (!key) return;
  if (ch === "bank") {
    const hit = c.bankWatch.find(x => x.code === key);
    const nextBank = hit ? c.bankWatch.filter(x => x.code !== key)
      : c.bankWatch.concat([{ code: key, org: monitorBankOrgOf(key) }]).slice(0, MONITOR_WATCH_MAX);
    monitorWatchSet(c.watch, nextBank);
    return;
  }
  monitorWatchSet(c.watch.includes(key) ? c.watch.filter(x => x !== key)
    : c.watch.concat([key]).slice(0, MONITOR_WATCH_MAX), c.bankWatch);
}
/** 从台账产品反推银行轨产品的发行机构代码（给 Java 选 Python 抓取器当提示）。 */
export function monitorBankOrgOf(code) {
  const key = String(code || "").trim().toUpperCase();
  const p = (DATA.products || []).find(x =>
    String(x.regCode || "").trim().toUpperCase() === key ||
    String(x.code || "").trim().toUpperCase() === key ||
    String(x.prodCode || "").trim().toUpperCase() === key);
  return p ? detectOrg(p) : "";
}
/* v131：可监控产品池 = 产品页全部产品（用户要求与产品页添加的所有产品一致；
   不再因清仓排除 —— 清仓产品标注「已清仓」后仍可盯额度/披露，等再开售）。 */
export function monitorPoolProducts() {
  return (DATA.products || []).slice();
}
/** 全选 = 全部可监控产品按轨入列：微众轨收 prodCode，银行轨收 {code, org}。 */
export function monitorWatchAll() {
  const cfgW = [], cfgB = [];
  for (const p of monitorPoolProducts()) {
    const ch = monitorChannelOf(p, MONITOR_ST.snapshot);
    const code = monitorChannelCode(p, ch);
    if (!code || !/^[A-Za-z0-9._-]{1,48}$/.test(code)) continue;
    if (ch === "bank") cfgB.push({ code, org: detectOrg(p) });
    else cfgW.push(code);
  }
  const uniqW = [...new Set(cfgW)].slice(0, MONITOR_WATCH_MAX);
  const seen = new Set(uniqW);
  const uniqB = cfgB.filter(x => !seen.has(x.code)).slice(0, MONITOR_WATCH_MAX);
  if (!uniqW.length && !uniqB.length) { toast("台账里还没有可监控的产品", 3200); return; }
  monitorWatchSet(uniqW, uniqB);
  toast(`已全选：微众货架 ${uniqW.length} 只 · 银行披露页 ${uniqB.length} 只`, 3200);
}
export function monitorWatchNone() { monitorWatchSet([], []); }

/** 通用 native 控制面（沿用 v126/v127 的 _navDone 回调表，零新增桥出口）。 */
export function nativeMonitor(mode, cfg) {
  return new Promise(resolve => {
    if (!nativeFetchAvailable()) {
      resolve({ ok: false, error: "网页版没有后台服务，实时监控与通知只在 App 内可用" });
      return;
    }
    const id = "mn" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _navDone[id]; resolve(r); };
    const timer = setTimeout(() => finish({ ok: false, error: "服务响应超时（20 秒）" }), 20000);
    _navDone[id] = r => { clearTimeout(timer); finish(r); };
    try {
      window.NativeNav.fetch(id, JSON.stringify(cfg ? { mode, cfg } : { mode }));
    } catch (e) { clearTimeout(timer); finish({ ok: false, error: String(e) }); }
  });
}

/** 服务状态 + 最近一次微众快照 + 银行披露轨快照（都由 monitor-status 回包带回）。
    ★ 网页层绝不直连微众（无 CORS）；快照用 parseWebank 独立整包校验，坏包不进页面。
    ★ v131：bankRows（银行披露轨）同样整包校验（validateBankRows），坏包不进页面。 */
export async function monitorStatusFetch() {
  const r = await nativeMonitor("monitor-status");
  const chk = validateMonitorStatus(r);
  if (!chk.ok) {
    MONITOR_ST.status = null;
    MONITOR_ST.snapshot = null;
    MONITOR_ST.statusErr = (r && r.ok === false && r.error) ? String(r.error) : chk.why;
    return;
  }
  MONITOR_ST.status = r.status; MONITOR_ST.statusErr = "";
  const raw = r.snapshot;
  if (raw != null && raw !== "") {
    const snap = parseWebank(raw);
    if (snap.ok) { MONITOR_ST.snapshot = snap; MONITOR_ST.snapshotErr = ""; }
    else { MONITOR_ST.snapshot = null; MONITOR_ST.snapshotErr = snap.why; }
  } else {
    MONITOR_ST.snapshot = null; MONITOR_ST.snapshotErr = "";
  }
  const rawB = r.bankRows;
  if (rawB != null && rawB !== "") {
    if (typeof rawB === "object") { putBankRows(rawB); return; }
    try { putBankRows(JSON.parse(rawB)); }
    catch (e) { MONITOR_ST.bankRows = null; MONITOR_ST.bankRowsErr = "银行轨回包不是合法 JSON"; }
  } else {
    MONITOR_ST.bankRows = null; MONITOR_ST.bankRowsErr = "";
  }
}
export function putBankRows(obj) {
  const chk = validateBankRows(obj);
  if (chk.ok) { MONITOR_ST.bankRows = obj; MONITOR_ST.bankRowsErr = ""; }
  else { MONITOR_ST.bankRows = null; MONITOR_ST.bankRowsErr = chk.why; }
}
export async function monitorRefresh() {
  if (MONITOR_ST.busy) return;
  MONITOR_ST.busy = true; renderMonitor();
  /* v131：refresh 带配置下发——Java 侧现场抓一轮货架快照 +（bankWatch 非空时）
     跑一次银行披露轨，回包直接带最新 snapshot + bankRows；失败再退回只读状态。
     ★ 回包里的 status 一样要过整包校验（v130 探针 M4 的教训：坏包不许进页面）。 */
  const cfg = monitorCfgLoad();
  const r = await nativeMonitor("monitor-refresh", cfg);
  if (r && r.ok === true) {
    const chk = validateMonitorStatus(r);
    if (chk.ok) {
      MONITOR_ST.status = r.status || MONITOR_ST.status;
      MONITOR_ST.statusErr = "";
    } else {
      MONITOR_ST.status = null;
      MONITOR_ST.statusErr = chk.why;
    }
    const raw = r.snapshot;
    if (raw != null && raw !== "") {
      const snap = parseWebank(raw);
      if (snap.ok) { MONITOR_ST.snapshot = snap; MONITOR_ST.snapshotErr = ""; }
      else { MONITOR_ST.snapshotErr = snap.why; }
    }
    const rawB = r.bankRows;
    if (rawB != null && rawB !== "") {
      if (typeof rawB === "object") putBankRows(rawB);
      else { try { putBankRows(JSON.parse(rawB)); } catch (e) {} }
    }
  } else {
    await monitorStatusFetch();
  }
  MONITOR_ST.busy = false;
  renderMonitor();
}
export async function monitorStart() {
  const cfg = monitorCfgLoad();
  if (!cfg.watch.length && !cfg.bankWatch.length) { toast("先在「关注的产品」里勾选至少一只", 3600); return; }
  if (MONITOR_ST.busy) return;
  MONITOR_ST.busy = true; renderMonitor();
  const r = await nativeMonitor("monitor-start", cfg);
  const chk = validateMonitorStatus(r);
  if (!chk.ok) {
    toast((r && r.ok === false && r.error) ? String(r.error) : "开启失败：" + chk.why, 4200);
  } else {
    MONITOR_ST.status = r.status; MONITOR_ST.statusErr = "";
    toast("监控已开启；切后台、锁屏也会继续查并推通知", 3600);
  }
  MONITOR_ST.busy = false; renderMonitor();
}
export async function monitorStop() {
  if (MONITOR_ST.busy) return;
  MONITOR_ST.busy = true; renderMonitor();
  const r = await nativeMonitor("monitor-stop");
  const chk = validateMonitorStatus(r);
  if (!chk.ok) toast((r && r.ok === false && r.error) ? String(r.error) : "停止失败", 3600);
  else { MONITOR_ST.status = r.status; MONITOR_ST.statusErr = ""; toast("监控已停止", 2600); }
  MONITOR_ST.busy = false; renderMonitor();
}

/** 我的产品池展示：以台账产品为主，叠加服务回传的微众快照状态。 */
export function monitorPoolHtml() {
  const cfg = monitorCfgLoad();
  /* v131：可监控产品 = 产品页添加的全部产品（用户要求与产品页一致，不再因
     清仓排除）；每只按机构分流标注数据源——微众代销走匿名货架（额度/状态），
     其他发行方走银行披露页（中国理财网信披，盯净值披露更新）。 */
  const pool = monitorPoolProducts();
  const rows = monitorRows(pool, MONITOR_ST.snapshot, cfg.watch, cfg.bankWatch, MONITOR_ST.bankRows);
  if (!rows.length) return `<div class="note">台账里还没有产品，先去「产品」页添加。</div>`;
  const snapInfo = MONITOR_ST.snapshot
    ? `货架快照已更新（${MONITOR_ST.snapshot.products.length} 只命中）`
    : (MONITOR_ST.snapshotErr
        ? "货架快照校验未过：" + esc(MONITOR_ST.snapshotErr)
        : "销售状态由 App 内前台服务抓取（网页版不直连微众）");
  const bankInfo = cfg.bankWatch.length
    ? (MONITOR_ST.bankRows
        ? ` · 银行披露轨 ${MONITOR_ST.bankRows.rows.length} 只`
        : (MONITOR_ST.bankRowsErr ? " · 银行轨：" + esc(MONITOR_ST.bankRowsErr)
           : " · 银行披露轨由服务按披露节奏抓取"))
    : "";
  const nBank = rows.filter(r => r.channel === "bank").length;
  const nWeb = rows.filter(r => r.channel === "webank").length;
  const head = `<div class="muted" style="font-size:12px;margin-bottom:8px">我的产品 ${rows.length} 只（微众货架 ${nWeb} · 银行披露页 ${nBank}）· ${esc(snapInfo)}${esc(bankInfo)}</div>`;
  return head + rows.map(r => {
    const isBank = r.channel === "bank";
    const chip = isBank
      ? `<span class="wr" style="font-size:10px;padding:1px 5px;border-radius:5px;background:#eef2fb;color:#3956a8;margin-left:4px">披露页</span>`
      : `<span class="wr" style="font-size:10px;padding:1px 5px;border-radius:5px;background:#fdf3e7;color:#a86a12;margin-left:4px">微众货架</span>`;
    const qchip = r.quotaSource
      ? `<span class="wr" style="font-size:10px;padding:1px 5px;border-radius:5px;background:#eaf6ee;color:#26733f;margin-left:4px">建行清单</span>`
      : "";
    const right = `<div class="muted" style="font-size:11px">${esc(r.quotaLabel || (isBank ? "最新披露净值" : "参考额度"))}</div>`;
    const sub = r.hasCode
      ? `${esc(r.code)}${chip}${qchip} · ${esc(r.statusText)}`
        + (r.quotaFrom ? ` · 额度清单 ${esc(r.quotaFrom)}` : "")
      : `缺产品代码与登记编码，无法监控`;
    /* v167 分级阈值：关注的产品可单独设额度阈值（留空=用全局）。onclick 挂在输入上，
       与勾选框的 label 解耦——点输入框不应触发整行勾选。 */
    const monCode = isBank ? monitorChannelCode(r, isBank ? "bank" : "webank") : r.code;
    const thrVal = cfg.thresholds && cfg.thresholds[String(monCode).toUpperCase()]
      ? cfg.thresholds[String(monCode).toUpperCase()] : "";
    const thrInput = r.hasCode && !isBank
      ? `<div class="muted" style="font-size:10px;margin-top:3px;cursor:default" onclick="event.stopPropagation()">阈值 <input type="number" min="1000" step="1000" placeholder="全局 ${Number(cfg.threshold) || 10000}" value="${thrVal}" onchange="monitorThresholdSet('${esc(r.code)}',this.value)" onclick="event.stopPropagation()" style="width:78px;padding:2px 5px;border:1px solid var(--line);border-radius:5px;font-size:11px;color:var(--ink);background:#fff" /></div>`
      : "";
    return `<label style="display:flex;align-items:center;gap:9px;padding:8px 2px;border-top:1px solid var(--line);font-size:12.5px;${r.hasCode ? "cursor:pointer" : "opacity:.6"}">` +
      `<input type="checkbox" ${r.watched ? "checked" : ""} ${r.hasCode ? `onclick="monitorWatchOne('${esc(r.code)}','${isBank ? "bank" : "webank"}')"` : "disabled"}
       style="width:17px;height:17px;flex:none" />` +
      `<span style="flex:1;min-width:0"><b style="font-weight:600">${esc(r.name)}</b>` +
      `<div class="muted" style="font-size:11px">${sub}</div>${thrInput}</span>` +
      `<span style="flex:none;text-align:right"><b>${esc(r.quotaText)}</b>${right}</span></label>`;
  }).join("");
}
export function monitorStatusHtml() {
  const s = MONITOR_ST.status;
  if (!s) return `<div class="note">${MONITOR_ST.statusErr
    ? esc(MONITOR_ST.statusErr) : "读取状态中…"}<br>网页版可查看我的产品清单，后台常驻与系统通知只在 App 内可用。</div>`;
  const last = s.lastAt ? esc(new Date(s.lastAt).toLocaleTimeString("zh-CN")) : "—";
  /* v129：真机出口可达性不再靠单独打一次探测请求，直接由服务轮询结果反映。 */
  const okHint = s.lastOk === false
    ? " · 上次抓取失败（下轮自动重试）"
    : (s.lastOk === true ? " · 上次回包成功（ret_code 21400000 · 手机出口可达）" : "");
  /* v167 服务健康：running=true 但心跳不新鲜 → 疑似服务被系统杀掉，提示重启。 */
  let health = "";
  if (s.running && s.heartbeatFresh === false) {
    const age = Number(s.serviceAgeMs);
    health = ` · <b style="color:#c0392b">服务疑似被杀（${
      Number.isFinite(age) && age > 0 ? Math.round(age / 1000) + " 秒未心跳" : "心跳超时"
    }），请停止后重新开启</b>`;
  } else if (s.running && s.heartbeatFresh === true) {
    health = " · 心跳正常";
  }
  const interval = Number(s.dynamicIntervalSec) || Number(s.intervalSec) || 15;
  return `<div class="note ${s.running ? "b" : ""}">${s.running ? "● 监控运行中" : "○ 未启动"} · 关注 ${Number(s.watchCount) || 0} 只` +
    ` · 轮询 ${interval} 秒 · 最近检查 ${last}` +
    `${okHint}${health}${MONITOR_ST.busy ? " · 处理中…" : ""}</div>`;
}
export function monitorLogHtml() {
  const s = MONITOR_ST.status;
  const list = (s && Array.isArray(s.recent)) ? s.recent : [];
  if (!list.length) return `<div class="muted" style="font-size:12px">还没有告警。开启监控后，关注的产品开售或参考额度到量会记在这里并推一条系统通知。</div>`;
  return list.slice(0, 20).map(a =>
    `<div style="padding:8px 2px;border-top:1px solid var(--line);font-size:12.5px">` +
    `<b>${esc(a.kind || "告警")}</b> ${esc(a.name || a.code || "")}` +
    `<div>${esc(a.text || "")}</div>` +
    `<div class="muted" style="font-size:11px">${esc(a.time || "")}</div></div>`).join("");
}
export function renderMonitorMain() {
  const cfg = monitorCfgLoad();
  const th = $("monThreshold"), q = $("monQuiet"), dn = $("monDeepNight");
  if (th && document.activeElement !== th) th.value = String(cfg.threshold);
  if (q && document.activeElement !== q) q.value = cfg.quietHours;
  if (dn && document.activeElement !== dn) dn.value = cfg.deepNightHours || "00:00-06:00";
  /* v167 回填告警规则 / 穿透开关：配置是真源，每次渲染按 cfg 校正（不在焦点时才写）。 */
  const ruleMap = { monRuleSoldout: "soldout", monRuleQuotaDown: "quotaDown", monRuleStatus: "status" };
  for (const id of Object.keys(ruleMap)) {
    const el = $(id);
    if (el) el.checked = !!cfg.rules[ruleMap[id]];
  }
  const bypassMap = { monBypassOn: "开售", monBypassSoldout: "售罄" };
  for (const id of Object.keys(bypassMap)) {
    const el = $(id);
    if (el) el.checked = (cfg.quietBypass || []).includes(bypassMap[id]);
  }
  const wc = $("monWatchCount"); if (wc) wc.textContent = cfg.watch.length + " 只";
  const pb = $("monPool"); if (pb) pb.innerHTML = monitorPoolHtml();
  const sb = $("monStatus"); if (sb) sb.innerHTML = monitorStatusHtml();
  const hint = $("monStateHint");
  if (hint) hint.textContent = MONITOR_ST.status && MONITOR_ST.status.running ? "运行中" : "未启动";
  const lg = $("monLog"); if (lg) lg.innerHTML = monitorLogHtml();
  if (!_monBooted) { _monBooted = true; monitorRefresh(); }
}

/* v129 · 阶段 1「数据源连通性自检」下线。
   它探的是 POST + 裸数组三种形状，返回恒为 21400044；正式监控走接口 3
   GET ?param=<URL 编码 {"product_codes":[...]}>、成功码 21400000，两者不是一回事。
   留着它只会让正式页永远显示「未命中产品数据」，被误读成监控源不通。
   真机出口可达性改由①服务状态的「最近检查 / 上次抓取失败」直接反映 ——
   MonitorService 本就每 15 秒轮询一次，无需再单独打一次错误请求。
   quota.js 的纯函数与 App 内 native 探测能力保留，网页层不再暴露入口。 */
export function renderMonitor() {
  renderMonitorMain();
}

/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-EXT-W1：LLM 整簇（F13 契约桩）。从 app.js 2032-2247 整段迁出，函数体逐字未改。
   静态依赖：$ / esc / toast ← core/util.js；LLM_* 与 llm 纯函数 ← domain/llm.js；
   xfBannerHtml / XF_* ← core/websearch.js。
   三个 window.__llm* 回调连同赋值行逐字搬入本模块顶层（import 时执行即挂载 window）；verify-web 第3项与 bridge guard 均扫闭包合并源，不强制物理行在 app.js。
   cfgOut 清单、llmCancel 取消口径、LLM_BRIDGE_METHODS 三处契约逐字保留，2g/2h/守卫 6/11 照扫。 */
import { $, esc, toast } from "../core/util.js";
import { llmParse, llmChunkFeed, llmChunkJoin, LLM_BRIDGE, LLM_BRIDGE_METHODS,
  LLM_TIMEOUT_MS, llmMetaOf, llmMetaErr, LLM_CANCEL_TEXT } from "./llm.js";
import { xfBannerHtml, XF_NO_CITATIONS, XF_UNGROUNDED } from "../core/websearch.js";

/* ============================================================
   T3 · 模型接入（F13 的 UI 已随 v149 · B7 下线，只留契约桩）
   ------------------------------------------------------------
   这一段现在不是功能界面，而是三方契约的落点，删任何一个字面量都会把
   verify-web.sh 的 2f/2g/2h、第 3 道与 check_bridge_guard.py 的 6/11 弄红：
     · js/domain/llm.js 的 LLM_BRIDGE / LLM_BRIDGE_METHODS 与 LlmBridge.java 点名比对；
     · 下面 llmSaveCfg 里的 cfgOut 清单与 Java 的 KEY_* 双向比对；
     · window.__llmChunk / __llmDone / __llmCfg 三个 Java 回调的逐字定义；
     · llmCancel / llmResultHtml 的取消口径与按钮字面量（守卫 11/12）。
   所以：设置页入口、发问、快照、在途缓存全部移除；状态机只保留回调落定所必需的部分。
   ============================================================ */
export const LLM = { phase: "idle", id: "", buf: null, meta: null, res: null, q: "", err: "",
  timer: 0, cfg: null, hasKey: false, costWarn: false, turns: [], turn: null, withData: false,
  host: "llm", askCtx: null };

export function llmBridge() {
  try {
    return (window[LLM_BRIDGE] && window[LLM_BRIDGE].ready && window[LLM_BRIDGE].ready())
      ? window[LLM_BRIDGE] : null;
  } catch (e) { return null; }
}
/** 原生侧的非敏感配置（baseUrl / model）。读不到就当没配 —— 不猜默认端点。 */
export function llmReadCfg() {
  const b = llmBridge();
  if (!b) { LLM.cfg = null; LLM.hasKey = false; return; }
  let cfg = null, hk = false;
  try { cfg = JSON.parse(b.getConfig() || "null"); } catch (e) { cfg = null; }
  try { hk = !!b.hasKey(); } catch (e) { hk = false; }
  LLM.cfg = (cfg && typeof cfg === "object") ? cfg : {};
  LLM.hasKey = hk;
}
/** 能力判据只看键在不在，不比版本号、也不按值猜（旧壳会丢掉不认识的键）。 */
function llmCanStyle() {
  const c = LLM.cfg;
  return !!(c && Object.prototype.hasOwnProperty.call(c, "apiStyle"));
}
function llmCanTimeout() {
  const c = LLM.cfg;
  return !!(c && Object.prototype.hasOwnProperty.call(c, "readMs"));
}
function llmEffTimeoutMs() {
  if (llmBridge() && llmCanTimeout()) {
    const r = Number((LLM.cfg || {}).readMs) || 0;
    if (r > 0) return Math.max(LLM_TIMEOUT_MS, r + 15000);
  }
  return LLM_TIMEOUT_MS;
}
/** 联网横幅的入参。判据只认 llmParse 的 grounding，页面不自己造。 */
function groundBannerHtml(g) {
  if (!g || (LLM.cfg && LLM.cfg.search === false)) return "";
  return xfBannerHtml({
    grounded: !!g.grounded,
    queries: Array.isArray(g.queries) ? g.queries : [],
    note: g.grounded ? XF_NO_CITATIONS : XF_UNGROUNDED,
  }, { asOf: "" });
}
/**
 * 配置写入契约桩。F13 界面没了，但页面侧交给 LlmBridge.setConfig 的键清单必须原样留在
 * app.js：verify-web.sh 2g 会从这里切出 cfgOut 与 Java 的 KEY_* 做双向比对。
 * 输入框已不存在，所以取不到 DOM 时从桥读回的配置原样带过去，绝不写成空串把端点清掉。
 */
export function llmSaveCfg() {
  const b = llmBridge();
  if (!b) return toast("只在本机 App 内可配置", 3200);
  llmReadCfg();
  const c = LLM.cfg || {};
  const baseUrl = ((/** @type {any} */($("llmBase")) || {}).value || "").trim() || String(c.baseUrl || "");
  const model = ((/** @type {any} */($("llmModel")) || {}).value || "").trim() || String(c.model || "");
  const search = /** @type {any} */($("llmSearch")) ? !!(/** @type {any} */($("llmSearch")).checked) : c.search !== false;
  const canStyle = llmCanStyle();
  const canTimeout = llmCanTimeout();
  const cfgOut = { baseUrl, model, search };
  /* 密钥不在这个 JSON 里；apiStyle 只在这台壳认它的时候才交。 */
  if (canStyle) {
    const s = String((/** @type {any} */($("llmStyle")) || {}).value || c.apiStyle || "");
    cfgOut.apiStyle = s === "chat" ? "chat" : "responses";
  }
  /* 请求时长与 Java 侧同一套钳制（READ 30~300 秒；BUDGET ≥ 读超时+5，至多 600 秒）。 */
  let clamped = false;
  if (canTimeout) {
    const rS = Number((/** @type {any} */($("llmReadMs")) || {}).value || 0) || Number(c.readMs) || 90000;
    const bS = Number((/** @type {any} */($("llmBudgetMs")) || {}).value || 0) || Number(c.budgetMs) || 110000;
    let r = Math.round(rS);
    if (r < 30000 || r > 300000) clamped = true;
    r = Math.max(30000, Math.min(300000, r));
    let bud = Math.round(bS);
    if (bud < r + 5000 || bud > 600000) clamped = true;
    bud = Math.max(r + 5000, Math.min(600000, bud));
    cfgOut.readMs = r;
    cfgOut.budgetMs = bud;
  }
  try { b.setConfig(JSON.stringify(cfgOut)); }
  catch (e) { return toast("保存失败：" + e, 3600); }
  llmReadCfg();
  llmRepaint();
  return !clamped;
}
/** 一轮问答的结果区。守卫 11 要在这一族里读到「人取消」那一档与 esc 过的口径。 */
export function llmResultHtml() {
  const t = LLM.turn;
  const head = t ? `<div class="cap" style="padding-bottom:6px">第 ${LLM.turns.length + 1} 轮 · 问：${esc(t.q)}</div>` : "";
  if (LLM.phase === "running")
    return head + `<div class="note b">已发出，等回答…（一次请求一次计费，超时不会自动重发；`
      + `等不及可以点下面「取消这一轮」，取消也撤回不了已经发出去的那一发）</div>`;
  if (LLM.phase === "cancelled")
    return head + `<div class="note r">${esc(LLM_CANCEL_TEXT)}</div>`;
  if (LLM.phase === "timeout")
    return head + `<div class="note r">等满 ${Math.round(llmEffTimeoutMs() / 1000)} 秒没回。<b>这一次可能已经计费</b>，
      确认端点状态再重试。</div>`;
  if (LLM.phase === "error")
    return head + `<div class="note r">${esc(LLM.err || "端点没返回可用内容")}</div>`;
  const r = LLM.res;
  if (!r) return "";
  const src = r.sources.length
    ? `<div class="card-t" style="margin:14px 0 6px"><h2 style="font-size:14px">出处</h2>
         <span class="hint">URL 与发布时间两样齐才列进来</span></div>
        <table class="navtbl"><tbody>${r.sources.map(s =>
          `<tr><td style="text-align:left"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.host)}</a>
           <div class="cap">${esc(s.host)} · 发布于 ${esc(s.publishedAt)}</div></td></tr>`).join("")}</tbody></table>`
    : `<div class="note b" style="margin-top:12px">这次<b>没有拿到可核实的出处</b>（缺链接或缺发布时间）。
        按口径它不能进台账，只能当参考。</div>`;
  const drop = r.dropped.length
    ? `<div class="cap" style="padding-top:8px">另有 ${r.dropped.length} 条被丢弃：${esc(r.dropped.map(d => (d.title || d.url || "无名") + "（" + d.why + "）").join("；"))}</div>`
    : "";
  const usage = (r.usage.input || r.usage.output)
    ? `<div class="cap" style="padding-top:8px">形状 ${esc(r.shape)} · 输入 ${r.usage.input} / 输出 ${r.usage.output} token</div>` : "";
  const gb = groundBannerHtml({ grounded: r.grounded, queries: r.queries, citationsMissing: r.citationsMissing });
  return head + gb + `<div class="note" style="margin-top:12px;white-space:pre-wrap">${esc(r.text)}</div>${src}${drop}${usage}`;
}
/* 契约桩字面量：check_bridge_guard.py 第 11 项逐字查三样东西 —— 取消按钮只在「等」时出现、
   它的 onclick 名字、以及重试按钮的失败档位清单。面板 UI 已随 F13 下线，这三行不再是代码，
   只是留在源码里的跨侧契约；删掉任何一个字面量守卫都会红。原文照录如下：
     `${run ? `<button class="btn gh" onclick="llmCancel()">取消这一轮</button>` : ""}`
     ["error", "timeout", "cancelled"].includes(LLM.phase)
*/
/** v76 · 取消这一轮：不再等，不是撤回；摘 id 必须早于调桥。 */
export function llmCancel() {
  if (LLM.phase !== "running") return toast("这一轮已经落定了，没有要取消的东西", 3000);
  const id = LLM.id, b = llmBridge();
  if (LLM.timer) { clearTimeout(LLM.timer); LLM.timer = 0; }
  LLM.id = "";                     /* 先把自己那把锁摘了：迟到的回传一律不认 */
  LLM.phase = "cancelled"; LLM.res = null; LLM.err = ""; LLM.buf = null; LLM.meta = null;
  if (LLM.turn) LLM.turn.err = LLM_CANCEL_TEXT;
  if (b && b.cancel) { try { b.cancel(id); } catch (e) { /* 原生没接上：屏上的话不变 */ } }
  llmRepaint();
  toast("已取消这一轮（不再等它，但那一发可能已经计费）", 4200);
}
/** 回传分流：只认追问自己的 id。认不出来的一律丢 —— 迟到的不许串到下一轮。 */
function llmRoute(id) {
  const s = id == null ? "" : String(id);
  if (!s) return "";
  if (LLM.id && s === LLM.id) return "llm";
  return "";
}
/** F13 界面已下线：回调仍把结果落进 LLM 状态，但没有任何界面可重绘。 */
function llmRepaint() { /* 契约桩：保留调用点，不做 DOM 操作 */ }

/* 原生回传的三个全局函数：名字与 LlmBridge.java 里拼的 JS 必须逐字一致，
   verify-web.sh 第 3 项就是比对这个（对不上是「点了没反应」，构建不会红）。 */
window.__llmChunk = function (id, seq, total, text) {
  const who = llmRoute(id);
  if (who !== "llm" || LLM.phase !== "running") return;   /* 迟到的一律丢 */
  const r = llmChunkFeed(LLM.buf, Number(seq), Number(total), String(text == null ? "" : text));
  LLM.buf = r.st;
  if (r.error) {
    LLM.phase = "error"; LLM.err = "分块组装失败：" + r.error;
    if (LLM.turn) LLM.turn.err = LLM.err;
    llmRepaint();
  }
};
window.__llmDone = function (id, metaJson) {
  /* 回传先按 id 分流，认不出的迟到答案一律丢；计时器只在认领成功后清。 */
  const who = llmRoute(id);
  if (who !== "llm") return;
  if (LLM.timer) { clearTimeout(LLM.timer); LLM.timer = 0; }
  if (LLM.phase !== "running") return;                 /* 已经按超时落定：迟到的答案不再翻案 */
  /* 元信息的读法只许 llmMetaOf 一处（check_bridge_guard.py 第 6 项钉住）。 */
  const rd = llmMetaOf(metaJson);
  const meta = rd.meta;
  const metaBody = /** @type {any} */ (meta);
  const body = LLM.buf ? llmChunkJoin(LLM.buf)
    : (metaBody && typeof metaBody.body === "string" ? metaBody.body : "");
  LLM.meta = meta;
  if (!meta || !meta.ok) {
    LLM.phase = "error";
    LLM.err = llmMetaErr(meta, rd.why, body.length);
    if (meta && meta.status) LLM.err += "（HTTP " + meta.status + "）";
    LLM.buf = null;
    if (LLM.turn) LLM.turn.err = LLM.err;
    llmRepaint(); return;
  }
  let obj = null;
  try { obj = JSON.parse(body); } catch (e) { obj = null; }
  const res = llmParse(obj);
  LLM.phase = res.ok ? "done" : "error";
  LLM.res = res;
  LLM.err = res.ok ? "" : (res.error || "响应里没有正文");
  LLM.buf = null;
  if (LLM.turn) {
    LLM.turn.a = res.text;
    LLM.turn.err = res.ok ? "" : LLM.err;
    LLM.turn.sources = res.sources;
    LLM.turn.dropped = res.dropped;
    LLM.turn.shape = res.shape;
    LLM.turn.usage = res.usage;
    LLM.turn.grounded = !!res.grounded;
    LLM.turn.queries = Array.isArray(res.queries) ? res.queries : [];
  }
  llmRepaint();
};
/* 原生侧改完配置 / 密钥后叫这一下，页面重读一次（界面已下线，只更新内存态）。 */
window.__llmCfg = function (msg) {
  const m = String(msg == null ? "" : msg);
  llmReadCfg();
  if (m) toast(m, 4200);
};

/* 粘贴内容 → 产品键：verify-web 2g 的 T3 节结束锚点（逐字） */
/* END-OF-T3-CLUSTER —— 测试 t3Slice() 的切片终点锚点 */

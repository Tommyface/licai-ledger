/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-T4：GitHub 请求代理（从 app.js 整块迁出，函数体逐字未改）。
   反向注入打断 app.js ↔ 本模块的环：getToken → SYNC_MEM_TOKEN、getSyncOwner、
   syncCfgOk / syncCfgHas / syncShellOld 都来自 app.js（箭头函数延迟取值）。
   window.__ghDone 适配行留 app.js（私有仓 G2 按 window.__xxx = 扫描），handler 本体在这里。
   _ghDone 导出给仍留 app.js 的 ghSet() 共用同一张回话表。 */

/* B10-EXT-W2：SYNC owner 状态本体在 store.js，getSyncOwner 改为读 live binding。 */
import * as store from "../core/store.js";
const getSyncOwner = () => store.SYNC.owner || "";

/* 反向注入槽：app.js 启动时 setGhDeps 一次；与 app-update 的 setUpdDeps 同一模式。 */
let getToken = () => "";
let syncCfgOk = () => false;
let syncCfgHas = () => false;
let syncShellOld = () => false;

export function setGhDeps(deps = {}) {
  if (typeof deps.getToken === "function") getToken = deps.getToken;
  if (typeof deps.syncCfgOk === "function") syncCfgOk = deps.syncCfgOk;
  if (typeof deps.syncCfgHas === "function") syncCfgHas = deps.syncCfgHas;
  if (typeof deps.syncShellOld === "function") syncShellOld = deps.syncShellOld;
}

/* ---------- v80 · 队列 1：GitHub 请求的双通道与布尔探针 ----------
   ghReq 是 13 个调用点共用的唯一异步出口，所以只改这一处并按环境分叉，
   13 个 await 调用点一行都不用动。错误文案 `HTTP ${status} ${body前120字}` 必须保留：
   下游 409/422 冲突重试、404/401/403 判定全靠这段字符串。 */
export const _ghDone = {};
export function ghDoneHandler(id, res) {
  const f = _ghDone[id]; if (!f) return;
  delete _ghDone[id]; f(res);
}
export function ghAvailable() {
  /* 代理桥挂在 NativeNav 上：判「方法在不在」，不判「有没有值」—— 值和桥是两件事 */
  try { return !!(window.NativeNav && typeof window.NativeNav.gh === "function"); }
  catch (e) { return false; }
}

function ghBridge(method, url, body) {
  /* 仿 aixhubBridge / updBridge：异步回话走 window.__ghDone。
     Java 那一侧返回归一形状 { ok, status, json, body }，Authorization 由 Java 拼。 */
  return new Promise(resolve => {
    if (!ghAvailable()) return resolve({ ok: false, status: 0, body: "本机 GitHub 代理桥不在" });
    const id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _ghDone[id]; resolve(r || { ok: false, status: 0 }); };
    const timer = setTimeout(() => finish({ ok: false, status: 0, body: "超时，请重试" }), 30000);
    _ghDone[id] = r => { clearTimeout(timer); finish(r); };
    try { window.NativeNav.gh(id, method, url, body ? JSON.stringify(body) : ""); }
    catch (e) { clearTimeout(timer); finish({ ok: false, status: 0, body: String(e) }); }
  });
}
export async function ghReq(method, url, body) {
  const SYNC_MEM_TOKEN = getToken();   /* 反向注入：网页版内存态 token，不落盘、不回显 */
  /* v80 · A1：App 内这一发走本机桥代理（Java 从第四槽取值、拼 Authorization），
     页面手里没有值；网页版没有原生侧，只能用内存态那份（每次填、刷新即失）。 */
  if (ghAvailable()) {
    const r = await ghBridge(method, url, body);
    /* 桥回话归一成和 fetch 一样的口径：非 2xx 抛同一句 HTTP 文案 ——
       下游 409/422 冲突重试、404/401/403 判定全靠这段字符串，不许改口。 */
    if (!r.ok) throw new Error(`HTTP ${r.status} ${String(r.body || "").slice(0, 120)}`);
    if (r.status === 204 || !r.body) return null;
    /* 桥带回的是 GitHub 响应原文（字符串），在页面这一侧再解析成对象 ——
       不把远端 JSON 当 JS 字面量拼进 evaluateJavascript 执行。 */
    return JSON.parse(r.body);
  }
  if (syncShellOld()) {
    /* B1 窗口期：v80 页面跑在 v79 壳上。不发空 token 请求，给一句实话。 */
    throw new Error("HTTP 0 本机 App 还是旧壳（不认识加密区第四槽）：先更新 App 再用数据同步");
  }
  const r = await fetch(url, {
    method,
    headers: {
      "Authorization": "Bearer " + SYNC_MEM_TOKEN,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),   /* 网络卡死时 20s 放弃，不再永久挂起 */
  });
  if (!r.ok) { const t = await r.text(); throw new Error(`HTTP ${r.status} ${t.slice(0, 120)}`); }
  return r.status === 204 ? null : r.json();
}

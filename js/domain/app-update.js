/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-T3：App 更新链路（从 app.js 整块迁出，函数体逐字未改）。
   静态依赖：$ / esc / toast（js/core/util.js）、readRelease / updateVerdict（js/domain/update.js）。
   反向注入（打断 app.js ↔ 本模块的环）：
     getGhReq() → ghReq（T3 时还在 app.js；T4 起 app.js import gh-proxy.js，经同一行注入）
     syncCfgOk() / getSync() / stampOf / GH → app.js 的同步判据、状态与常量。
   window.__updDone / __updProg 的适配行留在 app.js（私有仓 G2 按 window.__xxx = 扫描），
   handler 本体在这里。LS_UPD 常量也留在 app.js（备份簇读它）；本模块自持同一键值供 saveUpd 用。 */
import { $, esc, toast } from "../core/util.js";
import { readRelease, updateVerdict } from "./update.js";
/* v161：手动更新页面走 NativeNav.fetch 的唯一出口（复用桥，不新增 @JavascriptInterface）。
   native-shell 不反向依赖本模块，直接 import 不成环。 */
import { nativeFetchAvailable } from "../core/native-shell.js";
/* B10-EXT-W2：SYNC 状态本体在 store.js，getSync 改为读 live binding（保留包装名，调用点零改动）。 */
import * as store from "../core/store.js";
const getSync = () => store.SYNC;

const LS_UPD = "licai.upd";
/* 反向注入槽：app.js 启动时注入一次；箭头函数延迟取值，重新赋值也跟得上。 */
/** @type {() => (method: string, url: string, body?: any) => Promise<any>} */
let getGhReq = () => { throw new Error("GitHub 请求通道还没注入"); };
let syncCfgOk = () => false;
let stampOf = (ms) => String(ms);
let GH = "https://api.github.com";

export function setUpdDeps(deps = {}) {
  if (typeof deps.getGhReq === "function") getGhReq = deps.getGhReq;
  if (typeof deps.syncCfgOk === "function") syncCfgOk = deps.syncCfgOk;
  if (typeof deps.stampOf === "function") stampOf = deps.stampOf;
  if (typeof deps.GH === "string") GH = deps.GH;
}

/* 只缓存「上次查到的结论」，让设置页离线也能显示一行；包地址不进 localStorage
   （API 直链每次都要带 Token 现取，存了反而容易拿过期链接去下） */
/** @type {{at:number, state:string, version:string, size:number, text:string, canInstall?:boolean}} */
let UPD = { at: 0, state: "", version: "", size: 0, text: "", canInstall: false };
let _updInfo = null, _updChecking = false, _updBusy = false;
const _updDone = {};
try { const s = localStorage.getItem(LS_UPD); if (s) UPD = Object.assign(UPD, JSON.parse(s)); } catch (e) { }
function saveUpd() { try { localStorage.setItem(LS_UPD, JSON.stringify(UPD)); } catch (e) { } }

export function nativeUpdateAvailable() {
  try { return !!(window.NativeUpdate && typeof window.NativeUpdate.version === "function"); }
  catch (e) { return false; }
}
/* 本机 APK 的 versionName（如 "1.0.205"）。拿不到就交空串或 "err:原因" 给判断层 ——
   两种都要原样显示出来：v52 那次「检查更新失败」查不下去，就是因为这里把异常吞成了
   空串，界面上只剩一句「本机 空」，谁也分不清是没桥、桥抛异常、还是包本身没版本号。 */
export function localApkVersion() {
  if (!nativeUpdateAvailable()) return "";
  try { return String(window.NativeUpdate.version() || ""); }
  catch (e) { return "err:" + String((e && e.message) || e).slice(0, 60); }
}
export function updDoneHandler(id, res) {
  const f = _updDone[id]; if (!f) return;
  delete _updDone[id]; f(res);
}
/* 下载进度：Java 边写文件边回调（不写 id —— 进度只影响显示，不该和结果抢队列） */
export function updProgHandler(loaded, total) {
  const box = $("updBox"); if (!box) return;
  const pctTxt = total ? Math.min(100, Math.round(loaded / total * 100)) + "%" : "已下 " + Math.round(loaded / 1048576 * 10) / 10 + " MB";
  box.innerHTML = `<div class="note b">正在下载更新包… <b>${esc(pctTxt)}</b><br><span class="muted">下载完会自动弹出系统安装页。</span></div>`;
}

/* ============================================================
   v161：手动更新页面（不重装 APK，只把线上网页镜像拉下来并立即.reload）
   ------------------------------------------------------------
   自动镜像是「启动/切前台后台核对 → 下次启动生效」，慢一拍。用户主动点「手动更新页面」
   时走这条：Java 侧强制同步整套页面资源（绕开 5 分钟节流），逐份回进度，切完指针回结果，
   网页这边收到成功就 location.reload() 让新版本当次生效。只碰网页镜像，不动 APK、不动台账数据。
   回调名 __assetProg / __assetDone 与抓取回话表 __navDone 分开，避免串台。
   ============================================================ */
/** @type {Record<string,(r:any)=>void>} */
const _assetDone = {};
let _assetBusy = false;
/* 进度：Java 边下边回 (done,total)，只更新进度条，不碰结果队列也不写 localStorage */
export function assetProgHandler(done, total) {
  const bar = $("assetProg"); if (!bar) return;
  const pct = total ? Math.min(100, Math.round(done / total * 100)) : 0;
  bar.innerHTML = `<div class="note b">正在下载页面资源… <b>${pct}%</b>（${done}/${total} 份）
    <div style="height:6px;background:var(--line,#e5e5e5);border-radius:3px;margin-top:7px;overflow:hidden">
      <div style="height:100%;width:${pct}%;background:var(--pri,#c0392b);transition:width .2s"></div></div></div>`;
}
export function assetDoneHandler(id, res) {
  const f = _assetDone[id]; if (!f) return;
  delete _assetDone[id]; f(res);
}
/* 走 NativeNav.fetch 的 mode:"asset-sync" 分派 —— 不新增桥方法，桥守卫钉死 NativeNav=10 */
function assetBridge(id) {
  return new Promise(resolve => {
    if (!nativeFetchAvailable()) return resolve({ ok: false, msg: "手动更新页面只在 Android App 内可用" });
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _assetDone[id]; resolve(r || { ok: false }); };
    const timer = setTimeout(() => finish({ ok: false, msg: "更新超时，请重试" }), 180000);
    _assetDone[id] = r => { clearTimeout(timer); finish(r); };
    try { window.NativeNav.fetch(id, JSON.stringify({ mode: "asset-sync" })); }
    catch (e) { clearTimeout(timer); finish({ ok: false, msg: String(e) }); }
  });
}
export async function syncWebAssets() {
  if (_assetBusy) { toast("正在更新页面，请稍候", 3200); return; }
  const box = $("updBox");
  if (!nativeFetchAvailable()) { toast("手动更新页面只在 Android App 内可用", 4200); return; }
  _assetBusy = true;
  if (box) box.innerHTML = `<div class="note b">正在连接线上页面…<div id="assetProg" style="margin-top:8px"></div></div>`;
  const id = "as" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const r = await assetBridge(id);
  _assetBusy = false;
  if (r && r.ok) {
    const v = Number(r.ver) || 0;
    if (box) box.innerHTML = `<div class="note g">${esc(r.msg || "页面已更新")}${v ? "（v" + v + "）" : ""}，正在重新加载…</div>`;
    toast((r.msg || "页面已更新") + "，正在重新加载", 2600);
    setTimeout(() => { try { location.reload(); } catch (e) { } }, 700);
  } else {
    const msg = String((r && r.msg) || "未知错误");
    if (box) box.innerHTML = `<div class="note r">页面更新失败：${esc(msg.slice(0, 160))}<br>
      <span class="muted">当前仍在使用旧版页面，不影响正常使用；可稍后重试。台账数据没有变动。</span></div>
      <div class="row-btn" style="margin-top:10px"><button class="btn gh" style="flex:1" onclick="syncWebAssets()">重试手动更新</button></div>`;
    toast("页面更新失败：" + msg.slice(0, 80), 5200);
  }
}
function updBridge(method, args, label, ms) {
  return new Promise(resolve => {
    if (!nativeUpdateAvailable()) return resolve({ ok: false, message: (label || "更新") + "只在 Android App 内可用" });
    const id = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _updDone[id]; resolve(r || { ok: false }); };
    const timer = setTimeout(() => finish({ ok: false, message: (label || "更新") + "超时，请重试" }), ms || 30000);
    _updDone[id] = r => { clearTimeout(timer); finish(r); };
    try { window.NativeUpdate[method].apply(window.NativeUpdate, [id].concat(args)); }
    catch (e) { clearTimeout(timer); finish({ ok: false, message: String(e) }); }
  });
}
/* 能不能拉起安装页（Android 8+ 的「安装未知应用」授权） */
function nativeCanInstall() {
  if (!nativeUpdateAvailable()) return true;   /* 网页版走不到这里 */
  try { return !!window.NativeUpdate.canInstall(); } catch (e) { return false; }
}
export function openUnknownSources() {
  try { window.NativeUpdate.openInstallSettings(); toast("请在列表里找到「理财台账」→ 允许安装未知应用", 5200); }
  catch (e) { toast("打不开系统设置：" + String(e).slice(0, 80), 5200); }
}
/* 读私有仓最新的 Release。ghReq 复用同一条带 Token 的请求通道，
   404（仓库还没发过 release）单独收成一句人话，别把 HTTP 原文甩给用户 */
async function latestRelease(owner, repo) {
  const ghReq = getGhReq();   /* 反向注入：打断 app.js ↔ app-update 的隐式环 */
  try {
    const j = await ghReq("GET", GH + "/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/releases/latest");
    return readRelease(j);
  } catch (e) {
    const m = String(e && e.message || e);
    if (/HTTP 404/.test(m)) return { ok: false, error: "仓库 " + owner + "/" + repo + " 还没有正式版 Release" };
    if (/HTTP 401/.test(m)) return { ok: false, error: "Token 无效或已被吊销" };
    if (/HTTP 403/.test(m)) return { ok: false, error: "Token 没有这个仓库的 Contents 读取权限" };
    return { ok: false, error: m.slice(0, 120) };
  }
}
export async function checkApkUpdate(manual) {
  const SYNC = getSync();   /* 反向注入：SYNC 会被重新赋值，取值走 getter */
  if (!nativeUpdateAvailable()) { if (manual) toast("更新检查只在 Android App 内提供"); return; }
  if (!syncCfgOk()) { if (manual) toast("先在上面配好 Token 才能检查更新", 4600); return; }
  if (_updChecking) return;
  _updChecking = true;
  if (manual) renderUpdBox("正在检查…");
  let info, verdict;
  try {
    info = await latestRelease(SYNC.owner, SYNC.repo);
    /* TS5.6.3（CI 同款）：latestRelease 的 catch 分支返回精简错误对象，此处 info 为
       ReleaseInfo|{ok:false,error} 联合，运行时 updateVerdict 内部已判 info.ok，安全。
       与下方 catch 分支同样加 any 断言，保持两处口径一致；不改运行时行为。 */
    verdict = updateVerdict(localApkVersion(), /** @type {any} */ (info));
  } catch (e) {
    info = { ok: false };
    verdict = updateVerdict(localApkVersion(), /** @type {any} */ ({ ok: false, error: String(e && e.message || e).slice(0, 120) }));
  }
  _updChecking = false;
  _updInfo = info && info.ok ? info : null;
  UPD = { at: Date.now(), state: verdict.state, version: verdict.version, size: verdict.size,
    text: verdict.text, canInstall: !!verdict.canInstall };
  saveUpd();
  renderUpdBox();
  if (manual || verdict.state === "new") {
    toast(verdict.state === "new" ? "有新包：" + verdict.version + "，在「数据同步」里更新" : verdict.text, 5200);
  }
  return verdict;
}
export function applyApkUpdate() {
  if (!_updInfo) { toast("先点一次「检查更新」拿包地址", 4200); return checkApkUpdate(true); }
  if (!nativeCanInstall()) { toast("系统还没给「安装未知应用」权限，点下面的按钮去开启", 5600); renderUpdBox(); return; }
  if (_updBusy) return;
  _updBusy = true;
  const total = _updInfo.size || 0;
  const version = _updInfo.version, download = _updInfo.download;
  const write = html => { const b = $("updBox"); if (b) b.innerHTML = html; };
  /* 40MB 在移动网络下要走几分钟，弹层可能被用户关掉、甚至被 WebView 回收：
     进度与结果都写向 updBox，但那个节点可能已经不在 —— write() 统一做判空。 */
  write(`<div class="note b">正在下载 licai-ledger.apk…<br><span class="muted">约 ${(Math.round(total / 1048576 * 10) / 10) || "?"} MB，Token 由安装桥从本机加密区取，页面不传值。</span></div>`);
  updBridge("install", [download], "下载", 600000).then(r => {
    _updBusy = false;
    if (r && r.ok) {
      UPD = { at: Date.now(), state: "sent", version: version, size: total, text: "" };
      saveUpd();
      write(`<div class="note g">安装包已交给系统安装器（版本 ${esc(version)}）。<br>
        <span class="muted">在安装页点「继续安装」即可，数据不会丢；同签名的包是覆盖安装。</span></div>`);
      toast("请在系统安装页确认", 5200);
    } else {
      const msg = String((r && r.message) || "未知错误");
      write(`<div class="note r">下载/安装失败：${esc(msg.slice(0, 160))}<br>
        <span class="muted">常见原因：Token 权限不足、网络中断、或 release 里的包还没上传完。</span></div>
        <div class="row-btn" style="margin-top:10px"><button class="btn gh" style="flex:1" onclick="checkApkUpdate(true)">重新检查</button></div>`);
      toast("更新失败：" + msg.slice(0, 90), 5600);
    }
  });
}
/* 设置弹层里那行「App 更新」：只在 App 内出现，网页版整块不渲染 */
export function renderUpdBox(msg) {
  const box = $("updBox"); if (!box) return;
  const cur = localApkVersion();
  if (msg) { box.innerHTML = `<div class="note b">${esc(msg)}</div>`; return; }
  const st = UPD.state;
  let line;
  if (st === "new") line = `<div class="note r">${esc(UPD.text)}<br><span class="muted">更新是在本机覆盖安装，台账数据不会被动。</span></div>`;
  else if (st === "sent") line = `<div class="note g">已把 ${esc(UPD.version || "新包")} 交给系统安装器。</div>`;
  else if (st === "latest") line = `<div class="note g">${esc(UPD.text)}</div>`;
  else if (st === "unknown") line = `<div class="note b">${esc(UPD.text || "还没检查过更新")}</div>`;
  else line = `<div class="note">还没检查过更新${cur ? "（本机 " + esc(cur) + "）" : ""}。包只发在你自己的私有仓，需要 Token 才能取。</div>`;
  const when = UPD.at ? `<div class="muted" style="margin-top:6px;font-size:12px">上次检查：${esc(stampOf(UPD.at))}</div>` : "";
  const perm = (st === "new" && !nativeCanInstall())
    ? `<div class="note r" style="margin-top:8px">系统还没允许本应用安装未知应用。<button class="btn gh" style="margin-top:6px;width:100%" onclick="openUnknownSources()">去系统设置开启</button></div>` : "";
  /* v161：手动更新页面（只拉线上网页镜像、立即生效，不重装 APK）。与上面的 APK 更新
     分开一行：APK 更新要下载 40MB + 系统安装，页面更新只有几百 KB 且当次刷新即生效。 */
  const pageUpd = nativeUpdateAvailable() ? `<div class="field" style="margin-top:12px">
      <label>页面资源（不用重装 App）</label>
      <div class="muted" style="font-size:12px;margin-bottom:8px">线上页面有更新时，点一下立即下载并刷新生效；台账数据不受影响。</div>
      <div id="assetProg"></div>
      <button class="btn gh" style="width:100%;margin-top:6px" onclick="syncWebAssets()">手动更新页面</button>
    </div>` : "";
  box.innerHTML = `${line}${when}${perm}
    <div class="row-btn" style="margin-top:10px">
      <button class="btn gh" style="flex:1" onclick="checkApkUpdate(true)">检查更新</button>
      ${(st === "new" || UPD.canInstall) ? `<button class="btn pri" style="flex:1" onclick="applyApkUpdate()">下载并安装${UPD.version ? " " + esc(UPD.version) : ""}</button>` : ""}
    </div>${pageUpd}`;
}
/* 静默自动检查：每台设备 12 小时最多一次，且只在 App 内。
   为什么不每次打开都查：包地址在私有仓，一次检查 = 一次带 Token 的 API 调用，
   而新版本一周也未必有一次；用户真要点的是「有新包」那个按钮，不是每次都问网络。 */
export function maybeAutoUpdCheck() {
  if (!nativeUpdateAvailable()) return;
  if (!syncCfgOk()) return;
  if (UPD.state === "sent") return;   /* 装着新包的路上，别再提示 */
  if (Date.now() - (Number(UPD.at) || 0) < 12 * 3600 * 1000) return;
  setTimeout(() => { checkApkUpdate(false); }, 3000);
}
/* 备份恢复写回 localStorage 后，同步本模块缓存的 UPD（否则设置页还显示旧结论）。 */
export function setUpdState(raw) {
  try { if (raw != null) UPD = Object.assign(UPD, JSON.parse(raw)); } catch (e) { }
}

/* P1-W1 第四刀：GitHub 同步（Token 直连私有仓库）—— app.js 整块逐字迁出。
   DATA/SYNC/SYNC_MEM_TOKEN 走 store.js live binding；app.js 私有的 saveSync / 各 render /
   testConn / manStatusHtml / ensureManualPolling / LS_SYNC 走 setGhSyncDeps 反向注入。
   window.__ghDone = ghDoneHandler 挂载与 syncPurgeLegacy() 顶层调用仍留 app.js（物理锚点 +
   启动即清理），app.js import 本模块的 syncPurgeLegacy 完成调用。 */
import { esc, toast } from "../core/util.js";
import { openSheet } from "../ui/sheet.js";
import { ghAvailable, ghReq, ghDoneHandler, _ghDone } from "../core/gh-proxy.js";
import { nativeFetchAvailable } from "../core/native-shell.js";
import { nativeUpdateAvailable, renderUpdBox } from "../domain/app-update.js";
import { SYNC, SYNC_MEM_TOKEN, setSYNC_MEM_TOKEN } from "../core/store.js";

/* 本地 DOM 取元素器：与 util.js 的 $ 同义，显式标注返回 any（迁到 js/ 后过 tsc）。 */
const $ = (id) => /** @type {any} */ (document.getElementById(id));

/* app 层依赖注入槽：默认值即真实值，保证 init 注入前 syncPurgeLegacy() 顶层调用也正确。
   init 里 setGhSyncDeps 覆盖为 app.js 的对应实现。 */
let _saveSync = () => {};
let _renderSet = () => {};
let _renderHome = () => {};
let _testConn = async () => {};
let _manStatusHtml = () => "";
let _ensureManualPolling = () => {};
let _LS_SYNC = "licai_ledger_sync_v1";
export function setGhSyncDeps(deps) {
  if (deps.saveSync) _saveSync = deps.saveSync;
  if (deps.renderSet) _renderSet = deps.renderSet;
  if (deps.renderHome) _renderHome = deps.renderHome;
  if (deps.testConn) _testConn = deps.testConn;
  if (deps.manStatusHtml) _manStatusHtml = deps.manStatusHtml;
  if (deps.ensureManualPolling) _ensureManualPolling = deps.ensureManualPolling;
  if (typeof deps.LS_SYNC === "string") _LS_SYNC = deps.LS_SYNC;
}

export const GH = "https://api.github.com";
export function openSync() {
  /* Token 需要的权限按运行环境分两种说法：App 里「立即抓取」是本机 CPython 直接跑
     （见 triggerFetch 开头的 nativeFetchAvailable 分支），根本不派发 Actions，
     再让用户去勾 Actions:write 就是白要权限；网页端才需要它触发 update_nav.yml。 */
  const inApp = nativeFetchAvailable();
  const scope = inApp
    ? `本机只需一项：<code>Contents: Read and write</code>。净值在手机上本地抓，不派发云端任务，<b>不用给 Actions 权限</b>。`
    : `需要两项：<code>Contents: Read and write</code>（读写数据）+ <code>Actions: Read and write</code>（用「⚡ 立即抓取」触发云端任务；只给 Contents 会 403）。`;
  /* 预填值没被改过就别展开高级，首次配置只剩 Token 一格 */
  const advOpen = (SYNC.owner !== "Tommyface" || SYNC.repo !== "licai-data" || SYNC.path !== "licai-data.json");
  /* 「App 更新」只在有本机更新桥的壳里出现：判的是 nativeUpdateAvailable() 而不是
     inApp —— 线上优先之后跑的是页面上的代码、装的是本机那个壳，两者版本可以错开
     （Java 只挡住「比本壳更老的代码」，新代码允许跑在旧壳上）。所以桥的存在与否
     只能运行时探测，探不到就别留一个点了没反应的按钮。 */
  const canUpd = nativeUpdateAvailable();
  openSheet(`<div class="sheet-t"><h3>数据同步设置</h3><button class="x" onclick="closeSheet()">✕</button></div>
    <div class="note b" style="margin-bottom:12px">
      数据存到你<b>自己的 GitHub 私有仓库</b>的一个 JSON 文件里，多设备打开即共享。
      请用<b>细粒度 Token</b>（Fine-grained PAT），<b>只授权那一个仓库</b>，权限：${scope}
    </div>
    <div class="field"><label>细粒度 Token${ghAvailable() ? "（本机加密区）" : ""}</label><input id="sToken" type="password" value="" placeholder="${ghAvailable() ? "已存过就留空；要换一个再粘" : "github_pat_..."}"></div>
    <div class="note">${esc(syncCardText())}${syncShellOld() ? "<br><b>这台机器的 App 还是旧壳：先更新 App 再用同步。</b>" : ""}</div>
    <details class="adv"${advOpen ? " open" : ""}><summary>高级：仓库 / 数据文件路径</summary>
      <div class="field"><label>GitHub 用户名</label><input id="sOwner" value="${esc(SYNC.owner)}" placeholder="如 zhangsan"></div>
      <div class="field"><label>仓库名</label><input id="sRepo" value="${esc(SYNC.repo)}" placeholder="如 licai-data"></div>
      <div class="field"><label>数据文件路径</label><input id="sPath" value="${esc(SYNC.path)}" placeholder="licai-data.json"></div>
    </details>
    <div class="note">Token 不落本页面：App 内进本机加密区，网页版只在内存里；若泄露可随时在 GitHub 上吊销。<br>
      改动会在一笔编辑后 1.5 秒自动推上去，顶栏那个胶囊说的就是「推上去没有」。</div>
    <div class="row-btn" style="margin-top:14px">
      <button class="btn gh" style="flex:1" onclick="saveSyncCfg()">保存配置</button>
      <button class="btn pri" style="flex:1" onclick="saveSyncCfg(true)">保存并测试</button>
    </div>
    <div class="row-btn" style="margin-top:9px">
      <button class="btn gh" style="flex:1" onclick="syncPull(true)">↓ 拉取云端数据</button>
      <button class="btn pri" style="flex:1" onclick="syncPush(true)">↑ 推送本地数据</button>
    </div>
    ${inApp ? "" : `<div class="row-btn" style="margin-top:9px">
      <button id="btnFetchNow" class="btn" style="flex:1" onclick="triggerFetch()">⚡ 立即抓取最新净值</button>
    </div>
    <div class="field" style="margin-top:10px"><label>手动抓取结果</label>
      <div id="manFetchBox">${_manStatusHtml()}</div>
    </div>`}
    ${canUpd ? `<div class="field" style="margin-top:12px"><label>App 更新（本机壳 + 线上页面）</label>
      <div id="updBox"></div></div>` : ""}
    <div id="syncMsg" style="margin-top:10px"></div>`);
  if (!inApp) _ensureManualPolling();
  if (canUpd) renderUpdBox();
}
export function saveSyncCfg(test) {
  SYNC.owner = ($("sOwner").value || "").trim();
  SYNC.repo = ($("sRepo").value || "").trim();
  SYNC.path = ($("sPath").value || "licai-data.json").trim();
  const el = $("sToken");
  const v = el ? (el.value || "").trim() : "";
  if (ghAvailable()) {
    /* App 内：粘进来的这一回由页面直接交给原生侧先验后存（落第四槽），随后立刻清空输入框，
       页面手里一份都不留。留空 = 沿用加密区里已存的那份，不覆盖、不清除。 */
    if (v) ghSet(v);
    if (el) el.value = "";
  } else {
    /* 网页版没有原生侧：只进内存态，刷新即失 —— 下一次打开还得重填（卡片上写清楚了）。 */
    setSYNC_MEM_TOKEN(v);
  }
  _saveSync(); _renderSet(); _renderHome();
  if (test) _testConn();
}
/* base64 ⇄ UTF-8（escape/unescape 已废弃，2026-09-15 审查替换） */
export function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\n/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
export function utf8ToB64(s) {
  const arr = new TextEncoder().encode(s);
  let bin = "";
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}
/* B10-T4：Java 回调适配层留 app.js —— handler 本体在 gh-proxy.js，
   私有仓 G2 按 window.__xxx = 在这里扫到（T0 迁移后的物理锚点）。 */
export function syncCfgHas() {
  /* 布尔探针：加密区第四槽里有没有值。页面永远拿不到值本身。 */
  try {
    const n = window.NativeNav;
    if (!n || typeof n.ghHas !== "function") return false;
    return !!n.ghHas();
  } catch (e) { return false; }
}
export function syncCfgOk() {
  /* 判「这一刻能不能发 GitHub 请求」：仓库两项是公共前提，值按环境分开问。
     网页版没有原生侧，就看内存态这一份；App 内只问布尔探针。 */
  if (!SYNC.owner || !SYNC.repo) return false;
  return ghAvailable() ? syncCfgHas() : !!SYNC_MEM_TOKEN;
}
export function syncShellOld() {
  /* 桥在、但不认识第四槽 = v79 及以前的壳（B1 窗口期）。照实说，别画成「再填一遍就好」 */
  try { return nativeFetchAvailable() && !ghAvailable(); }
  catch (e) { return false; }
}
export function syncPurgeLegacy() {
  /* 老键 licai_ledger_sync_v1 的 JSON 值里夹着明文 token：见到就删，不读不传不试请求。
     只摘那一个键、其余配置照留；解析不了就整键删掉 —— 那份值反正不能留。 */
  try {
    const s = localStorage.getItem(_LS_SYNC);
    if (!s) return;
    const o = JSON.parse(s);
    if (o && typeof o === "object" && "token" in o) {
      delete o.token;
      localStorage.setItem(_LS_SYNC, JSON.stringify(o));
    }
  } catch (e) {
    try { localStorage.removeItem(_LS_SYNC); } catch (_) { }
  }
}
export function syncCardText() {
  /* 卡片正面把 A1 的取舍一次说清：App 内免输入，网页版每次填，两边都不落盘、不回显。 */
  return "App 内免输入：Token 存在本机加密区，重开也不用再填，页面一次都不碰值。"
    + "网页版没有本机加密区，只能每次打开重填（只在内存里，刷新即失）；两边都不落盘、不回显。";
}
export function ghSet(token) {
  /* 粘贴那一回的唯一出口：交给原生侧先验后存。回话里只有 ok / message，绝不带 token；
     存好就重画卡片，值在不在由 ghHas() 说实话。 */
  if (!ghAvailable()) return;
  const id = "gs" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const timer = setTimeout(() => { delete _ghDone[id]; }, 30000);
  _ghDone[id] = r => {
    clearTimeout(timer);
    if (r && r.ok) { _renderSet(); toast("Token 已存进本机加密区，以后不用再填", 3600); }
    else toast("Token 没存上：" + String((r && r.message) || "本机校验没过"), 5200);
  };
  try { window.NativeNav.ghSet(id, token); }
  catch (e) { clearTimeout(timer); delete _ghDone[id]; toast("存 Token 失败：" + String(e), 4200); }
}
/* v81 第 4 步：读私有仓里那份独立规则 feed。
   这是「附带信息」，不是账本本体：404（云端还没写过）、JSON 坏、网络失败、
   旧壳、没配 token —— 一律静默降级成 null，绝不把一次规则文件读取失败
   变成「拉取失败」。ghReq 是唯一出口，App 内走桥、网页版走 fetch，两条通道
   共用一份，不在页面里另写一套鉴权。
   v83 队列 Q5：路径改成参数，主源与第二源共用这一个出口 —— 复制第二份
   取数代码就等于第二处鉴权与降级口径，两边一定会分叉（本项目反复犯过的错）。 */
export async function fetchRulesFeed(path) {
  try {
    const info = await ghReq("GET", `${GH}/repos/${SYNC.owner}/${SYNC.repo}/contents/${path}`);
    if (!info || typeof info.content !== "string") return null;
    const feed = JSON.parse(b64ToUtf8(info.content));
    if (!feed || typeof feed !== "object" || !feed.products
      || typeof feed.products !== "object" || Array.isArray(feed.products)) return null;
    return feed;
  } catch (e) {
    console.warn(`规则 feed ${path} 读取失败（不影响账本同步）：`, String(e).slice(0, 120));
    return null;
  }
}

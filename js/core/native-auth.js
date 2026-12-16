/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-EXT-W4b：秒讯 / 净值账本桩（从 app.js 3711-4008 拆出，函数体逐字未改，
   仅登录成功触发抓取改走 triggerFetchExtra 断环）。
   静态依赖：auth-keys（四个键常量）、native-shell（nativeFetchAvailable/syncAppOnly）、
   core/util（esc/toast）、core/orgs（不在本簇用）。
   反向注入（setAuthDeps）：stampOf 与 triggerFetchExtra 来自 app.js。
   __aixDone 回调随模块挂载；两条 PurgeLegacy 调用保持模块顶层行首（re.M 锚点）。 */
import { AIX_LS, AIX_LEGACY_TOKEN, LGM_LS, LGM_LEGACY_COOKIE } from "../core/auth-keys.js";
import { nativeFetchAvailable, syncAppOnly } from "./native-shell.js";
import { $, esc, toast } from "../core/util.js";

/** @type {any} */
var stampOf;
/** @type {any} */
var triggerFetchExtra;
export function setAuthDeps(deps = {}) {
  if (typeof deps.stampOf === "function") stampOf = deps.stampOf;
  if (typeof deps.triggerFetchExtra === "function") triggerFetchExtra = deps.triggerFetchExtra;
}
const _aixDone = {};
let _aixChecking = false, _aixAutoTried = false;
let _lgmChecking = false, _lgmAutoTried = false;
export function lsGet(k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } }
export function lsSet(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) { } }
export function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { } }
/* 老版本存在 localStorage 里的那两把明文登录态：删掉它们，值就只留在加密区。
   不读它们、不拿它们去试登录、也不发给任何一侧 —— 删就是删。 */
export function aixhubPurgeLegacy() { lsDel(AIX_LEGACY_TOKEN); }
aixhubPurgeLegacy();
export function ledgermePurgeLegacy() { lsDel(LGM_LEGACY_COOKIE); }
ledgermePurgeLegacy();
function aixhubEmail() { return lsGet(AIX_LS.email); }
function ledgermeUser() { return lsGet(LGM_LS.user); }
function ledgermeName() { return lsGet(LGM_LS.name); }
/* 登录态的唯一来源是原生侧：这里不缓存、不猜 —— 每次画这一行都现问一次。 */
export function aixhubLoggedIn() {
  try {
    const n = window.NativeNav;
    if (!n || typeof n.aixhubHas !== "function") return false;
    return !!n.aixhubHas();
  } catch (e) { return false; }
}
/* 桥在、但没有这个方法 = 这台机器的 App 还不认识加密区（v77 及以前的壳）。
   这种情况照实说，别画成「没登录」让用户白重登一遍。 */
export function aixhubShellOld() {
  try {
    return nativeFetchAvailable()
      && typeof window.NativeNav.aixhubHas !== "function";
  } catch (e) { return false; }
}
/* v79：净值账本那把 Cookie 走同一条路 —— 页面只问「加密区里有没有」，值本身一次都不经过 JS。
   （用户粘贴那一次是例外：那一回由页面直接交给原生侧落盘，见 ledgermeLoginFlow。） */
export function ledgermeLoggedIn() {
  try {
    const n = window.NativeNav;
    if (!n || typeof n.ledgermeHas !== "function") return false;
    return !!n.ledgermeHas();
  } catch (e) { return false; }
}
/* 桥在、但没有 ledgermeHas = 这台机器的 App 还不认识第三个槽（v78 及以前的壳）。
   那种壳上 Cookie 本来还躺在明文键里，而这一版页面已经把它删了 —— 照实说，
   别画成「没登录」让用户以为是自己掉的线，也别假装还能连。 */
export function ledgermeShellOld() {
  try {
    return nativeFetchAvailable()
      && typeof window.NativeNav.ledgermeHas !== "function";
  } catch (e) { return false; }
}
function aixhubLic() {
  try {
    const o = JSON.parse(lsGet(AIX_LS.lic) || "null");
    return o && typeof o === "object" ? o : null;
  } catch (e) { return null; }
}
function aixhubLicInfo() {
  const l = aixhubLic();
  if (!l) return { known: false, expired: false, days: 0, until: "" };
  let exp = Number(l.expires_at) || 0;
  if (exp > 1e11) exp /= 1000;              /* 兼容毫秒；秒讯前端用的是秒 */
  let days = Number(l.remaining_days);
  if (exp) days = Math.max(0, Math.ceil((exp * 1000 - Date.now()) / 86400000));
  else if (!Number.isFinite(days)) days = 0;
  const expired = (l.state && l.state !== "active") || (exp > 0 && exp * 1000 <= Date.now());
  return {
    known: true, expired: !!expired, days: Math.max(0, days),
    until: exp ? stampOf(exp * 1000).slice(0, 10) : "", state: l.state || ""
  };
}
export function aixDoneHandler(id, res) {
  const f = _aixDone[id]; if (!f) return;
  delete _aixDone[id]; f(res);
};
function aixhubBridge(method, args, label) {
  return new Promise(resolve => {
    if (!nativeFetchAvailable()) return resolve({ ok: false, message: (label || "秒讯登录") + "只在 Android App 内可用" });
    const id = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const timer = setTimeout(() => { delete _aixDone[id]; resolve({ ok: false, message: "超时，请重试" }); }, 30000);
    _aixDone[id] = r => { clearTimeout(timer); resolve(r || { ok: false }); };
    try { window.NativeNav[method].apply(window.NativeNav, [id].concat(args)); }
    catch (e) { clearTimeout(timer); delete _aixDone[id]; resolve({ ok: false, message: String(e) }); }
  });
}

/* 秒讯：/api/me?compact=1 的 license 里有 expires_at（秒）/state。
   以前只存 token，不看这个字段，所以只能等抓取撞 401 才知道失效。
   v78：这一趟不再需要页面交出 token —— 原生侧自己从加密区取；401 时也是让原生侧清。 */
export async function aixhubCheck(silent) {
  if (!nativeFetchAvailable() || _aixChecking) return null;
  _aixChecking = true;
  const r = await aixhubBridge("aixhubMe", []);
  _aixChecking = false;
  if (r && r.ok) {
    lsSet(AIX_LS.lic, JSON.stringify(r.license || {}));
    lsSet(AIX_LS.chk, Date.now());
    renderAixhub();
    if (!silent) {
      const li = aixhubLicInfo();
      toast(li.expired
        ? "秒讯会员已到期/状态异常；官网抓取不受影响"
        : `秒讯登录有效${li.days ? "，会员剩余 " + li.days + " 天" : ""}`, 4200);
    }
    return r;
  }
  const msg = String((r && r.message) || "网络异常");
  if (Number(r && r.status) === 401) {
    /* 服务端说这个登录态废了：让原生侧清掉加密区里的那一份（页面手里本来就没有它） */
    try { window.NativeNav.aixhubClear(); } catch (e) { }
    lsDel(AIX_LS.lic); lsDel(AIX_LS.at);
    renderAixhub();
    if (!silent) toast("秒讯登录已失效，请重新登录（邮箱已记住）", 5200);
  } else if (!silent) {
    toast("秒讯状态检查失败：" + msg.slice(0, 90), 5200);
  }
  return null;
}
export function aixhubCheckNow() { aixhubCheck(false); }
export async function aixhubLoginFlow() {
  if (!nativeFetchAvailable()) return toast("秒讯登录只在 Android App 内可用（网页版没有本机桥）", 4600);
  if (aixhubShellOld()) {
    return toast("这台机器的 App 还不认识本机加密区（v77 及以前的壳）：先更新 App 再登录", 5600);
  }
  const email = (prompt("秒讯账号邮箱", aixhubEmail() || "") || "").trim().toLowerCase();
  if (!email) return;
  toast("正在发送验证码…", 1800);
  const s = await aixhubBridge("aixhubSend", [email]);
  if (!s.ok) return toast(s.message || "验证码发送失败", 5200);
  const code = (prompt("验证码已发到 " + email + "（10 分钟内有效）", "") || "").trim();
  if (!code) return;
  const r = await aixhubBridge("aixhubLogin", [email, code]);
  /* 回话里没有 token，只有 hasToken：值已经在本机加密区了，页面手里什么都没有 */
  if (!r.ok || !r.hasToken) return toast(r.message || "登录失败", 5200);
  lsSet(AIX_LS.email, email);
  lsDel(AIX_LS.at);
  renderAixhub();
  /* 登录后立刻读一次 license：把“还剩几天/是否已到期”显示出来 */
  const me = await aixhubBridge("aixhubMe", []);
  if (me && me.ok) { lsSet(AIX_LS.lic, JSON.stringify(me.license || {})); lsSet(AIX_LS.chk, Date.now()); }
  renderAixhub();
  const li = aixhubLicInfo();
  toast(me && me.ok && !li.expired
    ? `秒讯已登录${li.days ? "，会员剩余 " + li.days + " 天" : ""}，下一轮抓取会用它的数据`
    : "秒讯已登录，下一轮抓取会用它的数据", 4600);
  try { setTimeout(() => triggerFetchExtra(true), 300); } catch (e) { }
}
export function aixhubLogout() {
  /* 清的是加密区里那一份；页面顺手把本机缓存的到期快照也抹掉 */
  try { if (window.NativeNav && typeof window.NativeNav.aixhubClear === "function") window.NativeNav.aixhubClear(); } catch (e) { }
  lsDel(AIX_LS.at); lsDel(AIX_LS.lic); lsDel(AIX_LS.chk);
  aixhubPurgeLegacy();
  renderAixhub();
  toast("已退出秒讯，只走官网 + 中国理财网");
}
export function renderAixhub() {
  const box = $("aixhubBox"); if (!box) return;
  syncAppOnly();
  /* 网页版：卡片已被 CSS 收掉，这里连内容都不渲染，那个 6 小时一次的自动检查
     定时器更不能起 —— 起了也只是每六小时撞一次「仅 App 可用」。 */
  if (!nativeFetchAvailable()) { box.innerHTML = ""; return; }
  /* 新页面 + 旧壳：这座桥还不认识加密区。画一句实话，别画成「没登录」骗人白重登。 */
  if (aixhubShellOld()) {
    box.innerHTML = `<div class="note b">这台机器的 App 还不认识本机加密区（v77 及以前的壳）。
      秒讯的登录态现在只存在 App 的加密区里，页面不再保存它 —— 先更新 App 再登录。
      不更新不影响官网 + 中国理财网那条线照抓。</div>`;
    return;
  }
  const on = aixhubLoggedIn();
  const li = aixhubLicInfo();
  let status = "";
  if (on) {
    if (li.known) {
      status = li.expired
        ? `<br><span style="color:var(--up)">会员已到期/状态异常${li.until ? "（到期日 " + li.until + "）" : ""}</span>`
        : `<br>会员剩余 <b>${li.days}</b> 天${li.until ? "（至 " + li.until + "）" : ""}`;
    } else {
      status = `<br>登录状态待检查`;
    }
  }
  box.innerHTML = `
    <div class="note ${on && !li.expired ? "g" : ""}">${on
      ? `已登录：<b>${esc(aixhubEmail() || "秒讯账号")}</b>${status}<br>
         登录态只存在本机加密区（Android Keystore），页面与浏览器都读不到它。<br>
         只有你点<b>「⚡ 立即抓取」</b>时才查一次秒讯（3 分钟内不重复），
         后台自动轮询不碰它；同一天以官网数值为准。`
      : `可选。秒讯（第三方监控站）的代销净值比官网快，但它要登录后才能读 ——
         登录后点「⚡ 立即抓取」会顺带查它一次，抢在官网更新前把最新一天补上。<br>
         <b>没登录也能用</b>：只走官网 + 中国理财网。`}</div>
    <div class="row-btn" style="margin-top:10px;flex-wrap:wrap">
      <button class="btn ${on ? "gh" : "pri"}" style="flex:1 1 45%" onclick="aixhubLoginFlow()">${on ? "重新登录" : "秒讯登录"}</button>
      ${on ? `<button class="btn gh" style="flex:1 1 45%" onclick="aixhubCheckNow()">检查状态</button>` : ""}
      ${on ? `<button class="btn gh" style="flex:1 1 45%" onclick="aixhubLogout()">退出秒讯</button>` : ""}
    </div>`;
  if (on && !_aixAutoTried) {
    _aixAutoTried = true;
    let chk = 0; try { chk = Number(lsGet(AIX_LS.chk) || 0); } catch (e) { }
    if (Date.now() - chk > 6 * 3600 * 1000) setTimeout(() => { aixhubCheck(true); }, 80);
  }
}

/* 净值账本：站点的 /api/*nav 都要登录 Cookie；只用用户本人粘贴的会话，不绕过登录。
   v79：这一趟不再需要页面交出 Cookie —— 原生侧自己从加密区取；判定失效时也是请原生侧清，
   页面手里从头到尾没有那个值（铁律 #6）。 */
export async function ledgermeCheck(silent) {
  if (!nativeFetchAvailable() || _lgmChecking || !ledgermeLoggedIn()) return null;
  _lgmChecking = true;
  const r = await aixhubBridge("ledgermeCheck", [], "净值账本");
  _lgmChecking = false;
  if (r && r.ok) {
    lsSet(LGM_LS.user, r.user || "");
    lsSet(LGM_LS.name, r.name || "");
    lsSet(LGM_LS.chk, Date.now());
    renderLedgerme();
    if (!silent) toast("净值账本连接正常" + (r.name || r.user ? "：" + (r.name || r.user) : ""), 3600);
    return r;
  }
  const dead = Number(r && r.status) === 401 || /401|Cookie|登录|失效|unauthor/i.test(String((r && r.message) || ""));
  if (dead) {
    ledgermeClearNative();
    lsDel(LGM_LS.user); lsDel(LGM_LS.name); lsDel(LGM_LS.at); lsDel(LGM_LS.chk);
    ledgermePurgeLegacy();
    renderLedgerme();
  }
  if (!silent) toast(String((r && r.message) || "Cookie 检查失败").slice(0, 100), 5200);
  return null;
}
/* 请原生侧清掉加密区里那一份。方法在不在都要能站住：v78 及以前的壳没有它，
   那种机器上这行是空动作，页面画的那句实话由 ledgermeShellOld() 负责。 */
export function ledgermeClearNative() {
  try {
    if (window.NativeNav && typeof window.NativeNav.ledgermeClear === "function") window.NativeNav.ledgermeClear();
  } catch (e) { }
}
export function ledgermeCheckNow() { ledgermeCheck(false); }
export async function ledgermeLoginFlow() {
  if (!nativeFetchAvailable()) return toast("净值账本连接只在 Android App 内可用（网页版没有本机桥）", 4600);
  if (ledgermeShellOld()) {
    return toast("这台机器的 App 还不认识加密区里的账本槽（v78 及以前的壳）：先更新 App 再连接", 5600);
  }
  const tip = "把 ledgerme.me 的登录 Cookie 粘贴到这里\n"
    + "（电脑/手机浏览器登录后：开发者工具 → Network → 任意 /api 请求 → Request Headers → Cookie）\n"
    + "验证通过就直接存进 App 的本机加密区，页面不保存它";
  /* 不回填旧值：页面手里根本没有它 */
  const c = (prompt(tip, "") || "").trim();
  if (!c) return;
  toast("正在验证 Cookie…", 1800);
  /* 值交给原生侧落盘（SecretStore 第三个槽）。回话里只有 hasCookie 这个布尔：
     验证没过原生侧就不存，页面没有「先存着再说」这条路。 */
  const r = await aixhubBridge("ledgermeSet", [c], "净值账本");
  if (!r || !r.ok || !r.hasCookie) return toast(String((r && r.message) || "Cookie 无效").slice(0, 100), 5600);
  lsSet(LGM_LS.user, r.user || "");
  lsSet(LGM_LS.name, r.name || "");
  lsSet(LGM_LS.chk, Date.now());
  lsDel(LGM_LS.at);
  ledgermePurgeLegacy();
  renderLedgerme();
  toast("净值账本已连接，Cookie 只存在本机加密区；手动抓取时会多查一条渠道", 4200);
}
export function ledgermeLogout() {
  /* 清的是加密区里那一份；页面顺手把本机缓存的身份快照也抹掉 */
  ledgermeClearNative();
  lsDel(LGM_LS.user); lsDel(LGM_LS.name);
  lsDel(LGM_LS.at); lsDel(LGM_LS.chk);
  ledgermePurgeLegacy();
  renderLedgerme();
  toast("已断开净值账本，只走官网 + 中国理财网");
}
export function renderLedgerme() {
  const box = $("ledgermeBox"); if (!box) return;
  syncAppOnly();
  if (!nativeFetchAvailable()) { box.innerHTML = ""; return; }
  /* 新页面 + 旧壳：这座桥还不认识第三个槽。画一句实话，别画成「没登录」骗人白粘一遍。 */
  if (ledgermeShellOld()) {
    box.innerHTML = `<div class="note b">这台机器的 App 还不认识加密区里的账本槽（v78 及以前的壳）。
      净值账本的 Cookie 现在只存在 App 的本机加密区里，页面不再保存它 —— 先更新 App 再连接。
      不更新不影响官网 + 中国理财网那条线照抓。</div>`;
    return;
  }
  const on = ledgermeLoggedIn();
  const who = ledgermeName() || ledgermeUser();
  box.innerHTML = `
    <div class="note ${on ? "g" : ""}">${on
      ? `已连接：<b>${esc(who || "ledgerme.me")}</b><br>
         只在点<b>「⚡ 立即抓取」</b>时查一次（3 分钟内不重复）。Cookie 只存在本机加密区
         （Android Keystore），页面与浏览器都读不到它；断开即从加密区删除。`
      : `可选。ledgerme.me（欣盈净值账本）是另一条账本/代销渠道。它的净值接口要登录，<br>
         需要你在浏览器登录后把 <b>Cookie</b> 粘贴进来；不登录不影响官网抓取。<br>
         <span class="muted">仅使用你本人账号的会话，不绕过登录、不保存密码；粘贴的 Cookie 直接进本机加密区，不写进浏览器缓存。</span>`}</div>
    <div class="row-btn" style="margin-top:10px;flex-wrap:wrap">
      <button class="btn ${on ? "gh" : "pri"}" style="flex:1 1 45%" onclick="ledgermeLoginFlow()">${on ? "更新 Cookie" : "连接净值账本"}</button>
      ${on ? `<button class="btn gh" style="flex:1 1 45%" onclick="ledgermeCheckNow()">检查连接</button>` : ""}
      ${on ? `<button class="btn gh" style="flex:1 1 45%" onclick="ledgermeLogout()">断开</button>` : ""}
    </div>`;
  if (on && !_lgmAutoTried) {
    _lgmAutoTried = true;
    let chk = 0; try { chk = Number(lsGet(LGM_LS.chk) || 0); } catch (e) { }
    if (Date.now() - chk > 6 * 3600 * 1000) setTimeout(() => { ledgermeCheck(true); }, 120);
  }
}
window.__aixDone = aixDoneHandler;

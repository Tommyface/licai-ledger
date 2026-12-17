/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-EXT-W4a：本机抓取骨架（从 app.js 3692-4166 拆出，函数体逐字未改）。
   静态依赖：prodCodeOf ← core/orgs.js。
   反向注入（setShellDeps）：_navDone 是跨簇共享回话表（留在 app.js，注入对象引用），
   stampOf 等 app.js 工具按需注入。__navDone 回调随模块挂载。 */
import { prodCodeOf } from "../core/orgs.js";
import { $ } from "../core/util.js";

/* 注入槽 */
let _navDone = {};
/** @type {any} */
var stampOf;
/** @type {any} */
var renderSet;
export function setShellDeps(deps = {}) {
  if (deps._navDone && typeof deps._navDone === "object") _navDone = deps._navDone;
  if (typeof deps.stampOf === "function") stampOf = deps.stampOf;
  if (typeof deps.renderSet === "function") renderSet = deps.renderSet;
}
export function nativeFetchAvailable() {
  try { return !!(window.NativeNav && window.NativeNav.ready && window.NativeNav.ready()); }
  catch (e) { return false; }
}
/* 本机壳的 origin —— 和私有仓 MainActivity.HOST 是同一个值，那边改了这边要跟。
   它是个结构性事实：这个 origin 只有本机壳会提供，Pages 那个 origin 永远不可能有桥。
   v68 起挂桥的时机也改了：三个桥只在 loadUrl 之前挂一次，origin 检查搬到每次调用时做
   （旧写法在 onPageStarted 里 add/remove，而那一刻这一份文档的 JS context 已经建好了 ——
     切后台被回收后重加载文档就再也看不到桥，用户报的「切回来变成网页版」是这么来的）。
   所以「在不在 App 里」信 origin，「这一刻能不能用」还得看桥在不在，两件事分开判。 */
export const SHELL_HOST = "appassets.androidplatform.net";
export function inShellHost() {
  try { return location.hostname === SHELL_HOST; } catch (e) { return false; }
}
/** 壳里桥没挂上时该说的话。不许再退回「只在 App 内可用」—— 用户已经在 App 里了。 */
export const SHELL_NO_BRIDGE = "本机壳的桥在这一页没挂上（App 切后台被系统回收后偶发）：退回桌面再进来一次就恢复。"
  + "这不是网页版 —— 数据与密钥都在本机，这一次没有调用原生能力。";
export function bridgeMissingMsg(webMsg) {
  return inShellHost() ? SHELL_NO_BRIDGE : webMsg;
}
/* 这一份文档里认出来过一次就不反悔：桥是挂上就不会掉的，
   中途某一次 ready() 抖动就把两节收掉，用户看到的就是「刚才还在，现在没了」。 */
let appOnlySeen = false;
let appOnlyTimer = 0;
/* 秒讯 / 净值账本这两节只在 App 里出现。
   理由是硬的：两个站都不给跨域许可 —— 实测 aixhub 的 /api/auth/send-code 连预检
   OPTIONS 都回 501，GET/POST 的响应里一个 Access-Control-Allow-Origin 都没有，
   ledgerme 同样。网页版发出去必然被浏览器拦死，那就别留一个点了只会回一句
   「仅 App 可用」的按钮：整节收掉，网页版根本不提这件事。
   类打在 <html> 上、藏人靠 CSS —— 卡片标题是 index.html 里的静态 HTML，
   等 renderAixhub 跑起来再逐个藏会闪一下。
   v59：判定不再只看「按下这一刻桥在不在」。桥是在壳里 onPageStarted 才挂的，
   冷启动 / 进程被回收后恢复时它可能比第一次 renderSet 晚到一步，旧写法判空了就
   整会话都看不见这两节（用户报的「有时候消失」就是这么来的）。现在三层兜：
   本机壳 origin 直接算数 → 认出来过就不反悔 → 都没认出来时排队重试，
   桥一到就补上并把设置页重画。网页版三个条件一个都不满足，照旧整节收掉。 */
export function syncAppOnly() {
  const on = inShellHost() || nativeFetchAvailable();
  if (on) {
    appOnlySeen = true;
    if (appOnlyTimer) { clearInterval(appOnlyTimer); appOnlyTimer = 0; }
    document.documentElement.classList.add("inApp");
    return;
  }
  if (appOnlySeen) return;
  document.documentElement.classList.remove("inApp");
  if (!appOnlyTimer) armAppOnlyRetry();
}
function armAppOnlyRetry() {
  let n = 0;
  appOnlyTimer = setInterval(() => {
    /* 桥晚到会走到这里；约 5 秒内还没来就当它是网页版，别再空转 */
    if (inShellHost() || nativeFetchAvailable()) {
      clearInterval(appOnlyTimer); appOnlyTimer = 0;
      syncAppOnly();
      /* 这两节的内容是被守卫清空过的，光补类只剩两个空标题，得连渲染一起补 */
      const set = $("pg-set");
      if (set && set.classList.contains("on")) renderSet();
      return;
    }
    if (++n >= 12) { clearInterval(appOnlyTimer); appOnlyTimer = 0; }
  }, 400);
}

export function nativeNavFetch(p, withAixhub, withLedgerme, srcStats) {
  return new Promise(resolve => {
    const id = "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _navDone[id]; resolve(r); };
    const timer = setTimeout(() => finish({ ok: false, error: "本机抓取超时（90 秒）" }), 90000);
    _navDone[id] = r => { clearTimeout(timer); finish(r); };
    try {
      window.NativeNav.fetch(id, JSON.stringify({
        prodCode: prodCodeOf(p),
        regCode: String(p.regCode || p.code || "").trim(),
        name: String(p.name || ""),
        inst: String(p.inst || ""),
        navHistory: p.navHistory || {},
        /* v101：基准三字段随载荷进来 —— 私有仓 navservice 据此裁掉「净值瞭望」
           （恒不带净值、只补基准空白；基准已齐再查它就是纯等待，实测 2~4 秒/只）。
           「有值就不需要」的判据与 applyBench 的「只填空白」是同一句话。 */
        benchmark: String(p.benchmark || ""),
        benchRule: String(p.benchRule || ""),
        benchSrc: String(p.benchSrc || ""),
        /* v78：只交「这一轮要不要查秒讯」这个布尔值；token 由原生侧从加密区注入。
           v79：净值账本那条同理 —— 页面也只交布尔，Cookie 由原生侧注入，值不经过 JS。 */
        aixhub: !!withAixhub,
        ledgerme: !!withLedgerme,
        /* B2：逐源健康度分布（navStatsSummary 的输出）。只是统计值与布尔开关，
           不含任何凭据；原生侧不白名单过滤、整份透传给 navservice 做排序/熔断/预算。
           无历史（空数组/未传）时 Python 侧自动退回原逻辑。 */
        srcStats: Array.isArray(srcStats) ? srcStats : []
      }));
    } catch (e) { clearTimeout(timer); finish({ ok: false, error: String(e) }); }
  });
}
/* ---------- T1b：官网产品档案 → 底层/申赎规则的自动回填 ----------
   复用净值那条桥：同一个 NativeNav.fetch，多带一个 mode:"rules"，
   Python 侧在 navservice._fetch_rules 分派，不另开一个桥方法（也不另开一条线程）。
   fetchedAt 由页面盖：规则解析那一侧不读时钟，谁的表谁写 —— 披露日期另有其人
   （disc.source.publishedAt，站内自己写的那个），两者不许混。 */
export function nativeRulesFetch(p) {
  return new Promise(resolve => {
    if (!nativeFetchAvailable()) {
      /* 网页版没有原生抓取，这条就是走不了 —— 如实说，不假装在跑（铁律 10） */
      resolve({ ok: false, error: bridgeMissingMsg("网页版没有本机抓取，规则自动回填用不了：底层规则请手工录入") });
      return;
    }
    const id = "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _navDone[id]; resolve(r); };
    /* 徽银要先在官网列表里翻页找产品（实测单只 90~96 秒），90 秒那条超时是净值抓取的口径，
       照搬过来就会天天误报；这里给 240 秒，到点如实报「这一次没翻到」。 */
    const timer = setTimeout(() => finish({ ok: false, error: "本机规则检索超时（240 秒）：这一次没翻到，下次同步再试" }), 240000);
    _navDone[id] = r => { clearTimeout(timer); finish(r); };
    try {
      window.NativeNav.fetch(id, JSON.stringify({
        prodCode: prodCodeOf(p),
        regCode: String(p.regCode || p.code || "").trim(),
        name: String(p.name || ""),
        inst: String(p.inst || ""),
        mode: "rules",
        fetchedAt: new Date().toISOString()
      }));
    } catch (e) { clearTimeout(timer); finish({ ok: false, error: String(e) }); }
  });
}

/* ---------- v85：登记编码反查 ----------
   同样复用净值那条桥，只多一个 mode:"identify"，不另开桥方法（开了就要动 Java 侧，
   两处口径迟早漂）。Python 那侧 resolve_reg_code 只做一件事：拿名称去理财网列表里
   找同一只产品，把「唯一命中 / 多义 / 没查到 / 被拦」四种结论分开交回来。
   这一趟不产出净值，所以它绝不能混进「抓取失败」的计数里（v84 分三类就是为这个）。
   超时给 90 秒：列表页一次请求就够，不像徽银那种要逐页翻，别照搬 240 秒的口径。 */
export function nativeIdentifyFetch(p) {
  return new Promise(resolve => {
    if (!nativeFetchAvailable()) {
      resolve({ ok: false, error: bridgeMissingMsg("网页版没有本机抓取，登记编码自动补齐用不了") });
      return;
    }
    const id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    let settled = false;
    const finish = r => { if (settled) return; settled = true; delete _navDone[id]; resolve(r); };
    const timer = setTimeout(() => finish({ ok: false, error: "本机登记编码反查超时（90 秒）：这一次没查到，下次同步再试" }), 90000);
    _navDone[id] = r => { clearTimeout(timer); finish(r); };
    try {
      window.NativeNav.fetch(id, JSON.stringify({
        prodCode: prodCodeOf(p),
        regCode: String(p.regCode || p.code || "").trim(),
        name: String(p.name || ""),
        inst: String(p.inst || ""),
        mode: "identify"
      }));
    } catch (e) { clearTimeout(timer); finish({ ok: false, error: String(e) }); }
  });
}

/* 回填结果怎么说：补了什么、手工挡住了什么、还缺什么都要照实念一遍。
   「仍缺：赎回费分档」这类话必须出现在前台 —— 界面少说一句，用户就会以为账本是齐的。 */
export function navDoneHandler(id, res) {
  const f = _navDone[id]; if (!f) return;
  delete _navDone[id]; f(res);
};

window.__navDone = navDoneHandler;

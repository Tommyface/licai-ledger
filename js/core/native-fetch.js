/// <reference path="../b10-bridge-globals.d.ts" />
/* B10-EXT-W4c：抓取调度 + 规则回填（从 app.js 4167-4585 拆出，函数体逐字未改）。
   静态 import：native-shell（桥/桥方法）、native-auth（登录态/清理/渲染/ls）、auth-keys、util。
   反向注入（setFetchDeps）：getData()/MANUAL 等会被重新赋值的状态用 getter/setter，其余 app.js 函数与常量注入。
   __nativeAutoFetch 回调随模块挂载。 */
import { nativeFetchAvailable, bridgeMissingMsg, nativeNavFetch, nativeRulesFetch, nativeIdentifyFetch } from "./native-shell.js";
import { aixhubLoggedIn, aixhubCheck, aixhubPurgeLegacy, ledgermeLoggedIn, ledgermeClearNative, ledgermePurgeLegacy, renderAixhub, renderLedgerme, lsSet, lsDel } from "./native-auth.js";
import { AIX_LS, LGM_LS } from "../core/auth-keys.js";
import { $, esc, toast } from "../core/util.js";
/* v165 任务二：源健康度 + 产品分层降频（纯函数模块，批次 A 只做前端决策与提示，
   源内部顺序下沉属批次 B）。navStatsSummary 复用既有统计模块，不重复造轮子。 */
import { navStatsSummary } from "./navstats.js";
import { fetchPlan } from "../domain/fetch-health.js";
import { scheduleFetch, tierCounts } from "../domain/fetch-tier.js";
/* B10-EXT-W2：DATA/MANUAL 状态本体在 store.js。保留 getData/setData/getMANUAL/setMANUAL
   这几个本地包装名，函数体内调用点零改动；它们直接读写 store 的 live binding，
   不再由 setFetchDeps 注入 —— 消除状态双向耦合。 */
import * as store from "../core/store.js";
const getData = () => store.DATA;
const setData = (v) => store.setData(v);
const getMANUAL = () => store.MANUAL;
const setMANUAL = (v) => store.setMANUAL(v);

/* 反向注入槽 */
let _nativeBusy = false;
/** @type {any} */
var applyAssetHistory;
/** @type {any} */
var applyAssetValue;
/** @type {any} */
var applyAutoDisc;
/** @type {any} */
var applyBench;
/** @type {any} */
var applyRegCode;
/** @type {any} */
var autoPush;
/** @type {any} */
var fetchStatus;
/** @type {any} */
var lastFetchInfo;
/** @type {any} */
var latestNav;
/** @type {any} */
var navStatsPush;
/** @type {any} */
var prodLabel;
/** @type {any} */
var saveLocal;
/** @type {any} */
var saveManual;
/** @type {any} */
var renderHome;
/** @type {any} */
var renderProd;
/** @type {any} */
var renderManBox;
/** @type {any} */
var stampOf;
/** @type {any} */
var stampText;
/** @type {any} */
var today;
/** @type {any} */
var say;
/** @type {any} */
var rulesDue;
/** @type {any} */
var regCodeDue;
/** @type {any} */
var hardLine;
/** @type {any} */
var regHard;
/** @type {any} */
var assetHard;
/** @type {any} */
var LS_DATA;
/** @type {any} */
var APP_VER;
/** @type {any} */
var NAVSTATS_TMO_RE;
/** @type {any} */
var DISC_GAP_LABEL;
/** @type {any} */
var SOURCE_BUDGET;
export function setFetchDeps(d = {}) {
  if (typeof d.applyAssetHistory === "function") applyAssetHistory = d.applyAssetHistory;
  if (typeof d.applyAssetValue === "function") applyAssetValue = d.applyAssetValue;
  if (typeof d.applyAutoDisc === "function") applyAutoDisc = d.applyAutoDisc;
  if (typeof d.applyBench === "function") applyBench = d.applyBench;
  if (typeof d.applyRegCode === "function") applyRegCode = d.applyRegCode;
  if (typeof d.autoPush === "function") autoPush = d.autoPush;
  if (typeof d.fetchStatus === "function") fetchStatus = d.fetchStatus;
  if (typeof d.lastFetchInfo === "function") lastFetchInfo = d.lastFetchInfo;
  if (typeof d.latestNav === "function") latestNav = d.latestNav;
  if (typeof d.navStatsPush === "function") navStatsPush = d.navStatsPush;
  if (typeof d.prodLabel === "function") prodLabel = d.prodLabel;
  if (typeof d.saveLocal === "function") saveLocal = d.saveLocal;
  if (typeof d.saveManual === "function") saveManual = d.saveManual;
  if (typeof d.renderHome === "function") renderHome = d.renderHome;
  if (typeof d.renderProd === "function") renderProd = d.renderProd;
  if (typeof d.renderManBox === "function") renderManBox = d.renderManBox;
  if (typeof d.stampOf === "function") stampOf = d.stampOf;
  if (typeof d.stampText === "function") stampText = d.stampText;
  if (typeof d.today === "function") today = d.today;
  if (typeof d.say === "function") say = d.say;
  if (typeof d.rulesDue === "function") rulesDue = d.rulesDue;
  if (typeof d.regCodeDue === "function") regCodeDue = d.regCodeDue;
  if (typeof d.hardLine === "function") hardLine = d.hardLine;
  if (typeof d.regHard === "function") regHard = d.regHard;
  if (typeof d.assetHard === "function") assetHard = d.assetHard;
  if (d.LS_DATA !== undefined) LS_DATA = d.LS_DATA;
  if (d.APP_VER !== undefined) APP_VER = d.APP_VER;
  if (d.NAVSTATS_TMO_RE !== undefined) NAVSTATS_TMO_RE = d.NAVSTATS_TMO_RE;
  if (d.DISC_GAP_LABEL !== undefined) DISC_GAP_LABEL = d.DISC_GAP_LABEL;
  if (d.SOURCE_BUDGET !== undefined) SOURCE_BUDGET = d.SOURCE_BUDGET;
}

function rulesResultText(res) {
  const zh = k => DISC_GAP_LABEL[k] || k;
  const left = (res.gaps || []).filter(g => g !== "source");
  const bits = [];
  bits.push(res.filled.length ? "已按官网档案回填：" + res.filled.map(zh).join("、")
    : "官网档案里没有可补的项");
  if (res.kept.length) bits.push("手工录入的不覆盖（" + res.kept.map(zh).join("、") + "）");
  if (left.length) bits.push("仍缺：" + left.map(zh).join("、"));
  return bits.join(" · ");
}

/* 只接了三家（第一期）。机构名和代码前缀都认一下：
   用户常常只填代码不填机构，而对没接入的机构白跑一趟、还说一句「网页版用不了」，
   那是把两件不相干的事说成一件事。 */
const RULES_ORGS = /(北银|徽银|农银)理财/;
const RULES_CODES = /^(PNHY|YJ|ADTC)/i;
export function rulesOrgOk(p) {
  return RULES_ORGS.test(String((p && p.inst) || ""))
    || RULES_CODES.test(String((p && p.prodCode) || "").trim());
}

/**
 * 跑一次规则回填（就地改 p.disc，并落盘）。返回给用户看的一句话；不该跑时返回 ""。
 * trigger："add" 添加产品当场说一句，"sync" 跟着本机抓取那一趟走（写进抓取框）。
 */
export async function autoFillRules(/** @type {any} */ p, trigger) {
  if (!p || !rulesOrgOk(p) || !rulesDue(p)) return "";
  /* 网页版 / 桥没挂上：这条整段走不了。先说清楚再回来，也不写 rulesAt ——
     rulesAt 的意思是「真的试过一趟」，没发出去的请求不许给自己盖这个章。 */
  if (!nativeFetchAvailable()) {
    return bridgeMissingMsg("网页版没有本机抓取，规则自动回填用不了：在产品页「底层配置与申赎规则」里手工录入");
  }
  const say = m => {
    if (getMANUAL() && getMANUAL().t0) { getMANUAL().rules = m; saveManual(); renderManBox(); }
    if (trigger === "add") toast(m, 6500);
    return m;
  };
  /* 徽银那一站没有按代码直查的接口，只能一页一页翻（实测 129 页、单只 90~96 秒）：
     慢不是 bug，但必须提前说 —— 不然用户看到的是「点了没反应」。 */
  if (/徽银/.test(String(p.inst || "")) || /^PNHY/i.test(String(p.prodCode || ""))) {
    say("徽银理财没有按代码直查的接口，要在官网产品列表里翻页找这只产品，可能要一两分钟…");
    if (trigger === "add") toast("徽银在翻页找产品，可能要一分钟…", 6000);
  }
  const r = await nativeRulesFetch(p);
  /* 试过就是试过了：成败都写 rulesAt，否则每次同步都去翻一遍 129 页 */
  p.rulesAt = new Date().toISOString();
  if (!r || !r.ok) {
    saveLocal();
    return say("官网规则这次没读到：" + ((r && r.error) || "没有回包") + "（不改账面，下次同步再试）");
  }
  const res = applyAutoDisc(p, r);
  if (!res.ok) {
    saveLocal(); renderProd(); renderHome();
    return say("官网档案里没读到披露日期 —— 按铁律不入账，只记缺口："
      + (res.gaps || []).map(g => DISC_GAP_LABEL[g] || g).join("、"));
  }
  if (res.filled.length) { saveLocal(); renderProd(); renderHome(); autoPush(); }
  return say(rulesResultText(res));
}

/**
 * 跑一次登记编码反查（就地补 p.code，并落盘）。返回给用户看的一句话；不该跑时返回 ""。
 *
 * 为什么值得为「一个字段」单开一趟：登记编码是聚合源（中国理财网）的查询键。
 * 缺了它，这只产品就只能靠名称模糊匹配，披露源一旦改名或同名并发产品就查不准，
 * 表现却是「这轮没拿到净值」—— 用户看到的症状和真正的病因隔了一层。
 *
 * 三条判据全在 regCodeDue() / applyRegCode() 里，这里不留第二套：
 * 手工值优先（填过就绝不动）、唯一命中才写（多义就把候选交出去，宁可不填）、
 * 试过要盖章（否则每次同步都替理财网加负载）。
 * 盖章（regCodeAt）只在请求真的发出去之后才写 —— 网页版没有本机桥，
 * 一趟没跑就盖章等于让这只产品永远不再被补，那是把「没试过」记成「试过没成」。
 *
 * @param {object} p 产品对象
 * @param {"add"|"sync"} trigger "add" 添加当场说一句，"sync" 跟着本机抓取那一趟走
 * @returns {Promise<string>} 给用户看的一句话
 */
export async function autoFillRegCode(/** @type {any} */ p, trigger) {
  if (!p || !regCodeDue(p)) return "";
  if (!nativeFetchAvailable()) {
    return bridgeMissingMsg("网页版没有本机抓取，登记编码自动补齐用不了：请在产品页「登记编码」栏手工填 Z 开头的编码");
  }
  const say = m => {
    if (getMANUAL() && getMANUAL().t0) { getMANUAL().reg = m; saveManual(); renderManBox(); }
    if (trigger === "add") toast(m, 6500);
    return m;
  };
  const r = await nativeIdentifyFetch(p);
  /* 请求已经发出去了，这一步无论成败都盖章：冷却期内不再重复问 */
  p.regCodeAt = new Date().toISOString();
  const res = applyRegCode(p, r);
  if (res.changed) { saveLocal(); renderProd(); renderHome(); autoPush(); }
  else saveLocal();
  return say(res.why);
}

/* 云端反查回来的登记编码候选（settings.lastFetch.regHints）：只念给用户听，
   一个字都不写进账本 —— 手机同步是整文件 PUT，身份字段谁来写就以谁为准，
   两处写同一字段迟早打架（写这个字段的只有本机那一趟 autoFillRegCode）。
   没有候选可说时返回 ""，不留一个空标题占位置。 */
export function renderNavSheetRegHints() {
  const lf = lastFetchInfo();
  const hints = (lf && lf.regHints && typeof lf.regHints === "object") ? lf.regHints : null;
  if (!hints) return "";
  const keys = Object.keys(hints);
  if (!keys.length) return "";
  const byId = new Map(getData().products.map(p => [String(p.id), p]));
  const rows = keys.slice(0, 20).map(k => {
    const h = hints[k] || {};
    const p = byId.get(k);
    const who = p ? prodLabel(p) : ("产品 " + k);
    const cand = String(h.regCode || "");
    const list = (Array.isArray(h.candidates) ? h.candidates : []).map(s => esc(String(s))).join("、");
    return `<div class="sm" style="margin-top:4px">· <b>${esc(who)}</b>：${cand
      ? `云端查到 ${esc(cand)}`
      : (list ? `云端查到多个候选 ${list}` : "云端没查到")}——${esc(String(h.why || ""))}
      ${p && String(p.regCode || p.code || "").trim() ? '<span class="muted">（本机这一栏已填，不改动）</span>' : ""}</div>`;
  }).join("");
  const more = keys.length > 20 ? `<div class="tip">另有 ${keys.length - 20} 只未列出。</div>` : "";
  return `<div class="field"><label>云端反查到的登记编码候选（仅供参考，不自动入账）</label>
    <div class="note">${rows}${more}
      <div class="tip" style="margin-top:6px">这些是云端按名称在理财网查到的编码，<b>账本里的登记编码不会被它们改动</b>：
      手工值优先，本机 App 抓取时会自动补齐唯一命中的那一个；App 外请照上面对照手工填写。
      云端判定时间 ${esc(stampText(lf))}。</div></div></div>`;
}

const FETCH_AT_LS = "licai.fetchAt.v1";   /* v165：每只产品上次成功抓取时刻（安静产品降频用，仅本机） */

export async function nativeFetchAll(forceExtra) {
  if (_nativeBusy) return;
  /* 本机抓取不依赖 GitHub：没配同步也能抓、能落盘；配了才会在抓到新净值后自动推送 */
  const candidates = getData().products.filter(p => fetchStatus(p).ok);
  if (!candidates.length) { toast("没有可抓取的产品：请先在「交易」页的产品列表补填产品代码或登记编码"); return; }
  /* v165 任务二②：自动轮询时按披露活跃度降频 —— 安静产品（近30天披露<4条）
     若 12 小时内刚抓过，本轮跳过，减少请求量；手动「立即抓取」(forceExtra) 全抓。
     冷启动（无净值历史）一律 active，不漏新产品首条。 */
  let lastFetchAt = {};
  try { lastFetchAt = JSON.parse(localStorage.getItem(FETCH_AT_LS) || "{}") || {}; } catch (e) { lastFetchAt = {}; }
  const todayStr = typeof today === "function" ? today() : "";
  const sched = scheduleFetch(candidates, todayStr, lastFetchAt, !!forceExtra);
  const list = sched.due;
  const deferred = sched.deferred;
  if (!list.length) { toast("安静产品 12 小时内刚抓过，本轮跳过；可点「立即抓取」强制全抓", 3000); return; }
  /* v165 任务二①：源健康度决策（本批只产出提示与预算信息，不改源内部顺序——
     源调度下沉 navservice 属批次 B，需出包）。连续高超时的源本轮提示降级。 */
  let healthPlan = null;
  let srcStatsForNative = [];
  try {
    srcStatsForNative = navStatsSummary(getData().settings && getData().settings.fetchStats);
    healthPlan = fetchPlan(srcStatsForNative, ["bob", "chinawealth", "aixhub", "ledgerme"]);
  } catch (e) { healthPlan = null; srcStatsForNative = []; }
  _nativeBusy = true;
  /* 手动抓取前先确认秒讯登录态：过期就提前跳过，别等每只产品都撞一次 401。 */
  if (forceExtra && aixhubLoggedIn()) await aixhubCheck(true);
  /* 秒讯 / 净值账本只在你手动点「⚡ 立即抓取」时查（各 3 分钟内不重复）：
     它们的接口要登录态，后台定时轮询既没必要、也容易被风控；官网那条线照旧自动跑。 */
  /* 秒讯：会员到期也照样去问一次。
     以前是本地看 license.state/expires_at 就先跳过，等于替它做了决定 —— 而那个字段
     是本机缓存的旧快照（到期日按天算，跨过去的那一刻起就一直在「已到期」），
     实际站方续费、宽限、改口径都不会同步过来。用户要的是「照抓，抓不到再说」，
     所以这里只问原生侧「加密区里有没有登录态」；到期与否由服务器回什么话来决定
     （403/会员 → 提示，401 → 才算登录失效，并请原生侧清掉加密区里那一份）。
     顺带去掉那句每次打开都会弹一次的状态提示：本机抓取是自动跑的，
     一个「这次跳过秒讯」的 toast 每天要按十几次，纯噪音。真取不到下面会报。 */
  const aixOn = aixhubLoggedIn();
  let lastAix = 0;
  try { lastAix = Number(localStorage.getItem(AIX_LS.at) || 0); } catch (e) { }
  const withAixhub = aixOn && !!forceExtra && Date.now() - lastAix > 3 * 60000;
  if (aixOn && forceExtra && !withAixhub) {
    toast("秒讯 3 分钟内刚查过，这次只抓官网（不影响结果）", 3000);
  }
  if (withAixhub) lsSet(AIX_LS.at, Date.now());

  /* v79：这里只问原生侧「加密区里有没有」，页面手里再也没有那个值 */
  const lgmOn = ledgermeLoggedIn();
  let lastLgm = 0;
  try { lastLgm = Number(localStorage.getItem(LGM_LS.at) || 0); } catch (e) { }
  const withLedgerme = lgmOn && !!forceExtra && Date.now() - lastLgm > 3 * 60000;
  if (lgmOn && forceExtra && !withLedgerme) {
    toast("净值账本 3 分钟内刚查过，这次只抓官网（不影响结果）", 3000);
  }
  if (withLedgerme) lsSet(LGM_LS.at, Date.now());

  let aixErr = "", lgmErr = "";
  try { localStorage.setItem("licai.nativeFetchAt", String(Date.now())); } catch (e) { }
  const t0 = Date.now();
  setMANUAL({ state: "running", t0, native: true, total: list.length, done: 0, added: 0, fail: 0 });
  saveManual(); renderManBox();
  const btn = /** @type {any} */ ($("btnFetchNow"));
  if (btn) { btn.disabled = true; btn.textContent = "本机抓取中…"; }

  let added = 0, fail = 0, last = "";
  const fails = [], srcMap = {}, fetchedNavs = {}, ruleNotes = [], regNotes = [], assetNotes = [];
  /* v106：本轮逐源耗时。只在本轮内存里攒，收尾时一次性并进 settings.fetchStats ——
     不逐只落盘，免得每 3 分钟白推一次 GitHub。
     ms 只收成功源的真实耗时；失败源分别记 err（其它失败）与 tmo（超时），
     另记 seen（参与次数）做超时率的分母。 */
  const msBySrc = {}, errBySrc = {}, tmoBySrc = {}, seenBySrc = {};
  let assetChanged = false;
  const runOne = async p => {
    /* 已经有今天的净值就没必要再问秒讯，进一步减少请求 */
    const l0 = latestNav(p);
    const wantAix = withAixhub && (!l0 || l0[0] < today());
    const wantLgm = withLedgerme && (!l0 || l0[0] < today());
    const r = await nativeNavFetch(p, wantAix, wantLgm, srcStatsForNative);
    getMANUAL().done = (getMANUAL().done || 0) + 1;
    if (r && r.sources) {
      for (const s of r.sources) {
        if (s.src === "aixhub" && s.error) aixErr = s.error;
        if (s.src === "ledgerme" && s.error) lgmErr = s.error;
        /* v106：只把「成功源」的真实耗时计入分布。失败源的 ms 不是真实值 ——
           超时那条被 navservice 写成 SOURCE_BUDGET*1000（常量 55000 占位），
           线程异常写成 0；v105 把它们一起收进来，实测一个超时样本就能把 P95
           从 2.85s 拉到 55s，而 P95 正是定预算要看的那个数。
           现在：失败只计次数，超时与其它失败分开；seen 记参与次数，做超时率分母。
           （整只产品全失败的回包不带 sources，那部分轮次仍收不到 —— 需改 APP 侧
           navservice 才补得齐，属第 2 期，不影响「成功路径有多快」这个主结论。） */
        if (!s || !s.src) continue;
        seenBySrc[s.src] = (seenBySrc[s.src] || 0) + 1;
        if (s.error) {
          if (NAVSTATS_TMO_RE.test(String(s.error))) tmoBySrc[s.src] = (tmoBySrc[s.src] || 0) + 1;
          else errBySrc[s.src] = (errBySrc[s.src] || 0) + 1;
          continue;
        }
        if (typeof s.ms === "number" && isFinite(s.ms) && s.ms >= 0) {
          (msBySrc[s.src] || (msBySrc[s.src] = [])).push(s.ms);
        }
      }
    }
    /* 抓取是异步的：期间 syncPull 可能已经把 getData() 整体换成云端对象，
       这里按 id 重新定位，避免把新净值写进已被替换掉的旧对象而丢失 */
    const p2 = getData().products.find(x => x.id === p.id) || p;
    /* 资产净值（规模）：判据全在 disc.js 的 applyAssetValue（手工值优先、披露日新者胜、
       没披露不清空、类别对不上只留理由），这里只负责起那一趟。
       ⚠️ 它写在 ok/失败两支**之外**：原生侧被闸门①拦下净值时（份额类别对不上），
       回包 ok=false 但照样带着「这一格为什么空着」的那一折 —— 口径 A 的后半句。
       留在净值那一支里，手机上这种产品就永远是一格无声的空（2026-11-06 实测匠心）。
       它也不计入 fail：净值没拿到是抓取失败，规模空着是另一件事（v84 三类口径同源）。 */
    if (r && r.assetValue) {
      const av = applyAssetValue(p2, r.assetValue);
      if (av.why) assetNotes.push(prodLabel(p2) + "：" + av.why);
      if (av.changed) { assetChanged = true; saveLocal(); }
    }
    /* v92：逐日资产净值序列。判据全在 disc.js 的 applyAssetHistory（与云端
       merge.apply_asset_history 同构：官网优先、已有不覆盖、内容不变不落盘），
       这里只负责把原生侧回传的那一整条序列起那一趟。同样写在 ok/失败两支之外。 */
    if (r && r.assetHistory) {
      const ah = applyAssetHistory(p2, r.assetHistory, r.assetHistoryVia);
      if (ah.changed) { assetChanged = true; saveLocal(); }
    }
    /* v94：业绩比较基准/确认规则。判据全在 disc.js 的 applyBench（只填空白=手工值
       优先、出处必带），这里只负责起那一趟。写在 ok/失败两支之外：基准瞭望这类
       只带基准的源不依赖净值成功，净值没抓到基准照样入账。 */
    if (r && (r.benchmark || r.benchRule)) {
      const bb = applyBench(p2, { benchmark: r.benchmark, benchRule: r.benchRule, benchSrc: r.benchSrc });
      if (bb.changed) { saveLocal(); renderProd(); }
    }
    if (r && r.ok) {
      const navs = r.navs || {}, n = Object.keys(navs).length;
      if (n) {
        fetchedNavs[p.id] = Object.assign(fetchedNavs[p.id] || {}, navs);
        p2.navHistory = p2.navHistory || {};
        Object.assign(p2.navHistory, navs);
        if (r.meta) for (const k in r.meta) if (!p2[k] && r.meta[k]) p2[k] = r.meta[k];
        added += n;
        saveLocal(); renderHome(); renderProd();
      }
      if (r.latest) {
        last = r.latest;
        /* 逐源明细（官网 / 中国理财网各自的披露日期）：产品详情页「最新净值取自…」读这里 */
        srcMap[p.id] = {
          latest: r.latest, via: r.via || "官网", label: r.label || "",
          why: r.why || "", sources: r.sources || [], conflicts: r.conflicts || []
        };
      }
    } else {
      fail++;
      fails.push(prodLabel(p) + "：" + ((r && r.error) || "未知错误"));
    }
    /* v101：规则/登记编码回填挪出 runOne（挪到净值阶段全部结束之后统一跑）。
       以前它串在每只产品的净值之后：一只慢的回填（徽银要逐页翻列表）会占住
       并发 worker，把排在后面的产品净值一起拖住 —— 净值是这轮的主角，先全部
       出完；回填垫后、仍按并发 2 跑，「列表索引热」的收益不丢（净值阶段刚
       抓过同机构官网，进程内缓存还活着，间隔只有几秒）。 */
    getMANUAL().added = added; getMANUAL().fail = fail;
    saveManual(); renderManBox();
  };
  try {
    let i = 0;
    /* 并发 2：兼顾速度与目标站风控（中国理财网对同 IP 连续请求较敏感） */
    const workers = Array.from({ length: Math.min(2, list.length) }, async () => {
      while (i < list.length) { const p = list[i++]; await runOne(p); }
    });
    await Promise.all(workers);
    /* v101：净值收齐后的统一回填段 —— 同一批运行、同一批字据，只是不再
       插在每只产品中间。顺序：先规则、后登记编码（编码靠净值/规则同一批
       官网数据，越靠后索引越冷）。 */
    const backlog = getData().products.filter(p => rulesDue(p)).map(p => ({ p, kind: "rules" }))
      .concat(getData().products.filter(p => regCodeDue(p)).map(p => ({ p, kind: "reg" })));
    if (backlog.length) {
      let j = 0;
      const backfill = Array.from({ length: Math.min(2, backlog.length) }, async () => {
        while (j < backlog.length) {
          const it = backlog[j++];
          const line = it.kind === "rules"
            ? await autoFillRules(it.p, "sync")
            : await autoFillRegCode(it.p, "sync");
          if (line) {
            (it.kind === "rules" ? ruleNotes : regNotes).push(prodLabel(it.p) + "：" + line);
            saveManual(); renderManBox();
          }
        }
      });
      await Promise.all(backfill);
    }
    /* 收尾再合并一次：若抓取期间 syncPull 把 getData() 整体换成了云端对象，
       前面写进旧对象的增量会消失；这里按 id 补回当前对象（只补缺失日期，不重复计数） */
    let lateAdded = 0;
    for (const p of getData().products) {
      const add = fetchedNavs[p.id];
      if (!add) continue;
      p.navHistory = p.navHistory || {};
      for (const d in add) if (!(d in p.navHistory)) { p.navHistory[d] = add[d]; lateAdded++; }
    }
    if (lateAdded) { added += lateAdded; saveLocal(); renderHome(); renderProd(); }
    getMANUAL().state = (added === 0 && fail === list.length) ? "fail" : "ok";
    getMANUAL().dur = Date.now() - t0;
    getMANUAL().navTime = last || stampOf(Date.now());
    getMANUAL().msg = fails.slice(0, 3).join("；");
    /* 规则回填这一趟的话留在抓取框里：慢的、只记缺口的、手工没被覆盖的，都要留字据。
       小屏只放得下三条，但「不入账 / 这次没读到」这类话不许被顺叙挤到看不见 ——
       最该被看到的那句最先报；真被截掉的，说清还有几只、去哪看。
       措辞要贴着屏上真有东西说：产品页那张卡片给的是「录成了什么、还缺什么」，
       当场那句「手工录入的不覆盖（…）」不在卡片上复述，
       所以这里只能承诺卡片上真给得出来的两样：录成的值、还缺的项。 */
    const hardLine = l => /不入账|没读到|用不了|超时/.test(l);
    const shown = ruleNotes.filter(hardLine).concat(ruleNotes.filter(l => !hardLine(l))).slice(0, 3);
    const more = ruleNotes.length - shown.length;
    getMANUAL().rules = shown.length
      ? shown.join(" ｜ ") + (more > 0 ? ` ｜ 另有 ${more} 只没逐条列出，录成什么样、还缺什么在各产品页的规则卡片上` : "")
      : "";
    /* 登记编码这一趟单独一行：它补的是「查询键」，跟净值拿到没、规则齐不齐都是两件事。
       同样先报该被看到的那句 —— 「多个候选、认不准就不写」和「被拦下」不是坏消息，
       是需要用户自己填的消息，埋在最后一行就等于没说。 */
    const regHard = l => /多个登记编码|对不上|没查到|拦下|超时|用不了|形态/.test(l);
    const regShown = regNotes.filter(regHard).concat(regNotes.filter(l => !regHard(l))).slice(0, 3);
    getMANUAL().reg = regShown.length
      ? regShown.join(" ｜ ") + (regNotes.length - regShown.length > 0
        ? ` ｜ 另有 ${regNotes.length - regShown.length} 只没逐条列出，补齐的编码就写在该产品的「登记编码」栏` : "")
      : "";
    /* 资产净值那一行单独说：补齐没补齐与净值拿到没是两件事（v84 三类口径同源）。
       「已补齐」这种顺利的一折不占版面，只在真出事（类别对不上/单位/没披露）时点名。 */
    const assetHard = l => /对不上|没披露|不猜单位|没有产品代码|手工值/.test(l);
    const assetShown = assetNotes.filter(assetHard).concat(assetNotes.filter(l => !assetHard(l))).slice(0, 3);
    getMANUAL().asset = assetShown.length
      ? assetShown.join(" ｜ ") + (assetNotes.length - assetShown.length > 0
        ? ` ｜ 另有 ${assetNotes.length - assetShown.length} 只没逐条列出，规模写在各产品详情页那一栏` : "")
      : "";
    saveManual(); renderManBox();
    /* 本机抓取也写一份与云端相同结构的 lastFetch：
       告警条、产品详情里的「最新净值取自…」、上次抓取时间都复用云端那套展示，
       不新增界面。没有新增净值时不标脏，避免每 3 分钟白推一次 GitHub。 */
    getData().settings = getData().settings || {};
    /* v106：把本轮逐源耗时并进 settings.fetchStats（滚动 20 轮）。
       只在这里合并一次，落盘交给下面既有的两条路：added>0 → saveLocal（标脏，下次推送
       顺手带走）；added===0 → 裸写 localStorage（不标脏，不给 GitHub 添无谓提交）。
       统计不参与任何抓取决策 —— 阈值等这份分布出来再定（第 2 期）。 */
    const _stats = navStatsPush(getData().settings.fetchStats,
      { t: t0, n: list.length, ms: msBySrc, err: errBySrc, tmo: tmoBySrc, seen: seenBySrc });
    /* 一条样本都没收到就别往账本里塞空壳（首轮全失败时会出现这种轮次） */
    if (_stats !== getData().settings.fetchStats && (_stats.rounds || []).length) {
      getData().settings.fetchStats = _stats;
    }
    getData().settings.lastFetch = {
      time: stampOf(Date.now()), source: "app", total: list.length,
      /* v82 · Q8：`time` 是设备本地串（显示用），`t` 是 epoch 毫秒（判新旧用）。
         没有 t 的时候，本机 22:02 会盖掉云端 20:00Z 那条更晚的记录 —— 两侧不同钟，
         字符串比大小在 8 小时窗口内必然倒置。合并判据见 js/domain/sync.js:stampMs。 */
      t: Date.now(),
      ok: list.length - fail, fail: fail, items: fails.slice(0, 8),
      sig: fails.map(s => s.slice(0, 40)).join("|"), products: srcMap
    };
    /* v165 任务二②：记录本轮参与抓取的产品时刻，供下次自动轮询对安静产品降频 */
    try {
      const nowMs = Date.now();
      for (const p of list) lastFetchAt[p && p.id] = nowMs;
      localStorage.setItem(FETCH_AT_LS, JSON.stringify(lastFetchAt));
    } catch (e) { }
    if (added) saveLocal();
    else { try { localStorage.setItem(LS_DATA, JSON.stringify(getData())); } catch (e) { } }
    if (added) autoPush();
    /* v165 任务二①⑤：健康度降级提示 + 失败降噪。
       失败签名与上次相同就不再重复 toast 失败（每 3 分钟一轮的噪音来源）；
       失败集合一变（签名不同）立即提示。降级源名只在签名变化时附带一次。 */
    const failSig = fails.map(s => s.slice(0, 40)).join("|");
    let prevSig = "";
    try { prevSig = localStorage.getItem("licai.fetchLastSig") || ""; } catch (e) { }
    const newFail = failSig !== prevSig;
    try { localStorage.setItem("licai.fetchLastSig", failSig); } catch (e) { }
    let msg = added ? `本机抓取完成：新增 ${added} 条净值` : `本机抓取完成：暂无新净值`;
    if (fail) {
      msg += newFail ? `（${fail} 只失败）` : `（${fail} 只失败，与上轮相同）`;
    }
    if (deferred.length) msg += ` · ${deferred.length} 只安静产品已降频跳过`;
    if (healthPlan && healthPlan.circuits.length && newFail) {
      msg += ` · 病态源本轮降级：${healthPlan.circuits.join("/")}`;
    }
    toast(msg, 5200);
    if (aixErr && withAixhub) {
      const dead = /401|登录已失效|token|unauthor/i.test(aixErr);
      const perm = /403|会员|权限/.test(aixErr);
      toast(dead ? "秒讯登录已失效，请到「设置 → 秒讯」重新登录（不影响官网抓取）"
        : perm ? "秒讯会员/权限异常，请到秒讯确认会员状态（不影响官网抓取）"
          : "秒讯这次没取到：" + aixErr.slice(0, 60), 6000);
      if (dead) {
        /* 登录态的值在加密区里，页面手里没有：清就得让原生侧来清（顺手删历史明文键） */
        try { if (window.NativeNav && typeof window.NativeNav.aixhubClear === "function") window.NativeNav.aixhubClear(); } catch (e) { }
        aixhubPurgeLegacy();
        lsDel(AIX_LS.lic); lsDel(AIX_LS.at);
        renderAixhub();
      }
    }
    if (lgmErr && withLedgerme) {
      const dead = /401|Cookie|登录|失效|unauthor/i.test(lgmErr);
      toast(dead ? "净值账本 Cookie 已失效，请到「设置 → 净值账本」更新（不影响官网抓取）"
        : "净值账本这次没取到：" + lgmErr.slice(0, 60), 6000);
      if (dead) {
        /* 失效的那一份在加密区里，页面只能请原生侧清；本机缓存的身份快照顺手抹掉。 */
        ledgermeClearNative();
        ledgermePurgeLegacy();
        lsDel(LGM_LS.user); lsDel(LGM_LS.name); lsDel(LGM_LS.at); lsDel(LGM_LS.chk);
        renderLedgerme();
      }
    }
  } finally {
    _nativeBusy = false;
    if (btn) { btn.disabled = false; btn.textContent = "⚡ 立即抓取"; }
  }
}
/* App 启动 / 回到前台 / 页面可见时调用。节流按「有没有追上昨天」自适应：
   全部产品都已披露到昨天 → 30 分钟一次；只要有一只还落后 → 3 分钟一次。
   公开披露一更新就能在几分钟内落库，不必等用户手动点「立即抓取」。
   force=true 用于启动/升级后的首次抓取，只留 60 秒防抖。 */
window.__nativeAutoFetch = function (force) {
  if (!nativeFetchAvailable()) return;
  if (!getData().products || !getData().products.length) return;
  if (_nativeBusy) return;
  const now = Date.now();
  const last = Number(localStorage.getItem("licai.nativeFetchAt") || 0);
  const y = stampOf(now - 86400000).slice(0, 10);
  let behind = false;
  for (const p of getData().products) {
    if (!fetchStatus(p).ok) continue;
    const l = latestNav(p);
    if (!l || l[0] < y) { behind = true; break; }
  }
  const wait = force ? 60000 : (behind ? 3 * 60000 : 30 * 60000);
  if (now - last < wait) return;
  nativeFetchAll();
};

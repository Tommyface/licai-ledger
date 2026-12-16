/* P1-W1 · 收益计算核心（从 app.js「收益计算核心」分区整块迁出）。
 *
 * 这里只做「把数据算成收益/持仓」这一件事，逐字沿用 app.js 原实现：
 * T+1 确认口径、逐披露日加权的区间收益、持仓三层汇总（在持/在途/已清仓）。
 * 纯算法本体此前已在 js/domain/position.js / monthly.js / calendar.js / nav.js，
 * 本模块是「吃 DATA 的编排薄壳」——DATA / POS_VER 从 store.js import live binding，
 * 与 app.js 读同一份，函数体与断言锚点逐字不变（web-source.mjs 的 FN_OWNER 已登记归属）。
 *
 * 依赖方向：本模块 → store / position / calendar / nav / monthly / util，都是单向；
 * app.js 反向 import 本模块的 12 个函数，函数名与调用点零改动。 */
import { DATA, POS_VER } from "./../core/store.js";
import { sharesOn as sharesOnWith, hasAnyTrade as hasAnyTradeIn,
  computePosition } from "./position.js";
import { configureCalendar, tradeDaysBetween } from "./calendar.js";
import { latestNav, navAt, navSeries } from "./nav.js";
import { monthBounds, productMonthDays, marketOn as marketOnAt } from "./monthly.js";
import { today, pad } from "./../core/util.js";

/* ---------- 确认口径（T+1）----------
   理财产品申购/赎回都是「T 日申请、T+1 日确认」，确认日之前份额未到账：
     · 不计入持仓份额与市值
     · 不产生收益
   所以凡是要「结算到某一天为止」的地方，都不能直接用 position().shares（那是今天的），
   要用 sharesOn(p, date) —— 否则历史日历/区间收益会拿今天的份额去乘过去的净值差。 */

/* 兼容旧调用签名：交易列表统一取 DATA.trades（纯函数实现在 js/domain/position.js）。
   保留这层薄壳，日历/区间收益/明细等 40+ 处调用点不用逐个改参数。 */
export function sharesOn(p, date) { return sharesOnWith(p, DATA.trades, date); }
export function hasAnyTrade(p) { return hasAnyTradeIn(p, DATA.trades); }

/* 日历以代码内置数据为准，云端 settings.tradeCal 可以补年 / 改截止时间：
   国务院一般 11 月才发下一年的安排，把新一年写进数据文件就不用重发 APK。
   拉取、导入、启动后都重新合并一次（只增改，不会清掉内置年份）。 */
export function applyCalendarConfig() {
  configureCalendar(DATA.settings && DATA.settings.tradeCal);
}

/* 净值滞后（按交易日）：最新净值披露日之后又过了几个交易日。
   ≥2 个交易日还没新净值才算「滞后」——披露当天与前一个交易日之间属于正常等待，
   长假期间也不算（自然日口径会在国庆/春节误报一堆）。 */
export function navStaleInfo(p) {
  const l = latestNav(p);
  if (!l) return null;
  const lag = tradeDaysBetween(l[0], today());
  return lag >= 2 ? { lag, date: l[0] } : null;
}

/* 该日是否有任一产品披露了净值。
   用来区分「未披露」（无数据，不该显示成 0）与「收益为 0」（有净值但持平）。 */
export function dayDisclosed(date) {
  return DATA.products.some(p => {
    const v = navAt(p, date);
    return v !== undefined && v !== null && v !== "";
  });
}

/* 某产品当前持仓：份额、成本（成本法：加权平均）
   确认口径：只有确认日 <= 今天的买入才计入 shares/cost；
   确认日 > 今天的买入进 pendingShares/pendingAmount（在途），不计息、不显示市值。
   算法本体在 js/domain/position.js（纯函数 computePosition）；这里只保留缓存。 */
/* position 结果缓存（v32 P1-3）：渲染热路径每轮反复调 position/portfolio，
   全量重算 O(产品×交易)。以「数据版本号 + 当天日期」为键 ——
   任何 saveLocal 都会 bump POS_VER；跨天由 day 比对自动失效。 */
const _posCache = new Map();
export function position(p) {
  const td = today();
  const _ck = _posCache.get(p.id);
  if (_ck && _ck.ver === POS_VER && _ck.day === td) return _ck.pos;
  const pos = computePosition(p, DATA.trades, td);
  _posCache.set(p.id, { ver: POS_VER, day: td, pos: pos });
  return pos;
}

/* 全仓汇总（三态）
   持仓中：已有确认份额（或已产生已实现收益）
   在途：  有买入但一份都未确认（T+1），不计入总额
   已清仓：份额归零但留下过交易 —— 单独归档，别让它从账本里消失 */
export function portfolio() {
  const all = DATA.products.map(p => ({ p, pos: position(p) }));
  const rows = all.filter(r => r.pos.shares > 0);
  const pendingRows = all.filter(r => r.pos.inTransit);
  const closedRows = all.filter(r => r.pos.shares <= 0 && !r.pos.inTransit && hasAnyTrade(r.p));
  const totalAsset = rows.reduce((s, r) => s + r.pos.market, 0);
  const totalCost = rows.reduce((s, r) => s + r.pos.cost, 0);
  const totalPending = pendingRows.reduce((s, r) => s + r.pos.pendingAmount, 0);
  /* v129：累计已实现必须与持仓计算同源（computePosition 按 T 日结算净值现算），
     不能再累加交易对象上写死的 t.realized —— 那个值在 T 日净值披露后不会回冲，
     正是「赎回 295.84 / 银行实到 283.79」对不上的原因。 */
  const totalRealized = all.reduce((s, r) => s + r.pos.realized, 0);
  return { rows, pendingRows, closedRows, totalAsset, totalCost, totalPending, totalRealized };
}

/* 区间收益（#19 口径，2026-09-15）：逐披露日加权 ——
   每个披露日用「截至当日已确认份额」× 当日净值差，与日历 dayProfit 完全同口径。
   旧实现用「区间末份额 × 整段净值差」：月中买入会把建仓前涨幅算给它（虚高）、
   月中卖出漏计已卖份额段（虚低），且与日历逐日加总不一致。
   区间边界：算 (fromDate, toDate] 内的披露日（fromDate 当日净值作基准不计入）。 */
export function periodProfit(fromDate, toDate) {
  let s = 0;
  for (const p of DATA.products) {
    const s0 = navSeries(p);
    for (let i = 1; i < s0.length; i++) {
      const d = s0[i][0];
      if (d <= fromDate || d > toDate) continue;
      const sh = sharesOn(p, d);
      if (sh > 0) s += sh * (Number(s0[i][1]) - Number(s0[i - 1][1]));
    }
  }
  return s;
}
/* 某一天的收益：仅当该日「有净值更新」时才计入（以净值日期为准）。
   避免周末/节假日把上一个交易日的收益重复显示。
   份额取「截至该日已确认的份额」—— 申购确认前不该凭空生息。 */
export function dayProfit(date) {
  let s = 0;
  for (const p of DATA.products) {
    const sh = sharesOn(p, date);
    if (sh <= 0) continue;
    const s0 = navSeries(p);
    /* 找到净值日期恰好等于 date 的那条；没有则该日无收益 */
    const idx = s0.findIndex(x => x[0] === date);
    if (idx <= 0) continue;
    s += sh * (Number(s0[idx][1]) - Number(s0[idx - 1][1]));
  }
  return s;
}
/* 某自然月收益（#19 口径，2026-09-15）：该月每个披露日的日收益加总
   （当日已确认份额 × 净值差），与日历逐日加总完全一致。
   v55 起这条循环本体搬到 js/domain/monthly.js 的 productMonthDays ——
   首页那两格「本月 / 上月收益」与资产月报的月收益必须是同一个数，
   两处各写一遍迟早会算出两个版本（用户拿它对银行 App 的账）。 */
export function monthProfit(y, m) {
  const b = monthBounds(y, m);
  let s = 0;
  for (const p of DATA.products) {
    for (const [, v] of productMonthDays(p, DATA.trades, b.first, b.last)) s += v;
  }
  return s;
}

/* 某日的组合市值（截至该日已确认份额 × 该日最近净值）—— 年化分母用，
   不能拿今天的市值去折算历史月份（当月加仓会把上月年化压低）。
   本体同样搬进 monthly.js，首页年化与月报年化的分母从此是同一句话。 */
export function marketOn(endDate) { return marketOnAt(DATA.products, DATA.trades, endDate); }

/* 组合年化（本月/上月）：区间收益 / 该月末市值 × 365 / 在册天数 */
export function annualize(profit, y, m) {
  const cur = new Date();
  const isCur = cur.getMonth() + 1 === m && cur.getFullYear() === y;
  const end = isCur ? today()
    : `${y}-${pad(m)}-${pad(new Date(y, m, 0).getDate())}`;
  const denom = marketOn(end);
  const days = isCur ? Math.max(cur.getDate(), 1) : new Date(y, m, 0).getDate();
  if (denom <= 0 || days <= 0) return 0;
  return (profit / denom) * 365 / days;
}

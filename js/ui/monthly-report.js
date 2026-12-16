// @ts-check
/* 资产月报渲染层（B9 · T3 从 app.js 原样拆出）
   ------------------------------------------------------------
   算钱的部分全部在 js/domain/monthly.js，这里有且只有「把结果拼成一张报告弹层」。
   数字一律走 shown() / tone()；隐藏开关打开时整月盈亏不许漏在弹层上。
   svgChart 由 app.js 注入，DATA / UI 用 getter 注入（DATA 会被重新赋值，
   不能把对象本体闭包进来；UI.repY/repM 是原地修改，要拿同一个引用）。 */
import { maskMoney, maskTone, esc, money, signMoney, pct, today } from "../core/util.js";
import { monthList, monthReport, profitShares } from "../domain/monthly.js";
import { settleLedger } from "../domain/position.js";
import { openSheet } from "./sheet.js";
/* B10-EXT-W2：DATA 状态本体在 store.js，getData 改为读 live binding（保留包装名，调用点零改动）。 */
import * as store from "../core/store.js";
const getData = () => store.DATA;
let getUI = () => ({});
/** @type {(dates: string[], vals: number[], ov: unknown, fmt?: (v: number) => string) => string} */
let svgChart = () => "";

/** app.js 启动时注入一次：svgChart + UI 的 getter（DATA 已改读 store）。 */
export function configureMonthlyView(cfg = {}) {
  if (typeof cfg.getUI === "function") getUI = cfg.getUI;
  if (typeof cfg.svgChart === "function") svgChart = cfg.svgChart;
}

/* 金额/涨跌色的唯一出口口径与 app.js 完全一致：隐藏标志每次现取，不缓存旧 DATA。 */
const shown = (text) => maskMoney(getData().settings.hideAmount, text);
const tone = (v) => maskTone(getData().settings.hideAmount, v);

/* ============================================================
   资产月报（v55）
   ------------------------------------------------------------
   算钱的部分全部在 js/domain/monthly.js（每一条口径都有 tests/monthly.test.mjs 盯着），
   这里只负责把结果拼成一张报告弹层。三件事写在前面：
     · 数字一律走 shown() / tone()。「隐藏」是按给旁边的人看时按的，
       报告里任何一处明文，等于把整月盈亏摆在大屏上。
     · 图上的坐标文字也是数字：格式化函数由这里传进 svgChart / svgDonut，
       画图的两个函数自己不认识钱，遮蔽与否只由渲染层决定。
     · 翻月份就重算整月，不做缓存。monthReport 只扫净值序列，一次几十毫秒；
       缓存换来的是「编辑完交易，报告还停在旧数」这种更难解释的现象。
   ============================================================ */
/* 环形配色：品牌紫打头，其余按「能分开、不刺眼」排。
   机构数量超过 8 家时循环复用（此时每一环旁边都有文字图例，不会认错）。 */
export const REP_COLORS = ["#5b5bd6", "#f0a020", "#1a9e6a", "#e8474f", "#8b6fd6", "#5aa8e0", "#c9a227", "#9aa0bb"];

/* 打开报告时默认落在哪个月、入口提示报哪个月：倒着找最近一个「有收益变动」的月份。
   当月刚开头、净值还没披露时，落回当月只会显示一份全 0 的表 —— 那正是该看上月的时候。
   一个月都没变动（新设备、整年挂零）才落回当月，界面总得有个起点。 */
export function repLatest() {
  const DATA = getData();
  const now = new Date();
  const td = today();
  const list = monthList(DATA.products, now.getFullYear(), now.getMonth() + 1);
  let cur = null;
  for (const ym of list) {
    const r = monthReport(DATA.products, DATA.trades, Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), td,
      settleLedger(DATA.products, DATA.trades, td));
    if (!cur) cur = r;
    if (r.profit) return r;
  }
  return cur;
}

/* 入口下面那行提示：月份 + 月收益 + 月年化，一眼看出这个月有没有必要点开。
   逐字段走 shown()：整串一起遮会把月份也变星号，看不出是「没数据」还是「已隐藏」。 */
export function monthlyHintText() {
  const r = repLatest();
  if (!r || (!r.profit && !r.assetEnd)) return "还没有可报告的月份";
  const lab = `${r.y}年${r.m}月${r.isCurrent ? "（本月）" : ""}`;
  return `${lab} ${shown(signMoney(r.profit))} · 月年化 ${shown(pct(r.annual))}`;
}

export function openMonthly() {
  const UI = getUI();
  if (!UI.repY) {
    const r = repLatest();
    const now = new Date();
    UI.repY = r ? r.y : now.getFullYear();
    UI.repM = r ? r.m : now.getMonth() + 1;
  }
  renderMonthly();
}
export function setRepMonth(btn, ym) {
  const UI = getUI();
  if (btn) { btn.parentElement.querySelectorAll("button").forEach(b => b.classList.remove("on")); btn.classList.add("on"); }
  UI.repY = Number(ym.slice(0, 4)); UI.repM = Number(ym.slice(5, 7));
  renderMonthly();
}

/* 环形图。中心两行文字由调用方传进来（已经 shown() 处理过），这个函数只做排版。
   每段是一条 stroke-dasharray 圆弧：圆周长 × 占比 = 段长，offset 累加负位移 = 起点。 */
export function svgDonut(parts, top, val) {
  const S = 116, C = S / 2, R = 44, SW = 16;
  const circ = 2 * Math.PI * R;
  let g = `<svg viewBox="0 0 ${S} ${S}" role="img" style="display:block">`;
  g += `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="var(--track)" stroke-width="${SW}"/>`;
  let off = 0;
  for (const p of parts) {
    const len = Math.max(0, Math.min(1, p.share)) * circ;
    if (len < 0.2) continue;                    /* 小于 0.2 单位的弧画出来只是一条缝，不画 */
    g += `<circle cx="${C}" cy="${C}" r="${R}" fill="none" stroke="${p.color}" stroke-width="${SW}"`
      + ` stroke-dasharray="${len.toFixed(1)} ${(circ - len).toFixed(1)}"`
      + ` stroke-dashoffset="${(-off).toFixed(1)}" transform="rotate(-90 ${C} ${C})"/>`;
    off += len;
  }
  g += `<text x="${C}" y="${C - 4}" text-anchor="middle" font-size="10" fill="#9aa0bb">${esc(top)}</text>`;
  g += `<text x="${C}" y="${C + 12}" text-anchor="middle" font-size="14" font-weight="700" fill="#1c2033">${esc(val)}</text>`;
  return g + `</svg>`;
}

export function renderMonthly() {
  const DATA = getData();
  const UI = getUI();
  const now = new Date();
  const nowY = now.getFullYear(), nowM = now.getMonth() + 1;
  const td = today();
  const y = UI.repY || nowY, m = UI.repM || nowM;
  const r = monthReport(DATA.products, DATA.trades, y, m, td,
    settleLedger(DATA.products, DATA.trades, td));
  const list = monthList(DATA.products, nowY, nowM);
  const ym = `${y}-${m < 10 ? "0" + m : m}`;

  /* 收益构成条：v56 起按产品列（用户要看的是「具体哪只在赚/在亏」，机构名降成副标题）。
     长度按 |profit| 归一，正负用颜色区分（红涨绿跌与本 App 一致）。
     名字与条子分两行：产品名长短没有边界，单行截断会把「招睿日开三个月」和
     「招睿日开三个月滚动持有1号固收类理财计划」截成同一个样子，反而认不出是谁。 */
  const pShares = profitShares(r.byProd);
  const maxAbs = r.byProd.reduce((mx, x) => Math.max(mx, Math.abs(x.profit)), 0);   /* 最长的那根当 100% */
  const bars = r.byProd.map((x, i) => {
    /* 副标题只补「名字里没说出来的部分」：产品名通常已经带机构名（招银理财招睿…），
       再跟一遍就是噪声；期末没市值则必须标出来，否则看不出它为什么不在资产构成里。 */
    const bits = [];
    if (x.inst && x.label.indexOf(x.inst) < 0) bits.push(x.inst);
    if (!x.asset) bits.push("期末已清仓");
    const sub = bits.length ? `<i>${esc(bits.join(" · "))}</i>` : "";
    return `
    <div class="mbar">
      <div class="top">
        <div class="nm" title="${esc(x.label)}">${esc(x.label)}${sub}</div>
        <div class="vv"><span class="${tone(x.profit)}">${shown(signMoney(x.profit))}</span><i>${shown(pct(pShares[i]))}</i></div>
      </div>
      <div class="tr"><div class="fl ${tone(x.profit)}" style="width:${maxAbs > 0 ? (Math.abs(x.profit) / maxAbs * 100).toFixed(1) : 0}%"></div></div>
    </div>`;
  }).join("");

  /* 资产构成环：只画有市值的机构，合计写在圆心 */
  const parts = r.byInst.filter(x => x.asset > 0)
    .map((x, i) => ({ label: x.label, share: x.share, color: REP_COLORS[i % REP_COLORS.length] }));
  const legend = parts.map(p => `
    <div class="r"><i style="background:${p.color}"></i><span class="n" title="${esc(p.label)}">${esc(p.label)}</span>
      <span class="p">${shown((p.share * 100).toFixed(1) + "%")}</span></div>`).join("");

  /* 累计收益曲线：把 1 号 0 元作为起点，月份看起来是「从 0 涨到多少」而不是凭空一段线 */
  const cDates = [r.first], cVals = [0];
  for (const [d, v] of r.cum) { cDates.push(d); cVals.push(v); }
  if (!r.cum.length) { cDates.push(r.end); cVals.push(0); }

  openSheet(`<div class="sheet-t"><h3>资产月报</h3><button class="x" onclick="closeSheet()">✕</button></div>
    <div class="chips" style="margin:0 0 12px">
      ${list.map(k => `<button class="chip${k === ym ? " on" : ""}" onclick="setRepMonth(this,'${k}')">${k.slice(0, 4)}年${Number(k.slice(5, 7))}月</button>`).join("")}
    </div>
    <div class="sum-head">
      <div class="big ${tone(r.profit)}">${shown(signMoney(r.profit))}</div>
      <div class="sub"><span class="rate ${tone(r.annual)}">${shown(pct(r.annual))}</span> 月年化 · ${r.m}月${r.isCurrent ? "进行中" : "整月"}</div>
      <div class="cap" style="text-align:center;margin-top:5px">${r.first} ~ ${r.end} · 共 ${r.days} 天</div>
    </div>
    <div class="grid2">
      <div class="stat"><div class="l">月资产变动</div><div class="v ${tone(r.change)}">${shown(signMoney(r.change))}</div><div class="cap">期末市值 − 期初市值</div></div>
      <div class="stat"><div class="l">期末资产</div><div class="v">${shown(money(r.assetEnd))}</div><div class="cap">${r.isCurrent ? "按最新披露净值" : `${r.m}月末市值`}</div></div>
      <div class="stat"><div class="l">净投入</div><div class="v ${tone(r.netInflow)}">${shown(signMoney(r.netInflow))}</div><div class="cap">买入 − 赎回到账 · 按确认日归月</div></div>
      <div class="stat"><div class="l">持有明细</div><div class="v">${r.holdN}</div><div class="cap">${r.best ? "本月表现最好：" + esc(r.best.name) : "本月无收益变动"}</div></div>
    </div>

    <div class="card-t" style="margin:16px 0 6px"><h2 style="font-size:14px">累计收益走势</h2><span class="hint">单位：元</span></div>
    <div class="chart-wrap">${svgChart(cDates, cVals, null, v => shown(Math.round(v).toLocaleString("zh-CN")))}</div>

    <div class="card-t" style="margin:16px 0 6px"><h2 style="font-size:14px">收益构成</h2><span class="hint">按产品 · 当月有变动的 ${r.byProd.length} 只</span></div>
    ${r.byProd.length ? bars : `<div class="cap">这个月没有任何收益变动。</div>`}

    <div class="card-t" style="margin:16px 0 6px"><h2 style="font-size:14px">资产构成</h2><span class="hint">${r.holdN} 只持仓 / ${parts.length} 家机构</span></div>
    ${parts.length ? `<div class="donut">${svgDonut(parts, "期末资产", shown(money(r.assetEnd)))}<div class="dlegend">${legend}</div></div>`
      : `<div class="cap">期末没有持仓市值，画不出构成。</div>`}

    <div class="card-t" style="margin:16px 0 6px"><h2 style="font-size:14px">交易小结</h2></div>
    <div class="mline"><span>买入</span><b>${r.buyN} 笔 · ${shown(money(r.buyAmt))} 元</b></div>
    <div class="mline"><span>赎回</span><b>${r.sellN} 笔 · 到账 ${shown(money(r.sellAmt))} 元</b></div>
    <div class="mline"><span>赎回结算收益</span><b class="${tone(r.realized)}">${shown(signMoney(r.realized))}</b></div>
    <div class="mline"><span>期初 → 期末</span><b>${shown(money(r.assetStart))} → ${shown(money(r.assetEnd))}</b></div>

    <div class="cap" style="margin-top:14px">
      月收益 = 逐日「当日已确认份额 × 净值差」之和，未披露日不做均摊，在途份额不计息；
      月年化 = 月收益 ÷ 期末市值 × 365 ÷ 当月天数，本金天数加权，为本工具折算口径、非机构披露；
      资产变动 = 期末市值 − 期初市值，它与「净投入 + 月收益」往往有小额出入：净投入按成交金额登记、
      份额只保留两位小数，市值按期末披露净值折算，申购与赎回各自还会带进确认日当天的净值差。
      收益构成按产品列示（名字里没带机构时副标题补上机构，标「期末已清仓」的当月仍产生过收益），资产构成按机构汇总；
      持仓与收益均来自个人记账，以官方披露为准，不构成投资建议。
    </div>`);
}

/* B10-T1：收益计算纯函数簇（从 app.js 整块迁出，函数体与注释逐字未改）。
   静态依赖：parseDate / pad / dayDiff（js/core/util.js）、navSeries（js/domain/nav.js）。
   产品详情的 PROD_RANGES / PROD_OVS 常量与渲染层仍留 app.js —— 这里只算数，不碰界面。 */
import { parseDate, pad, dayDiff } from "../core/util.js";
import { navSeries } from "./nav.js";

/* YYYY-MM-DD ± days（自然日），返回同格式 */
export function dateShift(ymd, days) {
  const d = parseDate(ymd);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
/* N 日年化序列（与净值序列等长对齐；基准 = N 个自然日前最近的一条披露净值。
   旧实现按「前 N 条披露」回退，工作日披露下 7 条 ≈ 9-10 天再 ÷7，年化系统性高估
   约 30% —— 2026-09-15 审查修正为自然日锚定。样本不足处 null，绝不伪造。） */
export function annualNArr(dates, vals, n) {
  return vals.map((v, i) => {
    if (i < n) return null;
    const bd = dateShift(dates[i], -n);
    let base = null;
    for (let j = i; j >= 0; j--) {
      if (dates[j] <= bd) { base = Number(vals[j]); break; }
    }
    return base > 0 ? (v / base - 1) / n * 365 : null;
  });
}
/* 一组净值指标（全部与 vals 等长对齐） */
export function navStats(p) {
  const s = navSeries(p);
  const dates = s.map(x => x[0]);
  const vals = s.map(x => Number(x[1]));
  /* v68 口径变更（用户定）：万份收益 = (今 − 上一披露日) × 10000，整段累计，不按自然日摊平。
     理由是可对账：万收 × 份额 ÷ 10000 恒等于当日盈亏，详情页、收益明细、盈亏三处一把尺子；
     旧口径摊平之后谁都对不上谁（诚享7天29号 2026-11-02：摊平 −3.8967 / 明细 −11.53 / 盈亏 −80.92）。
     ★ 代价照实写：跨周末或长假的那一格含整段涨跌，周一的万收是几天累计 —— 这是选择，不是遗漏。
     gap 把间隔自然日数一起带出去，屏上必须写明本段几天，不许让人以为是一天的数。 */
  const wan = vals.map((v, i) => (i === 0 ? null : (v - Number(vals[i - 1])) * 10000));
  const gap = dates.map((d, i) => (i === 0 ? null : Math.max(dayDiff(dates[i - 1], d), 1)));
  return { dates, vals, wan, gap, a7: annualNArr(dates, vals, 7), a14: annualNArr(dates, vals, 14), a30: annualNArr(dates, vals, 30) };
}
/* 成立以来年化（单一数值） */
export function sinceAnnual(stats) {
  const { dates, vals } = stats;
  if (vals.length < 2) return null;
  const a = Number(vals[0]), b = Number(vals[vals.length - 1]);
  const days = dayDiff(dates[0], dates[dates.length - 1]);
  if (!(a > 0) || days <= 0) return null;
  return (b / a - 1) / days * 365;
}
/* 末位有效值（叠加指标可能末端为 null） */
export function lastNum(arr) {
  for (let i = arr.length - 1; i >= 0; i--) if (arr[i] !== null && isFinite(arr[i])) return arr[i];
  return null;
}

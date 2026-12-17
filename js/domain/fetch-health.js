// @ts-check
/* v165 任务二①：源健康度模型（纯函数，零 DOM/零 IO，node --test 直接跑）。
   输入是 navStatsSummary(stats) 的逐源分布 [{src,n,p50,p95,tmoRate,err,seen}]，
   产出三件事供 nativeFetchAll 决策：
     1) rankSources   —— 动态排序：健康分小的快源排前面，先出结果；
     2) shouldCircuit —— 熔断：连续多轮超时率过高的源本轮降级（只降级不永久禁用，
                          下轮半开探测兜底，符合 §5 建议 2）；
     3) calcBudget    —— 预算：max(P95 × 系数, 下限)，慢源给足、快源收紧。
   冷启动（无历史统计）一律走保守兜底：不熔断、用默认预算、顺序不变。

   健康分 health(src)：越小越健康。
     score = wTmo·tmoRate + wErr·errRate + wMs·(p95 / MS_SCALE)
   三个权重/量纲都是经验起点，后续用真实 fetchStats 分布校准；不写死在决策点。 */

/** 默认参数（可被注入覆盖，便于用真实分布校准而不改调用点） */
export const HEALTH_DEFAULT = {
  wTmo: 0.5,        // 超时率权重（seen 为 0 时 tmoRate=0）
  wErr: 0.4,        // 其它失败率权重
  wMs: 0.3,         // 耗时权重
  msScale: 8000,    // p95 归一化尺度：8s 记满 1.0
  circuitTmoRate: 0.6,  // 超时率 ≥ 0.6 视为病态
  circuitMinSeen: 4,    // 参与次数不足不熔断（样本太少）
  budgetFactor: 1.5,    // 预算 = p95 × 1.5
  budgetMinMs: 12000,   // 预算下限（快源也不给低于 12s）
  budgetMaxMs: 90000,   // 预算上限（徽银这类翻页长任务封顶）
};

/** 健康分：越小越健康；输入是 navStatsSummary 的一条。 */
export function healthScore(s, cfg) {
  const c = Object.assign({}, HEALTH_DEFAULT, cfg || {});
  if (!s) return 0;
  const seen = Math.max(0, Number(s.seen) || 0);
  const tmoRate = Number(s.tmoRate) || 0;
  const errRate = seen ? (Number(s.err) || 0) / seen : 0;
  const p95 = Math.max(0, Number(s.p95) || 0);
  const msPart = p95 / Math.max(1, c.msScale);
  const raw = c.wTmo * tmoRate + c.wErr * errRate + c.wMs * msPart;
  return Math.round(raw * 1000) / 1000;  // 千分位取整，避免浮点噪声进决策
}

/**
 * 动态排序：返回按健康分升序排列的源名数组。
 * summary 里没有的源（本轮首次出现）排在有历史的源之后但保持原有相对顺序——
 * 冷启动不给它们贴「健康」标签，只是不垫底惩罚。
 * @param {any[]} summary navStatsSummary(stats)
 * @param {string[]} allSrc 本轮所有源名
 */
export function rankSources(summary, allSrc, cfg) {
  const list = Array.isArray(allSrc) ? allSrc.slice() : [];
  const byName = new Map();
  for (const s of (Array.isArray(summary) ? summary : [])) if (s && s.src) byName.set(s.src, s);
  const scored = list.map((name, i) => {
    const s = byName.get(name);
    return { name, i, known: !!s, score: s ? healthScore(s, cfg) : 0 };
  });
  scored.sort((a, b) => {
    if (a.known !== b.known) return a.known ? -1 : 1;  // 有历史的优先
    if (a.known && a.score !== b.score) return a.score - b.score;
    return a.i - b.i;  // 稳定排序：同分保持原序
  });
  return scored.map(x => x.name);
}

/**
 * 熔断判断：仅当样本足够(seen>=min)且超时率≥阈值时为 true（本轮降级跳过）。
 * 只降级不永久禁用——调用方每轮都会重算，下轮若恢复即自动半开，无需显式状态机。
 */
export function shouldCircuit(s, cfg) {
  const c = Object.assign({}, HEALTH_DEFAULT, cfg || {});
  if (!s) return false;
  if ((Number(s.seen) || 0) < c.circuitMinSeen) return false;
  return (Number(s.tmoRate) || 0) >= c.circuitTmoRate;
}

/**
 * 单源超时预算（毫秒）：max(p95 × factor, 下限)，封顶上限。
 * 无样本（冷启动）返回 null，调用方用注入的 SOURCE_BUDGET 默认值。
 */
export function calcBudget(s, cfg) {
  const c = Object.assign({}, HEALTH_DEFAULT, cfg || {});
  if (!s || (Number(s.n) || 0) < 1) return null;
  const p95 = Math.max(0, Number(s.p95) || 0);
  const raw = p95 * c.budgetFactor;
  return Math.round(Math.min(c.budgetMaxMs, Math.max(c.budgetMinMs, raw)));
}

/**
 * 汇总决策（一次性给 nativeFetchAll 用）：
 *   { order, circuits, budgets, degraded }
 *   order    : 排序后的源名
 *   circuits : 本轮建议降级的源名集合
 *   budgets  : {src: ms} 有样本的源预算
 */
export function fetchPlan(summary, allSrc, cfg) {
  const summaries = Array.isArray(summary) ? summary : [];
  const byName = new Map();
  for (const s of summaries) if (s && s.src) byName.set(s.src, s);
  const circuits = [], budgets = {};
  for (const name of (Array.isArray(allSrc) ? allSrc : [])) {
    const s = byName.get(name);
    if (!s) continue;
    if (shouldCircuit(s, cfg)) circuits.push(name);
    const b = calcBudget(s, cfg);
    if (b != null) budgets[name] = b;
  }
  return { order: rankSources(summaries, allSrc, cfg), circuits, budgets,
    degraded: circuits.slice() };
}

// @ts-check
/* v165 任务二②：产品披露活跃度分层（纯函数，零 DOM/零 IO）。
   目的：把「每天披露净值」的活跃产品和「一周/一月才披露一次」的安静产品分开，
   活跃产品沿用 3 分钟自适应；安静产品每日 1–2 次即可（与云端每日 3 次对齐），
   避免每 3 分钟 × 每只产品 × 多源的请求量随产品数线性膨胀。

   判据只看本机已有的 navHistory（不新增数据文件、不猜净值）：
     近 LOOKBACK_DAYS 天里，披露条目数 >= ACTIVE_MIN → active；否则 quiet。
   冷启动（无 navHistory）→ active（宁可多抓，不能漏新产品的首条净值）。
   纯函数、可单测。 */

export const TIER_DEFAULT = {
  lookbackDays: 30,   // 回看窗口
  activeMin: 4,       // 窗口内披露 >= 4 天算活跃（约每周披露 1 次以上）
};

/** 产品 → "active" | "quiet"。只依据披露条目日期，不依赖今天（传入 today 字符串 YYYY-MM-DD）。 */
export function productTier(p, today, cfg) {
  const c = Object.assign({}, TIER_DEFAULT, cfg || {});
  const hist = p && p.navHistory;
  const dates = hist && typeof hist === "object" ? Object.keys(hist) : [];
  if (!dates.length) return "active";  // 冷启动兜底：新产品照常抓
  const end = Date.parse(String(today || "").slice(0, 10) + "T00:00:00Z");
  const base = Number.isFinite(end) ? end : Date.now();
  const cutoff = base - c.lookbackDays * 86400000;
  let n = 0;
  for (const d of dates) {
    const t = Date.parse(String(d).slice(0, 10) + "T00:00:00Z");
    if (Number.isFinite(t) && t >= cutoff && t <= base + 86400000) n++;
  }
  return n >= c.activeMin ? "active" : "quiet";
}

/**
 * 对本轮候选产品做分层降频：
 *   force=true（手动「立即抓取」）→ 全抓，不改顺序；
 *   自动轮询 → 返回 { due, deferred }：quiet 产品距上次抓取不足 quietMinMs 的进 deferred（本轮跳过），
 *   active 产品照常 due。lastFetchAt 形如 { [productId]: epochMs }。
 */
export function scheduleFetch(products, today, lastFetchAt, force, cfg) {
  const c = Object.assign({}, TIER_DEFAULT, (cfg || {}));
  const quietMinMs = c.quietMinMs || 12 * 3600000;  // 安静产品默认 12 小时内不重复
  const last = lastFetchAt && typeof lastFetchAt === "object" ? lastFetchAt : {};
  const due = [], deferred = [];
  for (const p of (Array.isArray(products) ? products : [])) {
    if (force) { due.push(p); continue; }
    const tier = productTier(p, today, c);
    if (tier === "active") { due.push(p); continue; }
    const prev = Number(last[p && p.id] || 0);
    if (prev && Date.now() - prev < quietMinMs) deferred.push(p);
    else due.push(p);
  }
  return { due, deferred };
}

/** 产品分层统计（给用户看的提示用）：{active, quiet} */
export function tierCounts(products, today, cfg) {
  let active = 0, quiet = 0;
  for (const p of (Array.isArray(products) ? products : [])) {
    if (productTier(p, today, cfg) === "active") active++; else quiet++;
  }
  return { active, quiet };
}

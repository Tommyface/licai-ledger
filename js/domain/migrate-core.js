/* P1-W1 第二刀 · 删除墓碑 + 数据迁移与去重（从 app.js 两个相邻分区整块迁出）。
 *
 * 这两段强耦合（migrateData 第一件事就调 tombPurge/applyTombs），作为一个内聚整体迁移：
 *   · 纯算法本体此前已在 js/domain/tomb.js / core/orgs.js / domain/calendar.js，
 *     本模块是「吃 DATA 的编排薄壳」，逐字沿用 app.js 原实现，不改任何口径。
 *   · DATA 从 store.js import live binding（与 app.js 同一份，重新赋值也跟得上）。
 *   · saveLocal / UI 是 app.js 的私有函数与状态，不能 import —— 按 W2 既有的
 *     setXxxDeps 反向注入模式，由 app.js 在 init() 里 setMigrateDeps 注入函数型依赖。
 *
 * 依赖方向：本模块 → store / tomb / orgs / calendar / util，单向；
 * app.js import 本模块的函数，函数名与全部调用点零改动。 */
import { DATA } from "./../core/store.js";
import { normTomb, purgeTombs, applyTombs as applyTombsIn } from "./tomb.js";
import { detectOrg } from "./../core/orgs.js";
import { hasBuyRule } from "./calendar.js";
import { toast } from "./../core/util.js";

/* app.js 注入的函数型依赖（saveLocal 会 bump POS_VER / 写 DIRTY；UI.migrateLog 是 UI 态）。
   默认给空实现，保证模块被 import 但尚未注入时不会抛错（init 在启动早期就会注入）。 */
let _saveLocal = () => { };
let _getUI = () => ({});
export function setMigrateDeps(deps) {
  if (deps && typeof deps.saveLocal === "function") _saveLocal = deps.saveLocal;
  if (deps && typeof deps.getUI === "function") _getUI = deps.getUI;
}

/* ============================================================
   删除墓碑（防止「删掉的东西被另一台设备推回来」）
   ------------------------------------------------------------
   同步是整文件 PUT。另一台设备如果还拿着删除前的快照，它的一次推送就会把
   已删产品/交易原样写回；syncPush 的「云端独有净值并入」也会把刚删的那天
   净值补回来。墓碑记 { kind: { key: 删除时间戳 } }，随 payload 上传；
   每次推送前先并合云端墓碑并执行删除，30 天后自动过期 ——
   过期是为了让官网以后真正补发的同日期净值仍能被正常接收。
   纯逻辑在 js/domain/tomb.js，这里只保留与 DATA 打交道的薄壳。 */
const TOMB_DAYS = 30;

export function tombstones() {
  DATA.tomb = normTomb(DATA.tomb);
  return DATA.tomb;
}
/** @param {"products"|"trades"|"navs"} kind @param {string} key */
export function tombAdd(kind, key) { tombstones()[kind][key] = Date.now(); }

/** 清理过期墓碑，返回清理条数 */
export function tombPurge() { return purgeTombs(tombstones(), Date.now(), TOMB_DAYS); }

/**
 * 按墓碑删除数据（产品 / 交易 / 净值日期），返回删除条数。
 * @param {any} d
 */
export function applyTombs(d) {
  if (!d) return 0;
  d.tomb = normTomb(d.tomb);
  return applyTombsIn(d, d.tomb);
}

/* ============================================================
   数据迁移与去重
   ------------------------------------------------------------
   背景（来自项目交接文档）：早期版本只有「销售代码」一栏，用户把云端抓
   净值要用的「产品代码」错填在了那里；同时同一只产品被拆成了两条记录
   （一条有交易记录、一条有云端净值），云端 fetch_nav.py 读到的是登记编码
   而非产品代码，于是报「未取到净值」。

   本函数做两件事：
     1) shareCode → prodCode 搬迁
     2) 同一产品的重复记录合并：净值取并集 / 交易改指 / 字段补全
   返回是否发生了变更。
   ============================================================ */
/* 净值并集遇到同一日期不同取值时的策略：
   true  = 取小数位更多的一方（更接近官方披露的精确值，如 1.011291 优于 1.0113）
   false = 保留「保留方」的原有值（与云端「已有净值不覆盖」同口径） */
export const MIGRATE_PREFER_PRECISE_NAV = true;

export const MERGE_FIELDS = ["name", "inst", "code", "prodCode", "bocPid", "riskLevel", "manager", "orgName", "estDate", "benchmark", "benchRule", "lastNavSync"];

export function navCount(p) { return Object.keys((p && p.navHistory) || {}).length; }
export function hasTrade(p) { return DATA.trades.some(t => t.prodId === p.id); }
/* 保留优先级：有交易 > 有净值 > 字段更全 > 创建更早（返回负值者胜出并被保留） */
export function mergeRank(a, b) {
  const ta = hasTrade(a) ? 1 : 0, tb = hasTrade(b) ? 1 : 0;
  if (ta !== tb) return tb - ta;
  const na = navCount(a) > 0 ? 1 : 0, nb = navCount(b) > 0 ? 1 : 0;
  if (na !== nb) return nb - na;
  const fa = MERGE_FIELDS.filter(k => String(a[k] || "").trim()).length;
  const fb = MERGE_FIELDS.filter(k => String(b[k] || "").trim()).length;
  if (fa !== fb) return fb - fa;
  return (a.createdAt || 0) - (b.createdAt || 0);
}
/* 判定两条记录是否同一产品：机构一致，且（登记编码相同 / 产品代码相同 / 名称互相包含） */
export function isSameProduct(a, b) {
  const oa = detectOrg(a), ob = detectOrg(b);
  if (!oa || oa !== ob) return false;
  const ca = String(a.code || "").trim(), cb = String(b.code || "").trim();
  if (ca && cb && ca.toUpperCase() === cb.toUpperCase()) return true;
  const pa = String(a.prodCode || "").trim(), pb = String(b.prodCode || "").trim();
  if (pa && pb && pa.toUpperCase() === pb.toUpperCase()) return true;
  /* 产品代码都填了但不一致：不同份额/不同产品，同样禁止名称误合并（v32 P1-5） */
  if (pa && pb && pa.toUpperCase() !== pb.toUpperCase()) return false;
  const na = String(a.name || "").trim(), nb = String(b.name || "").trim();
  if (!na || !nb) return false;
  const s = na.length <= nb.length ? na : nb;
  const l = na.length <= nb.length ? nb : na;
  /* 短名至少 8 字符且被长名完整包含，避免「7天」这类短名误合并 */
  return s.length >= 8 && l.indexOf(s) >= 0;
}
/* 把 drop 并入 keep */
export function absorbProduct(keep, drop) {
  keep.navHistory = keep.navHistory || {};
  const dn = drop.navHistory || {};
  for (const d of Object.keys(dn)) {
    const cur = keep.navHistory[d];
    if (cur === undefined || cur === null || cur === "") { keep.navHistory[d] = dn[d]; continue; }
    if (MIGRATE_PREFER_PRECISE_NAV) {
      const p1 = (String(cur).split(".")[1] || "").length;
      const p2 = (String(dn[d]).split(".")[1] || "").length;
      if (p2 > p1) keep.navHistory[d] = dn[d];
    }
  }
  for (const t of DATA.trades) { if (t.prodId === drop.id) t.prodId = keep.id; }
  for (const k of MERGE_FIELDS) {
    if (!String(keep[k] || "").trim() && String(drop[k] || "").trim()) keep[k] = drop[k];
  }
  /* v133：购买规则是对象，不能走 MERGE_FIELDS 的 String() 判空（会被算成
     "[object Object]" 恒非空、永远补不上）。合并重复产品时，按「是否真的配了规则」
     判定，别让回退默认的 {} 挡住另一份真规则。 */
  if (!hasBuyRule(keep) && hasBuyRule(drop)) keep.buyRule = drop.buyRule;
  if (!keep.createdAt || (drop.createdAt && drop.createdAt < keep.createdAt)) keep.createdAt = drop.createdAt;
}
export function migrateData() {
  let changed = false; const logs = [];
  /* 0) 墓碑：清理过期的；执行仍有效的（别的设备删过的数据不在本机复活）。
     放在最前面 —— 后面的「重复产品合并」不该把已删除的记录再算进来。 */
  const purged = tombPurge();
  const removed = applyTombs(DATA);
  if (purged || removed) {
    changed = true;
    if (removed) logs.push(`按删除墓碑清理 ${removed} 条已被删除的数据`);
  }
  /* 1) 销售代码 → 产品代码；旧字段一律清掉（含历史遗留的空串） */
  for (const p of DATA.products) {
    if (p.shareCode === undefined) continue;
    const sc = String(p.shareCode || "").trim();
    if (!String(p.prodCode || "").trim() && sc) {
      p.prodCode = sc; changed = true;
      logs.push(`「${p.name || p.code || p.id}」：销售代码 ${sc} 已搬迁为产品代码`);
    }
    const pc = String(p.prodCode || "").trim().toUpperCase();
    if (!sc || pc === sc.toUpperCase()) { delete p.shareCode; changed = true; }
  }
  /* 2) 重复产品合并（列表在变，故命中后从头重扫，保证多对重复都能合并） */
  outer: for (let i = 0; i < DATA.products.length; i++) {
    for (let j = i + 1; j < DATA.products.length; j++) {
      const a = DATA.products[i], b = DATA.products[j];
      if (!a || !b || !isSameProduct(a, b)) continue;
      const keep = mergeRank(a, b) <= 0 ? a : b;
      const drop = keep === a ? b : a;
      absorbProduct(keep, drop);
      DATA.products = DATA.products.filter(x => x !== drop);
      changed = true;
      logs.push(`合并重复产品：「${drop.name || drop.id}」→「${keep.name || keep.id}」`);
      i = -1; continue outer;
    }
  }
  if (changed) { _saveLocal(); _getUI().migrateLog = logs; }
  return changed;
}
/* 迁移结果提示（不打断操作，细节打到控制台） */
export function notifyMigrate() {
  const logs = _getUI().migrateLog || [];
  if (!logs.length) return;
  try { console.log("[migrate]\n" + logs.join("\n")); } catch (e) { }
  const merged = logs.filter(s => s.indexOf("合并重复产品") === 0).length;
  const moved = logs.length - merged;
  const parts = [];
  if (merged) parts.push(`合并重复产品 ${merged} 组`);
  if (moved) parts.push(`搬迁产品代码 ${moved} 项`);
  if (parts.length) toast("数据已自动整理：" + parts.join("、"), 4200);
}

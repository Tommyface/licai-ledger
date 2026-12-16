/* B9 测试数据源适配层：把「被测源码在哪个文件」这件事集中到一处。
   历史背景：app_core / backup / handlers 三份测试各自 readFileSync("../app.js")，
   拆模块后函数搬走了，断言本身没错、只是读错了文件。这里按函数名做归属表，
   fnBody() 自动去对应文件取函数体；断言的匹配式一个字都不改。

   过渡约束：T0 先换数据源、三个新模块尚未拆出。PENDING 里的文件若还不存在，
   回退读 app.js —— T0 全绿；等 T1/T2/T3 真拆出去，同一行代码自动切到新文件。 */
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const read = (f) => readFileSync(path.join(root, f), "utf8");
export const exists = (f) => existsSync(path.join(root, f));

const FILES = {
  app: "app.js",
  index: "index.html",
  sw: "sw.js",
  sheet: "js/ui/sheet.js",
  "monthly-report": "js/ui/monthly-report.js",
  "backup-crypto": "js/domain/backup-crypto.js",
  /* B10：四个核心模块的归属提前登记；文件还没落地时 PENDING 回退 app.js。 */
  "yield-calc": "js/domain/yield-calc.js",
  "svg-chart": "js/ui/svg-chart.js",
  "app-update": "js/domain/app-update.js",
  "gh-proxy": "js/core/gh-proxy.js",
  "auth-keys": "js/core/auth-keys.js",
  "backup-flow": "js/domain/backup-flow.js",
  "native-shell": "js/core/native-shell.js",
  "native-auth": "js/core/native-auth.js",
  "native-fetch": "js/core/native-fetch.js",
  "llm-ui": "js/domain/llm-ui.js",
  /* B10-EXT-W2：跨模块可变状态单一真源 */
  store: "js/core/store.js",
  /* P1-W1：收益计算核心（T+1 份额/持仓/区间收益） */
  "portfolio-core": "js/domain/portfolio-core.js",
  /* P1-W1 第二刀：删除墓碑 + 数据迁移与去重 */
  "migrate-core": "js/domain/migrate-core.js",
  /* P1-W1 第三刀：底层配置与申赎规则（T1） */
  "disc-config": "js/domain/disc-config.js",
  /* P1-W1 第四刀：GitHub 同步（Token 直连私有仓库） */
  "gh-sync": "js/domain/gh-sync.js",
  /* P1-W1 第五刀：v128 正式监控（微众匿名货架 + 我的产品池） */
  "monitor": "js/domain/monitor.js",
  /* 货架排行（P0）：数据合成与筛选/排序纯函数 */
  "shelf-rank": "js/domain/shelf-rank.js",
};
const PENDING = new Set([
  "js/ui/sheet.js", "js/ui/monthly-report.js", "js/domain/backup-crypto.js",
  "js/domain/yield-calc.js", "js/ui/svg-chart.js", "js/domain/app-update.js", "js/core/gh-proxy.js", "js/domain/llm-ui.js",
  "js/domain/backup-flow.js", "js/core/native-shell.js", "js/core/native-auth.js", "js/core/native-fetch.js",
]);

/** 逻辑名 → 真实文件路径（过渡期新模块未落地时回退 app.js） */
export function fileOf(name) {
  const f = FILES[name] || name;
  return PENDING.has(f) && !exists(f) ? "app.js" : f;
}
export function sourceOf(name) { return read(fileOf(name)); }

/* 函数归属表：没列进来的仍按 app.js 处理（绝大多数函数原地不动）。
   拆出去的函数逐条登记，避免「测试还在读旧文件」这种假绿/假红。 */
const FN_OWNER = {
  openSheet: "sheet", closeSheet: "sheet", sheetPush: "sheet", installSheetPopstate: "sheet",
  b64u: "backup-crypto", ub64: "backup-crypto", bkDerive: "backup-crypto",
  bkEncrypt: "backup-crypto", bkDecrypt: "backup-crypto",
  repLatest: "monthly-report", monthlyHintText: "monthly-report", openMonthly: "monthly-report",
  setRepMonth: "monthly-report", svgDonut: "monthly-report", renderMonthly: "monthly-report",
  /* B10-T1：收益计算纯函数簇 */
  dateShift: "yield-calc", annualNArr: "yield-calc", navStats: "yield-calc",
  sinceAnnual: "yield-calc", lastNum: "yield-calc",
  /* B10-T2：内联 SVG 折线图 */
  svgChart: "svg-chart",
  /* B10-T3：App 更新（原生更新桥 + Release 检查） */
  checkApkUpdate: "app-update", applyApkUpdate: "app-update", renderUpdBox: "app-update",
  localApkVersion: "app-update", nativeUpdateAvailable: "app-update", updBridge: "app-update",
  nativeCanInstall: "app-update", openUnknownSources: "app-update", latestRelease: "app-update",
  saveUpd: "app-update", maybeAutoUpdCheck: "app-update",
  /* B10-T4：GitHub 请求代理 */
  ghReq: "gh-proxy", ghBridge: "gh-proxy", ghAvailable: "gh-proxy",
  /* B10-EXT-W2：备份流程 */
  bkBridge: "backup-flow", bkCall: "backup-flow", bkFetchSlots: "backup-flow",
  bkRestoreSlots: "backup-flow", bkCollectWeb: "backup-flow",
  exportFullBackup: "backup-flow", importFullBackup: "backup-flow",
  /* B10-EXT-W4：本机抓取三模块 */
  nativeFetchAvailable: "native-shell", inShellHost: "native-shell", bridgeMissingMsg: "native-shell",
  syncAppOnly: "native-shell", nativeNavFetch: "native-shell", nativeRulesFetch: "native-shell",
  nativeIdentifyFetch: "native-shell", navDoneHandler: "native-shell",
  aixhubLoggedIn: "native-auth", aixhubCheck: "native-auth", aixhubLoginFlow: "native-auth",
  aixhubLogout: "native-auth", renderAixhub: "native-auth", ledgermeCheck: "native-auth",
  ledgermeLoginFlow: "native-auth", renderLedgerme: "native-auth", aixDoneHandler: "native-auth",
  aixhubPurgeLegacy: "native-auth", ledgermePurgeLegacy: "native-auth",
  nativeFetchAll: "native-fetch", autoFillRules: "native-fetch", autoFillRegCode: "native-fetch",
  rulesOrgOk: "native-fetch", renderNavSheetRegHints: "native-fetch",
  aixhubShellOld: "native-auth", ledgermeShellOld: "native-auth", aixhubBridge: "native-auth",
  ledgermeLoggedIn: "native-auth", ledgermeLogout: "native-auth", aixhubLogout: "native-auth",
  ledgermeClearNative: "native-auth", aixhubCheckNow: "native-auth", ledgermeCheckNow: "native-auth",
  armAppOnlyRetry: "native-shell", rulesResultText: "native-fetch",
  /* B10-EXT-W1：LLM 整簇 */
  llmBridge: "llm-ui", llmReadCfg: "llm-ui", llmSaveCfg: "llm-ui",
  llmResultHtml: "llm-ui", llmCancel: "llm-ui", llmChunkHandler: "llm-ui",
  llmDoneHandler: "llm-ui", llmCfgHandler: "llm-ui",
  /* P1-W1：收益计算核心整块迁出；fnBody("monthProfit"/"marketOn") 等断言的
     匹配式逐字不变，只是函数体改从 portfolio-core.js 切。 */
  sharesOn: "portfolio-core", hasAnyTrade: "portfolio-core", applyCalendarConfig: "portfolio-core",
  navStaleInfo: "portfolio-core", dayDisclosed: "portfolio-core", position: "portfolio-core",
  portfolio: "portfolio-core", periodProfit: "portfolio-core", dayProfit: "portfolio-core",
  monthProfit: "portfolio-core", marketOn: "portfolio-core", annualize: "portfolio-core",
  /* P1-W1 第二刀：墓碑+迁移整块；MERGE_FIELDS 常量断言也改读这个模块。 */
  tombstones: "migrate-core", tombAdd: "migrate-core", tombPurge: "migrate-core",
  applyTombs: "migrate-core", navCount: "migrate-core", hasTrade: "migrate-core",
  mergeRank: "migrate-core", isSameProduct: "migrate-core", absorbProduct: "migrate-core",
  migrateData: "migrate-core", notifyMigrate: "migrate-core",
  /* P1-W1 第三刀：底层配置与申赎规则（含 inline onclick 入口，webSource 闭包扫描覆盖） */
  discStatusText: "disc-config", holdingsCard: "disc-config", discCard: "disc-config",
  openDisc: "disc-config", saveDisc: "disc-config", prodLabel: "disc-config",
  findDupProduct: "disc-config", openLinkAdd: "disc-config", parseProductLines: "disc-config",
  setLinkSave: "disc-config", previewLink: "disc-config", saveFromLink: "disc-config",
  /* P1-W1 第四刀：GitHub 同步整块迁出；fnBody("syncCardText") 等断言匹配式不变，
     函数体改从 gh-sync.js 切。window.__ghDone 挂载与 syncPurgeLegacy() 顶层调用仍留 app.js。 */
  openSync: "gh-sync", saveSyncCfg: "gh-sync", b64ToUtf8: "gh-sync", utf8ToB64: "gh-sync",
  syncCfgHas: "gh-sync", syncCfgOk: "gh-sync", syncShellOld: "gh-sync", syncPurgeLegacy: "gh-sync",
  syncCardText: "gh-sync", ghSet: "gh-sync", fetchRulesFeed: "gh-sync",
  /* P1-W1 第五刀：v128 正式监控整块；源断言匹配式不变，函数体改从 monitor.js 切。 */
  monitorCfgLoad: "monitor", monitorCfgPersist: "monitor", monitorPushCfgIfRunning: "monitor",
  monitorCfgSave: "monitor", monitorWatchSet: "monitor", monitorWatchOne: "monitor",
  monitorBankOrgOf: "monitor", monitorPoolProducts: "monitor", monitorWatchAll: "monitor",
  monitorWatchNone: "monitor", nativeMonitor: "monitor", monitorStatusFetch: "monitor",
  putBankRows: "monitor", monitorRefresh: "monitor", monitorStart: "monitor", monitorStop: "monitor",
  monitorPoolHtml: "monitor", monitorStatusHtml: "monitor", monitorLogHtml: "monitor",
  renderMonitorMain: "monitor", renderMonitor: "monitor",
  /* 货架排行整簇（P0 纯函数） */
  saleText: "shelf-rank", quotaText: "shelf-rank", shelfCls: "shelf-rank",
  periodBucket: "shelf-rank", shelfRows: "shelf-rank", shelfClassChips: "shelf-rank",
  shelfPeriodChips: "shelf-rank", shelfFilter: "shelf-rank", shelfSort: "shelf-rank",
};
export const ownerOf = (name) => FN_OWNER[name] || "app";
export const sourceForFn = (name) => sourceOf(ownerOf(name));
/** B10-EXT-W4：本机抓取三模块源码拼接（app.js 结构断言改读它，匹配式不变）。 */
export const w4Source = () => [read("js/core/native-shell.js"), read("js/core/native-auth.js"),
  read("js/core/native-fetch.js")].join("\n");


/** 从顶层 function 声明切出函数体。新模块里是 `export function`，边界同样认。 */
export function fnBody(name) {
  const src = sourceForFn(name);
  const i = src.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${fileOf(ownerOf(name))} 里找不到 ${name}()`);
  const next = /\n(?:export\s+)?(?:async\s+)?function\s/g;
  next.lastIndex = i + 1;
  const m = next.exec(src);
  return src.slice(i, m ? m.index : src.length);
}

/** 按起止标记切一段源码；name 决定去哪个文件切。 */
export function segment(from, to, name = "app") {
  const src = sourceOf(name);
  const i = src.indexOf(from), j = src.indexOf(to, i);
  assert.ok(i >= 0 && j > i, `${fileOf(name)} 里找不到 ${from} → ${to}`);
  return src.slice(i, j);
}

/** js/ui 下的模块文件（T0 目录还不存在时返回空表） */
export const uiFiles = () => exists("js/ui")
  ? readdirSync(path.join(root, "js/ui")).filter(f => f.endsWith(".js")).sort().map(f => "js/ui/" + f)
  : [];
export const uiSources = () => uiFiles().map(read);
/** 隐藏金额这类全局扫描用的合并源：app.js + 所有 UI 模块 */
export const webUiSource = () => [read("app.js"), ...uiSources()].join("\n");

/** app.js + 全部 import 闭包的合并源。
    遍历规则与 scripts/check-version.sh / 私有仓 verify-web.sh 逐字一致：
    从 app.js 出发沿 `from "..."` 递归、path.normalize 归并、去重。
    A1 的 token 契约与 v80 件套这类「全文件扫描」改读这里 ——
    契约写进 js/ 模块后，原来只扫 app.js 的断言才不会漏检。 */
export function webSource() {
  const out = [], seen = new Set(), queue = ["app.js"];
  while (queue.length) {
    const f = path.normalize(queue.pop());
    if (seen.has(f)) continue;
    seen.add(f);
    if (!exists(f)) continue;
    const src = read(f);
    out.push(src);
    for (const m of src.matchAll(/from\s+"(\.[^"]+)"/g)) queue.push(path.join(path.dirname(f), m[1]));
  }
  return out.join("\n");
}

/** 内联 handler 里出现的「函数名(」——与 handlers.test.mjs 原实现逐字一致。 */
export function inlineNames(src) {
  const out = new Set();
  const re = /(?:^|[^\w$])on[a-z]+="(?:event\.stopPropagation\(\);)?([A-Za-z_$][A-Za-z0-9_$]*)\(/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[1] === "if" || m[1] === "document") continue;
    out.add(m[1]);
  }
  return out;
}

/** shown( 的覆盖区间：括号配对，兼容三元与嵌套括号参数。 */
export function shownSpans(src) {
  const spans = [];
  for (let i = src.indexOf("shown("); i >= 0; i = src.indexOf("shown(", i + 1)) {
    let depth = 0;
    for (let j = i + 5; j < src.length; j++) {
      if (src[j] === "(") depth++;
      else if (src[j] === ")") { depth--; if (depth === 0) { spans.push([i, j]); break; } }
    }
  }
  return spans;
}

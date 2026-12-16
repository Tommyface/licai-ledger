# 接手说明（licai-ledger v153 + licai-data，2026-12-16 核查）

> **版本提示**：v152 是 B10 阶段二（§6）的基线；B10-EXT（W1–W5）已把版本 bump 到 **v153**（见 §7），四个仓库均为本地提交、尚未推送。下面 §1–§5 是 v142/v152 时代的历史记录，改动前先读 §6 与 §7。

> 接手时的第一手现状记录：仓库在哪、怎么跑、哪些地方有问题、下一步做什么。
> 不重复代码里的注释——app.js / navsources 的注释写得非常细，以它们为准。

## 1. 两个仓库

| 仓库 | 可见性 | 作用 | 状态 |
|---|---|---|---|
| [Tommyface/licai-data](https://github.com/Tommyface/licai-data) | **私有** | 数据 + 云端抓取 + APK：`licai-data.json`（台账）、`market.json` / `product-rules.json` / `official-rules.json` / `news.json` / `navseen.json`、`navsources/`（Python 抓取器）、`android/`（WebView 壳 + 内置 CPython）、`schema/`、`tests/`（46 个 py 测试）、GitHub Actions | ✅ 已克隆到 `/workspace/licai-data`（默认分支 main，最新提交 `c4f9d7a` 2026-12-15） |
| [Tommyface/licai-ledger](https://github.com/Tommyface/licai-ledger) | 公开 | 前端 PWA：纯静态、无构建、无依赖，`index.html + app.js + js/ + sw.js`；GitHub Pages 部署（`pages-deploy.yml` 仅手动触发） | ✅ `/workspace/licai-ledger`（v153，见 §7） |

分工：`licai-ledger` 是「壳」与「算钱的地方」；`licai-data` 是「数据与抓取」。两边通过 GitHub contents API 读私有仓文件；网页端没有 token 时这些通道不可用（设计如此）。

### 1.1 licai-data 结构

```
licai-data.json       台账整文件（app.js 的 DATA：products / trades / settings / tomb），当前 6 产品 / 3 交易 / 822 条净值
market.json           债市晴雨表日终层（meta.schema = licai-ledger.bondWeather/0.2，capturedAt 2026-12-14）
product-rules.json    购买规则主源（官方销售文件解析）；official-rules.json 第二源（官网说明书）
news.json             信息面待核线索（asOf 2026-12-14）
navseen.json          已见净值去重（避免重复通知）
fetch_nav.py          抓取 shim → navsources/ 包（云端 Actions 与 APK 共用同一份）
navsources/           base.py / cli.py / merge.py / market_weather.py / rules.py / shelf.py / news.py / monitor_bank.py
                      banks/ 下 20+ 家银行/理财子适配器；upstream_quality.py 上游失败四态判据
android/              Java 壳（MainActivity / NavBridge / SecretStore / MonitorService / NotifyCtl / UpdateBridge / RemoteAssets / LlmBridge）
                      + app/src/main/python/navservice.py（Chaquopy）；文档在 android/README.md（43 KB，构建/签名/抓取/已知限制）
schema/               licai-data.schema.json、product-rules.schema.json
scripts/              validate_data.py / commit_data.sh / merge_*.py / fetch_*.py / keystore-guard.sh / check_bridge_guard.py
docs/                 upstream-sources.csv（30 家上游实测清单）、env-probe-notes.md（TLS/WAF 误判复盘）、channel_cadence.json
.github/workflows/    update_nav.yml（每日 3 跑：北京 00:23 / 06:47 / 08:11 + 手动；timeout 30min）
                      android.yml（改 android/** 等自动出 APK，versionCode = run_number + 200）
                      probe_rules.yml、ci.yml（compileall / check_no_second_copy / validate_data / unittest）
```

### 1.2 关键约定

公开仓（注释与测试里钉死的）：
- `APP_VER`（app.js）与 `sw.js` 的 `CACHE` 必须一起 +1；新增 `js/` 模块必须加进 `sw.js` 的 `SHELL`（否则离线整页空白）。`check-version.sh` 会走 import 闭包（v152 时闭包 28 个 JS、SHELL 33 项，其中 28 个 `.js`）。
- 版本号真相只在上述两处，测试里不许硬编码版本断言（`tests/v141.test.mjs` 会扫）。B10 阶段二 T1 一次性 v151→v152，T2–T5 沿用。
- 金额只在本地算；`market.json` / `news.json` 等是私有仓每日生成、只读。
- 收蛋估算 `markettable.js` 是纯展示推算，绝不进 `LIVE/MARKET/aiText`、不进任何模型装配链路。
- Token 不进 `localStorage`、不回显 DOM：App 内走 Java 加密区（`NativeNav.gh` 代理），网页版只在内存 `SYNC_MEM_TOKEN`。
- GitHub 请求唯一出口是 `js/core/gh-proxy.js` 的 `ghReq()`（B10-T4 从 app.js 拆出，不再在 app.js）；错误文案 `HTTP ${status} ${body 前 120 字}` 被下游 409/422/404 判定依赖，不能改。
- **回调适配层固定留在 app.js**：`window.__ghDone = ghDoneHandler`、`window.__updDone = updDoneHandler`、`window.__updProg = updProgHandler` 三行不许搬进模块——私有仓 `verify-web.sh` 的 G2 按 `window.__xxx =` 找物理锚点；handler 本体可 import，赋值行必须在 app.js。其余 `window.__xxx` 回调一个字不动。

私有仓：
- 抓取器只有一份（本仓 `navsources/`）；公开仓不许出现第二份（CI 的 `check_no_second_copy.py` 反向断言）。
- 数据提交走 `scripts/commit_data.sh`（原子写 + 重试），`validate_data.py` 校验 schema/语义。
- 上游失败必须分四态（网络不可达 / TLS 握手被拒 / WAF 拦截 / 业务 404），**不得把 000 或 412 判成站点下线**，也不得据此改写 `assetHistoryVia`（见 docs/env-probe-notes.md）。
- APK 构建时 `-PwebDir` 指向公开仓检出，包内不留页面副本；网页改了不用重新出包（壳后台同步线上）。

## 2. licai-ledger 结构

```
app.js            4,335 行 —— UI 渲染、弹层、同步调度（v152 的 5,541 行经 B10-EXT 搬出三簇后降至此；回调适配行见 §7）
index.html        1,099 行 —— 页面壳 + 内联样式
sw.js                94 行 —— Service Worker，预缓存 SHELL 33 项（其中 28 个 .js）
js/core/          util / orgs / paste / disc / quota / webank(+shelf) / websearch / navstats
                  gh-proxy.js（B10-T4：GitHub 请求代理，反向注入 getToken 等）
js/domain/        nav / position / calendar / tomb / sync / syncstatus / monthly / board / ocr / update / llm / backup-crypto
                  yield-calc.js（B10-T1：收益计算纯函数簇，5 个全导出）
                  app-update.js（B10-T3：App 更新链路，反向注入 getGhReq 等）
js/ui/            sheet.js / monthly-report.js / svg-chart.js（B10-T2：SVG 折线图）
js/b10-bridge-globals.d.ts  window.NativeUpdate / NativeNav 类型声明（只补类型，无运行时代码）
tests/            27 个 *.test.mjs，544 用例；support/web-source.mjs 统一函数归属表 + webSource() 闭包合并源
scripts/          check-version.sh / check-syntax.sh / check-calendar.mjs / check-shelf-freshness.mjs
data/             market.reference.json（**测试夹具**，不是线上数据；过期软提示属正常）
.github/workflows/ ci.yml（push/PR 门禁）、pages-deploy.yml（仅手动触发）
probe_v128.mjs    额度监控探测脚本（路径 /data/licai/licai-data.json 为设备路径）
```

数据模型：`DATA = { products, trades, settings, tomb }`，存 `localStorage["licai_ledger_v1"]`，云端 `licai-data.json` 整文件同步。
产品的净值在 `p.navHistory`（`{"YYYY-MM-DD": 净值}` 字典，私有仓真源即此形状），app.js 里通过 `navSeries()` 适配。本机另有十余个 `licai.*` 缓存键，不进 `DATA`。

## 3. 本地怎么检查

```bash
# 网页仓
cd /workspace/licai-ledger
bash scripts/check-version.sh && bash scripts/check-syntax.sh && node scripts/check-calendar.mjs \
  && node scripts/check-market.mjs && tsc -p jsconfig.json && npm test && node scripts/check-shelf-freshness.mjs

# 数据仓
cd /workspace/licai-data
python3 -m compileall -q fetch_nav.py navsources scripts
python3 scripts/validate_data.py licai-data.json
python3 -m unittest discover -s tests -v      # 沙箱里会卡在 test_commit_data_retry；test_http_perf 3 项因 navservice 不在 sys.path 而 error（CI 有设置，非真失败）
```

类型检查版本注意：CI 钉 `typescript@5.6.3`；本机全局是 7.0.2（更新更严）。两者对 v142 都是 0 error。

## 4. 本次核查发现的问题

### 已修（提交 `chore(v142)`，已推送到 licai-ledger main）

| # | 问题 | 证据 | 修复 |
|---|---|---|---|
| 1 | **2027 年节假日未配置**：跨年后 T+1 确认日、净值滞后判定会静默按「周一至周五」估算 | `check-calendar.mjs` 警告；`calendar.js` 只到 2026 | 按国办发明电〔2026〕10 号补 `TRADE_CAL["2027"]`：春节 2/5–2/13 连休 9 天，调休上班 1/31、2/14、5/8、9/26、10/9；原文 https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm |
| 2 | 日历测试硬编码「2027 未配置」，加 2027 后 2 项红 | `tests/calendar.test.mjs` | 改用 2028 作未配置样例，新增 2027 春节/调休用例 |
| 3 | **类型标注在 TS 7.0.2 下 117 个 error**（CI 的 5.6.3 下是 0，所以 CI 当时是绿的）：`loader.js` 用 Closure 写法 `function(): any` 16 处；`livebond.js` 7 处、`brief.js` 94 处把对象标成 `object` | 全局 `tsc -p jsconfig.json` | 改成 `() => any` / `Record<string, any>`；TS 5.6.3 与 7.0.2 均 0 error（提前适配新版 TS） |
| 4 | `createLoader` 部分成功语义没被钉住：macLoader 依赖「run 写进 `state.err` 的原因成功路径不清掉」 | `tests/loader.test.mjs` 只测全成功/全失败 | 新增 `L-9` 回归测试 |
| 5 | 版本号 bump 到 **v142**（`APP_VER` 与 `sw.js` 的 `CACHE` 同步） | `calendar.js` 在 SW 预缓存清单内，不 bump 用户拿不到新日历 | 门禁全绿：1103 测试通过、TS 0 error |

### 待办 / 观察到但未动

- **loader 的「部分成功」语义是隐式的**：`loader.refresh()` 在开头清空 `state.err`，run 里写进 `state.err` 的值在成功路径被保留（因为成功路径不再写 err）。行为对，但没文档化。建议 v143 让 run 返回 `{ partial: "原因" }` 或在 loader.js 头注释写清。已有测试 L-9 防改坏。
- **loader 迁移还剩 6 组**（v141 只迁了 MACRO）：MARKET / LIVE / NEWS / HIST / AY / 同步。可照 MACRO 样板；差异：`liveRefresh` 有冷却（LIVE_COOL），`marketRefresh`/`newsRefresh` 有前置闸（syncCfgOk / nativeFetchAvailable）。
- **微众货架静态索引 `js/core/webank-shelf.js` 过期**（快照 2026-11-07，38 天）：它由 `scripts/gen-webank-shelf.mjs` 从离线采集的证据文件生成（不联网、私有仓无对应自动化），过期只是软提示；需要更新时按脚本头注释重新采集输入再生成。`data/market.reference.json` 是测试夹具（v100 时冻结），过期属正常，不用管。
- **私有仓 `licai-data.json` 与 `app.js` 的 `DATA` 形状**：产品用 `navHistory`（日期→净值），`app.js` 通过 `navSeries()` 兼容；schema 校验通过（`validate_data.py`：6 产品 / 3 交易 / 822 条净值）。**不要**按 app.js 里的字段名 `p.navs` 去假设私有仓形状。
- **公开仓历史上有大量 `chore(deploy): 同步 app.js` 提交**（2026-09-14，glorywork）：是早期自动同步留下的；现在两仓已分家，改公开仓时注意别被这类提交覆盖。
- **私有仓测试在沙箱里的两个环境问题**：`test_commit_data_retry` 会卡住（需超时跳过）；`test_http_perf` 3 项 `No module named 'navservice'`（navservice 在 `android/app/src/main/python`，CI/本地需把它加入 PYTHONPATH）。不是代码失败。
- **两仓版本号不联动**：网页仓 v142，私有仓最近特性提交是 v135b（2026-11-14），Android 壳走自己的 versionCode（run_number+200）。没有发现契约断裂（schema 校验通过），但两边版本语义不同，别按同一个号对齐。
- **没有根 README / 项目交接文档**：`licai-data` 根目录无 README，最完整的文档是 `android/README.md` 和 `docs/`；app.js 注释里提到的「项目交接文档」「架构梳理建议」不在两仓里。

## 5. 建议的下一步

1. 令牌是在聊天里明文发的——**建议尽快在 GitHub 上轮换**；本地克隆已把远端 URL 改回无令牌的 https 形式。
2. 继续 v141 遗留的 6 组 loader 迁移（纯工程、不改功能，改完 bump v143）。
3. 需要更新微众货架时，按 `scripts/gen-webank-shelf.mjs` 的说明重新采集输入并重跑（会触发快照日期更新）。
4. 若要做交接文档，可把 `android/README.md` + 本文件 + `docs/` 合并进 `licai-data/docs/`。

## 6. B10 阶段二：四个核心模块拆分（v152，只本地提交未推送）

> 本节是 v152 现状，前面的第 4/5 节是 v142 时代的历史记录，保留作考古用。改动前先读本节。

| 任务 | 提交 | 模块 | export | 注入方式 |
|---|---|---|---|---|
| T1 | `22d9952` | `js/domain/yield-calc.js` | dateShift / annualNArr / navStats / sinceAnnual / lastNum | 无（纯函数；import util.js + nav.js） |
| T2 | `c152f3f` | `js/ui/svg-chart.js` | svgChart | app.js import 后经 configureMonthlyView 注入（原注入点不变） |
| T3 | `add25a0` | `js/domain/app-update.js` | checkApkUpdate / applyApkUpdate / renderUpdBox / maybeAutoUpdCheck / localApkVersion / nativeUpdateAvailable / openUnknownSources / updDoneHandler / updProgHandler / setUpdDeps / setUpdState | setUpdDeps 注入 getGhReq / syncCfgOk / getSync / stampOf / GH；备份恢复调 setUpdState |
| T4 | `8f16f94` | `js/core/gh-proxy.js` | ghReq / ghAvailable / ghDoneHandler / _ghDone / setGhDeps | setGhDeps 注入 getToken / getSyncOwner / syncCfgOk / syncCfgHas / syncShellOld |
| T5 | 本文件 | — | — | 全量门禁终验 + 本说明 |

改动前先读这几条：

- **app-update → gh-proxy 不走静态 import**：app-update 里 `getGhReq()` 是 app.js 注入的 getter。T3 时 ghReq 还在 app.js，T4 起换成 gh-proxy.js 的 import，`setUpdDeps({ getGhReq: () => ghReq, … })` 这一行跨两次提交不变，隐式环由此打断。
- **`_ghDone` 从模块导出**：仍留 app.js 的 `ghSet()` 与模块内 `ghDoneHandler` / `ghBridge` 共用同一张回话表，没有第二份。
- **UPD 状态写回**：`LS_UPD` 常量与 `put(LS_UPD, w.upd)` 留在 app.js（备份簇未动），模块内另有同键常量供 saveUpd 用；备份恢复时 app.js 调 `setUpdState(w.upd)` 同步模块状态，`backup.test.mjs` 的收集/写回断言不受影响。
- **测试适配只换数据源**：`tests/support/web-source.mjs` 的 FN_OWNER 逐函数登记归属，`fnBody()` 自动读新文件；新增 `webSource()` 按 `check-version.sh` 同款规则展开 app.js import 闭包。app_core 的 A1 全文件扫描（`SYNC.token` / `let SYNC_MEM_TOKEN` / v80 件套 / `navStats(` 计数）与 handlers 的 need 集合都改读 `webSource()`；匹配式、`die()` 文案、window 桥双向校验与 6 项豁免一字未改。
- **类型适配**：js/ 模块进 tsc、app.js 不进，故补 `js/b10-bridge-globals.d.ts`（window 桥属性）+ 少量 JSDoc 断言；纯类型，不改行为。svg-chart 的占位箭头函数补一个未使用参数以满足签名推断。

终验（v152）：web 仓 check-version / check-syntax / check-calendar / tsc / npm test（544/544）/ shelf-health 全绿；私有仓 verify-web（28 个 JS 文件、G2 扫到三条 `window.__` 适配行）与 check_bridge_guard 全绿——证明 T0 迁移后拆走的 NativeNav / window.__ 契约仍被扫到。私有仓零源码改动；跑门禁一律带 `PYTHONDONTWRITEBYTECODE=1`。

---

## 7. B10-EXT：三簇搬迁（v153，只本地提交未推送）

> 本节是 v153 现状。交接报告 §5.1 点名的 B10-EXT W1–W5 已全部落地：把 M5（LLM 整簇）、M6+M7（秒讯桩 + 本机抓取）、M9（备份流程）连同登录态键常量从 app.js 拆成 6 个 ES module。app.js **5,541 → 4,335 行**。版本一次性 v152→v153（`APP_VER` 与 `sw.js` `CACHE` 同步），W2–W5 沿用不 bump。
> 原"W1–W5 详细方案 / 三大障碍化解方案"原文未随交接包交付（§5.1 说"见对话记录与 HANDOFF.md"，但两处均无），故本次以当前源码为唯一事实来源重新设计并实施，`B10-EXT搬代码设计方案.md` 是正式方案，`B10-EXT-W1-W5执行清单.md` 是可勾选版。

### 7.1 六个新模块表

| 任务 | 提交 | 模块 | 主要 export | 反向注入 / 依赖 |
|---|---|---|---|---|
| W1 | `685f749` | `js/domain/llm-ui.js` | `LLM`、`llmBridge`、`llmCancel`、`llmReadCfg`、`llmSaveCfg`、`llmResultHtml`、`llmRoute`、`llmRepaint` | 静态 import util / llm.js / websearch.js；三个 `window.__llm*` 回调**随模块顶层挂载**（原样 `window.__llmXxx = function`） |
| W3 | `489761d` | `js/core/auth-keys.js` | `AIX_LS`、`AIX_LEGACY_TOKEN`、`LGM_LS`、`LGM_LEGACY_COOKIE` | 无（纯常量单一真源，app.js 与 W2/W4 模块统一 import） |
| W2 | `f129311` | `js/domain/backup-flow.js` | `bkCollectWeb`、`exportFullBackup`、`importFullBackup` | `setBackupDeps()` 注入 `DATA/SYNC/SYNC_ST` 的 setter、toast/today/esc、各 render、LS_* 常量；`window.__bkDone=__bkLlmDone` 随 `bkCall` 进模块 |
| W4 | `615aec4` | `js/core/native-shell.js` | `nativeFetchAvailable`、`inShellHost`、`nativeNavFetch`、`nativeRulesFetch`、`nativeIdentifyFetch`、`navDoneHandler`、`bridgeMissingMsg`、`syncAppOnly`、`setShellDeps` | `setShellDeps()` 注入共享回话表 `_navDone`（**传对象引用**）、`stampOf`、`renderSet`；`window.__navDone = navDoneHandler` 在模块顶层 |
| W4 | `615aec4` | `js/core/native-auth.js` | `aixhubCheck(Now)`、`aixhubLoginFlow`、`aixhubLogout`、`renderAixhub`、`ledgermeCheck(Now)`、`ledgermeLoginFlow`、`ledgermeLogout`、`renderLedgerme`、`aixDoneHandler`、`setAuthDeps` | `setAuthDeps()` 注入 `stampOf` + **`triggerFetchExtra: (force) => nativeFetchAll(force)`**（断环关键）；静态 import auth-keys / native-shell；两条 PurgeLegacy 顶层行首调用 |
| W4 | `615aec4` | `js/core/native-fetch.js` | `nativeFetchAll`、`autoFillRules`、`autoFillRegCode`、`rulesOrgOk`、`renderNavSheetRegHints`、`setFetchDeps` | `setFetchDeps()` 注入 `DATA/MANUAL` 的 getter/setter（会被重新赋值，不能持旧引用）+ 各 apply/render/fetch 工具；静态 import native-shell / auth-keys；**不 import native-auth**；`window.__nativeAutoFetch = function` 在模块顶层 |
| W5 | 本文件 | — | — | 全量门禁终验 + 本说明 + 修复一处悬空 import |

**W4 采用原子提交**：`native-shell` / `native-auth` / `native-fetch` 三者耦合紧密（auth 的登录成功回调要触发 fetch、shell 的 `_navDone` 回话表被 fetch 复用），拆成 W4a/b/c 三个中间提交会产生红灯中间态，故合并为一个原子提交 `615aec4`，与执行清单的 W4a/b/c 三子提交计划不同——这是执行中的唯一偏离，已在此说明。

### 7.2 回调挂载方式（与 v152 §6 约定的差异，务必注意）

v152 §1.2 约定 `__ghDone`/`__updDone`/`__updProg` 三条 handler 赋值行固定留 app.js（verify-web G2 找物理锚点）。**本次 6 个回调采取了另一种等价形态**：`__llmChunk`/`__llmDone`/`__llmCfg`/`__aixDone`/`__navDone`/`__nativeAutoFetch` 的 `window.__xxx = ...` 赋值行**随模块顶层原样挂载**，没有在 app.js 留适配行。之所以仍全绿，是因为 D0 已把 verify-web 第 3 项与 bridge guard 迁到 **import 闭包合并源**——回调出现在任一闭包模块里都能被扫到（实测 gate B rc=0）。两条路都成立，但别把 v152 的"适配行固定留 app.js"套路套到这 6 个回调上：

- 这 6 个回调的 `window.__xxx =` 在 `js/domain/llm-ui.js`、`js/core/native-{shell,auth,fetch}.js` 里，app.js 无对应适配行。
- 三行 v152 适配行（`__ghDone`/`__updDone`/`__updProg`）**仍在 app.js 原位**，一字未动。

### 7.3 三大障碍化解确认

> 交接报告 §5.1 说的"三大障碍化解方案"原文在交付材料中不存在（找遍 docs / HANDOFF / git 全历史 / stash / reflog / 本机会话 / 知识库均未找到）。以下按本次实施中实际遇到并化解的三类结构性障碍记录，供后续交接参考。

1. **障碍一：回调 handler 化 vs 门禁物理锚点**。`verify-web.sh` 第 3 项按 `window.$fn =` 找锚点、bridge guard 按 `^aixhubPurgeLegacy\(\);`（`re.M`）找装载调用——若把回调改成 handler + app.js 适配行，或把 PurgeLegacy 调用缩进，都会踩空。**化解**：回调在模块顶层保持原样 `window.__xxx = function`（D0 闭包源扫得到），PurgeLegacy 两条调用保持模块顶层行首不缩进；负向测试已验证"改坏必红"（见 7.4）。`verify-web.sh` / `check_bridge_guard.py` 断言本体一字未改。

2. **障碍二：本机抓取的循环依赖**。原结构是 app.js ↔ native-fetch（app.js 调 `nativeFetchAll`，fetch 又依赖 app.js 的 `DATA`/`renderManBox` 等）+ native-auth 登录成功后要触发 fetch。**化解**：三模块各用 `setXxxDeps()` 反向注入 app.js 能力（仿 B10 的 `setGhDeps`），auth→fetch 不在模块间静态 import，而由 app.js 在 `setAuthDeps({ triggerFetchExtra: (f) => nativeFetchAll(f) })` 里编排；`DATA`/`MANUAL` 因会被重新赋值，模块内用 getter/setter 而非持有旧引用。零静态 import 环（已全仓扫描确认，见 7.5）。

3. **障碍三：状态分散与测试切片失效**。搬迁后大量测试按"app.js 源码字符串切片"定位函数，模块搬走即切不到；`DATA`/`MANUAL`/`SYNC` 被重新赋值不能简单持有；`AIX_LS`/`LGM_LS` 被三簇共用，各留一份会破坏"明文键只删不读"。**化解**：`tests/support/web-source.mjs` 的 `FN_OWNER` 逐函数登记新归属、`fnBody()` 自动读新文件、新增 `w4Source()` 拼接三模块源；各测试数据源改读合并源、断言语义不变；登录态键提成 `auth-keys.js` 单一真源；状态用 getter/setter 同步。

### 7.4 负向测试汇总（真源码绿 / 改坏红）

| 步骤 | 负向动作 | 守卫 | 结果 |
|---|---|---|---|
| D0 基线 | 11 项迁移负向测试（anchor 重复计数 / 分落两文件 / anchor 集合 / cfgOut 切节等） | `test_verify_web_migration.py` | 11 passed，改坏必红 |
| W1 | 把 `cfgOut.search` 改名 | verify-web 2g 切节 | 真源码绿 / 改坏红 ✅（已实测，fixture 已更新到闭包新布局） |
| W2 | 改 `bkCollectWeb` 的 `upd` 键 | `backup.test.mjs` 收集/写回断言 | 真源码绿 / 改坏红 ✅ |
| W3 | 明文键删除路径改读而非只删 | bridge guard 合并源扫描 | 真源码绿 / 改坏红 ✅ |
| W4a | `aixhubPurgeLegacy();` 加缩进 | bridge guard `re.M` 顶格锚点（脚本 843/968 行） | 真源码绿 / 改坏红 ✅ |
| W4c | 改 `nativeFetchAll` 合并规则文案 | `nativefetch.test.mjs` | 真源码绿 / 改坏红 ✅ |
| W5 | 制造悬空 import（`nativeAutoFetchHandler`） | 本次新发现的 P0（见 7.5）——旧门禁不覆盖 | 已修复 + 全仓扫描补位 |

### 7.5 W5 终验发现并修复的一处 P0

- **问题**：`app.js` 曾从 `native-fetch.js` 导入 `nativeAutoFetchHandler`，但该符号在设计从"handler + app.js 适配行"改为"模块顶层原样挂载"后已不复存在。浏览器/WebView 对"导入不存在的命名导出"是**模块链接期 SyntaxError，整页空白**。`check-syntax.sh` 只验单文件语法、verify-web 只验文件存在与文本锚点，均不验跨模块命名导出解析，故此前全绿却带病。
- **修复**：删掉 app.js 该 import 项及 `web-source.mjs` FN_OWNER 中对应死条目。修复后全量门禁复跑全绿。
- **补位**：新增独立脚本 `scripts/check-imports.mjs`（静态扫描 app.js + js 目录全部 .js 的 import/export 命名链接，不执行模块、不改任何门禁本体）。当前结果 **34 个文件、0 悬空导入**；已用故意注入的假导入验证"改坏必红"（rc=1）。它未挂进 `npm run check`（不改门禁链），需时手动 `node scripts/check-imports.mjs`；建议后续 CI 里单列一步固化。

### 7.6 v153 终验矩阵（实测，全部 rc=0）

| 门禁 | 结果 |
|---|---|
| web `npm run check` | ✅ 544/544、tsc 0 error、check-version/syntax/calendar 全过（shelf-health 软哨兵 39 天，恒 0） |
| 私有仓 `verify-web.sh` | ✅ rc=0，**闭包 34 个 JS 文件**（v152 的 28 → 34，新增 6 模块），2g cfgOut 切节、G2 回调、36 方法均过 |
| 私有仓 pytest | ✅ `1134 passed, 10 skipped, 23 subtests` |
| `check_bridge_guard.py` | ✅ rc=0，`@JavascriptInterface` **43 处不减**、36 方法逐个问 `ours()`、两条 PurgeLegacy `re.M` 命中 |
| D0 负向测试 | ✅ 11 passed |
| 全仓 import/export 链接 | ✅ 0 悬空导入（本次新增扫描） |

### 7.7 推送 / 发版（另立任务，本次未做）

- **未推送、未发版**。web ahead **24**（交接基线 19 + W1/W3/W2/W4/W5 五个本地提交）、data ahead **6**（交接基线 5 + W1 为适配 2g 闭包新布局提交的 `5ba7e17` 夹具更新）。
- 两仓**必须同批推送**：B10-EXT 后私有仓门禁已扫闭包，只推一仓会让 CI 用旧门禁扫新模块而漏检。
- ⚠️ **推送前轮换 GitHub PAT**（令牌曾在历史对话明文出现）；发版需与新 APK 同批（SHELL 只加不删已保证旧 APK 镜像兼容）。

---

## 8. P1 结构改进 · W1 收益计算核心拆分（v155，本地提交）

> 依据 `/workspace/项目代码结构审查与改进建议.md` 的 P1（W-1 继续拆 app.js + W-3 测试解耦）。第一刀选内聚度最高、副作用最小的「收益计算核心」块。

### 8.1 改动
- 新增 `js/domain/portfolio-core.js`：逐字迁出 app.js「收益计算核心」12 个函数（sharesOn / hasAnyTrade / applyCalendarConfig / navStaleInfo / dayDisclosed / position / portfolio / periodProfit / dayProfit / monthProfit / marketOn / annualize）。app.js 顶部 import 回来，全部调用点零改动；app.js 减 152 行。
- `js/core/store.js` 新增 `POS_VER` live binding + `bumpPosVer()`：`_POS_VER` 原是 app.js 私有状态（saveLocal 写 / position 与同步 dirty 判断读），拆块后成跨模块共享状态，按 W2 模式收口。app.js 的 `let _POS_VER` 与 `_POS_VER++` 改为 import + `bumpPosVer()`，同步逻辑 5 处读点改 `POS_VER`，语义逐字不变。
- sw.js：SHELL 加 `./js/domain/portfolio-core.js`，CACHE v154→v155；app.js APP_VER 同步 v155。

### 8.2 W3 测试解耦（数据源适配，断言式逐字不变）
- `tests/support/web-source.mjs`：FILES 登记 `portfolio-core`、FN_OWNER 登记 12 个函数归属 → `fnBody("monthProfit"/"marketOn")` 等自动切到新文件。
- `tests/redeem_v129.test.mjs`：`const totalRealized = all.reduce(...)` 断言的数据源从 `app` 改为 `sourceOf("portfolio-core")`，匹配式与断言文案不变。

### 8.3 终验矩阵（全部 rc=0）
| 门禁 | 结果 |
|---|---|
| web `npm run check` | ✅ 544/544、tsc(本地 TS) 0 error、check-version/syntax/imports/calendar 全过 |
| web import 闭包 | 36 模块（v154 的 35 → +portfolio-core），全在 SHELL；`check-imports` 0 悬空 |
| 私有仓 `verify-web.sh` | ✅ rc=0，识别 v155，36 JS 齐全、G1/G2、36 方法全过 |
| `check_bridge_guard.py` | ✅ rc=0，@JavascriptInterface 与 window.__ 契约未变 |
| 运行时冒烟 | ✅ POS_VER live binding 真源同步、position/portfolio 读 store 正常、bump 后缓存正确失效 |

- **本地提交，未推送**。后续 P1 增量（下一块候选：数据迁移与去重 / GitHub 同步）可沿用本刀模式。

### 8.4 第二刀：墓碑 + 数据迁移与去重（v156，本地提交）

- **改动**：新增 `js/domain/migrate-core.js`，把 app.js 两个相邻分区「删除墓碑」+「数据迁移与去重」（强耦合：迁移第一步就是墓碑清理）作为一个内聚整体整块迁出，共 11 个函数 + `TOMB_DAYS`/`MERGE_FIELDS`/`MIGRATE_PREFER_PRECISE_NAV` 三个常量。app.js 顶部 import 回来，全部调用点零改动；app.js 再减 146 行。
- **依赖处理**：
  - `DATA` 从 store.js import live binding（tombstones/hasTrade/absorbProduct/migrateData 读）。
  - `saveLocal()` 与 `UI.migrateLog` 是 app.js 私有的函数与状态，按 W2 既有 `setXxxDeps` 模式反向注入：新模块导出 `setMigrateDeps({ saveLocal, getUI })`，app.js 在 init 注入区调用（**必须早于 init 里的 `migrateData()`**，否则首次迁移的 saveLocal 不生效——已按要求放置并冒烟验证）。新模块给默认空实现兜底，import 未注入时不抛错。
  - 逐字等价：11 个函数里 9 个与原文逐字一致，仅 `migrateData` 的 `saveLocal()`→`_saveLocal()`、`UI.migrateLog`→`_getUI().migrateLog` 两处为注入适配（语义不变），已用脚本逐函数比对确认。
- **W3 测试解耦**（数据源适配、断言式不变）：
  - `web-source.mjs` 登记 `migrate-core` 归属 + 11 函数 FN_OWNER。
  - `bocmob_v135.test.mjs`、`handlers.test.mjs` 的 `MERGE_FIELDS` 断言、`buyrule_v133.test.mjs` 的 `absorbProduct` 合并判据断言，数据源分别从 `app` 改为 `sourceOf("migrate-core")`/`read(migrate-core.js)`，匹配式与文案不变。
  - `store.js` 的 `DataShape` typedef 补可选字段 `tomb?`（运行时由 `tombstones()` 惰性初始化，之前无 js 模块访问该字段故未暴露；仅类型标注，不改运行时）。
- **终验矩阵**：web `npm run check` 544/544 + tsc 0 error + 5 段脚本全绿；import 闭包 37 模块（+migrate-core）全在 SHELL；`verify-web.sh` rc=0 识别 v156；`check_bridge_guard.py` rc=0；运行时冒烟（注入生效、tombAdd/tombstones 读写、shareCode 搬迁、MERGE_FIELDS 完整）全过。
- **本地提交，未推送**。剩余 P1 候选：GitHub 同步（2875–3033，Token/网络敏感、牵连 `window.__ghDone` 桥契约，需谨慎）、底层配置与申赎规则（耦合 UI 较重）、监控（729 行最大块）。

### 8.5 第三刀：底层配置与申赎规则 T1（v157，本地提交）

- **改动**：新增 `js/domain/disc-config.js`，把 app.js「底层配置与申赎规则（T1）」整块（原 1577–2008，约 419 行）迁出，共 12 个函数（`discStatusText`/`holdingsCard`/`discCard`/`openDisc`/`saveDisc`/`prodLabel`/`findDupProduct`/`openLinkAdd`/`parseProductLines`/`setLinkSave`/`previewLink`/`saveFromLink`）+ `DISC_STATUS_TEXT` 常量。app.js import 回来，全部调用点零改动，app.js 减 440 行。这是三刀里 UI 耦合最重的一块。
- **依赖处理**：
  - disc/paste/orgs/webank/native/util/sheet 的函数（normDisc/parseDiscForm/rowAddable/matchShelf/nativeFetchAvailable/openSheet 等）新模块直接 import。
  - `DATA` 从 store.js import live binding。
  - app.js 私有的 `saveLocal`/`renderProdDetail`/`renderProd`/`renderHome`/`autoPush`/`webankHintHtml`/`UI`/`RULES_QUOTES` 共 8 项，用 `setDiscConfigDeps({...})` 反向注入；`UI` 与 `RULES_QUOTES` 会被整体重新赋值或原地改，用 getter 延迟取值。
  - 逐字等价：脚本从 app.js 原文精确提取整块、只做机械符号替换（`UI.`→`_getUI().`、`saveLocal()`→`_saveLocal()`、8 类适配），逐函数比对 12 函数 + 常量全部等价（0 差异）。
  - **window 桥接契约不变**：`openDisc`/`saveDisc`/`saveFromLink`/`previewLink`/`openLinkAdd` 仍在 app.js 的 `Object.assign(window,...)` 表里（import 回来的符号），inline onclick 全靠 webSource 闭包覆盖新模块，handlers 双向校验照过。
  - TS 适配（仅类型、不改运行时）：新模块内本地重声明 `$` 为返回 `any`（原块在 app.js 不受 tsc 检查，进 js/ 后需标注才能过 `$("x").value`）；`_webankHintHtml` 注入槽签名补一个 `any` 参数。
- **W3 测试解耦**（数据源适配、匹配式/文案不变）：`web-source.mjs` 登记 `disc-config` 归属 + 12 函数 FN_OWNER；`app_core.test.mjs`（previewLink/saveFromLink 切片改 `fnBody`）、`disc.test.mjs`（状态文案/接线/缺项提示断言改读 disc-config.js，disc.js import 正则路径 `./js/core`→`../core`）、`bocmob_v135.test.mjs`（findDupProduct 查重 + bocPid 落库）、`webank.test.mjs`（粘贴预览接线）数据源切换。
- **终验矩阵**：web `npm run check` 544/544 + tsc(5.6.3 语义) 0 error + version/syntax/imports/calendar 全绿；import 闭包 38 模块（+disc-config）全在 SHELL、0 悬空；`verify-web.sh` rc=0 识别 v157；`check_bridge_guard.py` rc=0（36 方法契约未变）；运行时冒烟（注入槽生效、DATA live binding、discStatusText 口径、findDupProduct 查重、parseProductLines 批内去重）全过。
- **本地提交，未推送**。P1 剩余候选：GitHub 同步（Token/桥敏感）、监控（729 行最大块）。三刀累计 app.js 从 4081 降至约 3670 行。

### 8.6 第四刀：GitHub 同步（v158，本地提交）

- **改动**：新增 `js/domain/gh-sync.js`，把 app.js「GitHub 同步（Token 直连私有仓库）」整块（约 158 行）迁出，共 11 个函数（`openSync`/`saveSyncCfg`/`b64ToUtf8`/`utf8ToB64`/`syncCfgHas`/`syncCfgOk`/`syncShellOld`/`syncPurgeLegacy`/`syncCardText`/`ghSet`/`fetchRulesFeed`）+ `GH` 常量。app.js import 回来，调用点零改动，app.js 净减约 145 行（3681→3536）。这是四刀里最敏感的一块（Token 内存态 + 桥锚点 + 顶层副作用）。
- **依赖处理**：
  - gh-proxy/native-shell/app-update/util/sheet 的函数（ghAvailable/ghReq/_ghDone/nativeFetchAvailable/nativeUpdateAvailable/renderUpdBox/esc/toast/openSheet）新模块直接 import。
  - `DATA`/`SYNC` 从 store import live binding；**`SYNC_MEM_TOKEN` 按用户决策收口到 store.js**（新增 live binding + `setSYNC_MEM_TOKEN`），app.js 原 `let SYNC_MEM_TOKEN=""` 删除，写入点（saveSyncCfg）改 setter，读取点（setGhDeps.getToken/syncCfgOk）读 live binding。gh-proxy.js 内同名局部变量是 `getToken()` 返回值，与 store 无关。
  - app.js 私有的 `saveSync`/`renderSet`/`renderHome`/`testConn`/`manStatusHtml`/`ensureManualPolling`/`LS_SYNC` 共 7 项，用 `setGhSyncDeps({...})` 反向注入。注入槽默认值取真实值（`"licai_ledger_sync_v1"`），保证 `syncPurgeLegacy()` 顶层调用早于 init 注入时也正确。
  - **刻意留在 app.js 的两处锚点**：`window.__ghDone = ghDoneHandler`（Java 回话物理挂载，G2 扫闭包仍见）与 `syncPurgeLegacy()` 顶层调用（启动即清理老版本明文 token 键）。app.js import 新模块的 `syncPurgeLegacy` 完成调用。
  - 逐字等价：脚本从 app.js 原文按内容锚点提取整块、只做机械符号替换（7 类依赖适配 + `SYNC_MEM_TOKEN = v`→setter），逐函数比对 11 函数 + GH 常量全部等价（0 差异）。
  - TS 适配：新模块本地重声明 `$` 为返回 `any`（过 tsc）；`fetchRulesFeed` 的 `export async function` 顺序修正。
- **W3 测试解耦**（数据源适配、匹配式/文案不变）：`web-source.mjs` 登记 `gh-sync` 归属 + 11 函数 FN_OWNER（`fnBody("syncCardText")` 自动切到新模块）；`disc.test.mjs` 的 `fetchRulesFeed` 定义计数/路径参数/`contents/${path}` 断言数据源改读 gh-sync.js（调用点顺序、路径常量、import 断言仍读 app.js）。
- **终验矩阵**：web `npm run check` 544/544 + tsc 0 error + version/syntax/imports/calendar 全绿；import 闭包 39 模块（+gh-sync）全在 SHELL、0 悬空；`verify-web.sh` rc=0 识别 v158、G2 桥锚点通过；`check_bridge_guard.py` rc=0（36 方法契约未变）；运行时冒烟（注入槽生效、SYNC_MEM_TOKEN live binding 双向、syncCardText 口径、b64 往返、fetchRulesFeed async 出口）全过。
- **本地提交，未推送**。P1 剩余候选：监控（v128 匿名货架 + 我的产品池，729 行最大块，含大量原生桥 mode 编排）。四刀累计 app.js 从 4335 降至约 3536 行。v155–v158 四个本地提交均待推送决策。

### 8.7 第五刀：v128 正式监控（v159，本地提交）

- **改动**：新增 `js/domain/monitor.js`，把 app.js「v128 正式监控 · 微众匿名货架 + 我的产品池」这一内聚分区（2364–2661，约 298 行）整块迁出，共 21 个函数（`monitorCfgLoad`/`monitorCfgPersist`/`monitorPushCfgIfRunning`/`monitorCfgSave`/`monitorWatchSet`/`monitorWatchOne`/`monitorBankOrgOf`/`monitorPoolProducts`/`monitorWatchAll`/`monitorWatchNone`/`nativeMonitor`/`monitorStatusFetch`/`putBankRows`/`monitorRefresh`/`monitorStart`/`monitorStop`/`monitorPoolHtml`/`monitorStatusHtml`/`monitorLogHtml`/`renderMonitorMain`/`renderMonitor`）+ `MONITOR_ST` 状态对象与 `_monBooted`。app.js import 回来，调用点零改动，app.js 净减 309 行（3542→3233）。
- **边界澄清**：审查报告所说「监控」分区（约 318 行）仅指 v128 正式监控这一段；紧随其后的「手动抓取跟踪」（2671–2886）与「GitHub 同步核心」（2889–3077）物理上挨着监控分区，但已与 `gh-sync.js`/`native-fetch.js` 深度多向注入耦合（`manStatusHtml`/`ensureManualPolling`/`testConn` 已被 gh-sync 注入、`saveManual`/`renderManBox`/`autoPush` 已被 native-fetch 注入），不属于「监控」职责，强拆会破坏注入契约，本刀不动。
- **依赖处理**：quota 纯函数（normMonitorCfg/parseWebank/validateMonitorStatus/validateBankRows/monitorRows/monitorChannelOf/monitorChannelCode）+ `nativeFetchAvailable`/`detectOrg`/`esc`/`toast` 新模块直接 import；`DATA` 走 store live binding；app.js 私有的跨簇回话表 `_navDone` 用 `setMonitorDeps({ _navDone })` 注入（默认空对象，`init` 里与 `setShellDeps` 传同一个对象引用，保证 Java `__navDone` 回调能取到 monitor 的回话）。
- **逐字等价**：脚本按内容锚点从 app.js 原文提取整块、仅机械加 `export` 与本地 `$`(any) 适配，21 函数逐字比对 0 差异。
- **window 桥接契约不变**：7 个入口（`monitorStart`/`monitorStop`/`monitorRefresh`/`monitorCfgSave`/`monitorWatchOne`/`monitorWatchAll`/`monitorWatchNone`）仍在 app.js 的 `Object.assign(window,...)` 表里（import 回来的符号）；`renderMonitor` 仍只由 `go()` 内部调用、不进 window 清单。
- **W3 测试解耦**（数据源适配、匹配式/文案不变）：`web-source.mjs` 登记 `monitor` 归属 + 21 函数 FN_OWNER；7 个测试文件数据源切换——`app_core.test.mjs`（监控职责边界/降级改 `sourceOf("monitor")`）、`quota.test.mjs`（import 接线/桥透传/正式监控主干 20 行断言改读 monitor.js，window 桥接表两行仍读 app.js）、`monitor_v131.test.mjs`、`ccb_quota_v132.test.mjs`、`redeem_v129.test.mjs`（监控接线断言改读 monitor.js）。
- **终验矩阵**：web `npm run check` 544/544 + tsc 0 error + version/syntax/imports/calendar 全绿；import 闭包 40 模块（+monitor）全在 SHELL、0 悬空；`verify-web.sh` rc=0 识别 v159、G2 桥锚点通过；`check_bridge_guard.py` rc=0（36 方法契约未变）；运行时冒烟（注入槽生效、DATA live binding、`_navDone` 共享、nativeMonitor 降级/超时、monitorWatch 双轨）全过。
- **本地提交，未推送**。五刀累计 app.js 从 4335 降至约 3233 行；P1「继续拆 app.js 大块」的既定候选已全部处理。v155–v159 五个本地提交均待推送决策。

### 8.8 货架排行（v160，新增功能 · 非拆分）

- **来源**：用户提供了一张别人「微众匿名货架」项目的展示截图（深色宽屏：①我的关注&实时额度卡 + ②全量货架真实净值排行10列表格），要求学习展示方式、融入手机 app。方案见 `/workspace/货架排行展示实现方案.md`。
- **取舍**：学排版逻辑（关注卡在上 + 全量排行在下 + 分类chips + 收益突出 + 曲线下钻），**不照搬**深色主题与 10 列硬表格（我们是 520px 浅色红涨绿跌 app）。手机端改成「卡片流默认 + 紧凑表格可切」双档。
- **复用现成零件（零重写）**：459 只货架静态索引 `webank-shelf.js`（期限/风险/形态）+ `board.js`/`navStats`（近1月/7日/14日年化、万收）+ `monitor.js` 快照（销售状态/额度）+ `cfg.watch`（关注）+ `svg-chart.js`/`openProdDetail`（曲线）。
- **P0 数据层**：新增 `js/domain/shelf-rank.js`（纯函数）——`shelfRows` 合成行（收益只从账本净值、缺值诚实留「—」，不拿静态字段臆造；状态/额度只从匿名快照；关注来自 cfg.watch）、`shelfFilter`（形态/持有期/搜索/仅在售/隐藏零收益）、`shelfSort`（无值恒后排）、`shelfClassChips`/`shelfPeriodChips`。10 单测。web-source.mjs 登记归属。
- **P1 渲染层**：新增 `js/ui/shelf-rank-view.js`（纯模板）——`shelfCardsHtml`/`shelfTableHtml`/`shelfWatchHtml`，吃合成行 + 注入的格式化函数，输出 HTML。6 单测。
- **P1/P2 接线**：产品页加分段控件 `[收益对比表 | 货架排行]`（不改底部导航）；app.js 增 `prodTab`/`shelf*` UI 状态与 14 个入口函数，全挂 window 桥接表；`go(pg-prod)` 按 tab 渲染；关注切换复用 `monitorWatchOne`（与 cfg.watch 同一真源）；每页 50 + 加载更多；紧凑表格复用 `boardtbl` 两行表头 + sticky 首列。
- **纯网页改动**：不动 Java 桥、不新增 `window.__` 方法 → 桥契约零变化，**无需重新出包**（v48 起页面走本机镜像自动换版）。
- **终验矩阵**：web `npm run check` 560/560 + tsc 0 error + version/syntax/imports/calendar 全绿；import 闭包 42 模块全在 SHELL、0 悬空；`verify-web.sh` rc=0 识别 v160；`check_bridge_guard.py` rc=0（36 方法契约未变）；运行时冒烟（真实 459 索引合成、筛选排序、两档渲染无 undefined、7 入口桥接、SHELL 齐）全过。
- **本地提交，未推送**。v160。

### 8.9 v161 · 手动更新页面（设置 → 数据同步 → App 更新区）

- **起因**：v48 起的自动镜像是「启动/切前台后台核对 → 下次启动生效」，慢一拍；用户反馈线上已发 v160 但 App 仍显示旧版，需要主动触发。
- **功能**：App 更新区加「手动更新页面」按钮（只拉线上整套网页镜像，几百 KB、当次 reload 即生效，不重装 APK、不动台账数据），带逐份进度条（done/total + 百分比），成功自动 reload、失败保留旧版并显示重试。与上方「检查更新/下载并安装 APK」（40MB + 系统安装）分两行，语义分开。
- **跨端（改 Java → 必须出包）**：
  - `RemoteAssets.syncNow(SyncCb)`：把 `refresh` 的下载核心抽成唯一实现 `syncCore(cb)`，`syncNow` 绕过 5 分钟 PROBE 节流、用毫秒 nonce 绕 CDN、逐份回进度、切指针回结果；`refresh()` 静默复用同一核心（零分叉）。`SyncCb` 只收原始数字、不碰 WebView/json。
  - `NavBridge.fetch` 加 `mode:"asset-sync"` 受控分派（与 monitor-/notify- 同口径：不进 Python、不占抓取池、不注凭据）；**零新增 `@JavascriptInterface`**（方法数 22 不变）；新增普通 setter `setRemoteAssets`（非桥方法）；`replyAsset`/`evalJs` 投递 `__assetDone`/`__assetProg`（id 已剥字母数字、msg 经 jsonEscape）。
  - `MainActivity` 建 NavBridge 后注入 remote。
  - `RemoteAssets.MIN_APP_VER` 64→161（新回调/新 mode 的按代护栏）。
- **网页**：`js/domain/app-update.js` 加 `syncWebAssets` + `assetProgHandler`/`assetDoneHandler`（回话表 `_assetDone` 与抓取表分开）；`app.js` 加 `window.__assetProg`/`__assetDone` 物理锚点（G2 扫）+ `syncWebAssets` 挂桥接表。APP_VER / sw CACHE → v161，SHELL 不变（无新模块）。
- **门禁**：web `npm run check` 560/560 + tsc 0 + import 闭包 42 模块；`verify-web.sh` rc=0（识别 v161、镜像下限 v161）；`check_bridge_guard.py` rc=0（22 方法契约未变、36 总桥方法 ours() 校验）；静态三端接线 + 运行时通道冒烟（进度 30%、成功 reload×1、失败不 reload + 重试按钮）全过。
- **发版链**：v161 网页推 main → 手动触发 Pages 部署（线上 = v161）→ 私有仓 CI 出包（新壳带 asset-sync 桥 + 包内 v161）→ 用户装新包即可用按钮，用于日后网页单独更新时立即生效。

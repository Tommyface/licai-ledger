# 接手说明（licai-ledger v152 + licai-data，2026-12-16 核查）

> 接手时的第一手现状记录：仓库在哪、怎么跑、哪些地方有问题、下一步做什么。
> 不重复代码里的注释——app.js / navsources 的注释写得非常细，以它们为准。

## 1. 两个仓库

| 仓库 | 可见性 | 作用 | 状态 |
|---|---|---|---|
| [Tommyface/licai-data](https://github.com/Tommyface/licai-data) | **私有** | 数据 + 云端抓取 + APK：`licai-data.json`（台账）、`market.json` / `product-rules.json` / `official-rules.json` / `news.json` / `navseen.json`、`navsources/`（Python 抓取器）、`android/`（WebView 壳 + 内置 CPython）、`schema/`、`tests/`（46 个 py 测试）、GitHub Actions | ✅ 已克隆到 `/workspace/licai-data`（默认分支 main，最新提交 `c4f9d7a` 2026-12-15） |
| [Tommyface/licai-ledger](https://github.com/Tommyface/licai-ledger) | 公开 | 前端 PWA：纯静态、无构建、无依赖，`index.html + app.js + js/ + sw.js`；GitHub Pages 部署（`pages-deploy.yml` 仅手动触发） | ✅ `/workspace/licai-ledger`（v152，见下） |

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
app.js            5,541 行 —— UI 渲染、弹层、同步调度 + 三行原生回调适配层（按分区注释组织）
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

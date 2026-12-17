/* 个人理财台账 Service Worker
   外壳缓存优先；数据由 GitHub 同步，不走缓存
   注意：改 app.js / index.html 后必须把下面的 CACHE 版本号 +1，
        并与 app.js 里的 APP_VER 保持一致（scripts/check-version.sh 会校验）。 */
const CACHE = "licai-ledger-v166";
const SHELL = ["./", "./index.html", "./app.js", "./manifest.json", "./icon-192.png", "./icon-512.png",
  /* 拆出去的 ES module：漏一个就会「index 新、模块旧」或装完离线打不开
     （check-version.sh 会从 app.js 的 import 逐层走一遍，比对这张表） */
  "./js/core/util.js", "./js/core/orgs.js", "./js/core/paste.js", "./js/core/disc.js",
  /* v105：逐源耗时统计（纯函数；第 0 期「先量后调」用） */
  "./js/core/navstats.js",
  /* v127：额度监控探测包（quota.js 由 app.js 顶层 import，漏了整页 module 解析 404） */
  "./js/core/quota.js",
  /* v97：微众稳健货架静态索引 + 全部判断收口的纯函数模块（同步 import、离线可用） */
  "./js/core/webank.js", "./js/core/webank-shelf.js",
  /* v121：讯飞 MaaS 联网检索判据（llm.js 会 import，漏了整页 module 解析 404） */
  "./js/core/websearch.js",
  "./js/domain/nav.js", "./js/domain/position.js", "./js/domain/ocr.js",
  "./js/domain/calendar.js", "./js/domain/tomb.js", "./js/domain/sync.js",
  "./js/domain/syncstatus.js", "./js/domain/update.js",
  "./js/domain/board.js",
  "./js/domain/monthly.js",
  "./js/domain/llm.js",
  /* B9-T2：备份加密核心（纯函数）从 app.js 拆出，离线闭包要收 */
  "./js/domain/backup-crypto.js",
  /* B9-T1：弹层机制（openSheet / closeSheet / popstate）从 app.js 拆出，离线闭包要收 */
  "./js/ui/sheet.js",
  /* B9-T3：资产月报渲染层（依赖 sheet.js / monthly.js / position.js） */
  "./js/ui/monthly-report.js",
  /* B10-T1：收益计算纯函数簇（dateShift / annualNArr / navStats / sinceAnnual / lastNum） */
  "./js/domain/yield-calc.js",
  /* B10-T2：内联 SVG 双轴折线图（月报与产品详情共用） */
  "./js/ui/svg-chart.js",
  /* B10-T3：App 更新链路（原生更新桥 + Release 检查） */
  "./js/domain/app-update.js",
  /* B10-T4：GitHub 请求代理（双通道 + 布尔探针） */
  "./js/core/gh-proxy.js",
  /* B10-EXT-W1：LLM 整簇 */
  "./js/domain/llm-ui.js",
  /* B10-EXT-W3：登录态键单一真源 */
  "./js/core/auth-keys.js",
  /* B10-EXT-W2：备份流程 */
  "./js/domain/backup-flow.js",
  /* B10-EXT-W4：本机抓取三模块 */
  "./js/core/native-shell.js",
  "./js/core/native-auth.js",
  "./js/core/native-fetch.js",
  /* B10-EXT-W2：跨模块可变状态单一真源 */
  "./js/core/store.js",
  /* P1-W1：收益计算核心（T+1 份额/持仓/区间收益） */
  "./js/domain/portfolio-core.js",
  /* P1-W1 第二刀：删除墓碑 + 数据迁移与去重 */
  "./js/domain/migrate-core.js",
  /* P1-W1 第三刀：底层配置与申赎规则（T1） */
  "./js/domain/disc-config.js",
  /* P1-W1 第四刀：GitHub 同步（Token 直连私有仓库） */
  "./js/domain/gh-sync.js",
  /* P1-W1 第五刀：v128 正式监控（微众匿名货架 + 我的产品池） */
  "./js/domain/monitor.js",
  /* 货架排行（产品页第二个视图）：数据合成纯函数 + 渲染层 */
  "./js/domain/shelf-rank.js", "./js/ui/shelf-rank-view.js",
  /* v163 需求②④：添加产品编码匹配 + 货架字段落库纯函数 */
  "./js/domain/product-match.js",
  /* v165 任务二：源健康度 + 产品披露活跃度分层（批次 A 纯前端决策） */
  "./js/domain/fetch-health.js", "./js/domain/fetch-tier.js"];

self.addEventListener("install", e => {
  /* 预缓存外壳。这里不能用 cache.addAll(SHELL)：
     addAll 走浏览器 HTTP 缓存，而 GitHub Pages 对静态资源设了 max-age，
     会直接复用旧版 app.js 灌进新版本缓存 —— 结果是推送了代码但用户端永远看不到。
     故显式用 cache:"reload" 强制回源，保证每次 install 拿到的都是线上最新文件。 */
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(SHELL.map(u => {
      const req = new Request(u, { cache: "reload" });
      return fetch(req).then(res => { if (res && res.ok) return c.put(req, res); });
    }))).then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  /* 只接管同源静态资源；GitHub API 与净值接口一律走网络 */
  if (url.origin !== location.origin) return;
  if (e.request.method !== "GET") return;
  /* 页面导航（HTML）走「网络优先 + 离线回落」：
     GitHub Pages 给 index.html 设了 max-age=600，若走缓存优先，
     用户会被旧外壳卡住最长 10 分钟，刷新也看不到新版本。
     静态资源（app.js 等）仍走缓存优先 —— 它们的版本随 CACHE 名一起换。 */
  const isNav = e.request.mode === "navigate"
    || String(e.request.headers.get("accept") || "").indexOf("text/html") >= 0;
  if (isNav) {
    e.respondWith(
      fetch(new Request(e.request.url, { cache: "reload" }))
        .catch(() => caches.match("./index.html").then(hit => hit || caches.match("./")))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => { });
      return res;
    }).catch(() => caches.match("./index.html")))
  );
});

/* 点系统通知 → 聚焦已打开的窗口，没有就新开一个。
   没有这段的话点通知毫无反应（桌面端）或落到空白页（部分 Android）。
   必须用 clients.matchAll：SW 里没有 window，拿不到 window.focus()。 */
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if (String(c.url).indexOf(location.origin) === 0 && "focus" in c) return c.focus();
      }
      if (clients.openWindow) return clients.openWindow("./");
    })
  );
});

/* 货架排行渲染层（P1）：纯模板单测。
   守住「缺值显示—、售罄/无快照如实标、关注星可点、两档视图都产出」四件事。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shelfCardsHtml, shelfTableHtml, shelfWatchHtml, TABLE_SORT_KEY } from "../js/ui/shelf-rank-view.js";

const appSrc = readFileSync(new URL("../app.js", import.meta.url), "utf8");

const fmt = {
  pct: (v) => (v === null ? "—" : (v * 100).toFixed(2) + "%"),
  wan: (v) => (v === null ? "—" : v.toFixed(2)),
  cls: (v) => (v > 0 ? "up" : "down"),
  esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]),
};
const rows = [
  { id: "p1", name: "诚享7天34号A", prodCode: "A001", inst: "交银理财", periodText: "7天", riskText: "风险1",
    a7: 0.1097, a14: 0.0617, a30: 0.0734, wan: 3.0, hasSnap: true, saleStatus: "13", statusText: "已售罄",
    quotaText: "0 元", watched: true, inLedger: true },
  { id: "p2", name: "灵动利57号", prodCode: "A002", inst: "交银理财", periodText: "", riskText: "",
    a7: null, a14: null, a30: null, wan: null, hasSnap: true, saleStatus: "12", statusText: "在售·可购买",
    quotaText: "60万", watched: false, inLedger: true },
  { id: "p3", name: "未上货架", prodCode: "", inst: "", periodText: "", riskText: "",
    a7: null, a14: null, a30: null, wan: null, hasSnap: false, saleStatus: "", statusText: "App 内可查",
    quotaText: "—", watched: false, inLedger: true },
];

test("shelfCardsHtml：三行结构、关注星、曲线入口、缺值—、售罄/无快照如实标", () => {
  const h = shelfCardsHtml(rows, fmt);
  assert.equal((h.match(/class="shelf-card"/g) || []).length, 3);
  assert.ok(h.includes("shelfToggleWatch('A001')"), "关注按钮可点");
  assert.ok(h.includes("openProdDetail('p1')"), "产品名进详情");
  assert.ok(h.includes("10.97%") && h.includes("3.00"), "有值显示数值");
  assert.ok(h.includes("—"), "无值显示破折号");
  assert.ok(h.includes("已售罄") && h.includes("App 内可查"), "售罄与无快照如实标注");
  assert.ok(h.includes("曲线 ›"));
});

test("shelfCardsHtml：产品名走转义，XSS 不漏", () => {
  const evil = [{ ...rows[0], name: '<img src=x onerror=alert(1)>' }];
  const h = shelfCardsHtml(evil, fmt);
  assert.ok(!h.includes("<img"), "裸标签不许进 HTML");
  assert.ok(h.includes("&lt;img"), "已转义");
});

test("v163②c：账本外产品走 addFromShelf 添加入口（非死链 openProdDetail）", () => {
  const outside = [{ ...rows[0], id: "shelf:S003", prodCode: "S003", inLedger: false }];
  const h = shelfCardsHtml(outside, fmt);
  assert.ok(h.includes("addFromShelf('S003')"), "账外产品点名字/曲线 = 添加（预填代码）");
  assert.ok(!h.includes("openProdDetail('shelf:S003')"), "账外产品不进详情（无净值曲线，避免死链）");
  assert.ok(h.includes("＋添加"), "曲线位改显示＋添加");
  assert.ok(h.includes("全量货架"), "账外产品明确标注来源");
});

test("shelfTableHtml：两档表头、排序角标、sticky 首列类名、缺值—", () => {
  const h = shelfTableHtml(rows, fmt, "a7", false);
  assert.ok(h.includes("boardtbl") && h.includes("shelftbl"));
  assert.ok(h.includes("setShelfSort('a7')"), "表头可点排序");
  assert.ok(h.includes('class="mk d"'), "当前降序列有下三角");
  assert.ok(h.includes("—"), "表格里无值显示—");
  assert.ok(h.includes("c-nm"), "首列类名在（CSS sticky 靠它）");
});

test("shelfWatchHtml：只放关注产品，无关注时给引导文案", () => {
  const h = shelfWatchHtml(rows, fmt);
  assert.ok(h.includes("诚享7天34号A"));
  assert.ok(!h.includes("灵动利57号"), "未关注的不进关注区");
  assert.ok(shelfWatchHtml([rows[1]], fmt).includes("还没有关注"), "空关注给引导");
});

test("空行：两档视图都给空态，不抛异常", () => {
  assert.ok(shelfCardsHtml([], fmt).includes("没有匹配"));
  assert.ok(shelfTableHtml([], fmt, "a7", false).includes("没有匹配"));
});

test("TABLE_SORT_KEY：status/quota 映射到合成行字段", () => {
  assert.equal(TABLE_SORT_KEY.status, "saleStatus");
  assert.equal(TABLE_SORT_KEY.quota, "availQuota");
});

/* 回归锁（v162）：货架排行曾因 shelfAllRows 调用 monitorCfgLoad、读 MONITOR_ST.snapshot/status
   却漏写 import，渲染即抛 ReferenceError，整页数据空白 + 按钮无反应。静态门禁（import 链接、
   tsc jsconfig 排除 app.js）都没拦住，只有真机渲染能暴露。这里把「跨模块符号必须已导入、
   不得裸用模块内部状态」钉成断言，防止再犯。 */
test("货架排行跨模块符号：monitorCfgLoad/monitorSnapshot/monitorStatusView 必须已导入，且无裸 MONITOR_ST", () => {
  const imp = appSrc.match(/import\s*\{[^}]*\}\s*from\s*"\.\/js\/domain\/monitor\.js"/s);
  assert.ok(imp, "app.js 应从 monitor.js 具名导入");
  for (const name of ["monitorCfgLoad", "monitorSnapshot", "monitorStatusView"]) {
    assert.ok(new RegExp(String.raw`\b${name}\b`).test(imp[0]), `${name} 必须在 monitor.js 导入清单里`);
  }
  assert.ok(!/MONITOR_ST\s*[.[]/.test(appSrc), "app.js 不得裸用模块内部状态 MONITOR_ST（会 ReferenceError）");
});

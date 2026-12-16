/* 货架排行渲染层（P1）：纯模板单测。
   守住「缺值显示—、售罄/无快照如实标、关注星可点、两档视图都产出」四件事。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shelfCardsHtml, shelfTableHtml, shelfWatchHtml, TABLE_SORT_KEY } from "../js/ui/shelf-rank-view.js";

const fmt = {
  pct: (v) => (v === null ? "—" : (v * 100).toFixed(2) + "%"),
  wan: (v) => (v === null ? "—" : v.toFixed(2)),
  cls: (v) => (v > 0 ? "up" : "down"),
  esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]),
};
const rows = [
  { id: "p1", name: "诚享7天34号A", prodCode: "A001", inst: "交银理财", periodText: "7天", riskText: "风险1",
    a7: 0.1097, a14: 0.0617, a30: 0.0734, wan: 3.0, hasSnap: true, saleStatus: "13", statusText: "已售罄",
    quotaText: "0 元", watched: true },
  { id: "p2", name: "灵动利57号", prodCode: "A002", inst: "交银理财", periodText: "", riskText: "",
    a7: null, a14: null, a30: null, wan: null, hasSnap: true, saleStatus: "12", statusText: "在售·可购买",
    quotaText: "60万", watched: false },
  { id: "p3", name: "未上货架", prodCode: "", inst: "", periodText: "", riskText: "",
    a7: null, a14: null, a30: null, wan: null, hasSnap: false, saleStatus: "", statusText: "App 内可查",
    quotaText: "—", watched: false },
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

/* v140 · P1 + P2 入口设计详细方案专项回归
   （P1-4 / P1-5 / P2-C AI 研判条目已随 B4 删除；债市与 LLM 条目保留）
   P2-A 债市弹层去对话框（只行情 + 复制问句）
   P2-B LLM.askCtx 回投解耦（host 保留兼容测试，askCtx 为实际路由）
   版本比对动态，不写死 vNN。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
function body(fn) {
  const i = app.indexOf(`function ${fn}(`);
  assert.ok(i > 0, `找不到 ${fn}`);
  return app.slice(i, app.indexOf("\nfunction ", i + 5));
}

/* ---------- P1 ---------- */

/* ---------- P2-A（与 market-page.test.mjs 的 P2-A 断言互补） ---------- */
test("P2-A 债市弹层去对话框：只行情 + 复制问句，答案仍回 model 页", () => {
  const b = body("renderMarketSheet");
  assert.ok(b.includes("marketHeroHtml()"), "缺行情主体");
  assert.ok(!b.includes("llmPanelHtml("), "债市页仍内嵌对话框");
  assert.ok(!b.includes("llmStatusLine()"), "债市页仍有模型状态行");
  assert.ok(b.includes("marketCopyAi()"), "缺复制问句引导");
});

/* ---------- P2-B：askCtx 回投解耦 ---------- */
test("P2-B-1 LLM 有 askCtx，llmRepaint 按 ctx 回投，host 三态字面保留兼容旧测试", () => {
  assert.ok(/askCtx: null/.test(app), "LLM 缺 askCtx 字段");
  assert.ok(app.includes("function llmAskFrom("), "缺 llmAskFrom 登记入口");
  const rp = body("llmRepaint");
  assert.ok(rp.includes("LLM.askCtx"), "llmRepaint 未按 askCtx 回投");
  assert.ok(rp.includes("LLM.askCtx.repaint()"), "llmRepaint 未调用登记的回投函数");
  // 兼容：market-page.test.mjs 仍钉 host 三态字面，必须保留
  assert.ok(rp.includes('LLM.host === "market"'), "host 字面被删会破坏旧测试");
});

test("P2-B-2 两处提问入口各自登记 askCtx（llm / inflight 恢复）", () => {
  const la = body("llmSend");
  assert.ok(la.includes("llmAskFrom("), "追问发送未登记 askCtx");
  const ia = body("llmInflightAdopt");
  assert.ok(ia.includes("llmAskFrom("), "追问恢复未登记 askCtx");
});

/* ---------- 版本钉（动态） ---------- */
test("V-1 版本钉 APP_VER 与 CACHE 同版本，专项进双清单", () => {
  const ver = app.match(/const APP_VER = "(v\d+)"/)[1];
  const cache = sw.match(/const CACHE = "licai-ledger-(v\d+)"/)[1];
  assert.equal(ver, cache);
  assert.match(pkg.scripts.test, /tests\/\*\.test\.mjs/, "npm test 走通配，磁盘目录即唯一清单");
  assert.match(ci, /run: npm test/, "CI 直接调 npm test（单一来源）");
});

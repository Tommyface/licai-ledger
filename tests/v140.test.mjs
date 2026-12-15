/* v140 · P1 + P2 入口设计详细方案专项回归
   （P1-4 / P1-5 / P2-C AI 研判条目已随 B4 删除，债市 P2-A 条目已随 B5 删除；
     P2-B LLM.askCtx 回投解耦随 B7 删除 F13 UI 一并收敛）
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

/* ---------- 版本钉（动态） ---------- */
test("V-1 版本钉 APP_VER 与 CACHE 同版本，专项进双清单", () => {
  const ver = app.match(/const APP_VER = "(v\d+)"/)[1];
  const cache = sw.match(/const CACHE = "licai-ledger-(v\d+)"/)[1];
  assert.equal(ver, cache);
  assert.match(pkg.scripts.test, /tests\/\*\.test\.mjs/, "npm test 走通配，磁盘目录即唯一清单");
  assert.match(ci, /run: npm test/, "CI 直接调 npm test（单一来源）");
});

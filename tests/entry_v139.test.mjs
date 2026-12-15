/* v139 · 入口设计简化 P0 专项回归
   1. 命名统一：用户可见文案债市行情，注释与历史措辞不误伤
   2. 版本钉：APP_VER/CACHE 动态同版本，不写死 vNN
   （E-3~E-7 的 AI 研判 / 走势断言已随 B4 删除；债市与版本钉保留）
   版本比对全部动态，避免总测「版本钉收敛一处」误伤。 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

const home = html.slice(html.indexOf('id="pg-home"'), html.indexOf('id="pg-trade"'));
function body(fn) {
  const i = app.indexOf(`function ${fn}(`);
  assert.ok(i > 0, `找不到 ${fn}`);
  return app.slice(i, app.indexOf("\nfunction ", i + 5));
}

/* ---------- 1. 命名统一（用户可见文案） ---------- */
test("E-1 首页入口文案：债市行情", () => {
  assert.ok(home.includes("<b>债市行情</b>"), "首页债市入口未改名为「债市行情」");
  assert.ok(!home.includes("<b>债市晴雨表</b>"), "首页仍残留旧债市入口名");
});

test("E-2 债市弹层标题改名，副标题 marketHintText 口径一致", () => {
  assert.ok(app.includes("<h3>债市行情</h3>"), "债市弹层标题未改名");
  const hint = body("marketHintText");
  assert.ok(hint.includes("债市行情"), "marketHintText 副标题应为债市行情");
});

/* ---------- 4. 版本钉（动态） ---------- */
test("E-8 版本钉：APP_VER 与 CACHE 动态同版本", () => {
  const ver = app.match(/const APP_VER = "(v\d+)"/)[1];
  const cache = sw.match(/const CACHE = "licai-ledger-(v\d+)"/)[1];
  assert.equal(ver, cache, "APP_VER 与 CACHE 必须同版本");
  assert.match(app, /const APP_VER = "v\d+";/);
});

test("E-9 新专项进 package.json 与 ci.yml 双清单", () => {
  assert.match(pkg.scripts.test, /tests\/\*\.test\.mjs/, "npm test 走通配，磁盘目录即唯一清单");
  assert.match(ci, /run: npm test/, "CI 直接调 npm test（单一来源）");
});

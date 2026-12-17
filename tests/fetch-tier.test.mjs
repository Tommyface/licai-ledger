/* v165 任务二②：产品披露活跃度分层纯函数单测
   node --test tests/fetch-tier.test.mjs
   守三件事：冷启动(无净值)按 active 抓；窗口内披露够多算 active、稀疏算 quiet；
   自动轮询对 quiet 降频跳过、force 全抓。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { productTier, scheduleFetch, tierCounts } from "../js/domain/fetch-tier.js";

const TODAY = "2026-12-17";

test("productTier：冷启动（无 navHistory）按 active，宁可多抓不漏首条", () => {
  assert.equal(productTier({ id: "x" }, TODAY), "active");
  assert.equal(productTier({ id: "x", navHistory: {} }, TODAY), "active");
});

test("productTier：近30天披露>=4天 active，稀疏 quiet", () => {
  const active = { id: "a", navHistory: {
    "2026-12-16": 1, "2026-12-15": 1, "2026-12-12": 1, "2026-12-10": 1, "2026-12-08": 1 } };
  const quiet = { id: "q", navHistory: {
    "2026-10-01": 1, "2026-09-01": 1 } };
  assert.equal(productTier(active, TODAY), "active");
  assert.equal(productTier(quiet, TODAY), "quiet");
});

test("scheduleFetch：force 全抓；自动轮询对近期抓过的 quiet 降频", () => {
  const products = [
    { id: "a", navHistory: { "2026-12-16": 1, "2026-12-15": 1, "2026-12-12": 1, "2026-12-10": 1 } },
    { id: "q", navHistory: { "2026-10-01": 1, "2026-09-01": 1 } },
  ];
  const last = { q: Date.now() - 3600000 };  // quiet 1 小时前刚抓过
  const auto = scheduleFetch(products, TODAY, last, false, { quietMinMs: 12 * 3600000 });
  assert.equal(auto.due.length, 1, "自动轮询只抓 active");
  assert.equal(auto.due[0].id, "a");
  assert.equal(auto.deferred.length, 1, "quiet 本轮跳过");
  assert.equal(auto.deferred[0].id, "q");
  const forced = scheduleFetch(products, TODAY, last, true, { quietMinMs: 12 * 3600000 });
  assert.equal(forced.due.length, 2, "force 全抓，无 deferred");
  assert.equal(forced.deferred.length, 0);
});

test("tierCounts：给出 active/quiet 计数供提示", () => {
  const products = [
    { id: "a", navHistory: { "2026-12-16": 1, "2026-12-15": 1, "2026-12-12": 1, "2026-12-10": 1 } },
    { id: "q", navHistory: { "2026-10-01": 1 } },
  ];
  assert.deepEqual(tierCounts(products, TODAY), { active: 1, quiet: 1 });
});

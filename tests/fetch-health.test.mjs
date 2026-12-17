/* v165 任务二①：源健康度模型纯函数单测
   node --test tests/fetch-health.test.mjs
   守四件事：冷启动不熔断/不臆造预算；超时率高且样本足够才熔断；
   排序让快源优先且稳定；预算=max(p95×系数,下限)并封顶。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HEALTH_DEFAULT, healthScore, rankSources, shouldCircuit, calcBudget, fetchPlan }
  from "../js/domain/fetch-health.js";

const summary = [
  { src: "bob", n: 40, p50: 800, p95: 1200, err: 1, tmo: 0, seen: 40, tmoRate: 0 },
  { src: "chinawealth", n: 30, p50: 3000, p95: 9000, err: 2, tmo: 6, seen: 10, tmoRate: 0.6 },
  { src: "aixhub", n: 10, p50: 1500, p95: 2000, err: 0, tmo: 0, seen: 10, tmoRate: 0 },
];

test("healthScore：健康源分低、病态源分高，越小越健康", () => {
  const bob = healthScore(summary[0]);
  const cw = healthScore(summary[1]);
  assert.ok(bob < cw, `bob(${bob}) 应比 chinawealth(${cw}) 健康`);
  assert.equal(healthScore(null), 0, "空源返回 0，不臆造");
});

test("rankSources：有历史的按健康分升序，快源在前；无历史的排后有历史者", () => {
  const order = rankSources(summary, ["chinawealth", "mystery", "bob", "aixhub"]);
  assert.equal(order[0], "bob", "bob 最健康排第一");
  assert.ok(order.indexOf("mystery") > order.indexOf("aixhub"), "无历史的 mystery 排在有历史源之后");
  assert.ok(order.indexOf("chinawealth") >= 2, "病态源靠后");
  assert.equal(order.length, 4);
});

test("shouldCircuit：超时率≥0.6 且 seen≥4 才熔断；样本不足/无数据不熔断", () => {
  assert.equal(shouldCircuit(summary[1]), true, "chinawealth tmoRate=0.6 seen=10 → 熔断");
  assert.equal(shouldCircuit(summary[0]), false, "bob 不熔断");
  assert.equal(shouldCircuit({ src: "x", tmoRate: 1, seen: 2 }), false, "seen<4 样本不足不熔断");
  assert.equal(shouldCircuit(null), false);
});

test("calcBudget：max(p95×1.5, 12s) 封顶 90s；无样本返回 null", () => {
  assert.equal(calcBudget(summary[0]), 12000, "bob p95=1200 → 下限 12000");
  assert.equal(calcBudget(summary[1]), 13500, "chinawealth p95=9000×1.5=13500");
  assert.equal(calcBudget(summary[2]), 12000, "aixhub p95=2000 → 下限 12000");
  assert.equal(calcBudget({ src: "slow", n: 3, p95: 100000 }), 90000, "封顶 90s");
  assert.equal(calcBudget(null), null, "冷启动无预算，调用方用默认");
});

test("fetchPlan：一次性产出 order/circuits/budgets/degraded", () => {
  const plan = fetchPlan(summary, ["chinawealth", "bob", "aixhub"]);
  assert.equal(plan.order[0], "bob");
  assert.deepEqual(plan.circuits, ["chinawealth"]);
  assert.equal(plan.budgets.bob, 12000);
  assert.deepEqual(plan.degraded, plan.circuits, "降级集合与熔断一致（下轮自动半开）");
});

test("fetchPlan：冷启动（空 summary）不熔断、顺序不变、无预算", () => {
  const plan = fetchPlan([], ["a", "b", "c"]);
  assert.deepEqual(plan.order, ["a", "b", "c"]);
  assert.equal(plan.circuits.length, 0);
  assert.deepEqual(plan.budgets, {});
});

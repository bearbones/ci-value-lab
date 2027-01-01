import { test } from "./harness.js";
import assert from "./assert.js";
import { example, emptyScenario } from "../src/example.js";
import { costContributions, buildContributionGraph, contributionPath, } from "../src/contributions.js";
import { economics } from "../src/model.js";
const result = (hours, wait) => ({
    gcFeedback: [30],
    gcSuccess: [30],
    attentionHours: wait,
    switchHours: 1,
    runnerHours: { linux: hours, large: hours },
    occupiedHours: { linux: hours, large: hours },
    jobQueues: { compile: [1] },
    gcRuns: 1,
    failures: 0,
    drainMinutes: 0,
    backlog: 0,
    traces: [],
});
const c = {
    baseline: [result(100, 100), result(120, 140)],
    scenario: [result(80, 70), result(90, 100)],
    sweep: [],
};
test("monthly cost channels reconcile to the inverse recurring value", () => {
    const s = emptyScenario(), v = costContributions(example, s, c, "monthly");
    const expected = -c.baseline.reduce((sum, r, i) => sum + economics(example, r, c.scenario[i], s).recurring, 0) / 2;
    assert.ok(Math.abs(v.total - expected) < 1e-8);
    assert.equal(v.implementation, 0);
    assert.ok(v.runner < 0);
    assert.ok(v.labor < 0);
    assert.equal(v.maintenance, 120);
});
test("horizon multiplies recurring costs and charges implementation exactly once", () => {
    const s = emptyScenario(), monthly = costContributions(example, s, c, "monthly"), h = costContributions(example, s, c, "horizon");
    assert.equal(h.implementation, 4800);
    assert.ok(Math.abs(h.total - (monthly.total * 12 + 4800)) < 1e-8);
    const expected = -c.baseline.reduce((sum, r, i) => sum + economics(example, r, c.scenario[i], s).net, 0) / 2;
    assert.ok(Math.abs(h.total - expected) < 1e-8);
});
test("fixed-fleet work savings do not create a runner-cost contribution", () => {
    const m = structuredClone(example);
    m.pools.forEach((p) => (p.billing = "fixed"));
    const s = emptyScenario();
    assert.equal(costContributions(m, s, c, "monthly").runner, 0);
    s.runners.linux = m.pools[0].runners - 1;
    assert.equal(costContributions(m, s, c, "monthly").runner, -180);
});
test("attention is capped within each seed before taking a cost difference", () => {
    const s = emptyScenario(), m = structuredClone(example);
    m.demand.engineers = 1;
    m.demand.activeHours = 1;
    const g = buildContributionGraph(m, s, c, "unit", "monthly");
    const node = g.nodes.find((n) => n.id === "labor-cost");
    assert.equal(g.costs.labor, 0);
    assert.equal(node.value, "$0.00");
});
test("dependency path excludes siblings and final additive edges exactly reconcile", () => {
    const g = buildContributionGraph(example, emptyScenario(), c, "unit", "horizon");
    const path = contributionPath(g, "service");
    assert.ok(path.nodes.has("work"));
    assert.ok(path.nodes.has("execution"));
    assert.ok(path.nodes.has("total"));
    assert.equal(path.nodes.has("fleet"), false);
    assert.equal(path.nodes.has("investment"), false);
    const final = g.edges.filter((e) => e.to === "total");
    assert.equal(final.length, 3);
    assert.equal(final.find((e) => e.from === "runner-cost").amount, g.costs.runner);
    assert.equal(final.find((e) => e.from === "labor-cost").amount, g.costs.labor);
    assert.equal(final.find((e) => e.from === "investment").amount, g.costs.maintenance + g.costs.implementation);
    assert.ok(Math.abs(final.reduce((sum, e) => sum + e.amount, 0) - g.costs.total) <
        1e-8);
    for (const e of g.edges) {
        assert.ok(g.nodes.some((n) => n.id === e.from));
        assert.ok(g.nodes.some((n) => n.id === e.to));
        if (e.to !== "total")
            assert.equal(e.amount, undefined);
    }
});
test("graph warns on changed populations and distinguishes unavailable feedback", () => {
    const s = emptyScenario();
    s.demandScale = 0.5;
    const g = buildContributionGraph(example, s, c, "unit", "monthly");
    assert.equal(g.comparable, false);
    const empty = structuredClone(c);
    for (const r of [...empty.baseline, ...empty.scenario])
        r.gcFeedback = [];
    assert.match(buildContributionGraph(example, emptyScenario(), empty, "unit", "monthly").nodes.find((n) => n.id === "feedback").value, /No GC samples/);
});

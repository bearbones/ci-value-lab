import { test } from "./harness.js";
import assert from "./assert.js";
import { example, emptyScenario } from "../src/example.js";
import { avg, economics, infrastructure, service, validateModel, validateScenario, } from "../src/model.js";
import { arrivals, simulate, sampleService } from "../src/simulate.js";
function simple() {
    const m = structuredClone(example);
    m.pools = m.pools.slice(0, 1);
    m.pools[0].runners = 1;
    m.jobs = m.jobs.slice(0, 1);
    Object.assign(m.jobs[0], {
        mean: 10,
        median: 10,
        overhead: 0,
        failureProbability: 0,
        serialFraction: 0,
    });
    m.chains = m.chains.slice(0, 1);
    m.chains[0].jobs = ["compile"];
    m.simulation.warmupDays = 0;
    m.simulation.days = 1;
    m.simulation.replications = 1;
    return m;
}
const one = [{ at: 0, chain: "gc", key: "one" }];
test("reference formula, perfect sharding conserves work, setup is replicated", () => {
    const j = simple().jobs[0];
    assert.equal(service(j), 10);
    assert.equal(service(j, { shards: 2 }) * 2, 10);
    j.overhead = 2;
    assert.equal(service(j, { shards: 2 }), 6);
    assert.equal(service(j, { shards: 1, speedup: 2 }), 6);
});
test("a direct per-shard saving applies in full after sharding and speedup", () => {
    const j = simple().jobs[0], change = { shards: 2, speedup: 2 };
    j.overhead = 2;
    const cutMinutes = 1;
    assert.equal(service(j, { ...change, cutMinutes }), service(j, change) - cutMinutes);
});
test("three shards to one at equal wall time is a work improvement", () => {
    const j = simple().jobs[0];
    j.shards = 3;
    assert.equal(service(j, { shards: 1, speedup: 3 }), 10);
    assert.equal(service(j, { shards: 1 }), 30);
});
test("one agent serializes concurrent arrivals; two agents remove their queue", () => {
    const m = simple(), arr = [...one, { at: 0, chain: "gc", key: "two" }];
    const a = simulate(m, emptyScenario(), 1, arr);
    assert.deepEqual(a.gcFeedback, [10, 20]);
    assert.equal(a.runnerHours.linux, 20 / 60);
    const s = emptyScenario();
    s.runners.linux = 2;
    const b = simulate(m, s, 1, arr);
    assert.deepEqual(b.gcFeedback, [10, 10]);
    assert.equal(b.runnerHours.linux, a.runnerHours.linux);
});
test("a dependent listed before its prerequisite starts as soon as the prerequisite finishes", () => {
    const m = simple(), parent = m.jobs[0];
    m.jobs.push({ ...parent, id: "package", deps: [parent.id] });
    m.chains[0].jobs.unshift("package");
    const r = simulate(m, emptyScenario(), 1, one);
    assert.deepEqual(r.gcFeedback, [2 * parent.mean]);
    assert.deepEqual(r.jobQueues.package, [0]);
});
test("diamond joins wait for the slow branch; saving off-path work need not improve feedback", () => {
    const m = simple(), a = m.jobs[0];
    m.pools[0].runners = 4;
    m.jobs = [
        a,
        { ...a, id: "b", deps: ["compile"], mean: 20, median: 20 },
        { ...a, id: "c", deps: ["compile"], mean: 30, median: 30 },
        { ...a, id: "d", deps: ["b", "c"], mean: 5, median: 5 },
    ];
    m.chains[0].jobs = m.jobs.map((j) => j.id);
    assert.deepEqual(simulate(m, emptyScenario(), 1, one).gcFeedback, [45]);
    const s = emptyScenario();
    s.jobs.b = { cutMinutes: 10 };
    assert.deepEqual(simulate(m, s, 1, one).gcFeedback, [45]);
});
test("failure is early feedback, descendants skip, unrelated running work drains", () => {
    const m = simple(), a = m.jobs[0];
    m.pools[0].runners = 2;
    a.failureProbability = 1;
    a.failureFraction = 0.2;
    m.jobs = [
        a,
        { ...a, id: "b", deps: ["compile"], failureProbability: 0 },
        { ...a, id: "c", deps: [], mean: 30, median: 30, failureProbability: 0 },
    ];
    m.chains[0].jobs = m.jobs.map((j) => j.id);
    const r = simulate(m, emptyScenario(), 1, one);
    assert.deepEqual(r.gcFeedback, [2]);
    assert.equal(r.runnerHours.linux, 32 / 60);
    assert.equal(r.traces.some((t) => t.job === "b"), false);
    m.simulation.failurePolicy = "chain";
    const c = simulate(m, emptyScenario(), 1, one);
    assert.equal(c.runnerHours.linux, 4 / 60);
    assert.deepEqual(c.gcFeedback, [2]);
});
test("earlier failure detection shortens one shard while its siblings drain", () => {
    const m = simple(), j = m.jobs[0], s = emptyScenario();
    Object.assign(j, { shards: 3, overhead: 2, failureProbability: 1, failureFraction: 1 });
    s.runners.linux = j.shards;
    s.jobs.compile = { failureFraction: 0.25 };
    const r = simulate(m, s, 1, one);
    const detection = j.mean * s.jobs.compile.failureFraction;
    assert.deepEqual(r.gcFeedback, [detection]);
    assert.ok(Math.abs(r.runnerHours.linux * 60 - (detection + (j.shards - 1) * j.mean)) < 1e-9);
});
test("a later failure on a parallel branch does not replace first failure feedback", () => {
    const m = simple(), a = m.jobs[0];
    m.pools[0].runners = 2;
    a.failureProbability = 1;
    a.failureFraction = 0.2;
    m.jobs.push({ ...a, id: "other", failureFraction: 0.8 });
    m.chains[0].jobs.push("other");
    const r = simulate(m, emptyScenario(), 1, one);
    assert.deepEqual(r.gcFeedback, [a.mean * a.failureFraction]);
});
test("scheduled chains compete for the same agents", () => {
    const m = simple();
    m.chains.push({
        id: "schedule",
        kind: "scheduled",
        name: "schedule",
        jobs: ["compile"],
        dailyRuns: 1,
        minuteOfDay: 0,
    });
    const r = simulate(m, emptyScenario(), 1, [
        { at: 0, chain: "schedule", key: "a" },
        { at: 1, chain: "gc", key: "b" },
    ]);
    assert.deepEqual(r.gcFeedback, [19]);
});
test("fixed fleet work reduction frees capacity with no automatic cash saving", () => {
    const m = simple(), s = emptyScenario();
    s.jobs.compile = { speedup: 2 };
    const a = simulate(m, emptyScenario(), 1, one), b = simulate(m, s, 1, one);
    assert.equal(economics(m, a, b, s).cash, 0);
    assert.ok(b.runnerHours.linux < a.runnerHours.linux);
    m.pools[0].billing = "busy";
    assert.ok(economics(m, a, b, s).cash > 0);
});
test("capacity retirement changes fixed billing", () => {
    const m = simple(), s = emptyScenario();
    m.pools[0].runners = 3;
    s.runners.linux = 1;
    const r = simulate(m, s, 1, one);
    assert.equal(infrastructure(m, s, r), 180);
});
test("identity scenario is byte-identical, including failures and queues", () => {
    const m = structuredClone(example);
    m.simulation.days = 1;
    assert.deepEqual(simulate(m, emptyScenario()), simulate(m, emptyScenario()));
});
test("shifted lognormal recovers input mean and median statistically", () => {
    const j = example.jobs[1], xs = Array.from({ length: 30000 }, (_, i) => sampleService(j, 42, String(i))).sort((a, b) => a - b);
    assert.ok(Math.abs(avg(xs) - j.mean) < 0.3);
    assert.ok(Math.abs(xs[15000] - j.median) < 0.3);
});
test("baseline validation rejects cycles, missing pool, invalid statistics and nonfinite input", () => {
    for (const mutate of [
        (m) => (m.jobs[0].deps = ["package"]),
        (m) => (m.jobs[0].pool = "none"),
        (m) => (m.jobs[0].mean = 1),
        (m) => (m.economics.sweHourly = Infinity),
    ]) {
        const m = structuredClone(example);
        mutate(m);
        assert.throws(() => validateModel(m));
    }
    assert.throws(() => validateModel(null));
    const s = emptyScenario();
    s.jobs.compile = { shards: 0 };
    assert.throws(() => validateScenario(s, example));
});
test("work finishing exactly at the horizon leaves no backlog", () => {
    const m = simple();
    const at = m.simulation.days * 24 * 60 - m.jobs[0].mean;
    const r = simulate(m, emptyScenario(), 1, [{ ...one[0], at }]);
    assert.equal(r.backlog, 0);
    assert.equal(r.drainMinutes, 0);
});
test("cohort drains beyond horizon; utilization excludes post-horizon work", () => {
    const m = simple(), r = simulate(m, emptyScenario(), 1, [
        { at: 1435, chain: "gc", key: "late" },
    ]);
    assert.equal(r.runnerHours.linux, 10 / 60);
    assert.equal(r.occupiedHours.linux, 5 / 60);
    assert.equal(r.backlog, 1);
    assert.equal(r.drainMinutes, 5);
    assert.deepEqual(r.gcFeedback, [10]);
});
test("warmup work causes measured queues without charging it to the measured cohort", () => {
    const m = simple();
    m.simulation.warmupDays = 1;
    const r = simulate(m, emptyScenario(), 1, [
        { at: 1435, chain: "gc", key: "warm" },
        { at: 1440, chain: "gc", key: "measured" },
    ]);
    assert.deepEqual(r.gcFeedback, [15]);
    assert.equal(r.runnerHours.linux, 10 / 60);
    assert.equal(r.occupiedHours.linux, 15 / 60);
});
test("queue saturation produces a nonlinear turnaround penalty", () => {
    const m = simple(), arr = Array.from({ length: 50 }, (_, i) => ({
        at: i * 4,
        chain: "gc",
        key: String(i),
    }));
    const means = [1, 2, 3].map((n) => {
        const s = emptyScenario();
        s.runners.linux = n;
        return avg(simulate(m, s, 1, arr).gcFeedback);
    });
    assert.ok(means[0] - means[1] > means[1] - means[2]);
    assert.equal(means[2], 10);
});
test("unrelated scenario changes preserve keyed service and failure draws", () => {
    const m = simple(), j = m.jobs[0];
    m.pools[0].runners = 4;
    m.jobs.push({ ...j, id: "other", pool: "linux", mean: 20, median: 15 });
    m.chains[0].jobs.push("other");
    const s = emptyScenario();
    s.jobs.compile = { shards: 3 };
    const before = simulate(m, emptyScenario(), 42, one).traces.find((t) => t.job === "other"), after = simulate(m, s, 42, one).traces.find((t) => t.job === "other");
    assert.equal(before.end - before.start, after.end - after.start);
    assert.equal(before.outcome, after.outcome);
});
test("a physical agent is never double-booked, and recorded work reconciles", () => {
    const m = structuredClone(example);
    m.simulation.days = 1;
    m.simulation.warmupDays = 0;
    m.demand.engineers = 3;
    const r = simulate(m, emptyScenario());
    for (const p of m.pools) {
        const ts = r.traces.filter((t) => t.pool === p.id);
        assert.ok(Math.abs(ts.reduce((sum, t) => sum + (t.end - t.start) / 60, 0) -
            r.runnerHours[p.id]) < 1e-8);
        for (let agent = 0; agent < p.runners; agent++) {
            const a = ts
                .filter((t) => t.runner === agent)
                .sort((a, b) => a.start - b.start);
            for (let i = 1; i < a.length; i++)
                assert.ok(a[i].start >= a[i - 1].end - 1e-8);
        }
    }
});
test("per-run attention threshold and aggregate availability bound are explicit", () => {
    const m = simple();
    m.economics.switchAfter = 8;
    m.economics.switchMinutes = 3;
    m.economics.attentionFraction = 0;
    m.economics.attentionLow = 0;
    const s = emptyScenario();
    s.jobs.compile = { speedup: 2 };
    const a = simulate(m, emptyScenario(), 1, one), b = simulate(m, s, 1, one);
    assert.equal(a.switchHours, 0.05);
    assert.equal(b.switchHours, 0);
    assert.ok(Math.abs(economics(m, a, b, s).reclaimedHours - 1.05) < 1e-9);
    a.attentionHours = 1e9;
    a.switchHours = 1e9;
    assert.ok(economics(m, a, b, s).reclaimedHours <=
        m.demand.engineers * m.demand.activeHours * m.economics.workingDays);
});
test("near-simultaneous events never start before submission, truncate work, or delay starts on larger fleets", () => {
    const m = simple();
    m.demand.runsPerEngineerDay = 0;
    m.jobs[0].mean = 2;
    m.jobs[0].median = 2;
    m.jobs[0].shards = 2;
    m.chains.push({
        id: "s1",
        name: "First",
        kind: "scheduled",
        jobs: ["compile"],
        dailyRuns: 1,
        minuteOfDay: 0,
    }, {
        id: "s2",
        name: "Second",
        kind: "scheduled",
        jobs: ["compile"],
        dailyRuns: 1,
        minuteOfDay: 4 + 5e-9,
    });
    const oneRunner = simulate(m, emptyScenario(), 1);
    const s2One = oneRunner.traces.filter((t) => t.chain === "s2:0:0");
    assert.equal(s2One.length, 2);
    for (const tr of s2One) {
        assert.ok(tr.ready >= tr.arrival, `ready ${tr.ready} < arrival ${tr.arrival}`);
        assert.ok(tr.start >= tr.arrival, `start ${tr.start} < arrival ${tr.arrival}`);
    }
    const twoRunners = simulate(m, { ...emptyScenario(), runners: { linux: 2 } }, 1);
    const s2Two = twoRunners.traces.filter((t) => t.chain === "s2:0:0");
    for (let k = 0; k < 2; k++) {
        assert.ok(s2Two[k].start <= s2One[k].start, `adding capacity delayed shard ${k}: ${s2Two[k].start} > ${s2One[k].start}`);
    }

    // A task finishing slightly after another event keeps its full duration and dependency ordering.
    const d = simple();
    d.demand.runsPerEngineerDay = 0;
    d.pools[0].runners = 2;
    const base = d.jobs[0];
    d.jobs = [
        { ...base, id: "a", mean: 2, median: 2, deps: [] },
        { ...base, id: "b", mean: 1 + 5e-9, median: 1 + 5e-9, deps: [] },
        { ...base, id: "c", mean: 1, median: 1, deps: ["b"] },
    ];
    d.chains[0].jobs = ["a"];
    d.chains.push({
        id: "sa",
        name: "A",
        kind: "scheduled",
        jobs: ["a"],
        dailyRuns: 1,
        minuteOfDay: 0,
    }, {
        id: "sb",
        name: "B",
        kind: "scheduled",
        jobs: ["b", "c"],
        dailyRuns: 1,
        minuteOfDay: 1,
    });
    const dr = simulate(d, emptyScenario(), 1);
    const tb = dr.traces.find((t) => t.job === "b");
    const tc = dr.traces.find((t) => t.job === "c");
    assert.equal(tb.end - tb.start, 1 + 5e-9);
    assert.ok(tc.ready >= tb.end);
    assert.ok(tc.start >= tb.end);
});
test("validation rejects non-string IDs, inherited names as IDs and unknown scenario keys", () => {
    const named = (id) => {
        const m = simple();
        m.jobs[0].id = id;
        m.chains[0].jobs = [id];
        return m;
    };
    validateModel(named("package"));
    for (const id of [123, true, ["compile"], "toString", "valueOf"])
        assert.throws(() => validateModel(named(id)));
    const s = emptyScenario();
    s.jobs.compile = { toString: 42 };
    assert.throws(() => validateScenario(s, example));
});
test("GC and scheduled arrivals keep distinct run keys even when a scheduled chain is named gc", () => {
    const m = simple();
    m.pools[0].runners = 4;
    m.jobs[0].mean = 12;
    m.jobs[0].median = 10;
    m.jobs[0].overhead = 2;
    m.demand.engineers = 1;
    m.demand.runsPerEngineerDay = 1;
    m.chains = [
        {
            id: "commit",
            name: "Commit",
            kind: "gc",
            jobs: ["compile"],
            dailyRuns: 0,
            minuteOfDay: 0,
        },
        {
            id: "gc",
            name: "Scheduled GC",
            kind: "scheduled",
            jobs: ["compile"],
            dailyRuns: 1,
            minuteOfDay: 60,
        },
    ];
    validateModel(m);
    const arr = arrivals(m, emptyScenario(), 1);
    assert.equal(arr.length, 2);
    assert.equal(new Set(arr.map((a) => a.key)).size, 2);
    const r = simulate(m, emptyScenario(), 1);
    assert.equal(r.traces.length, 2);
    assert.equal(new Set(r.traces.map((t) => t.chain)).size, 2);
    assert.ok(r.traces[0].end - r.traces[0].start !== r.traces[1].end - r.traces[1].start);
});

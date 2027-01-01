import { avg, quantile, runsPerDay, service, validateModel, validateScenario, } from "./model.js";
// Counter-based keyed draws keep unrelated jobs stable when a scenario changes
// event ordering or adds shards. This is deliberately not a global RNG stream.
export function uniform(seed, key) {
    let h = (2166136261 ^ seed) >>> 0;
    for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return ((h >>> 0) + 0.5) / 4294967296;
}
export function sampleService(j, seed, key) {
    // Shifted lognormal: fixed overhead plus positive work. Mean and median
    // describe successful *individual shards* at the reference shard count.
    const median = j.median - j.overhead, mean = j.mean - j.overhead;
    const sigma = Math.sqrt(2 * Math.log(mean / median));
    const z = Math.sqrt(-2 * Math.log(uniform(seed, key + ":u"))) *
        Math.cos(2 * Math.PI * uniform(seed, key + ":v"));
    return j.overhead + median * Math.exp(sigma * z);
}
export function arrivals(m, s, seed) {
    const out = [], gc = m.chains.find((c) => c.kind === "gc"), daily = runsPerDay(m) * s.demandScale;
    for (let day = 0; day < m.simulation.days + m.simulation.warmupDays; day++) {
        const count = Math.floor(daily) + (uniform(seed, `count:${day}`) < daily % 1 ? 1 : 0);
        for (let i = 0; i < count; i++) {
            const key = `${gc.id}:${day}:${i}`, burst = uniform(seed, key + ":burst") < m.demand.burst;
            const offset = burst
                ? m.demand.activeHours *
                    60 *
                    (0.45 + uniform(seed, key + ":arrival") * 0.1)
                : uniform(seed, key + ":arrival") * m.demand.activeHours * 60;
            out.push({ at: day * 1440 + offset, chain: gc.id, key });
        }
        for (const c of m.chains.filter((c) => c.kind === "scheduled"))
            for (let k = 0; k < c.dailyRuns; k++)
                out.push({
                    at: day * 1440 + ((c.minuteOfDay + (k * 1440) / c.dailyRuns) % 1440),
                    chain: c.id,
                    key: `${c.id}:${day}:${k}`,
                });
    }
    return out.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}
export function simulate(m, s, seed = m.simulation.seed, fixture) {
    validateModel(m);
    validateScenario(s, m);
    const warm = m.simulation.warmupDays * 1440, horizon = (m.simulation.warmupDays + m.simulation.days) * 1440;
    const incoming = fixture ?? arrivals(m, s, seed), active = [], all = [];
    const slots = Object.fromEntries(m.pools.map((p) => [
        p.id,
        Array.from({ length: s.runners[p.id] ?? p.runners }, () => false),
    ]));
    const r = {
        gcFeedback: [],
        gcSuccess: [],
        attentionHours: 0,
        switchHours: 0,
        runnerHours: {},
        occupiedHours: {},
        jobQueues: {},
        gcRuns: 0,
        failures: 0,
        drainMinutes: 0,
        backlog: 0,
        traces: [],
    };
    m.pools.forEach((p) => {
        r.runnerHours[p.id] = 0;
        r.occupiedHours[p.id] = 0;
    });
    m.jobs.forEach((j) => {
        r.jobQueues[j.id] = [];
    });
    let cursor = 0, t = incoming.length ? incoming[0].at : 0, steps = 0;
    const record = (run, node, task, end, outcome) => {
        slots[node.job.pool][task.runner] = false;
        task.end = end;
        const tr = task.trace;
        tr.end = end;
        tr.outcome = outcome;
        if (run.measured)
            r.runnerHours[node.job.pool] += (end - task.start) / 60;
        r.occupiedHours[node.job.pool] +=
            Math.max(0, Math.min(end, horizon) - Math.max(task.start, warm)) / 60;
        if (run.measured && r.traces.length < 180)
            r.traces.push(tr);
    };
    while (cursor < incoming.length || active.length) {
        if (++steps > 250000)
            throw new Error("Simulation exceeds the event budget; reduce demand or days.");
        // Finish all events at this timestamp before assigning released agents.
        for (const run of active)
            for (const node of run.nodes)
                for (const task of node.tasks) {
                    if (task.state !== "running" || task.end > t)
                        continue;
                    task.state = "done";
                    record(run, node, task, t, task.fails ? "failed" : "success");
                    if (task.fails) {
                        node.state = "failed";
                        run.failed = true;
                        run.feedback ??= t;
                        if (m.simulation.failurePolicy === "chain") {
                            for (const n of run.nodes) {
                                for (const q of n.tasks) {
                                    if (q.state === "running") {
                                        record(run, n, q, t, "canceled");
                                        q.state = "canceled";
                                    }
                                    else if (q.state === "pending")
                                        q.state = "canceled";
                                }
                                if (n.state !== "done" && n.state !== "failed")
                                    n.state = "skipped";
                            }
                        }
                    }
                }
        while (cursor < incoming.length && incoming[cursor].at <= t) {
            const arrival = incoming[cursor++], chain = m.chains.find((c) => c.id === arrival.chain);
            if (!chain)
                throw new Error("Unknown fixture chain.");
            const run = {
                arrival,
                chain,
                nodes: [],
                failed: false,
                feedback: null,
                measured: arrival.at >= warm && arrival.at < horizon,
            };
            for (const id of chain.jobs) {
                const job = m.jobs.find((j) => j.id === id), change = s.jobs[id] ?? {}, n = change.shards ?? job.shards, key = arrival.key + ":" + id;
                const duration = service(job, change, sampleService(job, seed, key));
                const failed = uniform(seed, key + ":failure") <
                    (change.failureProbability ?? job.failureProbability);
                const failingShard = Math.floor(uniform(seed, key + ":failing-shard") * n);
                run.nodes.push({
                    job,
                    state: "waiting",
                    ready: 0,
                    tasks: Array.from({ length: n }, (_, shard) => ({
                        shard,
                        state: "pending",
                        start: 0,
                        end: 0,
                        runner: 0,
                        fails: failed && shard === failingShard,
                        duration: duration *
                            (failed && shard === failingShard
                                ? (change.failureFraction ?? job.failureFraction)
                                : 1),
                    })),
                });
            }
            active.push(run);
            all.push(run);
        }
        // Resolve dependency closures independent of input topological ordering.
        let changed = true;
        while (changed) {
            changed = false;
            for (const run of active)
                for (const node of run.nodes) {
                    if (node.state === "active" &&
                        node.tasks.every((q) => q.state === "done")) {
                        node.state = "done";
                        changed = true;
                    }
                    if (node.state !== "waiting")
                        continue;
                    const deps = node.job.deps.map((id) => run.nodes.find((n) => n.job.id === id));
                    if (deps.some((n) => n.state === "failed" || n.state === "skipped")) {
                        node.state = "skipped";
                        node.tasks.forEach((q) => (q.state = "canceled"));
                        changed = true;
                    }
                    else if (deps.every((n) => n.state === "done")) {
                        node.state = "active";
                        node.ready = t;
                        changed = true;
                    }
                }
        }
        // One shared, nonpreemptive, eligible FIFO queue per disjoint pool.
        const ready = active.flatMap((run) => run.nodes
            .filter((n) => n.state === "active" || n.state === "failed")
            .flatMap((node) => node.tasks
            .filter((task) => task.state === "pending")
            .map((task) => ({ run, node, task }))));
        ready.sort((a, b) => a.node.ready - b.node.ready ||
            a.run.arrival.at - b.run.arrival.at ||
            a.run.arrival.key.localeCompare(b.run.arrival.key) ||
            a.node.job.id.localeCompare(b.node.job.id) ||
            a.task.shard - b.task.shard);
        for (const { run, node, task } of ready) {
            const free = slots[node.job.pool].indexOf(false);
            if (free === -1)
                continue;
            slots[node.job.pool][free] = true;
            task.state = "running";
            task.start = t;
            task.end = t + task.duration;
            task.runner = free;
            task.trace = {
                chain: run.arrival.key,
                kind: run.chain.kind,
                job: node.job.id,
                shard: task.shard,
                pool: node.job.pool,
                runner: free,
                arrival: run.arrival.at,
                ready: node.ready,
                start: t,
                end: task.end,
                outcome: "success",
            };
            if (run.measured)
                r.jobQueues[node.job.id].push(t - node.ready);
        }
        for (let i = active.length - 1; i >= 0; i--) {
            const run = active[i];
            if (!run.nodes.every((n) => ["done", "failed", "skipped"].includes(n.state) &&
                n.tasks.every((q) => q.state === "done" || q.state === "canceled")))
                continue;
            run.feedback ??= t;
            if (run.measured && run.chain.kind === "gc") {
                const feedback = run.feedback - run.arrival.at;
                r.gcRuns++;
                r.gcFeedback.push(feedback);
                if (run.failed)
                    r.failures++;
                else
                    r.gcSuccess.push(feedback);
                r.attentionHours += Math.min(feedback, m.demand.activeHours * 60) / 60;
                if (feedback > m.economics.switchAfter)
                    r.switchHours += m.economics.switchMinutes / 60;
            }
            if (run.measured)
                r.drainMinutes = Math.max(r.drainMinutes, t - horizon);
            active.splice(i, 1);
        }
        let next = cursor < incoming.length ? incoming[cursor].at : Infinity;
        for (const run of active)
            for (const node of run.nodes)
                for (const task of node.tasks)
                    if (task.state === "running")
                        next = Math.min(next, task.end);
        if (!Number.isFinite(next)) {
            if (active.length)
                throw new Error("Deadlocked build chain.");
            break;
        }
        t = next;
    }
    // Cohort metrics drain to completion; utilization is measured in-window.
    r.backlog = all.filter((run) => run.arrival.at < horizon &&
        run.nodes.some((n) => n.tasks.some((q) => q.end > horizon))).length;
    return r;
}
export function compare(m, s) {
    const baseline = [], scenario = [];
    const base = {
        name: "Baseline",
        jobs: {},
        runners: {},
        demandScale: 1,
    };
    for (let i = 0; i < m.simulation.replications; i++) {
        const seed = (m.simulation.seed + i * 7919) >>> 0;
        baseline.push(simulate(m, base, seed));
        scenario.push(simulate(m, s, seed));
    }
    const p = m.pools[0], n = s.runners[p.id] ?? p.runners;
    const counts = [
        ...new Set([
            Math.max(1, n - 4),
            Math.max(1, n - 2),
            n,
            Math.min(64, n + 2),
            Math.min(64, n + 4),
        ]),
    ].sort((a, b) => a - b);
    const sweep = counts.map((runners) => {
        const result = simulate(m, {
            ...s,
            runners: { ...s.runners, [p.id]: runners },
        });
        return {
            runners,
            feedback: avg(result.gcFeedback),
            p95: quantile(result.gcFeedback, 0.95),
        };
    });
    return { baseline, scenario, sweep };
}

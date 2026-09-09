import type { Job, JobChange, Model, Result, Scenario } from "./types";
export const avg = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const a = [...xs].sort((x, y) => x - y),
    i = (a.length - 1) * q,
    lo = Math.floor(i);
  return a[lo] + (a[Math.ceil(i)] - a[lo]) * (i - lo);
}
export function runsPerDay(m: Model) {
  return (
    m.demand.engineers *
    (m.demand.mode === "engineer"
      ? m.demand.runsPerEngineerDay
      : m.demand.prsPerEngineerDay * m.demand.runsPerPr)
  );
}
export function service(job: Job, change: JobChange = {}, sample = job.mean) {
  const n = change.shards ?? job.shards;
  const ratio =
    job.serialFraction + ((1 - job.serialFraction) * job.shards) / n;
  return (
    job.overhead +
    Math.max(
      0.01,
      ((sample - job.overhead) * ratio) / (change.speedup ?? 1) -
        (change.cutMinutes ?? 0),
    )
  );
}
export function infrastructure(m: Model, s: Scenario, r: Result) {
  return m.pools.reduce(
    (sum, p) =>
      sum +
      (p.billing === "fixed"
        ? (s.runners[p.id] ?? p.runners) * p.monthlyPerRunner
        : ((r.runnerHours[p.id] ?? 0) / m.simulation.days) *
          m.economics.workingDays *
          p.hourly),
    0,
  );
}
export function economics(
  m: Model,
  base: Result,
  next: Result,
  s: Scenario,
  fraction = m.economics.attentionFraction,
) {
  const scale = m.economics.workingDays / m.simulation.days;
  const available =
    m.demand.engineers * m.demand.activeHours * m.simulation.days;
  const labor = (r: Result) =>
    Math.min(available, r.attentionHours * fraction + r.switchHours);
  const reclaimedHours = (labor(base) - labor(next)) * scale;
  const cash =
    infrastructure(
      m,
      { name: "baseline", jobs: {}, runners: {}, demandScale: 1 },
      base,
    ) - infrastructure(m, s, next);
  const capacityValue = reclaimedHours * m.economics.sweHourly;
  const recurring =
    cash + capacityValue - m.economics.maintenanceHours * m.economics.sweHourly;
  const investment = m.economics.effortHours * m.economics.sweHourly;
  return {
    cash,
    reclaimedHours,
    capacityValue,
    recurring,
    investment,
    payback: recurring > 0 ? investment / recurring : null,
    net: recurring * m.economics.horizonMonths - investment,
  };
}
// Parse from unknown at the file boundary. Never execute supplied expressions.
export function validateModel(input: unknown): asserts input is Model {
  const m = input as Model;
  const check = (ok: unknown, msg: string) => {
    if (!ok) throw new Error(msg);
  };
  const num = (
    v: number,
    min: number,
    max: number,
    label: string,
    int = false,
  ) =>
    check(
      typeof v === "number" &&
        Number.isFinite(v) &&
        v >= min &&
        v <= max &&
        (!int || Number.isInteger(v)),
      `${label} must be ${int ? "an integer " : ""}between ${min} and ${max}.`,
    );
  check(
    m && typeof m === "object" && m.version === 1,
    "Expected a version 1 model.",
  );
  check(
    typeof m.name === "string" && m.name.length <= 200,
    "Model name is required (up to 200 characters).",
  );
  check(
    Array.isArray(m.pools) && m.pools.length > 0 && m.pools.length <= 8,
    "Provide 1–8 pools.",
  );
  check(
    Array.isArray(m.jobs) && m.jobs.length > 0 && m.jobs.length <= 30,
    "Provide 1–30 jobs.",
  );
  check(
    Array.isArray(m.chains) && m.chains.length > 0 && m.chains.length <= 8,
    "Provide 1–8 chains.",
  );
  const ids = (items: { id: string; name: string }[], label: string) => {
    const seen = new Set<string>();
    for (const x of items) {
      check(
        x &&
          /^[a-zA-Z0-9_-]{1,60}$/.test(x.id) &&
          !seen.has(x.id) &&
          !["__proto__", "prototype", "constructor"].includes(x.id),
        `${label} IDs must be unique letters, numbers, dashes or underscores.`,
      );
      check(
        typeof x.name === "string" && x.name.length <= 200,
        `${label} name is required.`,
      );
      seen.add(x.id);
    }
    return seen;
  };
  const pools = ids(m.pools, "Pool"),
    jobs = ids(m.jobs, "Job");
  ids(m.chains, "Chain");
  for (const p of m.pools) {
    num(p.runners, 1, 64, "Runners", true);
    check(
      ["fixed", "busy"].includes(p.billing),
      "Billing must be fixed or busy.",
    );
    num(p.hourly, 0, 1000, "Hourly runner rate");
    num(p.monthlyPerRunner, 0, 100000, "Monthly runner rate");
  }
  for (const j of m.jobs) {
    check(pools.has(j.pool), `Unknown pool for ${j.id}.`);
    check(
      Array.isArray(j.deps) &&
        new Set(j.deps).size === j.deps.length &&
        j.deps.every((d) => jobs.has(d) && d !== j.id),
      `Invalid dependencies for ${j.id}.`,
    );
    num(j.shards, 1, 16, "Shards", true);
    num(j.overhead, 0, 1439, "Overhead");
    num(j.median, j.overhead + 0.01, 1440, "Median");
    num(j.mean, j.median, 2880, "Mean (lognormal requires mean ≥ median)");
    num(j.serialFraction, 0, 1, "Unshardable fraction");
    num(j.failureProbability, 0, 1, "Failure probability");
    num(j.failureFraction, 0.001, 1, "Failure time fraction");
    for (const v of [j.observedQueueMean, j.observedQueueMedian])
      if (v !== null) num(v, 0, 100000, "Observed eligible queue time");
  }
  const visiting = new Set<string>(),
    visited = new Set<string>();
  const visit = (id: string) => {
    check(!visiting.has(id), "Build dependencies contain a cycle.");
    if (visited.has(id)) return;
    visiting.add(id);
    m.jobs.find((j) => j.id === id)!.deps.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  };
  m.jobs.forEach((j) => visit(j.id));
  check(
    m.chains.filter((c) => c.kind === "gc").length === 1,
    "Version 1 supports exactly one GC chain.",
  );
  for (const c of m.chains) {
    check(["gc", "scheduled"].includes(c.kind), "Unknown chain kind.");
    check(
      Array.isArray(c.jobs) &&
        c.jobs.length > 0 &&
        new Set(c.jobs).size === c.jobs.length &&
        c.jobs.every((id) => jobs.has(id)),
      `Invalid jobs for ${c.id}.`,
    );
    check(
      c.jobs.every((id) =>
        m.jobs.find((j) => j.id === id)!.deps.every((d) => c.jobs.includes(d)),
      ),
      `Chain ${c.id} must include every dependency.`,
    );
    num(c.dailyRuns, 0, 24, "Scheduled runs per day", true);
    num(c.minuteOfDay, 0, 1439, "Scheduled minute of day");
  }
  check(
    m.demand && m.economics && m.simulation,
    "Demand, economics, and simulation are required.",
  );
  const d = m.demand,
    e = m.economics,
    s = m.simulation;
  check(["engineer", "pr"].includes(d.mode), "Unknown demand mode.");
  num(d.engineers, 1, 1000, "Engineers", true);
  num(d.runsPerEngineerDay, 0, 30, "Runs per engineer");
  num(d.prsPerEngineerDay, 0, 10, "PRs per engineer");
  num(d.runsPerPr, 1, 50, "Runs per PR");
  num(d.activeHours, 1, 24, "Active hours");
  num(d.burst, 0, 1, "Burst share");
  check(runsPerDay(m) <= 400, "Version 1 limits demand to 400 GC runs/day.");
  num(e.sweHourly, 0, 2000, "SWE hourly value");
  num(e.workingDays, 1, 31, "Working days");
  num(e.attentionFraction, 0, 1, "Attention fraction");
  num(e.attentionLow, 0, e.attentionFraction, "Attention low");
  num(e.attentionHigh, e.attentionFraction, 1, "Attention high");
  num(e.switchAfter, 0, 1440, "Switch threshold");
  num(e.switchMinutes, 0, 240, "Context restoration minutes");
  num(e.effortHours, 0, 100000, "Effort hours");
  num(e.maintenanceHours, 0, 10000, "Maintenance hours");
  num(e.horizonMonths, 1, 120, "Horizon months");
  num(s.days, 1, 14, "Simulation days", true);
  num(s.warmupDays, 0, 7, "Warmup days", true);
  num(s.replications, 1, 20, "Replications", true);
  num(s.seed, 0, 4294967295, "Seed", true);
  check(
    ["descendants", "chain"].includes(s.failurePolicy),
    "Unknown failure policy.",
  );
  check(
    m.evidence && typeof m.evidence === "object" && !Array.isArray(m.evidence),
    "Evidence must be an object.",
  );
  for (const v of Object.values(m.evidence)) {
    check(
      v &&
        ["example", "measured", "assumed"].includes(v.kind) &&
        typeof v.note === "string",
      "Invalid evidence entry.",
    );
    if (v.samples !== undefined) num(v.samples, 1, 1e9, "Sample count", true);
    if (v.window !== undefined)
      check(typeof v.window === "string", "Evidence window must be text.");
  }
}
export function validateScenario(s: Scenario, m: Model) {
  if (
    !s ||
    typeof s.name !== "string" ||
    !s.jobs ||
    typeof s.jobs !== "object" ||
    Array.isArray(s.jobs) ||
    !s.runners ||
    typeof s.runners !== "object" ||
    Array.isArray(s.runners) ||
    typeof s.demandScale !== "number" ||
    !Number.isFinite(s.demandScale) ||
    s.demandScale < 0.1 ||
    s.demandScale > 3 ||
    runsPerDay(m) * s.demandScale > 400
  )
    throw new Error("Invalid scenario or demand above 400 GC runs/day.");
  for (const [id, n] of Object.entries(s.runners))
    if (
      !m.pools.some((p) => p.id === id) ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > 64
    )
      throw new Error("Invalid scenario runner count.");
  for (const [id, c] of Object.entries(s.jobs)) {
    if (!m.jobs.some((j) => j.id === id) || !c || typeof c !== "object")
      throw new Error("Unknown scenario job.");
    for (const [key, v] of Object.entries(c)) {
      const bounds: Record<string, number[]> = {
        shards: [1, 16],
        speedup: [0.1, 16],
        cutMinutes: [0, 120],
        failureProbability: [0, 1],
        failureFraction: [0.001, 1],
      };
      if (
        !bounds[key] ||
        typeof v !== "number" ||
        !Number.isFinite(v) ||
        v < bounds[key][0] ||
        v > bounds[key][1] ||
        (key === "shards" && !Number.isInteger(v))
      )
        throw new Error(`Invalid scenario ${key}.`);
    }
  }
}

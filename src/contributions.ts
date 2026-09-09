import { avg, economics, infrastructure, runsPerDay, service } from "./model";
import type { Comparison, Model, Result, Scenario } from "./types";

export type CostPeriod = "monthly" | "horizon";
export type ContributionNode = {
  id: string;
  label: string;
  kind: "input" | "formula" | "simulation" | "valuation" | "total";
  x: number;
  y: number;
  value: string;
  change: string;
  note: string;
  formula: string;
  detail: string;
  rows: {
    label: string;
    baseline: string;
    scenario: string;
    evidence?: string;
  }[];
};
export type ContributionEdge = {
  from: string;
  to: string;
  label: string;
  amount?: number;
};
export type ContributionGraph = {
  nodes: ContributionNode[];
  edges: ContributionEdge[];
  costs: ReturnType<typeof costContributions>;
  period: CostPeriod;
  comparable: boolean;
};
const baselineScenario: Scenario = {
  name: "Baseline",
  jobs: {},
  runners: {},
  demandScale: 1,
};
const number = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });
export const costMoney = (n: number) =>
  `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const change = (a: number, b: number, unit: string) =>
  `${b - a > 0 ? "+" : ""}${number(b - a)} ${unit}`;
const pair = (a: number, b: number, unit: string) =>
  `${number(a)} → ${number(b)} ${unit}`;
/** A cost increase is positive, the inverse of the workbench's savings sign.
 * Compute each replication before aggregation. This preserves the labor cap.
 * These are additive ledger contributions, not per-input causal attribution.
 */
export function costContributions(
  m: Model,
  s: Scenario,
  c: Comparison,
  period: CostPeriod,
) {
  const months = period === "horizon" ? m.economics.horizonMonths : 1;
  const values = c.baseline.map((r, i) => economics(m, r, c.scenario[i], s));
  const runner = 0 - avg(values.map((v) => v.cash)) * months;
  const labor = 0 - avg(values.map((v) => v.capacityValue)) * months;
  const maintenance =
    m.economics.maintenanceHours * m.economics.sweHourly * months;
  const implementation =
    period === "horizon" ? m.economics.effortHours * m.economics.sweHourly : 0;
  return {
    runner,
    labor,
    maintenance,
    implementation,
    total: runner + labor + maintenance + implementation,
    months,
  };
}
export function buildContributionGraph(
  m: Model,
  s: Scenario,
  c: Comparison,
  jobId: string,
  period: CostPeriod,
): ContributionGraph {
  const j = m.jobs.find((j) => j.id === jobId) ?? m.jobs[0],
    v = s.jobs[j.id] ?? {},
    e = m.economics;
  const costs = costContributions(m, s, c, period),
    months = costs.months,
    scale = e.workingDays / m.simulation.days;
  const nodes: ContributionNode[] = [],
    edges: ContributionEdge[] = [];
  const add = (node: ContributionNode) => nodes.push(node);
  const edge = (from: string, to: string, label: string, amount?: number) =>
    edges.push({ from, to, label, amount });
  const row = (
    label: string,
    baseline: number,
    scenario = baseline,
    unit = "",
    evidence?: string,
  ) => ({
    label,
    baseline: `${number(baseline)} ${unit}`.trim(),
    scenario: `${number(scenario)} ${unit}`.trim(),
    evidence,
  });
  const mean = (side: "baseline" | "scenario", fn: (r: Result) => number) =>
    avg(c[side].map(fn));
  const jobRows = m.jobs.flatMap((job) => {
    const d = s.jobs[job.id] ?? {},
      p = `jobs.${job.id}.`;
    return [
      row(
        `${job.name}: shards`,
        job.shards,
        d.shards ?? job.shards,
        "",
        p + "shards",
      ),
      row(
        `${job.name}: successful mean`,
        job.mean,
        job.mean,
        "min",
        p + "mean",
      ),
      row(
        `${job.name}: successful median`,
        job.median,
        job.median,
        "min",
        p + "median",
      ),
      row(
        `${job.name}: repeated setup`,
        job.overhead,
        job.overhead,
        "min",
        p + "overhead",
      ),
      row(
        `${job.name}: unshardable share`,
        job.serialFraction,
        job.serialFraction,
        "",
        p + "serialFraction",
      ),
      row(`${job.name}: speedup`, 1, d.speedup ?? 1, "×"),
      row(`${job.name}: time removed`, 0, d.cutMinutes ?? 0, "min"),
    ];
  });
  add({
    id: "work",
    label: "Job work & sharding",
    kind: "input",
    x: 15,
    y: 20,
    value: pair(j.shards, v.shards ?? j.shards, "shards"),
    change: pair(1, v.speedup ?? 1, "× speedup"),
    note: j.name,
    formula:
      "Reference mean / median + setup + unshardable work + shard count + scenario changes.",
    detail:
      "The compact view follows the selected configuration. This inspector lists every job; every job contributes to the execution model. Changing shards changes both per-shard work and the number of tasks admitted.",
    rows: jobRows,
  });
  add({
    id: "service",
    label: "Per-shard service",
    kind: "formula",
    x: 285,
    y: 20,
    value: pair(service(j), service(j, v), "min"),
    change: change(service(j), service(j, v), "min at reference mean"),
    note: j.name,
    formula: "h + max(0.01, (D₀ − h) × [f + (1 − f) × n₀/n] / speedup − cut)",
    detail:
      "The displayed values evaluate the response formula at the reference mean, before queueing and failure. They are not the simulated mean after the floor. The simulator applies this transformation to sampled successful durations for every configuration.",
    rows: m.jobs.map((job) =>
      row(
        job.name,
        service(job),
        service(job, s.jobs[job.id]),
        "min at reference mean",
      ),
    ),
  });
  const demandRows = [
    row(
      "Engineers",
      m.demand.engineers,
      m.demand.engineers,
      "",
      "demand.engineers",
    ),
    ...(m.demand.mode === "engineer"
      ? [
          row(
            "Runs per engineer per day",
            m.demand.runsPerEngineerDay,
            m.demand.runsPerEngineerDay,
            "",
            "demand.runsPerEngineerDay",
          ),
        ]
      : [
          row(
            "PRs per engineer per day",
            m.demand.prsPerEngineerDay,
            m.demand.prsPerEngineerDay,
            "",
            "demand.prsPerEngineerDay",
          ),
          row(
            "Runs per PR",
            m.demand.runsPerPr,
            m.demand.runsPerPr,
            "",
            "demand.runsPerPr",
          ),
        ]),
    row("Arrival multiplier", 1, s.demandScale, "×"),
    row("GC arrivals", runsPerDay(m), runsPerDay(m) * s.demandScale, "/day"),
    row(
      "Active arrival window",
      m.demand.activeHours,
      m.demand.activeHours,
      "h",
      "demand.activeHours",
    ),
    row("Burst share", m.demand.burst, m.demand.burst, "", "demand.burst"),
    ...m.chains
      .filter((ch) => ch.kind === "scheduled")
      .flatMap((ch) => [
        row(
          ch.name,
          ch.dailyRuns,
          ch.dailyRuns,
          "runs/day",
          `chains.${ch.id}.dailyRuns`,
        ),
        row(
          `${ch.name}: offset`,
          ch.minuteOfDay,
          ch.minuteOfDay,
          "min",
          `chains.${ch.id}.minuteOfDay`,
        ),
      ]),
  ];
  add({
    id: "arrivals",
    label: "Demand & schedules",
    kind: "input",
    x: 15,
    y: 170,
    value: pair(runsPerDay(m), runsPerDay(m) * s.demandScale, "GC/day"),
    change: `${number(m.demand.burst * 100)}% burst arrivals`,
    note: `${m.chains.filter((ch) => ch.kind === "scheduled").length} scheduled chain(s)`,
    formula:
      m.demand.mode === "engineer"
        ? "Engineers × runs/engineer/day × scenario multiplier; schedules have their own cadence."
        : "Engineers × PRs/engineer/day × runs/PR × scenario multiplier; schedules have their own cadence.",
    detail:
      "These drive admitted jobs, not just a cost multiplier. Scheduled work competes for agents, but has no direct GC attention charge. Demand changes also change the population being compared.",
    rows: demandRows,
  });
  const runnersA = m.pools.reduce((a, p) => a + p.runners, 0),
    runnersB = m.pools.reduce((a, p) => a + (s.runners[p.id] ?? p.runners), 0);
  add({
    id: "fleet",
    label: "Fleet & runner rates",
    kind: "input",
    x: 15,
    y: 320,
    value: pair(runnersA, runnersB, "agents"),
    change: `${m.pools.filter((p) => p.billing === "fixed").length} fixed / ${m.pools.filter((p) => p.billing === "busy").length} usage pools`,
    note: "Capacity by compatible pool",
    formula:
      "Capacity constrains eligible job starts. Fixed billing uses provisioned agents; usage billing uses occupied hours.",
    detail:
      "Agent counts act per compatible pool, not as one interchangeable total. The direct fleet-to-bill edge supplies each pool’s billing mode/rate and fixed count. Usage capacity affects billing through simulated work; no automatic fixed-fleet cash saving is assigned to freed hours.",
    rows: m.pools.flatMap((p) => [
      row(
        p.name,
        p.runners,
        s.runners[p.id] ?? p.runners,
        "agents",
        `pools.${p.id}.runners`,
      ),
      row(
        `${p.name}: ${p.billing === "fixed" ? "fixed rate" : "usage rate"}`,
        p.billing === "fixed" ? p.monthlyPerRunner : p.hourly,
        undefined,
        p.billing === "fixed" ? "$/agent/month" : "$/occupied h",
        `pools.${p.id}.${p.billing === "fixed" ? "monthlyPerRunner" : "hourly"}`,
      ),
    ]),
  });
  add({
    id: "execution",
    label: "Shared execution model",
    kind: "simulation",
    x: 285,
    y: 170,
    value: `${m.jobs.length} jobs · ${m.pools.length} pools`,
    change: "Dependencies + FIFO + failures",
    note: "Nonlinear joint simulation",
    formula:
      "Arrival → dependency readiness → eligible-agent queue → start → finish / failure / cancellation.",
    detail:
      "This event model jointly resolves service, task counts, arrivals, compatible capacity, build dependencies and failure policy. Queue delay is an output; the model does not add observed dependency-inclusive queue delays. No dollar attribution is assigned to these nonlinear edges.",
    rows: [
      {
        label: "Failure policy",
        baseline: m.simulation.failurePolicy,
        scenario: m.simulation.failurePolicy,
      },
      ...m.jobs.flatMap((job) => [
        row(
          `${job.name}: conditional failure probability`,
          job.failureProbability,
          s.jobs[job.id]?.failureProbability ?? job.failureProbability,
          "",
          `jobs.${job.id}.failureProbability`,
        ),
        row(
          `${job.name}: failure detection fraction`,
          job.failureFraction,
          s.jobs[job.id]?.failureFraction ?? job.failureFraction,
          "",
          `jobs.${job.id}.failureFraction`,
        ),
        {
          label: `${job.name}: prerequisites`,
          baseline: job.deps.join(", ") || "None",
          scenario: job.deps.join(", ") || "None",
        },
      ]),
    ],
  });
  const work = (side: "baseline" | "scenario") =>
    mean(side, (r) => Object.values(r.runnerHours).reduce((a, b) => a + b, 0)) *
    scale;
  add({
    id: "occupied",
    label: "Occupied runner time",
    kind: "simulation",
    x: 555,
    y: 20,
    value: pair(work("baseline"), work("scenario"), "h/mo"),
    change: change(work("baseline"), work("scenario"), "h/month"),
    note: "Executed and stopped work",
    formula:
      "Sum actual shard time until stop, by pool; divide by cohort days × operating days/month.",
    detail:
      "Includes work that continues after failure feedback, and cohort work that finishes after the measurement window. Do not price total hours with a blended rate: use the pool-specific hours below. Only usage-billed pools turn this work into a direct bill.",
    rows: m.pools.map((p) =>
      row(
        p.name,
        mean("baseline", (r) => r.runnerHours[p.id]) * scale,
        mean("scenario", (r) => r.runnerHours[p.id]) * scale,
        "h/month",
      ),
    ),
  });
  const feedbackA = c.baseline.flatMap((r) => r.gcFeedback),
    feedbackB = c.scenario.flatMap((r) => r.gcFeedback);
  const queues = (side: "baseline" | "scenario") =>
    c[side].flatMap((r) => Object.values(r.jobQueues).flat());
  const feedback = (xs: number[]) =>
    xs.length ? `${number(avg(xs))} min` : "No GC samples";
  add({
    id: "feedback",
    label: "GC feedback & queues",
    kind: "simulation",
    x: 555,
    y: 170,
    value: `${feedback(feedbackA)} → ${feedback(feedbackB)}`,
    change:
      feedbackA.length && feedbackB.length
        ? change(avg(feedbackA), avg(feedbackB), "min mean feedback")
        : "GC feedback unavailable",
    note: "Full run distribution feeds attention",
    formula:
      "First fatal failure or all required jobs successful − chain arrival. Eligible queue = start − dependency-ready.",
    detail:
      "Queue delay affects the GC result through the execution timeline; it is not added again. Attention is evaluated per run, not from this displayed mean. Inspect success and failure rates below the graph; fast failures do not establish useful throughput.",
    rows: [
      {
        label: "Mean GC feedback",
        baseline: feedback(feedbackA),
        scenario: feedback(feedbackB),
      },
      row(
        "Eligible queue, started shards",
        avg(queues("baseline")),
        avg(queues("scenario")),
        "min mean",
      ),
      row(
        "GC runs in all seeds",
        c.baseline.reduce((a, r) => a + r.gcRuns, 0),
        c.scenario.reduce((a, r) => a + r.gcRuns, 0),
      ),
    ],
  });
  add({
    id: "valuation",
    label: "Attention & SWE value",
    kind: "input",
    x: 15,
    y: 470,
    value: `${number(e.attentionFraction * 100)}% of wait exposure`,
    change: `${costMoney(e.sweHourly)} / SWE hour`,
    note: "User-supplied valuation factors",
    formula:
      "Attention share + context-switch threshold and restoration cost; SWE hourly value prices labor.",
    detail:
      "These assumptions value both outcomes; they do not affect simulation. Provenance is shown per field. The aggregate attention cap comes from engineer count × active hours. Opportunity value is not a payroll saving.",
    rows: [
      row(
        "Attention share",
        e.attentionFraction,
        e.attentionFraction,
        "",
        "economics.attentionFraction",
      ),
      row(
        "Switch threshold",
        e.switchAfter,
        e.switchAfter,
        "min",
        "economics.switchAfter",
      ),
      row(
        "Context restoration",
        e.switchMinutes,
        e.switchMinutes,
        "min",
        "economics.switchMinutes",
      ),
      row(
        "SWE hour value",
        e.sweHourly,
        e.sweHourly,
        "$/h",
        "economics.sweHourly",
      ),
      row(
        "Operating days/month",
        e.workingDays,
        e.workingDays,
        "days",
        "economics.workingDays",
      ),
    ],
  });
  const laborHours = (r: Result) =>
    Math.min(
      m.demand.engineers * m.demand.activeHours * m.simulation.days,
      r.attentionHours * e.attentionFraction + r.switchHours,
    ) * scale;
  const laborA = mean("baseline", laborHours),
    laborB = mean("scenario", laborHours);
  add({
    id: "attention",
    label: "Lost engineering capacity",
    kind: "valuation",
    x: 555,
    y: 320,
    value: pair(laborA, laborB, "h/mo"),
    change: change(laborA, laborB, "h/month"),
    note: "Assumed attention response",
    formula:
      "Per run: a × min(feedback, active-day minutes)/60 + threshold restoration. Sum, then cap at available engineer-hours, per seed.",
    detail:
      "The cap and switch threshold are nonlinear. Apply them per repetition before averaging. Overlapping work and real business calendars remain unmodeled. Scheduled chains affect this node only by contending with GC.",
    rows: [
      row("Lost attention", laborA, laborB, "h/month"),
      row(
        "Unweighted capped wait exposure",
        mean("baseline", (r) => r.attentionHours) * scale,
        mean("scenario", (r) => r.attentionHours) * scale,
        "h/month",
      ),
      row(
        "Context restoration before aggregate cap",
        mean("baseline", (r) => r.switchHours) * scale,
        mean("scenario", (r) => r.switchHours) * scale,
        "h/month",
      ),
    ],
  });
  const billA = mean("baseline", (r) => infrastructure(m, baselineScenario, r)),
    billB = mean("scenario", (r) => infrastructure(m, s, r));
  add({
    id: "runner-cost",
    label: "Runner cost Δ",
    kind: "formula",
    x: 825,
    y: 20,
    value: costMoney(costs.runner),
    change: period === "monthly" ? "per month" : `over ${months} months`,
    note: "Actual billing response",
    formula:
      "Σ fixed(agent count × monthly rate) + Σ usage(occupied hours × hourly rate). Take scenario − baseline.",
    detail:
      "This is an additive cash-cost channel. The upstream occupied-hours delta can be nonzero while this delta stays zero on a fixed fleet. Maintenance and engineering attention are counted separately.",
    rows: [
      row("Monthly runner bill", billA, billB, "$"),
      row("Selected-period runner cost", billA * months, billB * months, "$"),
    ],
  });
  add({
    id: "labor-cost",
    label: "Engineering cost Δ",
    kind: "valuation",
    x: 825,
    y: 320,
    value: costMoney(costs.labor),
    change: period === "monthly" ? "per month" : `over ${months} months`,
    note: "Opportunity cost, not payroll",
    formula:
      "(Scenario lost engineering hours − baseline lost engineering hours) × SWE hour value × months.",
    detail:
      "This is additive with the runner and investment channels, but it is assumption-dependent. The graph displays a central estimate. Use the attention sensitivity range below the graph; do not interpret the central delta as a guaranteed return.",
    rows: [
      row(
        "Monthly opportunity cost",
        laborA * e.sweHourly,
        laborB * e.sweHourly,
        "$",
      ),
    ],
  });
  add({
    id: "investment",
    label: "Effort & maintenance",
    kind: "valuation",
    x: 555,
    y: 470,
    value: costMoney(costs.maintenance + costs.implementation),
    change: `${number(e.effortHours)} h effort · ${number(e.maintenanceHours)} h/mo upkeep`,
    note:
      period === "monthly"
        ? "One-time effort excluded"
        : "Includes one-time implementation",
    formula:
      period === "monthly"
        ? "Maintenance hours/month × SWE rate. One-time effort is excluded from a recurring-month comparison."
        : "(Effort hours + maintenance hours/month × horizon months) × SWE rate.",
    detail:
      "This is incremental project cost relative to doing nothing. Benefits are assumed to start immediately. Effort, maintenance and horizon are user assumptions; their values are identical factors for the comparison, while the baseline incurs no project cost.",
    rows: [
      row(
        "Implementation effort",
        e.effortHours,
        e.effortHours,
        "h",
        "economics.effortHours",
      ),
      row(
        "Monthly maintenance",
        e.maintenanceHours,
        e.maintenanceHours,
        "h/mo",
        "economics.maintenanceHours",
      ),
      row(
        "Horizon",
        e.horizonMonths,
        e.horizonMonths,
        "months",
        "economics.horizonMonths",
      ),
      row("Implementation cost included", 0, costs.implementation, "$"),
      row("Maintenance cost included", 0, costs.maintenance, "$"),
    ],
  });
  add({
    id: "total",
    label: "Overall cost Δ",
    kind: "total",
    x: 825,
    y: 470,
    value: costMoney(costs.total),
    change:
      costs.total < 0
        ? "Lower modeled cost"
        : costs.total > 0
          ? "Higher modeled cost"
          : "No modeled cost change",
    note:
      period === "monthly"
        ? "Recurring month, excludes one-time effort"
        : `${months}-month horizon, includes effort`,
    formula:
      "Δ runner cost + Δ engineering opportunity cost + incremental maintenance + implementation (horizon view only).",
    detail:
      "Scenario minus baseline: negative means lower modeled cost. This mixes cash with explicitly valued engineering capacity, so it is not the invoice delta. Incoming cost contributions reconcile exactly before display rounding. Upstream arrows express model dependencies, not an allocation of dollars among interacting inputs.",
    rows: [
      row("Runner cost contribution", 0, costs.runner, "$"),
      row("Engineering cost contribution", 0, costs.labor, "$"),
      row("Maintenance contribution", 0, costs.maintenance, "$"),
      row("Implementation contribution", 0, costs.implementation, "$"),
    ],
  });
  edge("work", "service", "Runtime response");
  edge("work", "execution", "Number of shard tasks");
  edge("service", "execution", "Sampled durations");
  edge("arrivals", "execution", "GC + scheduled arrivals");
  edge("fleet", "execution", "Compatible slots");
  edge("execution", "occupied", "Executed time");
  edge("execution", "feedback", "Completion and failure");
  edge("feedback", "attention", "Per-run wait");
  edge("arrivals", "attention", "Engineer-hour cap");
  edge("valuation", "attention", "Attention function");
  edge("valuation", "labor-cost", "SWE hourly value");
  edge("valuation", "investment", "SWE hourly value");
  edge("occupied", "runner-cost", "Usage-pool hours");
  edge("fleet", "runner-cost", "Billing modes, rates, fixed counts");
  edge("attention", "labor-cost", "Hours × SWE rate");
  edge("runner-cost", "total", "Runner contribution", costs.runner);
  edge("labor-cost", "total", "Engineering contribution", costs.labor);
  edge(
    "investment",
    "total",
    "Project contribution",
    costs.maintenance + costs.implementation,
  );
  return {
    nodes,
    edges,
    costs,
    period,
    comparable:
      s.demandScale === 1 &&
      !m.jobs.some(
        (job) =>
          s.jobs[job.id]?.failureProbability !== undefined &&
          s.jobs[job.id].failureProbability !== job.failureProbability,
      ),
  };
}
/** Ancestors and descendants, excluding siblings reached via a common child. */
export function contributionPath(
  graph: Pick<ContributionGraph, "edges">,
  id: string,
) {
  const visit = (reverse: boolean) => {
    const found = new Set([id]),
      todo = [id];
    while (todo.length) {
      const at = todo.pop()!;
      for (const edge of graph.edges) {
        const from = reverse ? edge.to : edge.from,
          to = reverse ? edge.from : edge.to;
        if (from === at && !found.has(to)) {
          found.add(to);
          todo.push(to);
        }
      }
    }
    return found;
  };
  const before = visit(true),
    after = visit(false);
  return {
    nodes: new Set([...before, ...after]),
    edges: graph.edges.filter(
      (e) =>
        (before.has(e.from) && before.has(e.to)) ||
        (after.has(e.from) && after.has(e.to)),
    ),
  };
}

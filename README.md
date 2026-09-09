# CI Value Lab

A local web workbench for asking what CI improvements are worth: shard a job, make a three-shard job fast enough to need one shard, remove ten minutes, or change fleet capacity. Start with TeamCity-style build chains and shared agents; keep runner work, feedback delay, cash and engineering capacity separate.

**The model design is the starting point:** [approaches, equations, nonlinearities, uncertainty and validation](docs/model-design.md). [TeamCity mapping and data collection](docs/teamcity-data.md) explains what to measure before trusting investment estimates.

## Run locally

Node.js 20.19+ or 22+ and npm are required.

```sh
git clone https://github.com/bearbones/ci-value-lab.git
cd ci-value-lab
npm ci
npm run dev
```

Open the localhost URL printed by Vite (usually http://127.0.0.1:5173). The app computes in a browser worker; there is no backend, account, telemetry, external font, API key or TeamCity connection. After installing dependencies, local operation needs no internet. Documentation links open GitHub only when clicked. The dev server binds to loopback.

```sh
npm run check     # deterministic engine tests, TypeScript, production build
npm run preview   # serve a prior production build locally
```

## Explore

1. Start with the **synthetic example**, or expand **Edit baseline observations and assumptions** to paste a version 1 model. Configure jobs/dependencies, GC and scheduled chains, pool billing, workload and valuation. Each job's runtime is successful **per-shard** mean and median at its baseline shard count.
2. Select a configuration. Change shards, speedup, minutes removed or failure detection; change fleet capacity independently. Reference marks remain at the baseline. The same seeded workloads run through both alternatives.
3. Start with **From variables to cost**: select a node to trace its upstream/downstream relationships, formula, and individual values with provenance. Switch between recurring monthly cost delta and the horizon including implementation. Negative delta means lower cost; only the final cost channels add together. Expand the graph for more space. Read the physical comparison, successful versus failed feedback, the capacity curve, and separate cash/capacity ledgers. A fixed fleet doesn't automatically get cheaper when work shrinks.
4. Expand valuation assumptions and use the attention sensitivity range. Saved scenarios capture physical interventions against the current baseline and share the current valuation factors. Applying a new baseline clears saved scenarios; export first if you want to retain them.
5. **Save scenario** keeps alternatives in this browser. **Export JSON** includes model, evidence, interventions, saved scenarios, engine version, seeds and completed results. **Import JSON** accepts a plain model or exported bundle, validates it and recomputes results. Workspace exports ending `.local.json` are ignored by Git. Browser storage is origin-specific; export before moving machines/ports or clearing storage.

To mark real data, add an evidence entry. Missing evidence remains “example”:

```json
"evidence": {
  "jobs.unit.mean": {
    "kind": "measured",
    "note": "Successful unit-test shards; same configuration and runner class",
    "samples": 200,
    "window": "2026-08-01 through 2026-08-31"
  },
  "jobs.unit.serialFraction": {
    "kind": "assumed",
    "note": "Needs a scaling experiment"
  }
}
```

Use `src/example.ts` / the editable JSON as the schema example. The model supports arbitrary acyclic job graphs, up to 30 configurations and eight pools, exactly one GC chain and additional scheduled chains. More than 400 GC arrivals/day is rejected to bound interactive work; scale experiments or extend the engine deliberately. Scenarios support at most 16 shards and 64 agents per pool.

## What is implemented

- Deterministic, keyed-random discrete-event simulation of DAGs, finite shared pools, GC arrivals, scheduled interference, successful service variation and failures.
- Separate shard count, repeated setup, unshardable work, performance improvement and direct time saving.
- Early failure feedback, descendant blocking, or explicit idealized immediate whole-chain cancellation; charging of work until it stops.
- Fixed monthly capacity or occupied-hour runner billing; assumed attention conversion, context restoration, effort, maintenance and simple payback.
- Paired replications, attention sensitivity, single-seed fleet sweep, per-job queue calibration table, inspectable event records and portable JSON.

## Limits that affect decisions

This is an **exploratory v0.1, not a faithful TeamCity emulator or a calibrated forecast**. Current assumptions: disjoint homogeneous always-available pools, eligible FIFO, equally sized shards, shifted-lognormal successful durations, independent logical-job failures and fixed demand. There is no automatic reuse, retry, autoscaling, priority/affinity, empirical trace importer, real work calendar, PR agent or behavioral calibration. An observation's mean and median do not establish its distribution or tail.

Queue observations are eligible-agent waits; TeamCity's total queued-to-start time can also include dependency waits. They are calibration targets, not independent delay sliders. GC feedback includes failures, so faster feedback alone is not evidence of improved successful throughput. Changed failure rates or demand populations cannot be ranked using the current labor valuation without additional recovery/quality modeling.

Engineer capacity value is an assumption-dependent opportunity estimate, not reduced payroll. Overlapping runs aren't modeled; aggregate labor is capped at available hours. The sample range across seeds is not a statistical confidence interval. The attention low/high range is sensitivity, not a probability of ROI. Synthetic daily schedules scale with operating days/month, including scheduled work; separate weekend calendars and billing lifecycles are future work.

The model design includes a staged path to empirical replay, calibration, TeamCity fidelity and investment uncertainty. Keep the physical prediction and its validation separate from the dollar conversion.

## Structure

- `src/model.ts`: equations, economics, input validation.
- `src/simulate.ts`: pure event engine, distributions, paired comparisons.
- `src/worker.ts`: cancellable background computation.
- `src/main.ts`, `src/style.css`: local workbench and provenance UI.
- `tests/`: exact accounting and scheduling fixtures; UI smoke coverage.
- `docs/`: model decisions, data collection and design rationale.

MIT licensed; copy, adapt or fork for internal use. Do not commit workplace exports to the public repository.

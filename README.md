# CI Value Lab

A local web workbench for asking what CI improvements are worth: shard a job, make a three-shard job fast enough to need one shard, remove ten minutes, or change fleet capacity. Start with TeamCity-style build chains and shared agents; keep runner work, feedback delay, cash and engineering capacity separate.

**The model design is the starting point:** [approaches, equations, nonlinearities, uncertainty and validation](docs/model-design.md). [TeamCity mapping and data collection](docs/teamcity-data.md) explains what to measure before trusting investment estimates.

## Run locally

Python 3.10+ and a modern browser are sufficient. No npm, Node.js, pip, virtual environment, or build step is needed.

```sh
git clone https://github.com/bearbones/ci-value-lab.git
cd ci-value-lab
python3 serve.py
```

Open http://127.0.0.1:5173. The Python standard-library server serves the checked-in HTML, CSS and native JavaScript modules. The simulation still runs locally in a browser worker. There is no backend computation, account, telemetry, external font, API key or TeamCity connection. Everything needed to use the app is in the checkout; operation needs no internet. Documentation links open GitHub only when clicked.

The server binds only to loopback and exposes app assets, not the repository or local model exports. Use `python3 serve.py --port 5174` if the default port is occupied. Reload the browser after source edits; there is no build watcher. You can copy the repository directory directly to another machine.

## Check changes

```sh
python3 tools/check.py
```

This runs Python `unittest` checks and launches an **already-installed** Chrome, Chromium or Edge in a temporary profile. The browser executes the same simulation modules as the app, including the worker, accounting tests, pre-migration regression fixtures and desktop/mobile UI checks. A tiny repository-owned browser harness reports results to the Python launcher over loopback. No browser, driver, or package is downloaded.

Use `--browser /path/to/chrome` or `CHROME_BIN` if discovery cannot find your browser. Missing browsers, module-load failures, failed assertions, and timeouts fail the full check. `python3 tools/check.py --python-only` explicitly runs only the server/source checks; it does **not** verify the JavaScript engine or UI. CI runs the full suite on Python 3.10 and 3.13 using the runner's installed Chrome.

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

Use `src/example.js` / the editable JSON as the schema example. The model supports arbitrary acyclic job graphs, up to 30 configurations and eight pools, exactly one GC chain and additional scheduled chains. More than 400 GC arrivals/day is rejected to bound interactive work; scale experiments or extend the engine deliberately. Scenarios support at most 16 shards and 64 agents per pool.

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

- `src/model.js`: equations, economics, input validation.
- `src/simulate.js`: pure event engine, distributions, paired comparisons.
- `src/worker.js`: cancellable background computation.
- `src/main.js`, `src/style.css`: local workbench and provenance UI.
- `serve.py`: standard-library loopback asset server.
- `tools/check.py`: standard-library test launcher.
- `tests/`: engine and accounting fixtures, plain-browser UI checks, and Python server checks.
- `docs/`: model decisions, data collection and design rationale.

MIT licensed; copy, adapt or fork for internal use. Do not commit workplace exports to the public repository.

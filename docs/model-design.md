# Modeling CI investment

Status: executable exploratory model, not calibrated to an organization. Written 2026-09-09. The checked-in numbers are synthetic. This document distinguishes the implemented slice from the target model.

## Decision to support

Compare interventions against the same observed operating point and workload. Examples: shard a test suite, optimize enough to retire shards at unchanged service time, remove ten minutes from a job, add or retire agents, reschedule expensive chains, and detect failures earlier. Report physical effects first, then valuation under explicit assumptions. Preserve multiple scenarios; never silently replace the measured baseline.

A useful answer is “this change frees 1,100 agent-hours and reduces p95 feedback by 9 minutes; the current fixed contract saves $0 until two agents are retired; payback depends on whether 5–30% of the waiting exposure is recoverable.” A single unqualified dollar figure hides the decision.

## Alternatives and selected architecture

| Approach                                          | Good at                                                                                   | Fails or becomes fragile when                                                                                       | Role                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Spreadsheet / deterministic DAG                   | Units, work accounting, critical path, quick review                                       | Means hide tails; queue time becomes an independent guess; cancellation and contention interact                     | Keep as explanatory formulas and exact test oracles                         |
| Analytical queueing (M/M/c, M/G/c approximations) | Capacity screening and saturation intuition                                               | Bursty business-hour arrivals, heterogeneous agents, fan-out/fan-in, build reuse and priorities violate assumptions | Diagnostic approximation later; do not present it as TeamCity's scheduler   |
| Monte Carlo over a DAG, with fixed queue delays   | Duration/failure uncertainty and critical-path switching                                  | Fleet changes cannot causally update queue delays                                                                   | Useful separate exogenous-queue mode later; never mix with simulated queues |
| Discrete-event simulation (DES)                   | Finite shared pools, contention, dependency readiness, cancellations, time-varying demand | Requires more inputs and validation; false precision is easy                                                        | Selected causal engine                                                      |
| Historical trace replay / empirical bootstrap     | Actual bursts, duration shapes, related failures, observed calendars                      | History doesn't contain all counterfactuals; new hardware and shards need response models                           | Preferred calibration and evaluation upgrade                                |
| Closed-loop engineer / PR simulation              | Retry storms, commit supersession, demand responding to faster CI                         | Human behavior is underidentified from aggregate CI stats                                                           | Later, opt-in; compare to fixed-demand scenarios                            |

Use a hybrid: deterministic equations for service transformations and financial accounting; seeded DES for interactions; empirical distributions and replay when available. Keep engine independent of UI, and provenance independent of values. A web worker keeps simulation off the main thread. Version the input, policies and engine; export inputs alongside results and seed. No arbitrary user JavaScript evaluation is needed.

## Causal graph

```mermaid
flowchart LR
  E[Engineers and GC frequency] --> A[Arrival stream]
  PR[PR frequency and runs per PR] -. alternative demand mode .-> A
  S[Scheduled chains and timing] --> A
  D[Build DAG and failure policies] --> R[Eligible jobs]
  A --> R
  X[Shards, setup, work, speedup] --> W[Per-shard service time]
  F[Failures and detection time] --> R
  F --> W
  P[Compatible fleet and scheduler] --> Q[Queueing simulation]
  R --> Q
  W --> Q
  Q --> T[First failure or successful GC feedback]
  Q --> H[Occupied agent-hours]
  H --> B[Usage bill or fixed capacity released]
  T --> V[Attention response function]
  V --> L[Engineering capacity value]
  B --> I[Investment comparison]
  L --> I
  C[Effort and maintenance] --> I
```

Observed queue times attach to simulated queues as validation evidence. They do not feed back into that node as extra delays. Observed medians of whole chains cannot be obtained by summing job medians. Critical paths may change between samples or scenarios.

## Domain model

Target entities:

- **Build configuration**: stable TeamCity ID, agent requirements, maximum concurrent builds, service-time distribution by outcome and agent class, checkout/setup/teardown, failure types, snapshot edges and artifact costs.
- **Build invocation**: revision/parameter identity, trigger and readiness times, lifecycle status, executed vs reused vs canceled, shard children, source observation IDs.
- **Chain template**: GC or scheduled, root configurations and dependency closure, completion/feedback definition, concurrency and cancellation policy.
- **Pool / agent class**: compatibility, slots per agent, availability calendar, speed model, fixed/leased/on-demand price, billing minimum/rounding, boot time and autoscale policy. Requirements may overlap pools; don't duplicate shared agents.
- **Workload**: per-engineer demand OR PR lifecycle demand OR recorded arrivals; schedules and bursts; retries/coalescing rules; external background load.
- **Investment**: affected variables and expected results, effort, delivery delay, maintenance, confidence, useful lifetime and acceptance criteria.
- **Evidence**: unit, scope, origin, observation window, sample count, source, exclusions, uncertainty, correlation group. An observation is still uncertain. A scenario override is not an observation.

Implemented v1: exactly one GC chain and any number of scheduled chains; explicit arbitrary acyclic dependency graphs; disjoint homogeneous always-on agent pools (one job shard per agent); identical balanced shards; eligible FIFO; mean/median successful shard runtime; per-job failure probability and early-exit fraction; descendant blocking or immediate whole-chain cancellation; fixed or occupied-hour billing; independent fixed-demand arrivals with configurable bursts. Multiple jobs and pools are editable; full model structure is editable as JSON and importable. Unsupported semantics are listed below rather than silently inferred.

## Definitions and units

All engine time is in minutes; agent work and engineer exposure are converted to hours; money uses one user-chosen currency consistently (the example displays dollars). Prices are supplied assumptions, not live cloud prices. Days are synthetic 24-hour repeated operating days, with a configurable business-hour arrival window. They are not a real weekday/weekend calendar.

For node j in run r:

- `arrival_r`: chain admission time.
- `ready_rj`: last required dependency completion, or chain admission for a source node.
- `start_rjk`: agent assignment for shard k.
- `eligible_queue_rjk = start_rjk - ready_rj`.
- `dependency_wait_rj = ready_rj - arrival_r`.
- `service_rjk = finish_rjk - start_rjk`, including setup and stopped work.
- `feedback_r = first observed fatal failure - arrival_r`, otherwise successful completion of all chain nodes minus arrival.
- `resource_drain_r`: last actual task stop, potentially later than feedback.

TeamCity's queued-to-start time may include dependency wait, change collection, agent eligibility, priorities, and other holds. Do not compare it directly with eligible queue time without decomposing it. Don't add queued-to-start to the dependency critical path again.

## Runtime and sharding response

Input successful **per-shard** walltime at reference shard count n₀, not composite walltime and not a mixture of failed/successful runs. Let h be repeated fixed overhead, D₀ a sampled reference duration, f the fraction of work within a reference shard that cannot be divided further, n the new shard count, s the improvement factor on work, and c a direct per-shard saving in minutes:

```
D(n,s,c) = h + max(0.01, (D₀ - h) × [f + (1-f) × n₀/n] / s - c)
```

The 0.01-minute floor prevents zero-duration work and does not estimate a real minimum. At n=n₀, s=1, c=0, D=D₀. h is not accelerated. f is explicitly a modeling assumption, not automatically recoverable from one observation of a sharded job. This formula models repeated/unshardable work on each shard; it is not a separate single serial stage. Represent an actual serial stage as a predecessor node instead.

For perfectly divisible work f=0, doubling n halves work time but repeats h twice as often. Service walltime may fall while total agent work grows. A three-shard job becoming one at the same per-shard walltime needs `s = f + 3(1-f)` under this formula; just setting n=1 triples its divisible work instead. Each shard is queued separately; unavailable agents can turn parallel batches into waves.

v1 shifted-lognormal fit: for mean μ and median m, both above h,

```
sigma² = 2 ln((μ-h)/(m-h))
D₀ = h + exp(ln(m-h) + sigma × Z), Z ~ Normal(0,1)
```

μ=m gives a deterministic duration. The fit rejects μ<m, although real data can have mean below median; those data require another family or empirical sampling. Mean/median do NOT determine tails or justify this family. Failure/cancellation observations must be separated to avoid fitting shortened failed work as successful service. Shards in one logical job share a sampled duration (perfect balance and shared environmental variation); different jobs are independent. Heavy tails, stragglers and correlated slowdowns require raw distributions/trace extensions. A measured composite p95 must not be passed off as shard p95.

## Demand and queue nonlinearity

Choose one demand identity:

```
GC/day = engineers × runs per engineer per day
OR
GC/day = engineers × PRs per engineer per day × runs per PR
```

Inactive-mode fields are consistency checks only. Runs per PR already include retries if the observed definition does. Do not multiply by a retry inflation factor again. v1 has no automatic retries or demand increase after faster feedback; failure probabilities change how much work executes but not how often chains arrive.

Daily demand is randomized between adjacent integer counts to preserve fractional expectation. A configurable fraction arrives during the middle 10% of the active window; the remainder arrives uniformly. Scheduled runs repeat at specified offsets and compete in the same queues. This synthetic arrival model is an assumption, not a claim about engineer behavior. Scenario and baseline reuse keyed arrival/service/failure draws; unchanged workload has exactly paired arrivals. A demand-scale change preserves draws for common run IDs but changes the population.

A rough pool workload ratio is expected occupied minutes / available agent-minutes, with a compatible-pool-specific denominator. Queue delay rises nonlinearly as load approaches available capacity. Daily average utilization can look low while daytime bursts saturate the pool. The UI labels its 24h utilization denominator. Shards synchronize arrivals, scheduled work creates peaks, and different bottlenecks can dominate at different fleet sizes. v1 plots a small one-seed capacity sweep as a diagnostic, not a smooth fitted law or confidence interval.

## Failures and cancellations

v1 samples a failure once per logical job, conditional on reaching that job, and assigns it to one shard. The probability stays constant across shard-count changes; it is not a per-shard probability accidentally multiplied by n. Failure time is a fraction of that shard's would-be service duration, including setup. Setting it earlier than setup completion corresponds to a setup failure; test-only failure timing needs a separate outcome model.

On failure, feedback is available immediately. Descendant mode prevents dependent jobs from starting; other branches and sibling shards continue. Whole-chain mode stops all current work and queued work immediately. This idealized mode assumes zero cancellation latency and an organization-level fail-fast policy; it is NOT a TeamCity default. Simultaneous events have deterministic ordering. Already completed work remains charged. Success requires all required nodes to finish successfully.

Target upgrade: per-edge TeamCity failure and cancellation actions; detection vs stop latency; “run despite failure”; retries with limits/backoff; correlated bad revisions vs infra failures/flakes; artifact/debugging work; superseding commits; cross-chain suitable-build reuse. Reuse must reference physical invocation identity to charge it only once, including shared in-progress work. Probability-only reuse rates can severely misprice work and dependency delay.

Do not celebrate fast failing chains as productivity. Inspect successful GC feedback and failure fraction alongside all-outcome feedback. Changing failure probability changes quality and recovery burden; v1 investment numbers exclude debugging, retry demand and defect risk, so such scenarios are explicitly not comparable for ranking.

## Money, capacity, and attention

Three separate ledgers:

1. **Cash**: busy-hour charge × executed agent-hours OR fixed price × provisioned runners/month. v1 fixed capacity has no automatic cash saving from shorter jobs; retiring runners is an explicit scenario. Busy billing assumes no boot/idle/rounding charge and should only be used when that matches the desired marginal model. For hourly always-on fleets, convert hourly price × billed hours/month to the fixed monthly input. No license/storage/network cost is currently included.
2. **Engineering capacity**: GC feedback exposure passed through an assumed attention function. This is an opportunity valuation, not payroll removed or proven throughput gain.
3. **Investment**: implementation SWE-hours × rate; monthly maintenance; chosen horizon. Benefit starts immediately in v1; delivery delay, ramp, discounting, confidence of success and useful life are future inputs.

For each GC with feedback T, v1's attention estimate in hours is:

```
L(T; a) = a × min(T, active_minutes_per_day)/60
          + I[T > switch_threshold] × context_restore_minutes/60
```

The coefficient a is the fraction of feedback exposure lost to attention, evaluated over low/central/high assumptions. Context restoration is additional labor, not elapsed queue time. The threshold is a deliberately visible discontinuity; smoothing or piecewise attention curves should be calibrated from behavior. All calculations evaluate the function per run before averaging. In general E[L(T)] != L(E[T]).

Aggregate lost attention is capped at engineers × active hours × simulated days before taking differences; this prevents impossible totals but does not resolve overlapping runs, background work, breaks or off-hours waiting. The per-run cap also does not align a wait with an actual work calendar. These are major reasons to collect event-linked behavior data and use a range rather than treat all elapsed time as blocked time. Scheduled chains incur infrastructure load but no GC attention charge.

```
monthly cash saving = baseline bill − scenario bill
monthly capacity value = (baseline attention − scenario attention) × SWE hourly value
monthly recurring value = cash saving + capacity value − maintenance cost
investment = effort hours × SWE hourly value
simple payback = investment / recurring value, only if recurring value > 0
horizon net value = horizon months × recurring value − investment
```

Do not add “capacity value of freed agents” on top of fixed fleet cash savings: the freed capacity is the same physical resource. Do not add payroll savings to valued engineer time. v1 annualizes cohort work with user-supplied operating days/month; fixed fleet cost covers the full month. If scheduled chains run weekends, their monthly scaling needs a separate calendar before relying on the result.

## Evidence and uncertainty

The baseline is immutable during scenario exploration. Sliders mark its reference values; selected intervention values are different in shape and color. Evidence is attached by path, e.g. `jobs.unit.mean`, `pools.linux.runners`, `economics.attentionFraction`. Omitted evidence is **example**, never silently “measured.” `measured` records should include source, dates, sample size and scope. `assumed` inputs use a dashed visual treatment. Job queue observations can be null; missing is not zero. JSON retains provenance on export.

Separate:

- **Aleatory variability**: run durations, failures, arrival timings. Paired seeded repetitions show sample-to-sample variation. v1 reports a min/max of replicated aggregate differences, explicitly not a confidence interval; its p95 is pooled across runs, not a confidence bound.
- **Epistemic uncertainty**: attention conversion, unshardable fraction, future speedup, arrival model, billing response, effort. v1 sweeps attention low/high, holding sampled physical outputs fixed. This is a sensitivity range, not a probability distribution.
- **Structural uncertainty**: different schedulers, reuse/retry policies, closed vs open workload. Compare explicit model variants, not a numerical error bar that pretends to cover missing mechanisms.

A future investment view should sweep effort and expected improvement, plot break-even contours, retain scenario portfolios, identify sensitivity rankings and show robustness across model variants. Probability of positive ROI requires justified joint input distributions; v1 does not invent it. Interventions are not additive when they share bottlenecks; evaluate combinations directly.

## Calibration and validation gates

1. Collect event-level history and distinguish dependency wait from eligible agent wait. Match build and chain definitions, branch/revision mix, workload, settings and fleet calendars.
2. Fit successful and failure outcome service distributions by class. Compare mean, median, p90/p95, shape and outliers; don't “fit” all outcomes by adjusting queue delays.
3. Replay observed arrivals and known pool availability before inventing synthetic workloads. Validate queue distributions and chain feedback, success/failure outcomes, occupied hours and pool saturation separately.
4. Hold out later days for validation. Bootstrap whole days/PRs to preserve within-group correlation. Test nighttime/weekend drains and backlog. Match failure/cancel counts, not just runtime means.
5. Predeclare tolerances appropriate to the decision; for example, distinguish a 2-minute claimed improvement only if baseline prediction error is smaller and the paired sensitivity range is stable. Do not hard-code an arbitrary accuracy percentage as acceptance.
6. Compare predicted intervention effects to a small real experiment where possible. Refit and version the baseline rather than silently moving markers.

Engine tests use exact deterministic fixtures: isolated work conservation; three-to-one speedup; contention; diamond join and noncritical changes; early failure and parallel branch draining; whole-chain stop; scheduled interference; cohort/warmup boundaries; fixed billing; identity scenario determinism; distribution moments; nonlinear queueing; malformed input and cycles. Browser checks cover controls, scenario persistence, JSON validation/import/export, and responsive layout.

The simulator starts empty, warms up for configured days, then measures admitted cohorts and drains them to completion. Occupancy is clipped to the measurement window; cohort work includes late completion. Report residual backlog and drain separately, so overloaded configurations don't look cheap because unfinished builds disappeared. Increase warmup and horizon and inspect stability before using saturated scenarios. It is a finite experiment, not proof of steady state.

## Next implementation slices

1. **Empirical inputs and calibration**: normalized read-only TeamCity export; raw duration/failure samples; recorded arrivals; observation scope; baseline residual report; held-out validation.
2. **Execution fidelity**: per-edge failure policies; canceled-vs-failed timing; composite/shared invocation identity and reuse; requirements/overlapping pools; per-configuration limits; explicit priority and fairness; retries and supersession.
3. **Capacity economics**: autoscaling, boot/cache penalties, billed lifecycle/rounding, real calendars, fixed commitments/stepwise retirement, licenses and external infrastructure.
4. **Decision uncertainty**: scenario portfolios tied to baseline versions, effort/improvement ranges, 2D break-even, empirical resampling, convergence, model-variant comparison, sensitivity and value of collecting better data.
5. **Behavior feedback**: opt-in PR/engineer agents with overlapping work, retry causes, context switches and measured turnaround-to-attention response. Keep fixed-demand comparison available.

The first pivotal workplace inputs are exact chain topology and cancellation/reuse settings; arrival and timestamp samples; agent compatibility/cost basis; successful per-shard runtimes; and which attention assumptions stakeholders are willing to use. Aggregate mean/median figures can start exploration, but cannot certify an investment recommendation.

## Interactive variable contribution graph

The workbench opens with a selectable causal graph. Grouped input nodes expose individual values and provenance in their inspector; the work/service summaries follow the selected configuration while physical and cost totals include all jobs and pools. Selecting a node highlights its ancestors and descendants, without incorrectly including siblings that only share a downstream result. The build-configuration DAG remains available below it.

Edges before valuation represent model dependencies, not additive financial attribution. Shards, work and capacity interact through the shared execution simulation; their independent savings cannot simply be summed. There is no implied percentage contribution from edge thickness. Quantifying per-variable dollar attribution would require a specified counterfactual method (such as ordered substitutions or a Shapley allocation), with an explicit treatment of interactions. This view does not claim to compute that allocation.

The graph uses **scenario minus baseline** cost signs, the inverse of the savings ledger. The endpoint reconciles runner cost delta, engineering opportunity cost delta and incremental project costs. Monthly mode excludes one-time implementation; horizon mode multiplies recurring channels by the configured horizon and adds implementation once. Calculations preserve per-replication caps before averaging and sum full-precision values before currency rounding. The endpoint combines actual billing with assumed opportunity valuation; it is not solely an invoice delta. The existing changed-demand/failure-population limitation also appears in the graph.


## Self-contained implementation and validation

The UI and event engine are plain browser JavaScript modules, loaded directly from source. Python 3.10+ standard-library code serves the app on loopback and launches checks; there is no compiler, bundler, npm/pip dependency, or package installation. The server does not receive models or perform simulation. Runtime input validation remains in `src/model.js`.

The original 23 model/accounting fixtures run in the browser. Three complete synthetic simulation results from commit `5eb004e23fc774eff0601baaa1eb22b2f42fdf3c` are retained as migration regression fixtures, covering identity, shard consolidation and capacity changes. Numeric comparisons allow a small relative/absolute tolerance for JavaScript-engine math differences; nonnumeric structure and values must match. A separate test compares the module worker with direct execution. UI tests run in 1440px and 390px iframes, including scenario persistence, validation, exported JSON roundtrip, graph paths, cost-period switching and responsive overflow.

The Python launcher uses an installed Chromium browser with a temporary profile and no browser-driver package. An opt-in test server exposes the harness and accepts a token-scoped completion report. The ordinary app server exposes neither the test assets nor that endpoint. Failed imports, assertions and timeouts cause a nonzero check exit. Python-only checks explicitly report that they skipped JavaScript/UI execution.

# TeamCity mapping and collection plan

Sources checked 2026-09-09 against JetBrains' current documentation. The workplace server version and configuration are not yet known. This is a collection specification; no TeamCity connection or API importer is implemented, and no workplace data is included.

## Semantics to preserve

Snapshot dependencies determine execution order; artifact dependencies transfer outputs. Record both separately. Reuse can replace work with an existing suitable invocation. A downstream failure action is configured per edge; a blanket whole-chain stop must be an explicit model policy. Agent affinity also needs explicit treatment. [Configuring chain dependencies](https://www.jetbrains.com/help/teamcity/configuring-dependencies.html)

Queued work is assigned to compatible available agents. TeamCity performs queue optimization, can replace equivalent queued work, estimates agent speed, and permits priority classes and manual reordering. v1's eligible FIFO on disjoint pools is an approximation that must be validated. [Working with the build queue](https://www.jetbrains.com/help/teamcity/working-with-build-queue.html)

Parallel Tests creates batch configuration copies and a composite aggregate. Each batch repeats the build steps while supported test runners execute its test subset. Count occupied time on physical batches; do not charge the composite again. Per-class granularity and batch imbalance limit ideal speedup. [Parallel Tests](https://www.jetbrains.com/help/teamcity/parallel-tests.html)

## Minimal normalized export

Prefer a read-only adapter outside the browser, with credentials in environment/config excluded from Git. Write a local normalized file; the UI imports it without needing a server or token. Follow pagination rather than assuming one response covers the period. Resolve timestamps to an unambiguous time basis; preserve raw values for audit. Pin adapter behavior to the server's API version.

Collect these fields per physical invocation:

| Field                                                          | Purpose                                                                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Build ID, configuration ID and settings version                | Stable identity; prevent counting reuse twice or mixing changed configurations                            |
| Chain/run references, snapshot dependency IDs                  | Reconstruct dependency closure and shared invocations; inspect direct vs transitive links                 |
| Trigger time/type, queue time, start/finish times              | Distinguish arrival, dependency wait and eligible queue; include schedule, VCS, manual and retry triggers |
| Agent ID, agent class, requirements and compatibility          | Attribute occupied capacity and selection constraints                                                     |
| Status, canceled/failed-to-start reason, composite flag        | Separate work from aggregates and censored outcomes                                                       |
| First fatal failure timestamp and actual stop timestamp        | Measure useful failure feedback and cancellation latency separately                                       |
| Revision, branch, custom parameters, reuse/replacement linkage | Reconstruct suitable builds and supersession without assuming independent runs                            |
| Shard/batch identity and logical parent                        | Separate reference per-shard runtime from composite duration                                              |
| Run/PR/engineer association where permitted                    | Estimate demand identities, retry causes and overlap without requiring individual productivity scoring    |

The REST Build entity exposes identifiers, lifecycle timestamps, status, agent and compatibility fields, dependencies, trigger information, cancellation information, a composite flag, and statistics. First-failure timing and exact readiness may require additional event/log data; do not infer them from finish time alone. Runtime dependency responses can include transitive ancestors; use configuration edges to reconstruct the actual DAG. [TeamCity REST Build](https://www.jetbrains.com/help/teamcity/rest/build.html)

Collect configuration snapshots for dependencies and failure actions, artifact settings, triggers, limits, requirements, parallel-test configuration and agent pools. Collect pool availability, disabled/offline periods, dynamic agent birth/death and billed instance lifecycle separately from build occupancy. Neither these billing details nor an engineer attention coefficient can be inferred from job mean runtime.

## Aggregate-only starting point

A first manual baseline may use successful per-shard mean/median walltimes, shard count, setup estimate, conditional logical-job failure probability and failed-run fraction. Label the fitted distribution as assumed. Keep eligible queue mean/median as observations to compare, not added service time. Null represents unknown.

Record window, sample count and exclusions. GC vs scheduled runs, warm vs cold cache, configuration revisions, agent classes and outcomes should not be pooled automatically. Failed/canceled runtime is truncated successful work, not necessarily a draw from the successful service distribution. Prefer days that include regular peak demand and scheduled interference, and validate on a held-out window.

## Questions to settle before calibration

- Which configurations define one GC result? Does useful feedback arrive before the final composite status? Are all commit triggers admitted, coalesced, canceled or retried?
- What exactly cancels after a failure: downstream only, queued siblings, running siblings, or the entire chain? How long until agents are released?
- Are batches reused after failures or on unchanged revisions? Are any builds shared between GC and scheduled chains?
- Which configurations compete for the same physical agents or licenses? Are pools disjoint, elastic, or affinity constrained?
- Which invoice costs actually change with reduced work? At what runner retirement or reservation boundary?
- Does “runs per PR” include retries and superseded commits? How does this reconcile with runs per engineer per day?
- How much GC latency consumes attention, and does that change around context-switch thresholds or outside work hours?

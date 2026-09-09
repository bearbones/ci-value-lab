import { buildContributionGraph } from "./contributions";
import type { ContributionGraph, CostPeriod } from "./contributions";
import { renderContributionView } from "./contribution-view";
import "./style.css";
import { example, emptyScenario } from "./example";
import {
  avg,
  economics,
  quantile,
  runsPerDay,
  service,
  validateModel,
  validateScenario,
} from "./model";
import type { Comparison, Job, Model, Scenario } from "./types";

const app = document.querySelector<HTMLDivElement>("#app")!;
const esc = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const fmt = (v: number, d = 1) =>
  Number.isFinite(v)
    ? v.toLocaleString(undefined, {
        maximumFractionDigits: d,
        minimumFractionDigits: d,
      })
    : "—";
const money = (v: number) => `${v < 0 ? "−" : ""}$${fmt(Math.abs(v), 0)}`;
let model: Model = structuredClone(example),
  scenario: Scenario = emptyScenario(),
  selected = "unit",
  saved: Scenario[] = [],
  comparison: Comparison | null = null;
let storageMessage = "";
try {
  const raw = localStorage.getItem("ci-value-lab-v1");
  if (raw) {
    const data = JSON.parse(raw);
    validateModel(data.model);
    validateScenario(data.scenario, data.model);
    model = data.model;
    scenario = data.scenario;
    saved = (data.saved ?? []).filter((s: Scenario) => {
      try {
        validateScenario(s, model);
        return true;
      } catch {
        return false;
      }
    });
    selected = model.jobs.some((j) => j.id === data.selected)
      ? data.selected
      : model.jobs[0].id;
  }
} catch {
  storageMessage =
    "Saved data could not be loaded. The example is open; import a valid model to recover.";
}
let worker: Worker | undefined,
  requestId = 0,
  pending = true,
  timer: ReturnType<typeof setTimeout>;
function persist() {
  try {
    localStorage.setItem(
      "ci-value-lab-v1",
      JSON.stringify({ model, scenario, saved, selected }),
    );
  } catch {
    status(
      "Browser storage is unavailable. Export JSON to keep your work.",
      true,
    );
  }
}
function status(message: string, error = false) {
  const el = document.querySelector<HTMLElement>("#status");
  if (el) {
    el.textContent = message;
    el.classList.toggle("error", error);
  }
}
function evidence(path: string) {
  return (
    model.evidence[path] ?? {
      kind: "example",
      note: "Synthetic example; replace with your own observation or assumption.",
    }
  );
}
function badge(path: string) {
  const e = evidence(path);
  return `<span class="badge ${e.kind}" title="${esc(e.note + (e.window ? " | " + e.window : "") + (e.samples ? " | n=" + e.samples : ""))}">${e.kind === "measured" ? "●" : e.kind === "assumed" ? "◇" : "○"} ${e.kind}</span>`;
}
function slider(
  label: string,
  key: string,
  value: number,
  min: number,
  max: number,
  step: number,
  baseline: number,
  unit: string,
  path?: string,
) {
  value = Number(value.toFixed(6));
  const marker = Math.max(
    0,
    Math.min(100, (100 * (baseline - min)) / (max - min)),
  );
  return `<div class="control"><div class="control-title"><label for="${key}">${esc(label)}</label>${path ? badge(path) : '<span class="badge assumed">◇ assumption</span>'}</div><div class="slider-row"><div class="range-wrap"><input id="${key}" data-key="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" aria-describedby="${key}-ref"><i class="baseline-tick ${path ? evidence(path).kind : "assumed"}" style="left:${marker}%" title="Reference ${baseline}"></i></div><input aria-label="${esc(label)} value" data-key="${key}" type="number" min="${min}" max="${max}" step="${step}" value="${value}"><span>${unit}</span></div><small id="${key}-ref">${path ? "Baseline" : "Reference"} ${fmt(baseline, step < 1 ? 2 : 0)} ${unit}</small></div>`;
}
function render() {
  const j = model.jobs.find((j) => j.id === selected) ?? model.jobs[0];
  selected = j.id;
  const c = scenario.jobs[j.id] ?? {},
    e = model.economics;
  app.innerHTML = `<header><div class="brand"><span class="brand-mark" aria-hidden="true">╋</span><div><h1>CI Value Lab</h1><p>Work, waiting, and what an improvement is worth.</p></div></div><nav aria-label="Model files"><button data-action="save">Save scenario</button><button data-action="export">Export JSON</button><button data-action="import">Import JSON</button><input id="file" type="file" accept=".json,application/json" hidden></nav></header>
  <div class="model-strip"><span><strong>${esc(model.name)}</strong> <span class="badge example">Local browser model</span></span><div class="legend"><span class="measured">● Measured</span><span class="assumed">◇ Assumed</span><span>○ Example</span><span class="scenario-legend">◆ Scenario</span></div></div>
  <p id="status" role="status" aria-live="polite">${esc(storageMessage || "Preparing the paired simulation…")}</p>
  <main><aside><div class="rail-heading"><h2>Explore a change</h2><button data-action="reset" class="text-button">Reset</button></div><label class="block" for="scenario-name">Scenario name</label><input id="scenario-name" class="wide" value="${esc(scenario.name)}" maxlength="120">
  <div class="presets"><button data-action="faster">10 min less</button><button data-action="consolidate">${j.shards} → 1, same service time</button></div>
  <label class="block" for="job-select">Build configuration</label><select id="job-select">${model.jobs.map((x) => `<option value="${x.id}" ${x.id === selected ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
  <p class="help">Successful per-shard baseline: ${fmt(j.mean)} min mean, ${fmt(j.median)} median. ${badge(`jobs.${j.id}.mean`)}</p>
  ${slider("Shards", "shards", c.shards ?? j.shards, 1, 16, 1, j.shards, "", `jobs.${j.id}.shards`)}
  ${slider("Work speedup", "speedup", c.speedup ?? 1, 0.1, 16, 0.05, 1, "×")}
  ${slider("Time removed per shard", "cutMinutes", c.cutMinutes ?? 0, 0, 120, 0.5, 0, "min")}
  ${slider("Failure detection point", "failureFraction", c.failureFraction ?? j.failureFraction, 0.01, 1, 0.01, j.failureFraction, "fraction", `jobs.${j.id}.failureFraction`)}
  <p id="service-preview" class="service-preview"></p>
  <details open><summary>Shared fleet</summary>${model.pools.map((p) => slider(p.name, `pool-${p.id}`, scenario.runners[p.id] ?? p.runners, 1, 64, 1, p.runners, "agents", `pools.${p.id}.runners`)).join("")}
  <p class="help">${model.pools.map((p) => `${esc(p.name)}: ${p.billing === "fixed" ? money(p.monthlyPerRunner) + "/agent/month fixed" : "$" + fmt(p.hourly, 2) + "/occupied hour"}`).join("<br>")}</p></details>
  <details><summary>Demand</summary>${slider("GC arrival volume", "demandScale", scenario.demandScale, 0.1, Math.min(3, Math.floor((400 / Math.max(1, runsPerDay(model))) * 10) / 10), 0.1, 1, "×")}<p class="help">${fmt(runsPerDay(model))} GC/day in baseline. Mode: ${model.demand.mode === "engineer" ? "engineers × runs/engineer/day" : "engineers × PRs/engineer/day × runs/PR"}. Scheduled chains keep their own cadence.</p></details>
  <details><summary>Valuation assumptions</summary><p class="help">These factors value both physical outcomes. They do not change runner work or queueing.</p>
  ${slider("Attention fraction", "attentionFraction", e.attentionFraction, e.attentionLow, e.attentionHigh, 0.01, example.economics.attentionFraction, "")}
  ${slider("Implementation effort", "effortHours", e.effortHours, 0, Math.max(240, e.effortHours), 1, 40, "h")}
  <label class="block" for="sweHourly">SWE hour value ($)</label><input id="sweHourly" data-economic="sweHourly" type="number" min="0" max="2000" value="${e.sweHourly}">
  <p class="help">Attention sensitivity ${fmt(e.attentionLow * 100, 0)}–${fmt(e.attentionHigh * 100, 0)}%. An extra ${fmt(e.switchMinutes)} min restoration cost applies above ${fmt(e.switchAfter)} min feedback. ${fmt(e.maintenanceHours)} h/month maintenance. Edit these and other factors in the baseline JSON.</p></details>
  ${saved.length ? `<details open><summary>Saved scenarios (${saved.length})</summary>${saved.map((s, i) => `<div class="saved"><button data-load="${i}">${esc(s.name)}</button><button data-remove="${i}" aria-label="Delete ${esc(s.name)}">×</button></div>`).join("")}</details>` : ""}
  </aside><section class="workspace" aria-label="Model results"><div id="results" aria-busy="true"><div class="loading">Simulating shared runners and build chains…</div></div>
  <details class="explanation"><summary>How the links work</summary><div class="prose"><p><strong>Shards + service time + arrivals + shared agents → queues → chain feedback.</strong> Snapshot dependencies release downstream jobs when their prerequisites succeed. The simulator measures first failure feedback separately from running work that continues afterward.</p><p>Per-shard duration = setup + max(0.01, (sample − setup) × [unshardable fraction + divisible fraction × baseline shards / new shards] / speedup − minutes removed).</p><p><strong>Cash savings</strong> follow billing. Fixed runners cost the same until you retire capacity. <strong>Capacity value</strong> uses an assumed share of GC waiting plus context restoration; it is not a payroll saving. Mean/median fit a shifted lognormal; identical balanced shards and eligible FIFO are assumptions.</p><p>Queue observations are calibration targets, not independent delays. Change measured inputs in the baseline editor; inspect ${model.simulation.replications} paired repetitions and the sensitivity to attention assumptions before using the valuation.</p><p>Currently omitted: suitable-build reuse, automatic retries, autoscaling, agent affinity, priority policies, shard imbalance, overlapping engineer work, and a real business calendar. A changing failure rate or demand population makes labor comparisons conditional.</p><p><a href="https://github.com/bearbones/ci-value-lab/blob/main/docs/model-design.md" target="_blank" rel="noreferrer">Read the model design and alternatives</a> · <a href="https://github.com/bearbones/ci-value-lab/blob/main/docs/teamcity-data.md" target="_blank" rel="noreferrer">TeamCity collection plan</a></p></div></details>
  <details class="baseline-editor"><summary>Edit baseline observations and assumptions</summary><p class="help">JSON supports build DAGs, GC and scheduled chains, runner rates, evidence, demand, failure policy, and valuation. Applying it starts a new baseline and clears scenarios. Omitted evidence is “example”; attach evidence by path, such as <code>jobs.unit.mean</code>, with <code>{"kind":"measured","note":"Successful shards","samples":200,"window":"2026-08"}</code>.</p><label for="baseline-json">Baseline model JSON</label><textarea id="baseline-json" spellcheck="false">${esc(JSON.stringify(model, null, 2))}</textarea><div class="editor-actions"><button data-action="apply" class="primary">Apply new baseline</button><button data-action="example">Restore synthetic example</button></div></details>
  </section></main><footer>Local computation. No accounts, telemetry, or TeamCity credentials. <span>Exploratory model v0.1 · synthetic inputs until replaced</span></footer>`;
  servicePreview();
  if (comparison) renderResults();
  document
    .querySelector("#results")
    ?.setAttribute("aria-busy", String(pending));
}
function servicePreview() {
  const j = model.jobs.find((j) => j.id === selected)!,
    c = scenario.jobs[selected] ?? {};
  const el = document.querySelector("#service-preview");
  if (el)
    el.textContent = `At the baseline mean: ${fmt(service(j, c))} min/shard × ${c.shards ?? j.shards} shards. Queues are simulated separately.`;
}
function graph() {
  const chain = model.chains.find((c) => c.kind === "gc")!,
    jobs = model.jobs.filter((j) => chain.jobs.includes(j.id));
  const levels = new Map<string, number>();
  function depth(j: Job): number {
    if (levels.has(j.id)) return levels.get(j.id)!;
    const d = j.deps.length
      ? 1 +
        Math.max(...j.deps.map((id) => depth(jobs.find((x) => x.id === id)!)))
      : 0;
    levels.set(j.id, d);
    return d;
  }
  jobs.forEach(depth);
  const cols = Math.max(...levels.values()) + 1,
    counts = Array.from(
      { length: cols },
      (_, i) => jobs.filter((j) => levels.get(j.id) === i).length,
    ),
    width = Math.max(680, cols * 180),
    height = Math.max(156, Math.max(...counts) * 90 + 30),
    seen = new Map<number, number>();
  const pos = new Map(
    jobs.map((j) => {
      const l = levels.get(j.id)!;
      const k = seen.get(l) ?? 0;
      seen.set(l, k + 1);
      return [
        j.id,
        {
          x: l * 180 + 10,
          y: height / 2 + (k - (counts[l] - 1) / 2) * 90 - 30,
        },
      ];
    }),
  );
  return `<div class="diagram-scroll"><svg class="chain-diagram" viewBox="0 0 ${width} ${height}" role="img" aria-label="GC dependency graph. Arrows run from prerequisites to dependent builds."><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8" fill="none" stroke="#8ea3b7"/></marker></defs>${jobs
    .flatMap((j) =>
      j.deps.map((d) => {
        const a = pos.get(d)!,
          b = pos.get(j.id)!;
        return `<path d="M${a.x + 150} ${a.y + 30} C${a.x + 168} ${a.y + 30},${b.x - 18} ${b.y + 30},${b.x} ${b.y + 30}" fill="none" stroke="#8ea3b7" stroke-width="2" marker-end="url(#arrow)"/>`;
      }),
    )
    .join("")}${jobs
    .map((j) => {
      const p = pos.get(j.id)!,
        c = scenario.jobs[j.id] ?? {};
      return `<g><rect x="${p.x}" y="${p.y}" width="150" height="60" rx="7" fill="${j.id === selected ? "#eee8f6" : "#edf3f8"}" stroke="${j.id === selected ? "#7355ad" : "#b8cbdc"}"/><text x="${p.x + 10}" y="${p.y + 23}" class="node-name">${esc(j.name.length > 19 ? j.name.slice(0, 18) + "…" : j.name)}</text><text x="${p.x + 10}" y="${p.y + 43}" class="node-detail">${c.shards ?? j.shards} × ${fmt(service(j, c))} min</text><title>${esc(j.name)} — ${esc(model.pools.find((p) => p.id === j.pool)!.name)}; illustrative mean service, excludes queue and failures</title></g>`;
    })
    .join("")}</svg></div>`;
}
function sweepChart(c: Comparison) {
  const w = 620,
    h = 210,
    left = 48,
    top = 12,
    right = 25,
    bottom = 36,
    max = Math.max(1, ...c.sweep.map((v) => v.p95)) * 1.1,
    minN = c.sweep[0].runners,
    maxN = c.sweep.at(-1)!.runners;
  const x = (n: number) =>
      left + ((n - minN) / Math.max(1, maxN - minN)) * (w - left - right),
    y = (v: number) => h - bottom - (v / max) * (h - top - bottom);
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Fleet sensitivity. Mean and p95 GC feedback minutes versus number of runners in the first pool.">${[0, 0.5, 1].map((t) => `<line x1="${left}" x2="${w - right}" y1="${y(max * t)}" y2="${y(max * t)}" stroke="#e2e8ee"/><text x="${left - 8}" y="${y(max * t) + 4}" text-anchor="end">${fmt(max * t, 0)}</text>`).join("")}<polyline fill="none" stroke="#869baf" stroke-width="2" stroke-dasharray="5 4" points="${c.sweep.map((v) => `${x(v.runners)},${y(v.p95)}`).join(" ")}"/><polyline fill="none" stroke="#7355ad" stroke-width="3" points="${c.sweep.map((v) => `${x(v.runners)},${y(v.feedback)}`).join(" ")}"/>${c.sweep.map((v) => `<circle cx="${x(v.runners)}" cy="${y(v.feedback)}" r="4" fill="#7355ad"><title>${v.runners} agents: mean ${fmt(v.feedback)} min, p95 ${fmt(v.p95)} min</title></circle><text x="${x(v.runners)}" y="${h - 14}" text-anchor="middle">${v.runners}</text>`).join("")}</svg>`;
}
let costPeriod: CostPeriod = "monthly",
  causalSelected = "total",
  causalExpanded = false;
let causalGraph: ContributionGraph | null = null;
let completedModel: Model | null = null,
  completedScenario: Scenario | null = null;
function renderCausal() {
  const root = document.querySelector("#causal-root");
  if (!root || !causalGraph) return;
  const old = root.querySelector(".causal-scroll");
  const left = old?.scrollLeft ?? 0,
    top = old?.scrollTop ?? 0;
  const outerTop = root.querySelector(".causal-section")?.scrollTop ?? 0;
  root.innerHTML = renderContributionView(
    causalGraph,
    completedModel ?? model,
    causalSelected,
    causalExpanded,
  );
  const next = root.querySelector(".causal-scroll");
  if (next) {
    next.scrollLeft = left;
    next.scrollTop = top;
  }
  const section = root.querySelector(".causal-section");
  if (section) section.scrollTop = outerTop;
  if (pending) {
    const status = root.querySelector(".causal-status");
    if (status)
      status.textContent =
        "Updating the graph; displayed results are from the previous simulation.";
  }
}
function renderResults() {
  if (!comparison) return;
  const c = comparison,
    allBase = c.baseline.flatMap((r) => r.gcFeedback),
    allNext = c.scenario.flatMap((r) => r.gcFeedback);
  const baseSuccess = c.baseline.flatMap((r) => r.gcSuccess),
    nextSuccess = c.scenario.flatMap((r) => r.gcSuccess);
  const values = c.baseline.map((r, i) =>
    economics(model, r, c.scenario[i], scenario),
  );
  const sensitivity = [
    model.economics.attentionLow,
    model.economics.attentionHigh,
  ]
    .map((f) =>
      avg(
        c.baseline.map(
          (r, i) => economics(model, r, c.scenario[i], scenario, f).recurring,
        ),
      ),
    )
    .sort((a, b) => a - b);
  const central = avg(values.map((v) => v.recurring)),
    invest = values[0].investment;
  const timing = c.baseline.map(
    (r, i) => avg(r.gcFeedback) - avg(c.scenario[i].gcFeedback),
  );
  const row = (label: string, a: number, b: number, unit = "min", digits = 1) =>
    `<tr><th scope="row">${label}</th><td>${fmt(a, digits)} ${unit}</td><td>${fmt(b, digits)} ${unit}</td><td class="${b < a ? "improved" : b > a ? "worse" : ""}">${b === a ? "—" : `${b < a ? "−" : "+"}${fmt(Math.abs(b - a), digits)} ${unit}`}</td></tr>`;
  const runsBase = c.baseline.reduce((n, r) => n + r.gcRuns, 0),
    runsNext = c.scenario.reduce((n, r) => n + r.gcRuns, 0);
  const failureRate = (rs: typeof c.baseline) =>
    (rs.reduce((n, r) => n + r.failures, 0) /
      Math.max(
        1,
        rs.reduce((n, r) => n + r.gcRuns, 0),
      )) *
    100;
  const riskChange =
    model.jobs.some(
      (j) =>
        scenario.jobs[j.id]?.failureProbability !== undefined &&
        scenario.jobs[j.id].failureProbability !== j.failureProbability,
    ) || scenario.demandScale !== 1;
  document.querySelector("#results")!.innerHTML =
    `<div id="causal-root"></div><details class="chain-section"><summary>Gated commit chain</summary><div class="section-title"><h2>Build dependencies</h2><span>Prerequisite → dependent</span></div>${graph()}<p class="help">Node labels show service at the reference mean, before queueing. ${model.chains
      .filter((x) => x.kind === "scheduled")
      .map(
        (x) =>
          `${esc(x.name)} shares the fleet (${x.dailyRuns}/day, offset ${fmt(x.minuteOfDay, 0)} min).`,
      )
      .join(" ")}</p></details>
  <section class="outcomes"><div class="section-title"><h2>What changes</h2><span>${runsNext} GC runs across ${model.simulation.replications} paired repetitions</span></div><div class="table-scroll"><table><thead><tr><th>Physical outcome</th><th>Baseline</th><th>Scenario</th><th>Change</th></tr></thead><tbody>
  ${row("Mean GC feedback", avg(allBase), avg(allNext))}${row("Median GC feedback", quantile(allBase, 0.5), quantile(allNext, 0.5))}${row("p95 GC feedback", quantile(allBase, 0.95), quantile(allNext, 0.95))}
  ${baseSuccess.length && nextSuccess.length ? row("Successful GC mean", avg(baseSuccess), avg(nextSuccess)) : '<tr><th>Successful GC mean</th><td colspan="3">No successful samples in at least one case</td></tr>'}
  ${row("Failed GC share", failureRate(c.baseline), failureRate(c.scenario), "%")}
  ${row("Monthly occupied runner time", (avg(c.baseline.map((r) => Object.values(r.runnerHours).reduce((a, b) => a + b, 0))) * model.economics.workingDays) / model.simulation.days, (avg(c.scenario.map((r) => Object.values(r.runnerHours).reduce((a, b) => a + b, 0))) * model.economics.workingDays) / model.simulation.days, "h")}
  </tbody></table></div><p class="help">All-outcome feedback ends at first failure or full success. Paired mean feedback saving spans ${fmt(Math.min(...timing))} to ${fmt(Math.max(...timing))} min across seeds; this is a sample range, not a confidence interval.${!runsBase || !runsNext ? " No GC demand in at least one case; zero summaries do not represent observed latency." : ""}</p></section>
  <section class="valuation"><div class="section-title"><h2>Value under your assumptions</h2><span class="badge assumed">◇ opportunity estimate</span></div>${riskChange ? '<p class="notice">Demand or failure probability changed. These populations are not equivalent; debugging, retries and quality effects are excluded. Do not use the labor estimate to rank this tradeoff.</p>' : ""}
  <div class="value-ledger"><div><span>Cash saving / month</span><strong>${money(avg(values.map((v) => v.cash)))}</strong><small>Billing response only</small></div><div><span>Engineering capacity / month</span><strong>${money(avg(values.map((v) => v.capacityValue)))}</strong><small>${fmt(avg(values.map((v) => v.reclaimedHours)))} h valued; not payroll saved</small></div><div class="net"><span>Net recurring value / month</span><strong>${money(central)}</strong><small>After ${money(model.economics.maintenanceHours * model.economics.sweHourly)} maintenance</small></div></div>
  <p class="decision">${money(invest)} implementation investment. ${central > 0 ? `Simple payback <strong>${fmt(invest / central)} months</strong>.` : "No positive payback at these assumptions."} ${fmt(model.economics.horizonMonths, 0)}-month net: <strong>${money(avg(values.map((v) => v.net)))}</strong>.</p><p class="help">At ${fmt(model.economics.attentionLow * 100, 0)}–${fmt(model.economics.attentionHigh * 100, 0)}% attention, recurring value spans <strong>${money(sensitivity[0])} to ${money(sensitivity[1])}/month</strong>. This varies an assumption, not sampling confidence. Benefits start immediately; effort and maintenance remain costs even with no physical change.</p></section>
  <section class="fleet-section"><div class="section-title"><h2>The capacity curve</h2><span>${esc(model.pools[0].name)} agents</span></div>${sweepChart(c)}<p class="help"><span class="scenario-legend">━ Mean feedback</span> &nbsp; ┄ p95 feedback (minutes). One-seed sweep of the current scenario; other pools stay fixed. Discrete points are simulations, lines are guides.</p><div class="table-scroll"><table><thead><tr><th>Pool</th><th>Billing</th><th>Scenario utilization¹</th><th>Monthly bill²</th></tr></thead><tbody>${model.pools.map((p) => `<tr><th>${esc(p.name)}</th><td>${p.billing === "fixed" ? "Fixed fleet" : "Occupied hours"}</td><td>${fmt((avg(c.scenario.map((r) => r.occupiedHours[p.id])) / ((scenario.runners[p.id] ?? p.runners) * model.simulation.days * 24)) * 100)}%</td><td>${money(p.billing === "fixed" ? (scenario.runners[p.id] ?? p.runners) * p.monthlyPerRunner : (avg(c.scenario.map((r) => r.runnerHours[p.id])) / model.simulation.days) * model.economics.workingDays * p.hourly)}</td></tr>`).join("")}</tbody></table></div><p class="help">¹ 24-hour availability denominator; business-hour saturation can be much higher. ² Occupied hours omit idle/boot billing. Maximum scenario backlog at window end: ${Math.max(...c.scenario.map((r) => r.backlog))} chains; maximum drain: ${fmt(Math.max(...c.scenario.map((r) => r.drainMinutes)))} min.</p></section>
  <details><summary>Queue calibration by build configuration</summary><p class="help">Eligible-agent queue only, excluding prerequisite wait; started shards only, GC and scheduled combined. Observations describe the baseline, so compare them with simulated baseline values.</p><div class="table-scroll"><table><thead><tr><th>Configuration</th><th>Observed mean / median</th><th>Baseline mean / median</th><th>Scenario mean / median</th></tr></thead><tbody>${model.jobs
    .map((j) => {
      const b = c.baseline.flatMap((r) => r.jobQueues[j.id]),
        n = c.scenario.flatMap((r) => r.jobQueues[j.id]);
      return `<tr><th>${esc(j.name)}</th><td>${j.observedQueueMean === null ? "—" : fmt(j.observedQueueMean)} / ${j.observedQueueMedian === null ? "—" : fmt(j.observedQueueMedian)} ${badge(`jobs.${j.id}.observedQueueMean`)}</td><td>${b.length ? `${fmt(avg(b))} / ${fmt(quantile(b, 0.5))}` : "No starts"}</td><td>${n.length ? `${fmt(avg(n))} / ${fmt(quantile(n, 0.5))}` : "No starts"}</td></tr>`;
    })
    .join("")}</tbody></table></div></details>
  <details><summary>Inspect simulated events</summary><p class="help">First ${Math.min(30, c.scenario[0].traces.length)} completed shards in seed ${model.simulation.seed}. Times are minutes since the synthetic calendar start, including warmup. Canceled work is charged until stop.</p><div class="table-scroll"><table class="trace-table"><thead><tr><th>Run / job</th><th>Agent</th><th>Ready</th><th>Start</th><th>Stop</th><th>Outcome</th></tr></thead><tbody>${c.scenario[0].traces
    .slice(0, 30)
    .map(
      (t) =>
        `<tr><th>${esc(t.chain)} / ${esc(t.job)}.${t.shard + 1}</th><td>${esc(t.pool)}.${t.runner + 1}</td><td>${fmt(t.ready)}</td><td>${fmt(t.start)}</td><td>${fmt(t.end)}</td><td>${t.outcome}</td></tr>`,
    )
    .join("")}</tbody></table></div></details>`;
  causalGraph = buildContributionGraph(
    completedModel ?? model,
    completedScenario ?? scenario,
    c,
    selected,
    costPeriod,
  );
  renderCausal();
}
function run() {
  clearTimeout(timer);
  pending = true;
  const id = ++requestId;
  document.querySelector("#results")?.setAttribute("aria-busy", "true");
  status("Updating paired simulations…");
  const graphStatus = document.querySelector(".causal-status");
  if (graphStatus)
    graphStatus.textContent =
      "Updating the graph; displayed results are from the previous simulation.";
  timer = setTimeout(() => {
    worker?.terminate();
    worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({ data }) => {
      if (data.id !== requestId) return;
      pending = false;
      if (data.error) {
        comparison = null;
        causalGraph = null;
        document.querySelector("#results")!.innerHTML = "";
        status(data.error, true);
        document.querySelector("#results")?.setAttribute("aria-busy", "false");
        return;
      }
      comparison = data.result;
      completedModel = structuredClone(model);
      completedScenario = structuredClone(scenario);
      renderResults();
      document.querySelector("#results")?.setAttribute("aria-busy", "false");
      status(
        `Simulation complete · ${model.simulation.days} evaluation days + ${model.simulation.warmupDays} warmup · ${model.simulation.replications} paired seeds · ${model.simulation.failurePolicy === "descendants" ? "failed dependencies block descendants" : "immediate whole-chain cancellation"}`,
      );
    };
    worker.onerror = () => {
      pending = false;
      comparison = null;
      causalGraph = null;
      document.querySelector("#results")!.innerHTML = "";
      status(
        "The simulation worker failed. Reduce model size and retry.",
        true,
      );
      document.querySelector("#results")?.setAttribute("aria-busy", "false");
    };
    worker.postMessage({ id, model, scenario });
    persist();
  }, 180);
}
function updateControl(el: HTMLInputElement) {
  const key = el.dataset.key;
  if (!key) return;
  const n = el.valueAsNumber;
  if (!Number.isFinite(n) || !el.checkValidity()) return;
  if (key.startsWith("pool-")) scenario.runners[key.slice(5)] = n;
  else if (key === "demandScale") scenario.demandScale = n;
  else if (key === "attentionFraction" || key === "effortHours")
    model.economics[key] = n;
  else scenario.jobs[selected] = { ...scenario.jobs[selected], [key]: n };
  document
    .querySelectorAll<HTMLInputElement>(`input[data-key="${key}"]`)
    .forEach((input) => {
      if (input !== el) input.value = String(n);
    });
  servicePreview();
  run();
}
app.addEventListener("input", (event) => {
  const el = event.target as HTMLInputElement;
  if (el.dataset.key) updateControl(el);
  if (el.id === "scenario-name") {
    scenario.name = el.value;
    persist();
  }
  if (
    el.dataset.economic &&
    el.checkValidity() &&
    Number.isFinite(el.valueAsNumber)
  ) {
    model.economics.sweHourly = el.valueAsNumber;
    run();
  }
});
app.addEventListener("change", async (event) => {
  const el = event.target as HTMLInputElement;
  if (el.id === "cost-period") {
    costPeriod = el.value as CostPeriod;
    if (comparison && !pending) {
      causalGraph = buildContributionGraph(
        completedModel ?? model,
        completedScenario ?? scenario,
        comparison,
        selected,
        costPeriod,
      );
      renderCausal();
      document
        .querySelector<HTMLSelectElement>("#cost-period")
        ?.focus({ preventScroll: true });
    }
    return;
  }
  if (el.id === "job-select") {
    selected = el.value;
    persist();
    render();
    status("Showing another configuration; current results are unchanged.");
  }
  if (el.id === "file" && el.files?.[0]) {
    try {
      if (el.files[0].size > 2_000_000)
        throw new Error("Import is limited to 2 MB.");
      const data = JSON.parse(await el.files[0].text());
      const next = data.model ?? data;
      validateModel(next);
      const nextScenario = data.scenario ?? emptyScenario();
      validateScenario(nextScenario, next);
      const nextSaved = data.saved ?? [];
      if (!Array.isArray(nextSaved) || nextSaved.length > 50)
        throw new Error("Invalid saved scenarios.");
      nextSaved.forEach((s) => validateScenario(s, next));
      model = next;
      scenario = nextScenario;
      saved = nextSaved;
      selected = model.jobs[0].id;
      comparison = null;
      render();
      run();
    } catch (error) {
      status(
        `Import rejected: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
  }
});
app.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
    "button",
  );
  if (!button) return;
  if (button.dataset.causalNode) {
    causalSelected = button.dataset.causalNode;
    renderCausal();
    document
      .querySelector<HTMLButtonElement>(
        `.causal-node[data-causal-node="${causalSelected}"]`,
      )
      ?.focus({ preventScroll: true });
    return;
  }
  if (button.dataset.causalAction === "expand") {
    causalExpanded = !causalExpanded;
    renderCausal();
    document
      .querySelector<HTMLButtonElement>('[data-causal-action="expand"]')
      ?.focus({ preventScroll: true });
    return;
  }
  if (button.dataset.load !== undefined) {
    scenario = structuredClone(saved[Number(button.dataset.load)]);
    render();
    run();
    return;
  }
  if (button.dataset.remove !== undefined) {
    saved.splice(Number(button.dataset.remove), 1);
    persist();
    render();
    return;
  }
  const action = button.dataset.action;
  if (action === "import") {
    document.querySelector<HTMLInputElement>("#file")!.click();
    return;
  }
  if (action === "export") {
    if (pending) {
      status("Wait for the current simulation before exporting its results.");
      return;
    }
    const blob = new Blob(
      [
        JSON.stringify(
          {
            format: "ci-value-lab/1",
            engine: "0.1.0",
            exportedAt: new Date().toISOString(),
            model,
            scenario,
            saved,
            results: comparison,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = "ci-value-lab.local.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status("Exported model, provenance, scenarios and the latest results.");
    return;
  }
  if (action === "save") {
    if (saved.length >= 50) {
      status("Limit of 50 saved scenarios; export or remove one first.", true);
      return;
    }
    saved.push(structuredClone(scenario));
    persist();
    render();
    status(`Saved “${scenario.name}” in this browser.`);
    return;
  }
  if (action === "apply") {
    try {
      const data = JSON.parse(
        document.querySelector<HTMLTextAreaElement>("#baseline-json")!.value,
      );
      validateModel(data);
      model = data;
      scenario = emptyScenario();
      saved = [];
      selected = model.jobs[0].id;
      comparison = null;
      render();
      run();
    } catch (error) {
      status(
        `Baseline rejected: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
    return;
  }
  if (action === "example") {
    model = structuredClone(example);
    scenario = emptyScenario();
    saved = [];
    selected = "unit";
    comparison = null;
    render();
    run();
    return;
  }
  if (action === "reset") scenario = emptyScenario();
  if (action === "faster")
    scenario.jobs[selected] = { ...scenario.jobs[selected], cutMinutes: 10 };
  if (action === "consolidate") {
    const j = model.jobs.find((j) => j.id === selected)!;
    scenario.jobs[selected] = {
      ...scenario.jobs[selected],
      shards: 1,
      speedup: j.serialFraction + (1 - j.serialFraction) * j.shards,
      cutMinutes: 0,
    };
  }
  render();
  run();
});
app.addEventListener("keydown", (event) => {
  if (causalExpanded && event.key === "Tab") {
    const section = document.querySelector(".causal-section");
    const focusables = Array.from(
      section?.querySelectorAll<HTMLElement>(
        'button,select,summary,[tabindex="0"]',
      ) ?? [],
    ).filter((el) => el.getClientRects().length > 0);
    const first = focusables[0],
      last = focusables.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
  if (event.key === "Escape" && causalExpanded) {
    causalExpanded = false;
    renderCausal();
    document
      .querySelector<HTMLButtonElement>('[data-causal-action="expand"]')
      ?.focus({ preventScroll: true });
  }
});
render();
run();

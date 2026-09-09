import { contributionPath, costMoney } from "./contributions";
import type { ContributionGraph, ContributionNode } from "./contributions";
import type { Model } from "./types";
const esc = (v: unknown) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const width = 210,
  height = 114;
function route(a: ContributionNode, b: ContributionNode): string {
  const right = a.x + width,
    mid = a.y + height / 2,
    target = b.y + height / 2;
  if (a.id === "fleet" && b.id === "runner-cost")
    return `M ${a.x} ${mid} H 5 V 8 H ${b.x + width / 2} V ${b.y}`;
  if (a.id === "runner-cost" && b.id === "total")
    return `M ${right} ${mid} H 1093 V ${target} H ${b.x + width}`;
  if (a.id === "valuation" && b.id === "labor-cost")
    return `M ${a.x + 100} ${a.y + height} V 605 H 1070 V ${target} H ${b.x + width}`;
  if (a.id === "arrivals" && b.id === "attention")
    return `M ${a.x + 145} ${a.y + height} V 306 H 523 V ${target} H ${b.x}`;
  if (a.id === "valuation" && b.id === "attention")
    return `M ${right} ${mid} C 430 ${mid}, 430 ${target}, ${b.x} ${target}`;
  if (a.x === b.x) return `M ${a.x + width / 2} ${a.y + height} V ${b.y}`;
  const bend = (right + b.x) / 2;
  return `M ${right} ${mid} C ${bend} ${mid}, ${bend} ${target}, ${b.x} ${target}`;
}
export function renderContributionView(
  g: ContributionGraph,
  m: Model,
  selected = "total",
  expanded = false,
) {
  const n = g.nodes.find((n) => n.id === selected) ?? g.nodes.at(-1)!,
    path = contributionPath(g, n.id);
  const activeEdges = new Set(path.edges);
  const connection = (id: string) =>
    `<button type="button" class="connection-link" data-causal-node="${id}">${esc(g.nodes.find((n) => n.id === id)!.label)}</button>`;
  const kind = {
    input: "Inputs",
    formula: "Formula",
    simulation: "Simulation",
    valuation: "Valuation assumption",
    total: "Cost comparison",
  };
  return `<section class="causal-section ${expanded ? "expanded" : ""}" aria-label="Variable contribution graph" ${expanded ? 'role="dialog" aria-modal="true"' : ""}>
  <div class="section-title"><div><h2>From variables to cost</h2><p class="help">Follow a variable through the model. Select a node to inspect its relationships.</p></div><button data-causal-action="expand" aria-pressed="${expanded}">${expanded ? "Restore layout" : "Expand graph"}</button></div>
  <div class="causal-toolbar"><label for="cost-period">Cost comparison <select id="cost-period" aria-label="Cost comparison"><option value="monthly" ${g.period === "monthly" ? "selected" : ""}>Recurring month</option><option value="horizon" ${g.period === "horizon" ? "selected" : ""}>${m.economics.horizonMonths}-month horizon + effort</option></select></label><span>Baseline → scenario · <strong>negative Δ = lower cost</strong></span></div>
  <p class="causal-status help">Physical paths are joint model dependencies; only the final cost contributions add together.</p>
  <div class="causal-scroll" tabindex="0" role="region" aria-label="Scrollable variable graph"><div class="causal-canvas">
  <svg class="causal-wires" width="1110" height="620" viewBox="0 0 1110 620" aria-hidden="true"><defs><marker id="causal-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto-start-reverse"><path d="M0 0 L7 3.5 L0 7 z" fill="context-stroke"/></marker></defs>
  ${g.edges
    .map((e) => {
      const a = g.nodes.find((n) => n.id === e.from)!,
        b = g.nodes.find((n) => n.id === e.to)!;
      return `<path data-causal-edge="${e.from}:${e.to}" class="causal-edge ${activeEdges.has(e) ? "active" : "muted"} ${e.amount !== undefined ? "additive" : ""} ${a.id === "valuation" ? "assumption-edge" : ""}" d="${route(a, b)}" marker-end="url(#causal-arrow)"><title>${esc(`${a.label} → ${b.label}: ${e.label}${e.amount !== undefined ? " " + costMoney(e.amount) : ""}`)}</title></path>`;
    })
    .join("")}
  </svg>
  ${g.nodes.map((node) => `<button type="button" data-causal-node="${node.id}" class="causal-node ${node.kind} ${path.nodes.has(node.id) ? "on-path" : "off-path"} ${node.id === n.id ? "selected" : ""}" aria-pressed="${node.id === n.id}" style="left:${node.x}px;top:${node.y}px"><span class="causal-kind">${kind[node.kind]}</span><strong>${esc(node.label)}</strong><span class="causal-value">${esc(node.value)}</span><span class="causal-change">${esc(node.change)}</span><small>${esc(node.note)}</small></button>`).join("")}
  </div></div>
  <div class="cost-reconciliation" aria-label="Additive cost contributions">
  <div><span>Runner Δ</span><strong data-cost="runner">${costMoney(g.costs.runner)}</strong></div><b>+</b><div class="assumed-value"><span>Engineering Δ</span><strong data-cost="labor">${costMoney(g.costs.labor)}</strong></div><b>+</b><div><span>Maintenance</span><strong data-cost="maintenance">${costMoney(g.costs.maintenance)}</strong></div><b>+</b><div><span>Implementation${g.period === "monthly" ? " (excluded)" : ""}</span><strong data-cost="implementation">${costMoney(g.costs.implementation)}</strong></div><b>=</b><div class="reconciliation-total"><span>${g.period === "monthly" ? "Monthly" : "Horizon"} cost Δ</span><strong data-cost="total">${costMoney(g.costs.total)}</strong></div>
  </div><p class="help">Cash and valued engineering capacity are combined explicitly. Contributions reconcile before cent rounding. Upstream arrows do not allocate dollars to individual variables.</p>
  ${!g.comparable ? '<p class="notice">Changed demand or failure probability makes the populations different. This cost estimate excludes recovery work and quality effects.</p>' : ""}
  <div class="causal-inspector" aria-live="polite"><div class="section-title"><h3>${esc(n.label)}</h3><span>${kind[n.kind]}</span></div><p class="causal-equation">${esc(n.formula)}</p><p>${esc(n.detail)}</p>
  <div class="causal-neighbors"><div><span>Direct inputs</span>${
    g.edges
      .filter((e) => e.to === n.id)
      .map(
        (e) =>
          `<div>${connection(e.from)}<small>${esc(e.label)}${e.amount !== undefined ? " · " + costMoney(e.amount) : ""}</small></div>`,
      )
      .join("") || "<small>User-supplied settings (listed below).</small>"
  }</div><div><span>Contributes to</span>${
    g.edges
      .filter((e) => e.from === n.id)
      .map(
        (e) =>
          `<div>${connection(e.to)}<small>${esc(e.label)}${e.amount !== undefined ? " · " + costMoney(e.amount) : ""}</small></div>`,
      )
      .join("") || "<small>Final modeled cost comparison.</small>"
  }</div></div>
  <details><summary>Values and provenance (${n.rows.length})</summary><div class="table-scroll"><table><thead><tr><th>Variable</th><th>Baseline</th><th>Scenario</th><th>Source</th></tr></thead><tbody>${n.rows
    .map((row) => {
      const ev = row.evidence
        ? (m.evidence[row.evidence] ?? {
            kind: "example",
            note: "Synthetic example; no observation recorded.",
          })
        : undefined;
      return `<tr><th>${esc(row.label)}</th><td>${esc(row.baseline)}</td><td>${esc(row.scenario)}</td><td>${ev ? `<span class="badge ${ev.kind}" title="${esc(ev.note)}">${ev.kind === "measured" ? "●" : ev.kind === "assumed" ? "◇" : "○"} ${ev.kind}</span><small class="evidence-note">${esc(ev.note)}${ev.samples ? " · n=" + ev.samples : ""}${ev.window ? " · " + esc(ev.window) : ""}</small>` : '<span class="badge">Model / scenario</span>'}</td></tr>`;
    })
    .join("")}</tbody></table></div></details></div></section>`;
}

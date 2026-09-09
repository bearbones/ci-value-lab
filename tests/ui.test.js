import assert from './assert.js';
import { test } from './harness.js';

const pause = () => new Promise(resolve => setTimeout(resolve, 35));
async function until(check, message, timeout = 30000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    if (check()) return;
    await pause();
  }
  throw new Error(`Timed out: ${message}`);
}
function one(doc, selector) {
  const matches = doc.querySelectorAll(selector);
  assert.equal(matches.length, 1);
  return matches[0];
}
function set(doc, selector, value, type = 'input') {
  const input = one(doc, selector);
  input.value = value;
  input.dispatchEvent(new doc.defaultView.Event(type, {bubbles:true}));
}
const ready = doc => until(() => doc.querySelector('#status')?.textContent.includes('Simulation complete'), 'simulation completion');
const click = (doc, selector) => one(doc, selector).click();
const text = (doc, selector) => one(doc, selector).textContent;
async function withApp(width, run) {
  const frame = document.createElement('iframe');
  frame.title = `Workbench ${width}px test`;
  frame.style.cssText = `display:block;border:0;width:${width}px;height:1000px;`;
  const loaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
  frame.src = '/'; document.body.append(frame);
  try {
    await loaded;
    const doc = frame.contentDocument, errors = [];
    frame.contentWindow.addEventListener('error', event => errors.push(event.message));
    await ready(doc);
    // Each case starts from a fresh synthetic baseline through the real UI.
    one(doc, '.baseline-editor').open = true;
    click(doc, '[data-action="example"]'); await ready(doc);
    await run(doc);
    assert.deepEqual(errors, []);
  } finally {frame.remove();}
}
for (const width of [1440, 390]) {
  test(`UI ${width}px: shard scenario, accounting, save/reset/load and reload persistence`, () => withApp(width, async doc => {
    const before = text(doc, '.outcomes');
    click(doc, '[data-action="consolidate"]'); await ready(doc);
    assert.equal(one(doc, 'input[type="number"][data-key="shards"]').value, '1');
    assert.match(text(doc, '#service-preview'), /24.0 min\/shard × 1 shards/);
    assert.ok(before !== text(doc, '.outcomes'));
    assert.equal(text(doc, '.value-ledger > div:first-child strong'), '$0');
    set(doc, '#scenario-name', 'Self-contained scenario'); click(doc, '[data-action="save"]');
    click(doc, '[data-action="reset"]'); await ready(doc);
    click(doc, '[data-load="0"]'); await ready(doc);
    assert.equal(one(doc, 'input[type="number"][data-key="shards"]').value, '1');
    const frame = doc.defaultView.frameElement;
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
    doc.defaultView.location.reload(); await loaded;
    doc = frame.contentDocument; await ready(doc);
    assert.equal(one(doc, '#scenario-name').value, 'Self-contained scenario');
    assert.equal(one(doc, 'input[type="number"][data-key="shards"]').value, '1');
  }));
  test(`UI ${width}px: baseline validation, measured provenance and exported-file import`, () => withApp(width, async doc => {
    one(doc, '.baseline-editor').open = true;
    const model = JSON.parse(one(doc, '#baseline-json').value);
    const invalid = structuredClone(model); invalid.jobs[0].deps = ['package'];
    set(doc, '#baseline-json', JSON.stringify(invalid)); click(doc, '[data-action="apply"]');
    assert.match(text(doc, '#status'), /cycle/);
    model.name = 'Measured fixture'; model.evidence['jobs.unit.mean'] = {kind:'measured',note:'Synthetic test observation',samples:30};
    set(doc, '#baseline-json', JSON.stringify(model)); click(doc, '[data-action="apply"]'); await ready(doc);
    set(doc, '#job-select', 'unit', 'change');
    assert.match(text(doc, 'aside > .help'), /measured/);
    let exported;
    const win = doc.defaultView, original = win.URL.createObjectURL;
    win.URL.createObjectURL = blob => {exported = blob; return original.call(win.URL, blob);};
    try {click(doc, '[data-action="export"]');} finally {win.URL.createObjectURL = original;}
    assert.ok(exported instanceof win.Blob);
    const contents = await exported.text(), bundle = JSON.parse(contents);
    assert.equal(bundle.model.evidence['jobs.unit.mean'].samples, 30);
    assert.ok(bundle.results.scenario.length > 0);
    // Feed the exact exported bytes through the normal file-input handler.
    const transfer = new win.DataTransfer();
    transfer.items.add(new win.File([contents], 'roundtrip.local.json', {type:'application/json'}));
    const file = one(doc, '#file'); file.files = transfer.files;
    file.dispatchEvent(new win.Event('change', {bubbles:true}));
    await ready(doc);
    assert.match(text(doc, '.model-strip'), /Measured fixture/);
  }));
  test(`UI ${width}px: responsive layout, numeric intervention and fresh graph results`, () => withApp(width, async doc => {
    assert.ok(doc.documentElement.scrollWidth <= doc.defaultView.innerWidth);
    set(doc, 'input[type="number"][data-key="cutMinutes"]', '10');
    assert.match(text(doc, '.causal-status'), /previous simulation/);
    await ready(doc);
    assert.match(text(doc, '#service-preview'), /14.0 min\/shard/);
    assert.equal(one(doc, '#results').getAttribute('aria-busy'), 'false');
    assert.match(text(doc, '.causal-node[data-causal-node="service"] .causal-value'), /24 → 14 min/);
  }));
  test(`UI ${width}px: variable paths, horizon reconciliation and expanded graph`, () => withApp(width, async doc => {
    const initial = text(doc, '[data-cost="total"]');
    click(doc, '.causal-node[data-causal-node="service"]');
    assert.equal(text(doc, '.causal-inspector h3'), 'Per-shard service');
    assert.ok(one(doc, '.causal-node[data-causal-node="total"]').classList.contains('on-path'));
    assert.ok(one(doc, '.causal-node[data-causal-node="fleet"]').classList.contains('off-path'));
    assert.equal(doc.activeElement.dataset.causalNode, 'service');
    set(doc, '#cost-period', 'horizon', 'change');
    assert.equal(text(doc, '[data-cost="implementation"]'), '$4,800.00');
    assert.ok(text(doc, '[data-cost="total"]') !== initial);
    const amounts = Array.from(doc.querySelectorAll('.cost-reconciliation [data-cost]'), el => Number(el.textContent.replace('−','-').replace(/[$,]/g,'')));
    assert.ok(Math.abs(amounts.slice(0,4).reduce((a,b)=>a+b,0)-amounts[4])<0.04);
    click(doc, '[data-causal-action="expand"]');
    assert.ok(one(doc, '.causal-section').classList.contains('expanded'));
    one(doc, '[data-causal-action="expand"]').dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.ok(!one(doc, '.causal-section').classList.contains('expanded'));
    click(doc, '[data-action="consolidate"]'); await ready(doc);
    assert.equal(text(doc, '.causal-node[data-causal-node="work"] .causal-value'), '3 → 1 shards');
  }));
}

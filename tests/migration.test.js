import assert from './assert.js';
import { test } from './harness.js';
import { simulate } from '../src/simulate.js';
import { example, emptyScenario } from '../src/example.js';
import { compare } from '../src/simulate.js';

function equivalent(actual, expected, path = '$') {
  if (typeof expected === 'number') {
    assert.ok(typeof actual === 'number' && Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${path}: ${actual} != ${expected}`);
  } else if (expected !== null && typeof expected === 'object') {
    assert.equal(Array.isArray(actual), Array.isArray(expected));
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
    for (const key of Object.keys(expected)) equivalent(actual[key], expected[key], `${path}.${key}`);
  } else assert.equal(actual, expected);
}
test('native browser engine matches pre-migration results for identity, sharding and capacity', async () => {
  const response = await fetch('./fixtures/pre-migration.json');
  assert.ok(response.ok);
  const fixture = await response.json();
  for (const item of fixture.cases) equivalent(simulate(fixture.model, item.scenario, 42), item.result);
});
test('native module worker reproduces direct model execution', async () => {
  const model = structuredClone(example), scenario = emptyScenario();
  model.simulation.days = 1; model.simulation.warmupDays = 0; model.simulation.replications = 1;
  model.demand.engineers = 2;
  const worker = new Worker('/src/worker.js', {type:'module'});
  try {
    const output = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Worker timed out')), 20000);
      worker.onmessage = ({data}) => {clearTimeout(timer);resolve(data);};
      worker.onerror = event => {clearTimeout(timer);reject(new Error(event.message));};
      worker.postMessage({id:17, model, scenario});
    });
    assert.equal(output.id, 17); assert.equal(output.error, undefined);
    assert.deepEqual(output.result, compare(model, scenario));
  } finally {worker.terminate();}
});

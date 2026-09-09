// Minimal assertions for this repository's plain-browser tests.
function fail(message) { throw new Error(message); }
function deepEqual(a, b, path = '$') {
  if (Object.is(a, b)) return;
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null)
    fail(`${path}: ${String(a)} !== ${String(b)}`);
  if (Array.isArray(a) !== Array.isArray(b)) fail(`${path}: array/object mismatch`);
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort();
  if (ak.length !== bk.length || ak.some((k, i) => k !== bk[i])) fail(`${path}: keys differ`);
  for (const k of ak) deepEqual(a[k], b[k], `${path}.${k}`);
}
export default {
  ok(value, message = 'Expected a truthy value') { if (!value) fail(message); },
  equal(a, b) { if (!Object.is(a, b)) fail(`${String(a)} !== ${String(b)}`); },
  deepEqual,
  throws(fn) { let threw = false; try { fn(); } catch { threw = true; } if (!threw) fail('Expected an exception'); },
  match(value, pattern) { if (!pattern.test(value)) fail(`${value} did not match ${pattern}`); },
};

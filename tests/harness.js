const cases = [];
export function test(name, run) { cases.push({ name, run }); }
export async function runTests() {
  const results = [];
  for (const {name, run} of cases) {
    const started = performance.now();
    try {
      await run();
      results.push({name, passed: true, milliseconds: performance.now() - started});
    } catch (error) {
      results.push({name, passed: false, error: error.stack || String(error)});
    }
    document.querySelector('#progress').textContent = `${results.length}/${cases.length}: ${name}`;
  }
  return results;
}

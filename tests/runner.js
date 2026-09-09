import { runTests } from './harness.js';
// Dynamic imports ensure a syntax/import failure is reported to the launcher.
try {
  await import('./model.test.js');
  await import('./contributions.test.js');
  await import('./migration.test.js');
  await import('./ui.test.js');
  const tests = await runTests();
  const result = {tests, passed: tests.every(test => test.passed)};
  document.querySelector('#results').textContent = JSON.stringify(result, null, 2);
  document.body.dataset.status = result.passed ? 'passed' : 'failed';
  await report(result);
} catch (error) {
  document.querySelector('#results').textContent = error.stack || String(error);
  document.body.dataset.status = 'failed';
  await report({passed:false, tests:[], error: error.stack || String(error)});
}
async function report(result) {
  const token = new URL(location.href).searchParams.get('token');
  if (token) await fetch('/__test_results', {method:'POST',headers:{'Content-Type':'application/json','X-Test-Token':token},body:JSON.stringify(result)});
}

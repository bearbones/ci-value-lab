import type { Model, Scenario } from './types';
export const example: Model = {
  version: 1, name: 'Example: a shared TeamCity fleet',
  evidence: {},
  pools: [
    { id: 'linux', name: 'Linux general', runners: 8, billing: 'fixed', monthlyPerRunner: 180, hourly: 0.30 },
    { id: 'large', name: 'Linux high memory', runners: 3, billing: 'busy', monthlyPerRunner: 450, hourly: 0.90 },
  ],
  jobs: [
    { id: 'compile', name: 'Compile', pool: 'linux', deps: [], shards: 1, mean: 12, median: 11, overhead: 2, serialFraction: 0.2, failureProbability: 0.025, failureFraction: 0.35, observedQueueMean: null, observedQueueMedian: null },
    { id: 'unit', name: 'Unit tests', pool: 'linux', deps: ['compile'], shards: 3, mean: 24, median: 22, overhead: 3, serialFraction: 0.05, failureProbability: 0.06, failureFraction: 0.45, observedQueueMean: null, observedQueueMedian: null },
    { id: 'integration', name: 'Integration tests', pool: 'large', deps: ['compile'], shards: 1, mean: 31, median: 28, overhead: 4, serialFraction: 0.1, failureProbability: 0.04, failureFraction: 0.7, observedQueueMean: null, observedQueueMedian: null },
    { id: 'package', name: 'Package', pool: 'linux', deps: ['unit', 'integration'], shards: 1, mean: 5, median: 4.5, overhead: 1, serialFraction: 0.2, failureProbability: 0.005, failureFraction: 0.8, observedQueueMean: null, observedQueueMedian: null },
    { id: 'nightly', name: 'Scheduled regression', pool: 'linux', deps: [], shards: 4, mean: 60, median: 54, overhead: 5, serialFraction: 0.1, failureProbability: 0.08, failureFraction: 0.6, observedQueueMean: null, observedQueueMedian: null },
  ],
  chains: [
    { id: 'gc', name: 'Gated commit', kind: 'gc', jobs: ['compile', 'unit', 'integration', 'package'], dailyRuns: 1, minuteOfDay: 0 },
    { id: 'scheduled', name: 'Daily regression', kind: 'scheduled', jobs: ['nightly'], dailyRuns: 1, minuteOfDay: 180 },
  ],
  demand: { mode: 'engineer', engineers: 30, runsPerEngineerDay: 2, prsPerEngineerDay: 0.4, runsPerPr: 5, activeHours: 8, burst: 0.35 },
  economics: { sweHourly: 120, workingDays: 21, attentionFraction: 0.15, attentionLow: 0.05, attentionHigh: 0.3, switchAfter: 20, switchMinutes: 3, effortHours: 40, maintenanceHours: 1, horizonMonths: 12 },
  simulation: { days: 4, warmupDays: 2, replications: 5, seed: 20260909, failurePolicy: 'descendants' },
};
export const emptyScenario = (): Scenario => ({ name: 'Working scenario', jobs: {}, runners: {}, demandScale: 1 });

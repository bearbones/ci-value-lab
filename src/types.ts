export type Evidence = {
  kind: "example" | "measured" | "assumed";
  note: string;
  samples?: number;
  window?: string;
};
export type Pool = {
  id: string;
  name: string;
  runners: number;
  billing: "fixed" | "busy";
  monthlyPerRunner: number;
  hourly: number;
};
export type Job = {
  id: string;
  name: string;
  pool: string;
  deps: string[];
  shards: number;
  mean: number;
  median: number;
  overhead: number;
  serialFraction: number;
  failureProbability: number;
  failureFraction: number;
  observedQueueMean: number | null;
  observedQueueMedian: number | null;
};
export type Chain = {
  id: string;
  name: string;
  kind: "gc" | "scheduled";
  jobs: string[];
  dailyRuns: number;
  minuteOfDay: number;
};
export type Model = {
  version: 1;
  name: string;
  evidence: Record<string, Evidence>;
  pools: Pool[];
  jobs: Job[];
  chains: Chain[];
  demand: {
    mode: "engineer" | "pr";
    engineers: number;
    runsPerEngineerDay: number;
    prsPerEngineerDay: number;
    runsPerPr: number;
    activeHours: number;
    burst: number;
  };
  economics: {
    sweHourly: number;
    workingDays: number;
    attentionFraction: number;
    attentionLow: number;
    attentionHigh: number;
    switchAfter: number;
    switchMinutes: number;
    effortHours: number;
    maintenanceHours: number;
    horizonMonths: number;
  };
  simulation: {
    days: number;
    warmupDays: number;
    replications: number;
    seed: number;
    failurePolicy: "descendants" | "chain";
  };
};
export type JobChange = {
  shards?: number;
  speedup?: number;
  cutMinutes?: number;
  failureProbability?: number;
  failureFraction?: number;
};
export type Scenario = {
  name: string;
  jobs: Record<string, JobChange>;
  runners: Record<string, number>;
  demandScale: number;
};
export type Trace = {
  chain: string;
  kind: string;
  job: string;
  shard: number;
  pool: string;
  runner: number;
  arrival: number;
  ready: number;
  start: number;
  end: number;
  outcome: "success" | "failed" | "canceled";
};
export type Result = {
  gcFeedback: number[];
  gcSuccess: number[];
  attentionHours: number;
  switchHours: number;
  runnerHours: Record<string, number>;
  occupiedHours: Record<string, number>;
  jobQueues: Record<string, number[]>;
  gcRuns: number;
  failures: number;
  drainMinutes: number;
  backlog: number;
  traces: Trace[];
};
export type Comparison = {
  baseline: Result[];
  scenario: Result[];
  sweep: { runners: number; feedback: number; p95: number }[];
};

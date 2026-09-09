# CI Value Lab

Read `docs/model-design.md` before changing equations, simulation semantics or claims.

- Keep measured observations separate from fitted distributions, assumptions and scenario interventions. Missing data is not zero. Never label synthetic defaults measured.
- Treat eligible queue time as a simulation result and calibration target. Do not add TeamCity's total dependency-inclusive queue time to the DAG again.
- Keep cash, occupied capacity and engineering opportunity value distinct. Fixed-fleet speedups are not automatic invoice savings.
- Preserve paired random draws and deterministic tie ordering. Every scheduling/accounting change needs exact invariants or analytic fixture tests. Do not silently remove unfinished work from a horizon.
- Keep the UI local; no telemetry, hosted services, external runtime assets or workplace credentials. Do not commit workplace data. Validate imported data and never evaluate supplied code.
- Run `npm run check`; update docs when model scope or assumptions change. UI changes also require browser verification.

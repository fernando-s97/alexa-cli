# Startup benchmark — #11 / #26

Evidence: [run 46813753434](https://github.com/fernando-s97/alexa-cli/actions/runs/46813753434/job/143230146191), baseline a64ef4b53500ea37b0bea6f1a042665e3c2c4426, candidate 59a2efff773c1b4379eb603287afaae92fca3fd1. Linux x64, Node 22.23.5; seven fresh-process samples for each cold path and fourteen warm samples, same runner, baseline then candidate. Actual CLI and stdio SDK, synthetic Alexa and external store for read operations; no real account, network calls or credential material. Times are wall clock medians in milliseconds, not production SLAs.

| Path | Baseline | Candidate | Change |
| --- | ---: | ---: | ---: |
| CLI version | 271.2 | 123.7 | -54.4% |
| CLI help | 272.7 | 125.5 | -54.0% |
| MCP initialize | 275.3 | 187.7 | -31.8% |
| MCP listTools after initialize | 179.7 | 193.1 | +7.5% |
| CLI synthetic read | 552.9 | 474.0 | -14.3% |
| MCP first synthetic read | 343.7 | 342.3 | -0.4% |
| MCP warm synthetic read | 330.6 | 331.0 | +0.1% |
| MCP first synthetic read, debug | 343.8 | 347.1 | +1.0% |
| MCP warm synthetic read, debug | 331.3 | 331.4 | +0.03% |

Candidate debug vs off: +4.8 ms (1.4%) first read, +0.4 ms (0.12%) warm read. Small sequential-run differences are not statistically conclusive. Combined initialize + discovery median components improve; discovery itself regressed slightly and will be monitored. Reproduce after npm ci --ignore-scripts and npm run build with node scripts/benchmark-startup.mjs. The script keeps fixtures local and reports only timings.

## Decisions and budgets

1. Adopt lazy provider require and adapter import: measured large startup savings; no changes to credential or network semantics. Keep help/discovery free of configuration/store/network effects. Verify full cross-platform tests and installed package after integration.
2. Preserve authoritative credential read on every operation. No eager authentication or prewarming before a permitted operation, no persistent credential cache, no coordinator. Historical #11 environment-ingress constraints were superseded by ADR 0002.
3. Use provisional same-runner regression investigation thresholds: median help/version 200 ms, initialize 300 ms and debug overhead 10% for synthetic read; investigate rather than fail by absolute timing across different hardware. Actual Amazon cold path, host restarts and device initialization costs remain unmeasured in this environment. Do not infer real-account speedup; the November 18 measurements predate current architecture.

The one-time baseline workflow is removed from the final candidate. No change to network or authentication policy, no publication.

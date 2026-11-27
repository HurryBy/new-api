# Local streaming relay benchmark

This harness sends requests only to explicit loopback HTTP endpoints. The Go comparison must use the original complete new-api gateway. The Rust comparison must include the same Go management/authentication/billing host plus the new Rust relay process; list both process IDs so resources are counted together.

```powershell
node tools/relay-bench/mock-upstream.mjs --port 18100 --tps 50 --ttft-ms 100 --tokens 64
# Start the isolated original Go and Go + Rust fixtures with tools/relay-fixture.
# Copy config.example.json to config.local.json, set URLs/PIDs and the API key environment variable.
node tools/relay-bench/run.mjs tools/relay-bench/config.local.json
node --test tools/relay-bench/benchmark.test.mjs
node tools/relay-bench/report.mjs tools/relay-bench/results/<run-directory>
```

The mock emits one numbered marker per synthetic token unit with explicit matching provider usage. It never calls a provider or estimates counts using text length or tokenization. All four protocols have native SSE metadata, content and terminal events, including complete Responses output items and Claude usage. Non-stream responses are also available for fixture and contract probes.

Per-conversation TPS is `(observed units − 1) / (last content arrival − first content arrival)`; TTFT starts at client request creation and ends at first content, excluding roles/empty text/metadata. Each case runs a bounded closed-loop pool at its configured concurrency. `waves` controls requests per concurrency slot. Three repeats per protocol/concurrency and a direct-upstream control are default. Engine order rotates each repeat. Client workers synchronize launch and reuse separate per-engine HTTP connection pools across every case to avoid Windows TIME_WAIT/ephemeral port exhaustion. Initial sockets ramp over `launchRampMs` (default 300 ms) to avoid Windows listen backlog overflow, with the same pacing for every engine. The actual maximum concurrent streams and launch spread are recorded.

Every request must receive exactly the configured ordered markers, matching output usage, and protocol terminal completion. Failed or partial requests are preserved as errors and excluded from success latency distributions. Raw JSON includes every content marker arrival timestamp; CSV preserves per-request latency, TPS and ITL percentiles. `summary.json` includes actual mock per-request TPS, actual TTFT, scheduler slippage/backpressure, max active streams, client launch spread and event-loop metrics. `summary.partial.json` survives partial execution.

The default deadline-spin mock scheduler uses absolute monotonic deadlines and can consume one core. Its CPU is recorded separately. This avoids Windows interval timer quantum distorting the intended 20 ms schedule; actual schedule slippage must still be inspected at every load.

Windows process counters record CPU seconds, RSS/private memory, page faults and cumulative read/write/other I/O. The report sums both Rust host and engine resources. Process I/O is **not disk-specific**, because Windows counts files, sockets and devices together. Whole-machine physical disk samples are included and labelled as system-wide. Neither these counters nor the harness claim ETW per-process disk attribution. Binary/startup/database metadata belongs in the isolated fixture manifest.

For the native Rust ingress comparison set the engine's `requiredNativeRoute` to `rust`. Every warm-up and measured request must contain `x-newapi-native-route: rust`; successful fallback to Go fails the native contract. Record the Go authentication/routing/accounting host and Rust ingress PIDs together. The config supports a scope description and report title so transport-stage and native-stage reports cannot be confused.

The report gives each run's p50/p90/p95 and the median of those values across repeats, repeat ranges, same-load direct-control loss, and per-run actual-generator loss. A fixed 50 TPS mock limits generation speed; tiny positive TPS differences can reflect buffering and endpoint timing rather than faster model generation. These measurements cover four native synthetic text streams and do not prove all provider conversions, tools, multimodal handling, retry, security and accounting behavior is identical.

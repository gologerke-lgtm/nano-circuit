# NanoCircuit — Zero-Dependency Node.js Circuit Breaker & Backoff Engine

A fault-tolerance library in pure Node.js implementing a three-state Circuit Breaker (`CLOSED`, `OPEN`, `HALF_OPEN`), fail-fast `CircuitOpenError` isolation, cooldown probe recovery, and exponential backoff with jitter.

## Architecture & Modules
- **Circuit Breaker & Retry Policy (`circuit.js`)**: `CircuitBreaker` state machine with injectable monotonic clock, request telemetry counters, and `retryWithBackoff()` helper.
- **Automated Regression Suite (`circuit.test.js`)**: `node:test` verification covering failure-threshold tripping, fail-fast rejection, cooldown half-open recovery, and exponential backoff intervals.

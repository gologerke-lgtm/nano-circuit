# nano-circuit

Zero-dependency circuit breaker (`CLOSED` / `OPEN` / `HALF_OPEN`), call timeout, and fault-tolerant HTTP reverse proxy for Node.js.

## Features
- **Three-State Circuit Breaker**: Trips `OPEN` after consecutive failures, fast-fails calls with `CircuitOpenError` (`503`), and probes recovery via `HALF_OPEN`.
- **Per-Call Timeouts**: Enforces bounded execution latency via `Promise.race` without external dependencies.
- **Live Control Endpoints**: Inspect breaker state and counters at `GET /_circuit/stats` or manually reset via `POST /_circuit/reset`.

## Usage
```bash
node bin/cli.js --port 8110 --target http://127.0.0.1:3000 --failures 3 --reset-timeout 5000
```

## Testing
```bash
npm test
```

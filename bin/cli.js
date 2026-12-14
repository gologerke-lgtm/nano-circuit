#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { CircuitProxy } = require("../src/circuit");

const { values } = parseArgs({
  options: {
    port: { type: "string", short: "p", default: "8110" },
    target: { type: "string", short: "t" },
    failures: { type: "string", short: "f", default: "3" },
    successes: { type: "string", short: "s", default: "2" },
    "reset-timeout": { type: "string", short: "r", default: "5000" },
    "call-timeout": { type: "string", short: "c", default: "3000" },
    help: { type: "boolean", short: "h", default: false }
  }
});

if (values.help || !values.target) {
  console.log(`Usage: nano-circuit --target <url> [options]

Options:
  -p, --port <number>            Proxy listen port (default: 8110)
  -t, --target <url>             Upstream target URL (required)
  -f, --failures <count>         Consecutive failures before opening (default: 3)
  -s, --successes <count>        Consecutive half-open successes to close (default: 2)
  -r, --reset-timeout <ms>       Open state cooldown before half-open probe (default: 5000)
  -c, --call-timeout <ms>        Per-request upstream timeout in ms (default: 3000)
  -h, --help                     Show this help message
`);
  process.exit(values.help ? 0 : 1);
}

const proxy = new CircuitProxy({
  port: Number(values.port),
  target: values.target,
  failureThreshold: Number(values.failures),
  successThreshold: Number(values.successes),
  resetTimeoutMs: Number(values["reset-timeout"]),
  callTimeoutMs: Number(values["call-timeout"])
});

proxy.start().then((addr) => {
  console.log("nano-circuit listening on http://127.0.0.1:" + addr.port + " -> " + proxy.target.origin);
});

process.on("SIGINT", async () => {
  await proxy.stop();
  process.exit(0);
});

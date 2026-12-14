const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { CircuitBreaker, CircuitProxy, CircuitOpenError } = require("../src/circuit");

const execFileAsync = promisify(execFile);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("CircuitBreaker transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED", async () => {
  const breaker = new CircuitBreaker({
    failureThreshold: 2,
    successThreshold: 2,
    resetTimeoutMs: 60,
    callTimeoutMs: 500
  });

  assert.equal(breaker.state, "CLOSED");

  await assert.rejects(() => breaker.exec(async () => { throw new Error("fail 1"); }));
  assert.equal(breaker.state, "CLOSED");

  await assert.rejects(() => breaker.exec(async () => { throw new Error("fail 2"); }));
  assert.equal(breaker.state, "OPEN");

  await assert.rejects(
    () => breaker.exec(async () => "should not run"),
    (err) => err instanceof CircuitOpenError
  );

  await wait(75);
  const r1 = await breaker.exec(async () => "probe-1");
  assert.equal(r1, "probe-1");
  assert.equal(breaker.state, "HALF_OPEN");

  const r2 = await breaker.exec(async () => "probe-2");
  assert.equal(r2, "probe-2");
  assert.equal(breaker.state, "CLOSED");
});

test("CircuitProxy short-circuits failing upstreams and recovers after reset", async () => {
  let healthy = false;
  const upstream = http.createServer((req, res) => {
    if (!healthy) {
      res.writeHead(500);
      res.end("down");
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    }
  });
  await new Promise((r) => upstream.listen(0, r));
  const upPort = upstream.address().port;

  const proxy = new CircuitProxy({
    port: 0,
    target: "http://127.0.0.1:" + upPort,
    failureThreshold: 2,
    successThreshold: 1,
    resetTimeoutMs: 60
  });
  const proxyAddr = await proxy.start();
  const base = "http://127.0.0.1:" + proxyAddr.port;

  const f1 = await fetch(base + "/api");
  assert.equal(f1.status, 502);
  const f2 = await fetch(base + "/api");
  assert.equal(f2.status, 502);
  assert.equal(f2.headers.get("x-circuit-state"), "OPEN");

  const shortCircuited = await fetch(base + "/api");
  assert.equal(shortCircuited.status, 503);
  assert.equal(shortCircuited.headers.get("x-circuit-state"), "OPEN");

  healthy = true;
  await wait(75);
  const recovered = await fetch(base + "/api");
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get("x-circuit-state"), "CLOSED");

  await proxy.stop();
  upstream.closeAllConnections();
  await new Promise((r) => upstream.close(r));
});

test("CLI --help exits 0 and prints usage", async () => {
  const { stdout } = await execFileAsync(process.execPath, ["bin/cli.js", "--help"], { encoding: "utf8" });
  assert.match(stdout, /Usage: nano-circuit/);
});

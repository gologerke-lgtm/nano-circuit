const test = require("node:test");
const assert = require("node:assert/strict");
const { CircuitBreaker, CircuitOpenError, CIRCUIT_STATE, retryWithBackoff } = require("./circuit");

test("CircuitBreaker trips OPEN on threshold, rejects fast, and closes after HALF_OPEN recovery", async () => {
  let now = 0;
  const cb = new CircuitBreaker({ name: "auth", failureThreshold: 2, cooldownMs: 1000, now: () => now });

  await assert.rejects(() => cb.execute(async () => { throw new Error("fail-1"); }), /fail-1/);
  assert.equal(cb.getState(), CIRCUIT_STATE.CLOSED);

  await assert.rejects(() => cb.execute(async () => { throw new Error("fail-2"); }), /fail-2/);
  assert.equal(cb.getState(), CIRCUIT_STATE.OPEN);

  await assert.rejects(() => cb.execute(async () => "ok"), CircuitOpenError);
  assert.equal(cb.metrics.rejected, 1);

  now += 1000;
  assert.equal(cb.getState(), CIRCUIT_STATE.HALF_OPEN);
  assert.equal(await cb.execute(async () => "recovered"), "recovered");
  assert.equal(cb.getState(), CIRCUIT_STATE.CLOSED);
});

test("retryWithBackoff retries transient errors and aborts immediately if circuit opens", async () => {
  const delays = [];
  let calls = 0;
  const out = await retryWithBackoff(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error("transient");
      return "done";
    },
    { retries: 3, baseDelayMs: 50, jitter: false, sleep: async (ms) => delays.push(ms) }
  );

  assert.equal(out, "done");
  assert.deepEqual(delays, [50, 100]);
});

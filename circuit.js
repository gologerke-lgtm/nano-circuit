const CIRCUIT_STATE = {
  CLOSED: "CLOSED",
  OPEN: "OPEN",
  HALF_OPEN: "HALF_OPEN",
};

class CircuitOpenError extends Error {
  constructor(name, retryAfterMs) {
    super(`Circuit "${name}" is OPEN; retry after ${retryAfterMs}ms`);
    this.name = "CircuitOpenError";
    this.retryAfterMs = retryAfterMs;
  }
}

class CircuitBreaker {
  constructor({
    name = "default",
    failureThreshold = 3,
    cooldownMs = 5000,
    halfOpenMaxCalls = 1,
    now = () => Date.now(),
  } = {}) {
    this.name = name;
    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.halfOpenMaxCalls = halfOpenMaxCalls;
    this.now = now;

    this.state = CIRCUIT_STATE.CLOSED;
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenSuccesses = 0;
    this.metrics = { total: 0, succeeded: 0, failed: 0, rejected: 0 };
  }

  getState() {
    if (this.state === CIRCUIT_STATE.OPEN) {
      if (this.now() - this.openedAt >= this.cooldownMs) {
        this.state = CIRCUIT_STATE.HALF_OPEN;
        this.halfOpenSuccesses = 0;
      }
    }
    return this.state;
  }

  async execute(fn) {
    this.metrics.total += 1;
    const current = this.getState();

    if (current === CIRCUIT_STATE.OPEN) {
      this.metrics.rejected += 1;
      const retryAfterMs = Math.max(0, this.cooldownMs - (this.now() - this.openedAt));
      throw new CircuitOpenError(this.name, retryAfterMs);
    }

    try {
      const result = await fn();
      this._onSuccess();
      return result;
    } catch (err) {
      this._onFailure();
      throw err;
    }
  }

  _onSuccess() {
    this.metrics.succeeded += 1;
    this.consecutiveFailures = 0;
    if (this.state === CIRCUIT_STATE.HALF_OPEN) {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.halfOpenMaxCalls) {
        this.state = CIRCUIT_STATE.CLOSED;
        this.openedAt = null;
      }
    }
  }

  _onFailure() {
    this.metrics.failed += 1;
    this.consecutiveFailures += 1;
    if (this.state === CIRCUIT_STATE.HALF_OPEN || this.consecutiveFailures >= this.failureThreshold) {
      this.state = CIRCUIT_STATE.OPEN;
      this.openedAt = this.now();
    }
  }
}

async function retryWithBackoff(fn, { retries = 3, baseDelayMs = 100, jitter = true, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (err instanceof CircuitOpenError || attempt >= retries) throw err;
      const exp = baseDelayMs * 2 ** attempt;
      const delay = jitter ? Math.round(exp * (0.5 + Math.random() * 0.5)) : exp;
      attempt += 1;
      await sleep(delay);
    }
  }
}

if (require.main === module) {
  (async () => {
    let clock = 1000;
    const breaker = new CircuitBreaker({
      name: "payments-gateway",
      failureThreshold: 2,
      cooldownMs: 3000,
      now: () => clock,
    });

    const failingCall = async () => {
      throw new Error("Upstream 503 Service Unavailable");
    };

    for (let i = 1; i <= 3; i++) {
      try {
        await breaker.execute(failingCall);
      } catch (e) {
        console.log(`Call #${i} [${breaker.getState()}]: ${e.message}`);
      }
    }

    clock += 3000; // Advance past cooldown -> HALF_OPEN
    const res = await breaker.execute(async () => ({ status: "OK", txId: "TX-900" }));
    console.log(`Call #4 [${breaker.getState()}]:`, res);
    console.log("Telemetry:", breaker.metrics);
  })();
}

module.exports = { CircuitBreaker, CircuitOpenError, CIRCUIT_STATE, retryWithBackoff };

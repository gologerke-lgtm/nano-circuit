const http = require("node:http");
const { URL } = require("node:url");

class CircuitOpenError extends Error {
  constructor(message = "Circuit breaker is OPEN") {
    super(message);
    this.name = "CircuitOpenError";
    this.code = "ECIRCUITOPEN";
  }
}

class CircuitBreaker {
  constructor(opts = {}) {
    this.failureThreshold = Math.max(1, Number(opts.failureThreshold ?? 3));
    this.successThreshold = Math.max(1, Number(opts.successThreshold ?? 2));
    this.resetTimeoutMs = Math.max(50, Number(opts.resetTimeoutMs ?? 5000));
    this.callTimeoutMs = Math.max(10, Number(opts.callTimeoutMs ?? 3000));
    this.state = "CLOSED";
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.openedAt = null;
    this.stats = {
      totalCalls: 0,
      successes: 0,
      failures: 0,
      shortCircuited: 0,
      timeouts: 0,
      stateTransitions: 0
    };
  }

  #transition(nextState) {
    if (this.state !== nextState) {
      this.state = nextState;
      this.stats.stateTransitions += 1;
      if (nextState === "OPEN") {
        this.openedAt = Date.now();
        this.consecutiveSuccesses = 0;
      } else if (nextState === "CLOSED") {
        this.consecutiveFailures = 0;
        this.consecutiveSuccesses = 0;
        this.openedAt = null;
      } else if (nextState === "HALF_OPEN") {
        this.consecutiveSuccesses = 0;
      }
    }
  }

  getSnapshot() {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
      openedAt: this.openedAt,
      config: {
        failureThreshold: this.failureThreshold,
        successThreshold: this.successThreshold,
        resetTimeoutMs: this.resetTimeoutMs,
        callTimeoutMs: this.callTimeoutMs
      },
      stats: { ...this.stats }
    };
  }

  reset() {
    this.#transition("CLOSED");
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
    this.openedAt = null;
    return this.getSnapshot();
  }

  async exec(fn) {
    this.stats.totalCalls += 1;

    if (this.state === "OPEN") {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.#transition("HALF_OPEN");
      } else {
        this.stats.shortCircuited += 1;
        throw new CircuitOpenError();
      }
    }

    let timer = null;
    try {
      const result = await Promise.race([
        Promise.resolve().then(fn),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            this.stats.timeouts += 1;
            reject(new Error("Operation timed out after " + this.callTimeoutMs + "ms"));
          }, this.callTimeoutMs);
          if (timer.unref) timer.unref();
        })
      ]);
      if (timer) clearTimeout(timer);
      this.#onSuccess();
      return result;
    } catch (err) {
      if (timer) clearTimeout(timer);
      this.#onFailure();
      throw err;
    }
  }

  #onSuccess() {
    this.stats.successes += 1;
    this.consecutiveFailures = 0;
    if (this.state === "HALF_OPEN") {
      this.consecutiveSuccesses += 1;
      if (this.consecutiveSuccesses >= this.successThreshold) {
        this.#transition("CLOSED");
      }
    }
  }

  #onFailure() {
    this.stats.failures += 1;
    this.consecutiveSuccesses = 0;
    this.consecutiveFailures += 1;
    if (this.state === "HALF_OPEN" || this.consecutiveFailures >= this.failureThreshold) {
      this.#transition("OPEN");
    }
  }
}

class CircuitProxy {
  constructor(opts = {}) {
    if (!opts.target) throw new Error("target URL is required");
    this.target = new URL(opts.target);
    this.port = Number(opts.port ?? 8110);
    this.breaker = opts.breaker || new CircuitBreaker({
      failureThreshold: opts.failureThreshold ?? 3,
      successThreshold: opts.successThreshold ?? 2,
      resetTimeoutMs: opts.resetTimeoutMs ?? 5000,
      callTimeoutMs: opts.callTimeoutMs ?? 3000
    });
    this.server = http.createServer((req, res) => this.#handle(req, res));
  }

  async #handle(req, res) {
    if (req.url === "/_circuit/stats" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ target: this.target.origin, ...this.breaker.getSnapshot() }, null, 2));
      return;
    }

    if (req.url === "/_circuit/reset" && req.method === "POST") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ target: this.target.origin, ...this.breaker.reset() }, null, 2));
      return;
    }

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyBuffer = Buffer.concat(chunks);

    try {
      const upstream = await this.breaker.exec(() => this.#forward(req, bodyBuffer));
      res.writeHead(upstream.statusCode, {
        ...upstream.headers,
        "x-circuit-state": this.breaker.state
      });
      res.end(upstream.body);
    } catch (err) {
      const isOpen = err instanceof CircuitOpenError;
      res.writeHead(isOpen ? 503 : 502, {
        "content-type": "application/json",
        "x-circuit-state": this.breaker.state
      });
      res.end(JSON.stringify({
        error: isOpen ? "Circuit Breaker Open" : "Upstream Failure",
        state: this.breaker.state,
        message: err.message
      }));
    }
  }

  #forward(req, bodyBuffer) {
    return new Promise((resolve, reject) => {
      const upstreamUrl = new URL(req.url || "/", this.target);
      const proxyReq = http.request({
        hostname: upstreamUrl.hostname,
        port: upstreamUrl.port || 80,
        path: upstreamUrl.pathname + upstreamUrl.search,
        method: req.method,
        headers: { ...req.headers, host: this.target.host }
      }, (proxyRes) => {
        const resChunks = [];
        proxyRes.on("data", (c) => resChunks.push(c));
        proxyRes.on("end", () => {
          const statusCode = proxyRes.statusCode || 502;
          if (statusCode >= 500) {
            reject(new Error("Upstream returned HTTP " + statusCode));
            return;
          }
          resolve({
            statusCode,
            headers: proxyRes.headers,
            body: Buffer.concat(resChunks)
          });
        });
      });

      proxyReq.on("error", reject);
      if (bodyBuffer.length > 0) proxyReq.write(bodyBuffer);
      proxyReq.end();
    });
  }

  start() {
    return new Promise((resolve) => {
      this.server.listen(this.port, () => resolve(this.server.address()));
    });
  }

  stop() {
    return new Promise((resolve) => {
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
  }
}

module.exports = { CircuitBreaker, CircuitProxy, CircuitOpenError };

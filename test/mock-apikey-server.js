// Local mock that mimics the Pulse402 API-key behaviour:
// - a request with X-API-Key "p402_test_pro" gets 200 on any paid path
// - a request with X-API-Key "p402_test_free" gets 200 on pump.fun paths, 402 on prediction-market paths (simulates a used-up prediction pool)
// - otherwise 402 with a v2 PAYMENT-REQUIRED header
import http from "node:http";

export function startKeyMock() {
  const state = { requests: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const key = req.headers["x-api-key"] ?? null;
    state.requests.push({ path: url.pathname, key, signed: Boolean(req.headers["payment-signature"]) });
    const isPred = url.pathname.startsWith("/v1/prediction-markets/");
    if (url.pathname === "/health" || key === "p402_test_pro" || (key === "p402_test_free" && !isPred)) {
      res.writeHead(200, { "content-type": "application/json", ...(key ? { "x-pulse402-auth": key.endsWith("pro") ? "pro-api-key" : "free-api-key" } : {}) });
      res.end(JSON.stringify({ ok: true, path: url.pathname }));
      return;
    }
    if (key === "p402_test_invalid") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "invalid_api_key" }));
      return;
    }
    const pr = { x402Version: 2, error: "Payment required", resource: { url: url.pathname }, accepts: [{ scheme: "exact", network: "eip155:8453", amount: "10000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x34631423F87A3BF135B131Aba13b41d137289e95", maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2" } }] };
    if (req.headers["payment-signature"]) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, paid: true, path: url.pathname }));
      return;
    }
    res.writeHead(402, { "content-type": "application/json", "payment-required": Buffer.from(JSON.stringify(pr)).toString("base64") });
    res.end(JSON.stringify(pr));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ url: "http://127.0.0.1:" + server.address().port, state, close: () => new Promise((r) => server.close(() => r())) }));
  });
}

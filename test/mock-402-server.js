// Local mock x402 server used by the test suite. Never touches a real chain or real funds.
// - Unpaid requests get HTTP 402 with a v2 PAYMENT-REQUIRED header (same format as api.pulse402.com).
// - Requests carrying a PAYMENT-SIGNATURE header are decoded and answered with 200 + PAYMENT-RESPONSE.
import http from "node:http";

export function startMock402({ amountAtomic = "10000", asset = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", network = "eip155:8453", payTo = "0x34631423F87A3BF135B131Aba13b41d137289e95" } = {}) {
  const state = { requests: [], paidRequests: [], signedPayloads: [] };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    state.requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), paid: Boolean(req.headers["payment-signature"]) });

    if (url.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", mock: true }));
      return;
    }

    const paymentRequired = {
      x402Version: 2,
      error: "Payment required",
      resource: { url: `http://localhost${url.pathname}`, description: "mock", mimeType: "application/json" },
      accepts: [
        {
          scheme: "exact",
          network,
          amount: amountAtomic,
          asset,
          payTo,
          maxTimeoutSeconds: 120,
          extra: { name: "USD Coin", version: "2" },
        },
      ],
    };

    const sig = req.headers["payment-signature"];
    if (!sig) {
      res.writeHead(402, {
        "content-type": "application/json",
        "payment-required": Buffer.from(JSON.stringify(paymentRequired)).toString("base64"),
      });
      res.end(JSON.stringify(paymentRequired));
      return;
    }

    let payload;
    try {
      payload = JSON.parse(Buffer.from(String(sig), "base64").toString("utf8"));
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "bad payment header" }));
      return;
    }
    state.signedPayloads.push(payload);
    state.paidRequests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
    const payer = payload?.payload?.authorization?.from;
    const settlement = {
      success: true,
      payer,
      transaction: "0x" + "ab".repeat(32),
      network,
    };
    res.writeHead(200, {
      "content-type": "application/json",
      "payment-response": Buffer.from(JSON.stringify(settlement)).toString("base64"),
    });
    res.end(JSON.stringify({ mock: true, path: url.pathname, query: Object.fromEntries(url.searchParams), echo_payer: payer }));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}`,
        state,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

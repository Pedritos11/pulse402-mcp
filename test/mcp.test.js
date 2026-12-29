// pulse402-mcp test suite. Spawns the real MCP server over stdio.
// No real USDC is spent: paid flows run against a local mock x402 server with a throwaway key.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startMock402 } from "./mock-402-server.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.join(here, "..", "bin", "pulse402-mcp.js");

const EXPECTED_TOOLS = [
  "pulse402_health",
  "pulse402_pump_regime",
  "pulse402_gatekeeper",
  "pulse402_wallet_sniper_profile",
  "pulse402_deployer_reputation",
  "pulse402_prediction_spreads",
  "pulse402_prediction_orderbook",
  "pulse402_prediction_history",
  "pulse402_polymarket_wallet",
  "pulse402_smart_wallets",
  "pulse402_smart_flow",
];

async function connect(env = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.PULSE402_PRIVATE_KEY;
  delete cleanEnv.X402_PRIVATE_KEY;
  delete cleanEnv.PULSE402_BASE_URL;
  delete cleanEnv.PULSE402_MAX_USD_PER_CALL;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [BIN],
    env: { ...cleanEnv, ...env },
    stderr: "pipe",
  });
  const client = new Client({ name: "pulse402-mcp-test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

function parse(result) {
  assert.ok(Array.isArray(result.content) && result.content[0]?.type === "text", "tool result must contain text");
  return JSON.parse(result.content[0].text);
}

let mockCheap; // $0.01
let mockExpensive; // $1.00
before(async () => {
  mockCheap = await startMock402({ amountAtomic: "10000" });
  mockExpensive = await startMock402({ amountAtomic: "1000000" });
});
after(async () => {
  await mockCheap.close();
  await mockExpensive.close();
});

test("listTools returns all 11 tools with valid JSON schemas", async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [...EXPECTED_TOOLS].sort());
    for (const t of tools) {
      assert.equal(t.inputSchema?.type, "object", `${t.name} inputSchema.type`);
      assert.equal(typeof t.description, "string");
      assert.ok(t.description.length > 20, `${t.name} has a description`);
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.deepEqual(byName.pulse402_gatekeeper.inputSchema.required, ["mint"]);
    assert.deepEqual(byName.pulse402_wallet_sniper_profile.inputSchema.required, ["address"]);
    assert.deepEqual(byName.pulse402_deployer_reputation.inputSchema.required, ["wallet"]);
    assert.deepEqual([...byName.pulse402_prediction_orderbook.inputSchema.required].sort(), ["market_id", "venue"]);
    assert.deepEqual(byName.pulse402_prediction_orderbook.inputSchema.properties.venue.enum, ["polymarket", "kalshi"]);
    assert.deepEqual(byName.pulse402_prediction_orderbook.inputSchema.properties.window.enum, ["1h", "6h", "24h", "7d"]);
    for (const k of ["min_spread_bps", "min_confidence", "category", "limit"]) {
      assert.ok(byName.pulse402_prediction_spreads.inputSchema.properties[k], `spreads has ${k}`);
    }
    assert.ok(!byName.pulse402_prediction_spreads.inputSchema.required?.length, "spreads params are optional");
  } finally {
    await client.close();
  }
});

test("invalid arguments are rejected by schema validation", async () => {
  const client = await connect();
  try {
    let failed = false;
    try {
      const r = await client.callTool({ name: "pulse402_gatekeeper", arguments: { mint: "not a solana address!" } });
      failed = r.isError === true;
    } catch {
      failed = true;
    }
    assert.ok(failed, "invalid mint should be rejected");
    let failed2 = false;
    try {
      const r = await client.callTool({ name: "pulse402_prediction_orderbook", arguments: { venue: "binance", market_id: "x" } });
      failed2 = r.isError === true;
    } catch {
      failed2 = true;
    }
    assert.ok(failed2, "invalid venue should be rejected");
  } finally {
    await client.close();
  }
});

test("pulse402_health works live and reports 10 paid endpoints", async () => {
  const client = await connect();
  try {
    const out = parse(await client.callTool({ name: "pulse402_health", arguments: {} }));
    assert.equal(out.ok, true);
    assert.equal(out.http_status, 200);
    assert.equal(out.data.status, "ok");
    assert.equal(out.data.network, "eip155:8453");
    assert.equal(Object.keys(out.data.endpoints).length, 10);
    assert.equal(out.data.endpoints["GET /v1/prediction-markets/smart-flow"], "$0.03 USDC");
  } finally {
    await client.close();
  }
});

test("paid tool without a key returns a structured live 402 quote (no crash)", async () => {
  const client = await connect();
  try {
    const res = await client.callTool({ name: "pulse402_deployer_reputation", arguments: { wallet: "122eSrW3q186guAdTbXXzdqPYKE2fqBb1F97Hfkn5J8a" } });
    const out = parse(res);
    assert.equal(out.status, "payment_required");
    assert.equal(out.dry_run, true);
    assert.equal(out.signed, false);
    assert.equal(out.http_status, 402);
    assert.equal(out.payment_required.price_usd, 0.005);
    assert.equal(out.payment_required.amount_atomic, "5000");
    assert.equal(out.payment_required.network, "eip155:8453");
    assert.match(out.payment_required.payTo, /^0x[0-9a-fA-F]{40}$/);
    assert.equal(out.setup.env, "PULSE402_PRIVATE_KEY");

    const spreads = parse(await client.callTool({ name: "pulse402_prediction_spreads", arguments: { limit: 3 } }));
    assert.equal(spreads.status, "payment_required");
    assert.equal(spreads.payment_required.price_usd, 0.02);
    assert.match(spreads.url, /limit=3/);
    // server still alive
    const health = parse(await client.callTool({ name: "pulse402_health", arguments: {} }));
    assert.equal(health.ok, true);
  } finally {
    await client.close();
  }
});

test("safety cap refuses to sign a $1.00 mock charge (default cap $0.05)", async () => {
  const pk = generatePrivateKey();
  const client = await connect({ PULSE402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockExpensive.url });
  const before = mockExpensive.state.signedPayloads.length;
  try {
    const out = parse(await client.callTool({ name: "pulse402_pump_regime", arguments: {} }));
    assert.equal(out.status, "payment_refused_safety_cap");
    assert.equal(out.signed, false);
    assert.equal(out.payment_required.price_usd, 1);
    assert.equal(out.max_usd_per_call, 0.05);
    assert.equal(mockExpensive.state.signedPayloads.length, before, "mock must not receive any signed payment");
  } finally {
    await client.close();
  }
});

test("custom safety cap below the price also refuses", async () => {
  const pk = generatePrivateKey();
  const client = await connect({ PULSE402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockCheap.url, PULSE402_MAX_USD_PER_CALL: "0.001" });
  const before = mockCheap.state.signedPayloads.length;
  try {
    const out = parse(await client.callTool({ name: "pulse402_pump_regime", arguments: {} }));
    assert.equal(out.status, "payment_refused_safety_cap");
    assert.equal(mockCheap.state.signedPayloads.length, before);
  } finally {
    await client.close();
  }
});

test("mock without key returns dry-run quote", async () => {
  const client = await connect({ PULSE402_BASE_URL: mockCheap.url });
  try {
    const out = parse(await client.callTool({ name: "pulse402_pump_regime", arguments: {} }));
    assert.equal(out.status, "payment_required");
    assert.equal(out.payment_required.price_usd, 0.01);
  } finally {
    await client.close();
  }
});

test("successful x402 signing and 200 delivery against mock with throwaway key", async () => {
  const pk = generatePrivateKey();
  const account = privateKeyToAccount(pk);
  const client = await connect({ PULSE402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockCheap.url });
  try {
    const out = parse(
      await client.callTool({
        name: "pulse402_prediction_orderbook",
        arguments: { venue: "kalshi", market_id: "KXALIENS-27", window: "24h", limit: 5 },
      }),
    );
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.http_status, 200);
    assert.equal(out.paid, true);
    assert.equal(out.data.path, "/v1/prediction-markets/orderbook/kalshi/KXALIENS-27");
    assert.deepEqual(out.data.query, { window: "24h", limit: "5" });
    assert.equal(out.payment.payer.toLowerCase(), account.address.toLowerCase());
    assert.equal(out.payment.settlement_success, true);

    const payload = mockCheap.state.signedPayloads.at(-1);
    assert.equal(payload.x402Version, 2);
    assert.equal(payload.accepted.amount, "10000");
    assert.equal(payload.payload.authorization.from.toLowerCase(), account.address.toLowerCase());
    assert.equal(payload.payload.authorization.value, "10000");
    assert.match(payload.payload.signature, /^0x[0-9a-fA-F]{130}$/);

    // X402_PRIVATE_KEY fallback
  } finally {
    await client.close();
  }

  const client2 = await connect({ X402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockCheap.url });
  try {
    const out = parse(await client2.callTool({ name: "pulse402_pump_regime", arguments: {} }));
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.http_status, 200);
  } finally {
    await client2.close();
  }
});

test("new v0.2.0 tools expose the live parameter names, enums and limits", async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    const hist = byName.pulse402_prediction_history.inputSchema;
    assert.deepEqual(Object.keys(hist.properties), ["pair_id", "window", "interval", "limit", "category", "q", "min_confidence"]);
    assert.ok(!hist.required?.length, "history params are optional");
    assert.deepEqual(hist.properties.window.enum, ["1h", "6h", "24h", "7d", "14d"]);
    assert.deepEqual(hist.properties.interval.enum, ["raw", "5m", "15m", "1h"]);
    assert.equal(hist.properties.limit.maximum, 1000);
    assert.match(byName.pulse402_prediction_history.title, /\$0\.025/);

    const sw = byName.pulse402_smart_wallets.inputSchema;
    assert.deepEqual(Object.keys(sw.properties), ["limit", "sort", "min_win_rate", "min_trades", "min_pnl", "tier", "category"]);
    assert.ok(!sw.required?.length, "smart-wallets params are optional");
    assert.deepEqual(sw.properties.sort.enum, ["smart_score", "pnl", "win_rate", "volume", "portfolio_value"]);
    assert.deepEqual(sw.properties.tier.enum, ["WHALE_ELITE", "SHARP", "PROFITABLE", "MIXED", "LOSING", "INSUFFICIENT_DATA"]);
    assert.equal(sw.properties.limit.maximum, 50);
    assert.match(byName.pulse402_smart_wallets.title, /\$0\.025/);

    const pw = byName.pulse402_polymarket_wallet.inputSchema;
    assert.deepEqual(pw.required, ["address"]);
    assert.equal(pw.properties.address.pattern, "^0x[a-fA-F0-9]{40}$");
    assert.match(byName.pulse402_polymarket_wallet.title, /\$0\.03/);
  } finally {
    await client.close();
  }
});

test("new v0.2.0 tools reject invalid arguments", async () => {
  const client = await connect();
  const rejects = async (name, args) => {
    try {
      const r = await client.callTool({ name, arguments: args });
      return r.isError === true;
    } catch {
      return true;
    }
  };
  try {
    assert.ok(await rejects("pulse402_polymarket_wallet", { address: "122eSrW3q186guAdTbXXzdqPYKE2fqBb1F97Hfkn5J8a" }), "Solana address rejected for EVM wallet");
    assert.ok(await rejects("pulse402_polymarket_wallet", {}), "missing address rejected");
    assert.ok(await rejects("pulse402_prediction_history", { window: "30d" }), "invalid history window rejected");
    assert.ok(await rejects("pulse402_prediction_history", { interval: "1d" }), "invalid interval rejected");
    assert.ok(await rejects("pulse402_prediction_history", { limit: 1001 }), "history limit above 1000 rejected");
    assert.ok(await rejects("pulse402_smart_wallets", { tier: "WHALE" }), "invalid tier rejected");
    assert.ok(await rejects("pulse402_smart_wallets", { sort: "roi" }), "invalid sort rejected");
    assert.ok(await rejects("pulse402_smart_wallets", { limit: 51 }), "smart-wallets limit above 50 rejected");
  } finally {
    await client.close();
  }
});

test("new v0.2.0 tools without a key return live 402 quotes with the live prices", async () => {
  const client = await connect();
  try {
    const hist = parse(await client.callTool({ name: "pulse402_prediction_history", arguments: { window: "24h", interval: "5m", limit: 3 } }));
    assert.equal(hist.status, "payment_required");
    assert.equal(hist.endpoint, "GET /v1/prediction-markets/history");
    assert.equal(hist.payment_required.price_usd, 0.025);
    assert.equal(hist.payment_required.amount_atomic, "25000");
    assert.match(hist.url, /\/v1\/prediction-markets\/history\?window=24h&interval=5m&limit=3$/);

    const sw = parse(await client.callTool({ name: "pulse402_smart_wallets", arguments: { limit: 3, tier: "WHALE_ELITE", sort: "pnl" } }));
    assert.equal(sw.status, "payment_required");
    assert.equal(sw.endpoint, "GET /v1/prediction-markets/smart-wallets");
    assert.equal(sw.payment_required.price_usd, 0.025);
    assert.match(sw.url, /\/v1\/prediction-markets\/smart-wallets\?limit=3&sort=pnl&tier=WHALE_ELITE$/);

    const pw = parse(await client.callTool({ name: "pulse402_polymarket_wallet", arguments: { address: "0x0f6f76ced62a911bccef92f50faaff143854d977" } }));
    assert.equal(pw.status, "payment_required");
    assert.equal(pw.endpoint, "GET /v1/prediction-markets/wallet/{address}");
    assert.equal(pw.payment_required.price_usd, 0.03);
    assert.equal(pw.payment_required.amount_atomic, "30000");
    assert.match(pw.url, /\/v1\/prediction-markets\/wallet\/0x0f6f76ced62a911bccef92f50faaff143854d977$/);
    for (const x of [hist, sw, pw]) assert.equal(x.payment_required.network, "eip155:8453");
  } finally {
    await client.close();
  }
});

test("new v0.2.0 tools sign and deliver 200 against the mock with a throwaway key", async () => {
  const pk = generatePrivateKey();
  const client = await connect({ PULSE402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockCheap.url });
  try {
    const hist = parse(
      await client.callTool({
        name: "pulse402_prediction_history",
        arguments: { pair_id: "poly:561289|kalshi:KXPRESPERSON-28-JMCE", window: "7d", interval: "1h", limit: 50, category: "Politics", q: "president", min_confidence: 0.7 },
      }),
    );
    assert.equal(hist.ok, true, JSON.stringify(hist));
    assert.equal(hist.data.path, "/v1/prediction-markets/history");
    assert.deepEqual(hist.data.query, { pair_id: "poly:561289|kalshi:KXPRESPERSON-28-JMCE", window: "7d", interval: "1h", limit: "50", category: "Politics", q: "president", min_confidence: "0.7" });

    const sw = parse(
      await client.callTool({
        name: "pulse402_smart_wallets",
        arguments: { limit: 10, sort: "win_rate", min_win_rate: 60, min_trades: 20, min_pnl: 1000, tier: "SHARP", category: "Sports" },
      }),
    );
    assert.equal(sw.ok, true, JSON.stringify(sw));
    assert.equal(sw.data.path, "/v1/prediction-markets/smart-wallets");
    assert.deepEqual(sw.data.query, { limit: "10", sort: "win_rate", min_win_rate: "60", min_trades: "20", min_pnl: "1000", tier: "SHARP", category: "Sports" });

    const pw = parse(await client.callTool({ name: "pulse402_polymarket_wallet", arguments: { address: "0x0f6f76ced62a911bccef92f50faaff143854d977" } }));
    assert.equal(pw.ok, true, JSON.stringify(pw));
    assert.equal(pw.paid, true);
    assert.equal(pw.data.path, "/v1/prediction-markets/wallet/0x0f6f76ced62a911bccef92f50faaff143854d977");
  } finally {
    await client.close();
  }
});

test("package version is 0.4.1", async () => {
  const { VERSION, ENDPOINTS } = await import("../src/pulse402-client.js");
  assert.equal(VERSION, "0.4.1");
  assert.equal(Object.keys(ENDPOINTS).length, 11);
  assert.equal(ENDPOINTS.smart_flow.path, "/v1/prediction-markets/smart-flow");
  assert.equal(ENDPOINTS.smart_flow.priceUsd, 0.03);
  const client = await connect();
  try {
    assert.equal(client.getServerVersion()?.version, "0.4.1");
  } finally {
    await client.close();
  }
});

test("new v0.3.0 pulse402_smart_flow exposes the live parameter names, enums and limits", async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    const sf = tools.find((t) => t.name === "pulse402_smart_flow");
    assert.ok(sf, "pulse402_smart_flow is registered");
    assert.equal(sf.title, "Polymarket whale consensus & smart-money flow ($0.03)");
    const props = sf.inputSchema.properties;
    assert.deepEqual(Object.keys(props), ["window", "min_score", "min_tier", "min_wallets", "category", "contrarian_only", "sort", "limit"]);
    assert.ok(!sf.inputSchema.required?.length, "smart-flow params are optional");
    assert.deepEqual(props.window.enum, ["1h", "6h", "24h", "7d", "all"]);
    assert.deepEqual(props.min_tier.enum, ["WHALE_ELITE", "SHARP", "PROFITABLE", "MIXED", "LOSING", "INSUFFICIENT_DATA"]);
    assert.deepEqual(props.sort.enum, ["net_usd", "wallets", "consensus", "recent_usd"]);
    assert.equal(props.contrarian_only.type, "boolean");
    assert.equal(props.min_score.minimum, 0);
    assert.equal(props.min_score.maximum, 100);
    assert.equal(props.min_wallets.minimum, 1);
    assert.equal(props.min_wallets.maximum, 50);
    assert.equal(props.limit.maximum, 50);
    assert.equal(props.category.maxLength, 64);
  } finally {
    await client.close();
  }
});

test("new v0.3.0 pulse402_smart_flow rejects invalid arguments", async () => {
  const client = await connect();
  const rejects = async (args) => {
    try {
      const r = await client.callTool({ name: "pulse402_smart_flow", arguments: args });
      return r.isError === true;
    } catch {
      return true;
    }
  };
  try {
    assert.ok(await rejects({ window: "30d" }), "invalid window rejected");
    assert.ok(await rejects({ sort: "pnl" }), "invalid sort rejected");
    assert.ok(await rejects({ min_tier: "WHALE" }), "invalid min_tier rejected");
    assert.ok(await rejects({ min_score: 101 }), "min_score above 100 rejected");
    assert.ok(await rejects({ min_score: 50.5 }), "non-integer min_score rejected");
    assert.ok(await rejects({ min_wallets: 0 }), "min_wallets below 1 rejected");
    assert.ok(await rejects({ limit: 51 }), "limit above 50 rejected");
    assert.ok(await rejects({ contrarian_only: "yes" }), "non-boolean contrarian_only rejected");
    assert.ok(await rejects({ category: "x".repeat(65) }), "category above 64 chars rejected");
  } finally {
    await client.close();
  }
});

test("new v0.3.0 pulse402_smart_flow without a key returns a live 402 quote at $0.03 with serialized params", async () => {
  const client = await connect();
  try {
    const sf = parse(await client.callTool({
      name: "pulse402_smart_flow",
      arguments: { window: "24h", min_score: 60, min_tier: "SHARP", min_wallets: 2, category: "Sports", contrarian_only: true, sort: "consensus", limit: 5 },
    }));
    assert.equal(sf.status, "payment_required");
    assert.equal(sf.dry_run, true);
    assert.equal(sf.endpoint, "GET /v1/prediction-markets/smart-flow");
    assert.equal(sf.payment_required.price_usd, 0.03);
    assert.equal(sf.payment_required.amount_atomic, "30000");
    assert.equal(sf.payment_required.network, "eip155:8453");
    assert.match(sf.url, /\/v1\/prediction-markets\/smart-flow\?window=24h&min_score=60&min_tier=SHARP&min_wallets=2&category=Sports&contrarian_only=true&sort=consensus&limit=5$/);

    const plain = parse(await client.callTool({ name: "pulse402_smart_flow", arguments: {} }));
    assert.equal(plain.status, "payment_required");
    assert.match(plain.url, /\/v1\/prediction-markets\/smart-flow$/);
  } finally {
    await client.close();
  }
});

test("new v0.3.0 pulse402_smart_flow signs and delivers 200 against the mock with a throwaway key", async () => {
  const pk = generatePrivateKey();
  const client = await connect({ PULSE402_PRIVATE_KEY: pk, PULSE402_BASE_URL: mockCheap.url });
  try {
    const sf = parse(
      await client.callTool({
        name: "pulse402_smart_flow",
        arguments: { window: "7d", min_score: 70, min_tier: "WHALE_ELITE", min_wallets: 3, category: "Politics", contrarian_only: false, sort: "recent_usd", limit: 10 },
      }),
    );
    assert.equal(sf.ok, true, JSON.stringify(sf));
    assert.equal(sf.paid, true);
    assert.equal(sf.data.path, "/v1/prediction-markets/smart-flow");
    assert.deepEqual(sf.data.query, { window: "7d", min_score: "70", min_tier: "WHALE_ELITE", min_wallets: "3", category: "Politics", contrarian_only: "false", sort: "recent_usd", limit: "10" });
  } finally {
    await client.close();
  }
});

test("new v0.3.0 pulse402_smart_flow respects the safety cap", async () => {
  const before = mockExpensive.state.signedPayloads.length;
  const client = await connect({ PULSE402_PRIVATE_KEY: generatePrivateKey(), PULSE402_BASE_URL: mockExpensive.url });
  try {
    const sf = parse(await client.callTool({ name: "pulse402_smart_flow", arguments: { min_wallets: 2 } }));
    assert.equal(sf.status, "payment_refused_safety_cap");
    assert.equal(sf.signed, false);
    assert.equal(mockExpensive.state.signedPayloads.length, before);
  } finally {
    await client.close();
  }
});

test("tool names, titles, descriptions and input schemas match the live remote MCP at api.pulse402.com/mcp", async (t) => {
  let live;
  try {
    const res = await fetch("https://api.pulse402.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const text = await res.text();
    const jsonText = text.trimStart().startsWith("{") ? text : text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
    live = JSON.parse(jsonText).result.tools;
  } catch (err) {
    t.skip("live remote MCP not reachable: " + (err?.message ?? err));
    return;
  }
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((x) => x.name), live.map((x) => x.name), "same tool names in the same order");
    const strip = (schema) => {
      const s = structuredClone(schema);
      delete s.$schema;
      // zod adds Number.MAX_SAFE_INTEGER as an implicit max on plain integers; ignore only that.
      for (const p of Object.values(s.properties ?? {})) {
        if (p.maximum === Number.MAX_SAFE_INTEGER) delete p.maximum;
        if (p.minimum === Number.MIN_SAFE_INTEGER) delete p.minimum;
      }
      return s;
    };
    for (const lt of live) {
      const local = tools.find((x) => x.name === lt.name);
      assert.equal(local.title, lt.title, lt.name + " title");
      assert.equal(local.description, lt.description, lt.name + " description");
      assert.deepEqual(strip(local.inputSchema), strip(lt.inputSchema), lt.name + " inputSchema");
    }
  } finally {
    await client.close();
  }
});

// --- v0.4.0: optional PULSE402_API_KEY ---
import { startKeyMock } from "./mock-apikey-server.js";

async function callTool(client, name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  return JSON.parse(res.content[0].text);
}

test("v0.4.0 PULSE402_API_KEY (Pro) is sent as X-API-Key and paid tools return data without paying", async () => {
  const mock = await startKeyMock();
  const client = await connect({ PULSE402_BASE_URL: mock.url, PULSE402_API_KEY: "p402_test_pro" });
  try {
    const a = await callTool(client, "pulse402_pump_regime");
    assert.equal(a.ok, true);
    assert.equal(a.http_status, 200);
    assert.equal(a.paid, false);
    const b = await callTool(client, "pulse402_prediction_spreads");
    assert.equal(b.http_status, 200);
    assert.ok(mock.state.requests.every((r) => r.key === "p402_test_pro"));
    assert.ok(mock.state.requests.every((r) => r.signed === false));
  } finally {
    await client.close();
    await mock.close();
  }
});

test("v0.4.0 free API key covers pump.fun tools; a used-up prediction pool falls back to the x402 quote", async () => {
  const mock = await startKeyMock();
  const client = await connect({ PULSE402_BASE_URL: mock.url, PULSE402_API_KEY: "p402_test_free" });
  try {
    const a = await callTool(client, "pulse402_deployer_reputation", { wallet: "122eSrW3q186guAdTbXXzdqPYKE2fqBb1F97Hfkn5J8a" });
    assert.equal(a.http_status, 200);
    const b = await callTool(client, "pulse402_smart_flow");
    assert.equal(b.status, "payment_required");
    assert.equal(b.dry_run, true);
  } finally {
    await client.close();
    await mock.close();
  }
});

test("v0.4.0 without PULSE402_API_KEY no X-API-Key header is sent (x402 stays default)", async () => {
  const mock = await startKeyMock();
  const client = await connect({ PULSE402_BASE_URL: mock.url });
  try {
    const a = await callTool(client, "pulse402_pump_regime");
    assert.equal(a.status, "payment_required");
    assert.ok(mock.state.requests.every((r) => r.key === null));
  } finally {
    await client.close();
    await mock.close();
  }
});

test("v0.4.0 invalid API key is passed through as HTTP 401", async () => {
  const mock = await startKeyMock();
  const client = await connect({ PULSE402_BASE_URL: mock.url, PULSE402_API_KEY: "p402_test_invalid" });
  try {
    const a = await callTool(client, "pulse402_pump_regime");
    assert.equal(a.ok, false);
    assert.equal(a.http_status, 401);
  } finally {
    await client.close();
    await mock.close();
  }
});

test("v0.4.0 server starts and lists 11 tools with no secrets, and rejects a malformed API key", async () => {
  const client = await connect();
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 11);
  } finally {
    await client.close();
  }
  const { resolveConfig, Pulse402ConfigError } = await import("../src/pulse402-client.js");
  assert.throws(() => resolveConfig({}, { PULSE402_API_KEY: "bad key" }), Pulse402ConfigError);
  assert.equal(resolveConfig({}, { PULSE402_API_KEY: "p402_abc" }).apiKey, "p402_abc");
  assert.equal(resolveConfig({}, {}).apiKey, undefined);
});

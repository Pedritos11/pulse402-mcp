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

test("listTools returns all 7 tools with valid JSON schemas", async () => {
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

test("pulse402_health works live and reports 6 paid endpoints", async () => {
  const client = await connect();
  try {
    const out = parse(await client.callTool({ name: "pulse402_health", arguments: {} }));
    assert.equal(out.ok, true);
    assert.equal(out.http_status, 200);
    assert.equal(out.data.status, "ok");
    assert.equal(out.data.network, "eip155:8453");
    assert.equal(Object.keys(out.data.endpoints).length, 6);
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

#!/usr/bin/env node
/**
 * pulse402-mcp: Model Context Protocol server for the Pulse402 API (https://api.pulse402.com).
 * Transport: stdio. Logs go to stderr only (stdout is reserved for MCP messages).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { pathToFileURL } from "node:url";
import {
  ENDPOINTS,
  VERSION,
  callPaid,
  fetchHealth,
  resolveConfig,
} from "./pulse402-client.js";

const SOLANA_ADDRESS = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, "Must be a base58 Solana address (32-44 characters)");

function priceTag(key) {
  const p = ENDPOINTS[key].priceUsd;
  return p === 0 ? "Free." : `Costs $${p} USDC per call, paid automatically via x402 on Base (eip155:8453) when a payment key is configured.`;
}

function toToolResult(result) {
  return {
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    isError: result?.ok === false && result?.status !== "payment_required",
  };
}

/** Create a configured McpServer. Exported for tests and embedding. */
export function createServer(options = {}) {
  const cfg = resolveConfig(options);
  const server = new McpServer(
    { name: "pulse402-mcp", version: VERSION },
    {
      instructions:
        "Pulse402 provides paid Solana pump.fun risk signals and Polymarket/Kalshi prediction-market data over x402 (USDC on Base). pulse402_health is free. Paid tools pay automatically when PULSE402_PRIVATE_KEY is set, subject to the PULSE402_MAX_USD_PER_CALL safety cap (default $0.05). Without a key, paid tools return the live price quote instead of data.",
    },
  );

  const readOnly = { readOnlyHint: true, openWorldHint: true };
  const paidHints = { ...readOnly, destructiveHint: false, idempotentHint: false };

  server.registerTool(
    "pulse402_health",
    {
      title: "Pulse402 health (free)",
      description: `${ENDPOINTS.health.description} Free.`,
      inputSchema: {},
      annotations: readOnly,
    },
    async () => toToolResult(await fetchHealth(cfg)),
  );

  server.registerTool(
    "pulse402_pump_regime",
    {
      title: "pump.fun market regime ($0.01)",
      description: `${ENDPOINTS.pump_regime.description} ${priceTag("pump_regime")}`,
      inputSchema: {},
      annotations: paidHints,
    },
    async () => toToolResult(await callPaid(cfg, "pump_regime")),
  );

  server.registerTool(
    "pulse402_gatekeeper",
    {
      title: "pump.fun pre-buy gatekeeper ($0.02)",
      description: `${ENDPOINTS.gatekeeper.description} ${priceTag("gatekeeper")}`,
      inputSchema: {
        mint: SOLANA_ADDRESS.describe("Solana mint address (base58) of the pump.fun token to check"),
      },
      annotations: paidHints,
    },
    async ({ mint }) => toToolResult(await callPaid(cfg, "gatekeeper", { mint })),
  );

  server.registerTool(
    "pulse402_wallet_sniper_profile",
    {
      title: "Wallet sniper / smart-money profile ($0.02)",
      description: `${ENDPOINTS.wallet_sniper_profile.description} ${priceTag("wallet_sniper_profile")}`,
      inputSchema: {
        address: SOLANA_ADDRESS.describe("Solana wallet address (base58) of an early buyer / sniper"),
      },
      annotations: paidHints,
    },
    async ({ address }) => toToolResult(await callPaid(cfg, "wallet_sniper_profile", { address })),
  );

  server.registerTool(
    "pulse402_deployer_reputation",
    {
      title: "Deployer reputation ($0.005)",
      description: `${ENDPOINTS.deployer_reputation.description} ${priceTag("deployer_reputation")}`,
      inputSchema: {
        wallet: SOLANA_ADDRESS.describe("Solana wallet address (base58) of a token creator / deployer"),
      },
      annotations: paidHints,
    },
    async ({ wallet }) => toToolResult(await callPaid(cfg, "deployer_reputation", { wallet })),
  );

  server.registerTool(
    "pulse402_prediction_spreads",
    {
      title: "Polymarket vs Kalshi spreads ($0.02)",
      description: `${ENDPOINTS.prediction_spreads.description} ${priceTag("prediction_spreads")}`,
      inputSchema: {
        min_spread_bps: z
          .number()
          .optional()
          .describe("Minimum net_executable_spread_bps. Default 0 returns all pairs, including negative net edges."),
        min_confidence: z.number().min(0).max(1).optional().describe("Minimum match confidence (default 0.65)."),
        category: z.string().optional().describe("Category filter, case-insensitive substring (e.g. Elections, Sports)."),
        limit: z.number().int().min(1).max(100).optional().describe("Max pairs to return (default 25, max 100)."),
      },
      annotations: paidHints,
    },
    async (args) =>
      toToolResult(
        await callPaid(cfg, "prediction_spreads", {}, {
          min_spread_bps: args.min_spread_bps,
          min_confidence: args.min_confidence,
          category: args.category,
          limit: args.limit,
        }),
      ),
  );

  server.registerTool(
    "pulse402_prediction_orderbook",
    {
      title: "Prediction market order book ($0.01)",
      description: `${ENDPOINTS.prediction_orderbook.description} ${priceTag("prediction_orderbook")}`,
      inputSchema: {
        venue: z.enum(["polymarket", "kalshi"]).describe("Prediction market venue"),
        market_id: z
          .string()
          .min(1)
          .describe("Polymarket market_id, slug or YES outcome token id; or Kalshi market ticker (e.g. KXPRESPERSON-28-GNEWS)"),
        window: z.enum(["1h", "6h", "24h", "7d"]).optional().describe("History window (default 24h)."),
        limit: z.number().int().min(1).max(500).optional().describe("Max snapshots in the history (default 100, max 500)."),
      },
      annotations: paidHints,
    },
    async ({ venue, market_id, window, limit }) =>
      toToolResult(await callPaid(cfg, "prediction_orderbook", { venue, marketId: market_id }, { window, limit })),
  );

  return server;
}

export async function main() {
  if (process.argv.includes("--version") || process.argv.includes("-v")) {
    process.stdout.write(VERSION + "\n");
    return;
  }
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    process.stdout.write(
      [
        "pulse402-mcp - MCP server for the Pulse402 API (https://api.pulse402.com)",
        "",
        "Usage: npx pulse402-mcp            (stdio transport; configure it in your MCP client)",
        "",
        "Environment:",
        "  PULSE402_PRIVATE_KEY      Base wallet private key (hex) used to pay x402 USDC. Fallback: X402_PRIVATE_KEY.",
        "                            If unset, paid tools return the live 402 price quote (dry-run).",
        "  PULSE402_BASE_URL         API base URL (default https://api.pulse402.com)",
        "  PULSE402_MAX_USD_PER_CALL Per-call spending cap in USD (default 0.05)",
        "",
      ].join("\n"),
    );
    return;
  }
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  const cfg = resolveConfig();
  console.error(
    `pulse402-mcp ${VERSION} ready (stdio). API: ${cfg.baseUrl}. Payments: ${
      cfg.privateKey ? "enabled" : "disabled (dry-run quotes only)"
    }. Max per call: $${cfg.maxUsdPerCall}.`,
  );
}

const isEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main().catch((err) => {
    console.error("pulse402-mcp failed to start:", err?.message ?? err);
    process.exit(1);
  });
}

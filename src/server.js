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

const EVM_ADDRESS = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Must be an EVM address: 0x followed by 40 hex characters");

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
        "Pulse402 provides Solana pump.fun risk signals and Polymarket/Kalshi prediction-market data. pulse402_health is free. Paid tools can be paid per call via x402 (USDC on Base), or accessed with a Pulse402 API key in PULSE402_API_KEY (sent as X-API-Key): a free key covers the 4 pump.fun tools within 10,000 calls/month and the 6 prediction-market tools within a separate 1,000 calls/month, and a Pro key covers all paid tools. With x402, paid tools pay automatically when PULSE402_PRIVATE_KEY is set, subject to the PULSE402_MAX_USD_PER_CALL safety cap (default $0.05). Without a payment key or API key, paid tools return the live price quote instead of data.",
    },
  );

  const readOnly = { readOnlyHint: true, openWorldHint: true };
  const paidHints = { ...readOnly, destructiveHint: false, idempotentHint: false };

  server.registerTool(
    "pulse402_health",
    {
      title: "Pulse402 health & catalog (free)",
      description: ENDPOINTS.health.description,
      inputSchema: {},
      annotations: readOnly,
    },
    async () => toToolResult(await fetchHealth(cfg)),
  );

  server.registerTool(
    "pulse402_pump_regime",
    {
      title: "pump.fun market regime ($0.01)",
      description: ENDPOINTS.pump_regime.description,
      inputSchema: {},
      annotations: paidHints,
    },
    async () => toToolResult(await callPaid(cfg, "pump_regime")),
  );

  server.registerTool(
    "pulse402_gatekeeper",
    {
      title: "pump.fun pre-buy gatekeeper ($0.02)",
      description: ENDPOINTS.gatekeeper.description,
      inputSchema: {
        mint: SOLANA_ADDRESS
          .describe("Solana mint address (base58) of the pump.fun token to check"),
      },
      annotations: paidHints,
    },
    async ({ mint }) => toToolResult(await callPaid(cfg, "gatekeeper", { mint })),
  );

  server.registerTool(
    "pulse402_wallet_sniper_profile",
    {
      title: "Wallet sniper / smart-money profile ($0.02)",
      description: ENDPOINTS.wallet_sniper_profile.description,
      inputSchema: {
        address: SOLANA_ADDRESS
          .describe("Solana wallet address (base58) of an early buyer / sniper"),
      },
      annotations: paidHints,
    },
    async ({ address }) => toToolResult(await callPaid(cfg, "wallet_sniper_profile", { address })),
  );

  server.registerTool(
    "pulse402_deployer_reputation",
    {
      title: "Deployer reputation ($0.005)",
      description: ENDPOINTS.deployer_reputation.description,
      inputSchema: {
        wallet: SOLANA_ADDRESS
          .describe("Solana wallet address (base58) of a token creator / deployer"),
      },
      annotations: paidHints,
    },
    async ({ wallet }) => toToolResult(await callPaid(cfg, "deployer_reputation", { wallet })),
  );

  server.registerTool(
    "pulse402_prediction_spreads",
    {
      title: "Polymarket vs Kalshi spreads ($0.02)",
      description: ENDPOINTS.prediction_spreads.description,
      inputSchema: {
        min_spread_bps: z.number().optional()
          .describe("Minimum net_executable_spread_bps after taker fees (default 0 returns all matched pairs)."),
        min_confidence: z.number().min(0).max(1).optional()
          .describe("Minimum match confidence 0-1 (default 0.65)."),
        category: z.string().optional()
          .describe("Optional category filter, case-insensitive substring (e.g. Elections, Sports, Politics, Crypto)."),
        limit: z.number().int().min(1).max(100).optional()
          .describe("Max pairs to return (default 25, max 100)."),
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
      description: ENDPOINTS.prediction_orderbook.description,
      inputSchema: {
        venue: z.enum(["polymarket", "kalshi"])
          .describe("Prediction market venue: polymarket or kalshi."),
        market_id: z.string().min(1)
          .describe("Polymarket market_id, slug, or YES outcome token id; or Kalshi market ticker (e.g. KXPRESPERSON-28-GNEWS)."),
        window: z.enum(["1h", "6h", "24h", "7d"]).optional()
          .describe("History window for stats and snapshots (default 24h)."),
        limit: z.number().int().min(1).max(500).optional()
          .describe("Max snapshots in the time series (default 100, max 500)."),
      },
      annotations: paidHints,
    },
    async ({ venue, market_id, window, limit }) => toToolResult(await callPaid(cfg, "prediction_orderbook", { venue, marketId: market_id }, { window, limit })),
  );

  server.registerTool(
    "pulse402_prediction_history",
    {
      title: "Prediction market spread history ($0.025)",
      description: ENDPOINTS.prediction_history.description,
      inputSchema: {
        pair_id: z.string().min(1).max(200).optional()
          .describe("Optional exact cross-venue pair_id (e.g. poly:561289|kalshi:KXPRESPERSON-28-JMCE). Omit to get top active pairs."),
        window: z.enum(["1h", "6h", "24h", "7d", "14d"]).optional()
          .describe("History lookback window (default 24h)."),
        interval: z.enum(["raw", "5m", "15m", "1h"]).optional()
          .describe("Time-bucket aggregation interval (default raw)."),
        limit: z.number().int().min(1).max(1000).optional()
          .describe("Max data points per series (default 200, max 1000)."),
        category: z.string().max(64).optional()
          .describe("Optional category substring filter (e.g. Politics, Crypto, Economics)."),
        q: z.string().max(120).optional()
          .describe("Optional search query across question, title, or ticker."),
        min_confidence: z.number().min(0).max(1).optional()
          .describe("Minimum match confidence between 0 and 1 (default 0.65)."),
      },
      annotations: paidHints,
    },
    async ({ pair_id, window, interval, limit, category, q, min_confidence }) =>
      toToolResult(
        await callPaid(cfg, "prediction_history", {}, {
          pair_id,
          window,
          interval,
          limit,
          category,
          q,
          min_confidence,
        }),
      ),
  );

  server.registerTool(
    "pulse402_polymarket_wallet",
    {
      title: "Polymarket wallet win-rate profile ($0.03)",
      description: ENDPOINTS.polymarket_wallet.description,
      inputSchema: {
        address: EVM_ADDRESS
          .describe("Polymarket wallet (proxy wallet) address: 0x followed by 40 hex characters."),
      },
      annotations: paidHints,
    },
    async ({ address }) => toToolResult(await callPaid(cfg, "polymarket_wallet", { address })),
  );

  server.registerTool(
    "pulse402_smart_wallets",
    {
      title: "Polymarket smart wallets leaderboard ($0.025)",
      description: ENDPOINTS.smart_wallets.description,
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional()
          .describe("Max wallets to return (default 20, max 50)."),
        sort: z.enum(["smart_score", "pnl", "win_rate", "volume", "portfolio_value"]).optional()
          .describe("Ranking field, descending (default smart_score)."),
        min_win_rate: z.number().min(0).max(100).optional()
          .describe("Minimum win_rate_pct, 0-100."),
        min_trades: z.number().int().min(0).optional()
          .describe("Minimum resolved closed positions (wins + losses)."),
        min_pnl: z.number().optional()
          .describe("Minimum leaderboard PnL in USD."),
        tier: z.enum(["WHALE_ELITE", "SHARP", "PROFITABLE", "MIXED", "LOSING", "INSUFFICIENT_DATA"]).optional()
          .describe("Optional tier filter."),
        category: z.string().max(64).optional()
          .describe("Optional primary_category filter (Politics, Crypto, Sports, Macro/Finance, Tech/AI, Geopolitics, Culture/Other)."),
      },
      annotations: paidHints,
    },
    async ({ limit, sort, min_win_rate, min_trades, min_pnl, tier, category }) =>
      toToolResult(
        await callPaid(cfg, "smart_wallets", {}, {
          limit,
          sort,
          min_win_rate,
          min_trades,
          min_pnl,
          tier,
          category,
        }),
      ),
  );

  server.registerTool(
    "pulse402_smart_flow",
    {
      title: "Polymarket whale consensus & smart-money flow ($0.03)",
      description: ENDPOINTS.smart_flow.description,
      inputSchema: {
        window: z.enum(["1h", "6h", "24h", "7d", "all"]).optional()
          .describe("Activity window (default all). 1h, 6h, 24h and 7d keep only markets with smart-wallet trades inside the window."),
        min_score: z.number().int().min(0).max(100).optional()
          .describe("Minimum wallet smart_score, 0-100 (default 50)."),
        min_tier: z.enum(["WHALE_ELITE", "SHARP", "PROFITABLE", "MIXED", "LOSING", "INSUFFICIENT_DATA"]).optional()
          .describe("Optional minimum wallet tier, inclusive."),
        min_wallets: z.number().int().min(1).max(50).optional()
          .describe("Minimum distinct smart wallets per market (default 1)."),
        category: z.string().max(64).optional()
          .describe("Optional market category filter (Politics, Crypto, Sports, Macro/Finance, Tech/AI, Geopolitics, Culture/Other)."),
        contrarian_only: z.boolean().optional()
          .describe("Only markets where smart wallets concentrate on an outcome the market prices at 0.45 or less."),
        sort: z.enum(["net_usd", "wallets", "consensus", "recent_usd"]).optional()
          .describe("Ranking (default net_usd)."),
        limit: z.number().int().min(1).max(50).optional()
          .describe("Max markets to return (default 20, max 50)."),
      },
      annotations: paidHints,
    },
    async ({ window, min_score, min_tier, min_wallets, category, contrarian_only, sort, limit }) =>
      toToolResult(
        await callPaid(cfg, "smart_flow", {}, {
          window,
          min_score,
          min_tier,
          min_wallets,
          category,
          contrarian_only,
          sort,
          limit,
        }),
      ),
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
        "  PULSE402_API_KEY          Optional Pulse402 API key, sent as X-API-Key. Free key: 4 pump.fun + 6 prediction tools,",
        "                            separate quotas. Pro key: all paid tools.",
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
    `pulse402-mcp ${VERSION} ready (stdio). API: ${cfg.baseUrl}. API key: ${
      cfg.apiKey ? "configured (X-API-Key)" : "none"
    }. Payments: ${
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

# pulse402-mcp

[![npm](https://img.shields.io/npm/v/pulse402-mcp.svg)](https://www.npmjs.com/package/pulse402-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![MCP](https://img.shields.io/badge/MCP-stdio-blue.svg)](https://modelcontextprotocol.io)
[![pulse402-mcp MCP server](https://glama.ai/mcp/servers/Pedritos11/pulse402-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Pedritos11/pulse402-mcp)

Model Context Protocol (MCP) server for **[Pulse402](https://api.pulse402.com)**, a pay-per-call data API for AI agents. It gives Claude Desktop, Cursor, Windsurf, Cline, Glama.ai and other MCP clients eleven tools (one free health check plus all ten paid endpoints) for:

- **Solana pump.fun risk signals**: live market regime, pre-buy token gatekeeper, wallet sniper / smart-money profiles and deployer reputation.
- **Prediction markets**: cross-venue Polymarket vs Kalshi spreads (net of fees), historical order book depth, spread and depth history, Polymarket wallet win-rate profiles, a Polymarket smart-wallet leaderboard and live whale consensus / smart-money flow.

Paid endpoints can be paid per call with the [x402](https://www.x402.org/) protocol: each call is paid in USDC on Base (`eip155:8453`) with a signed authorization. Alternatively, set `PULSE402_API_KEY` to a Pulse402 API key, which is sent as the `X-API-Key` header. A free API key covers the 4 pump.fun endpoints (10,000 calls/month, 30 calls/min) and, from a separate pool, the 6 prediction-market endpoints (1,000 calls/month, 10 calls/min). A Pro API key ($49/month, no monthly call cap, 300 calls/min) covers all paid endpoints, including prediction markets. When a free pool is used up, calls fall back to x402. x402 pay-per-call is the default when no API key is set. API keys: [pulse402.com](https://pulse402.com/#pricing).

> **Zero-install option: Remote MCP.** Any MCP client that supports remote Streamable HTTP servers can connect directly to `https://api.pulse402.com/mcp` with no local install, for example `{"mcpServers":{"pulse402":{"url":"https://api.pulse402.com/mcp"}}}`. It exposes the same 11 tools. Without a signed x402 `PAYMENT-SIGNATURE` header, paid tools return a structured price quote. The listing is also on Glama: [glama.ai/mcp/connectors/io.github.Pedritos11/pulse402](https://glama.ai/mcp/connectors/io.github.Pedritos11/pulse402). This npm package is the local stdio server, which pays automatically when `PULSE402_PRIVATE_KEY` is set, or uses a Pulse402 API key when `PULSE402_API_KEY` is set.

## Tools and live pricing

| MCP tool | Endpoint | Price | Inputs |
| --- | --- | --- | --- |
| `pulse402_health` | `GET /health` | Free | none |
| `pulse402_pump_regime` | `GET /v1/pump-regime` | $0.01 USDC | none |
| `pulse402_gatekeeper` | `GET /v1/gatekeeper/{mint}` | $0.02 USDC | `mint` |
| `pulse402_wallet_sniper_profile` | `GET /v1/wallet/{address}/sniper-profile` | $0.02 USDC | `address` |
| `pulse402_deployer_reputation` | `GET /v1/deployer/{wallet}` | $0.005 USDC | `wallet` |
| `pulse402_prediction_spreads` | `GET /v1/prediction-markets/spreads` | $0.02 USDC | optional `min_spread_bps`, `min_confidence`, `category`, `limit` |
| `pulse402_prediction_orderbook` | `GET /v1/prediction-markets/orderbook/{venue}/{marketId}` | $0.01 USDC | `venue` (`polymarket` or `kalshi`), `market_id`, optional `window` (`1h`, `6h`, `24h`, `7d`), `limit` |
| `pulse402_prediction_history` | `GET /v1/prediction-markets/history` | $0.025 USDC | optional `pair_id`, `window` (`1h`, `6h`, `24h`, `7d`, `14d`), `interval` (`raw`, `5m`, `15m`, `1h`), `limit` (max 1000), `category`, `q`, `min_confidence` |
| `pulse402_polymarket_wallet` | `GET /v1/prediction-markets/wallet/{address}` | $0.03 USDC | `address` (Polymarket wallet, `0x` + 40 hex characters) |
| `pulse402_smart_wallets` | `GET /v1/prediction-markets/smart-wallets` | $0.025 USDC | optional `limit` (max 50), `sort` (`smart_score`, `pnl`, `win_rate`, `volume`, `portfolio_value`), `min_win_rate`, `min_trades`, `min_pnl`, `tier` (`WHALE_ELITE`, `SHARP`, `PROFITABLE`, `MIXED`, `LOSING`, `INSUFFICIENT_DATA`), `category` |
| `pulse402_smart_flow` | `GET /v1/prediction-markets/smart-flow` | $0.03 USDC | optional `window` (`1h`, `6h`, `24h`, `7d`, `all`), `min_score` (0-100), `min_tier` (`WHALE_ELITE`, `SHARP`, `PROFITABLE`, `MIXED`, `LOSING`, `INSUFFICIENT_DATA`), `min_wallets` (1-50), `category`, `contrarian_only` (boolean), `sort` (`net_usd`, `wallets`, `consensus`, `recent_usd`), `limit` (max 50) |

Full API description: [https://api.pulse402.com/openapi.json](https://api.pulse402.com/openapi.json)

## Free sample dataset

1,000 pump.fun launches with point-in-time deployer history, early-buyer features and a graduation label, free on Hugging Face: [Pedritos11/pulse402-pumpfun-sample](https://huggingface.co/datasets/Pedritos11/pulse402-pumpfun-sample)

## Quick start

Requires Node.js 20 or newer.

### Claude Desktop

Edit `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "pulse402": {
      "command": "npx",
      "args": ["-y", "pulse402-mcp"],
      "env": {
        "PULSE402_PRIVATE_KEY": "0xYOUR_BASE_WALLET_PRIVATE_KEY",
        "PULSE402_MAX_USD_PER_CALL": "0.05"
      }
    }
  }
}
```

### Cursor

Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "pulse402": {
      "command": "npx",
      "args": ["-y", "pulse402-mcp"],
      "env": {
        "PULSE402_PRIVATE_KEY": "0xYOUR_BASE_WALLET_PRIVATE_KEY",
        "PULSE402_MAX_USD_PER_CALL": "0.05"
      }
    }
  }
}
```

### Windsurf

Add the same `mcpServers` block to `~/.codeium/windsurf/mcp_config.json`.

### Cline

Add the same `mcpServers` block to Cline's MCP settings file (`cline_mcp_settings.json`).

### Docker (also used by Glama.ai)

```bash
docker build -t pulse402-mcp .
docker run -i --rm -e PULSE402_PRIVATE_KEY=0x... pulse402-mcp
```

Omit `-e PULSE402_PRIVATE_KEY` to run in dry-run mode. To use an API key instead, pass `-e PULSE402_API_KEY=p402_...`.

## Using a Pulse402 API key

Set `PULSE402_API_KEY` in the server environment, for example in Claude Desktop:

```json
{
  "mcpServers": {
    "pulse402": {
      "command": "npx",
      "args": ["-y", "pulse402-mcp"],
      "env": {
        "PULSE402_API_KEY": "p402_YOUR_API_KEY"
      }
    }
  }
}
```

The key is sent as `X-API-Key` on every request. A free key covers `pulse402_pump_regime`, `pulse402_gatekeeper`, `pulse402_wallet_sniper_profile` and `pulse402_deployer_reputation` within 10,000 calls per calendar month (UTC) and 30 calls per minute, and the 6 prediction-market tools within a separate pool of 1,000 calls per month and 10 calls per minute. A Pro key covers all 10 paid tools. If the key does not cover a call (a key that is over its quota or rate limit), the server answers with the x402 price quote, and the tool then pays via x402 if `PULSE402_PRIVATE_KEY` is set, or returns the quote. An invalid or revoked key returns HTTP 401.

## Try it without a payment key

If neither a private key nor an API key is configured, the server still starts and `pulse402_health` works normally. Calling a paid tool fetches the live HTTP 402 challenge from Pulse402 and returns a structured quote instead of an error, for example:

```json
{
  "ok": false,
  "status": "payment_required",
  "dry_run": true,
  "endpoint": "GET /v1/deployer/{wallet}",
  "http_status": 402,
  "payment_required": {
    "scheme": "exact",
    "network": "eip155:8453",
    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    "payTo": "0x...",
    "amount_atomic": "5000",
    "price_usd": 0.005
  },
  "max_usd_per_call": 0.05,
  "signed": false,
  "setup": { "env": "PULSE402_PRIVATE_KEY", "instructions": "..." }
}
```

## Example prompts

Once the server is configured in your MCP client, you can ask things like:

- "Use `pulse402_smart_flow` to show Polymarket markets where at least 2 smart wallets traded in the last 24h, ranked by consensus." (calls `GET /v1/prediction-markets/smart-flow?window=24h&min_wallets=2&sort=consensus`, $0.03 USDC)
- "Use `pulse402_smart_flow` with `contrarian_only: true` to find markets where whales concentrate on an outcome priced at 0.45 or less." ($0.03 USDC)
- "Use `pulse402_smart_wallets` to list the top 5 `WHALE_ELITE` wallets." ($0.025 USDC)
- "Use `pulse402_gatekeeper` to check this pump.fun mint before I buy." ($0.02 USDC)

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PULSE402_PRIVATE_KEY` | unset | Hex private key of a Base wallet that holds USDC and pays for calls. Use a dedicated wallet with a small balance. No ETH is needed because the x402 facilitator submits the transaction and pays gas. |
| `X402_PRIVATE_KEY` | unset | Fallback if `PULSE402_PRIVATE_KEY` is not set. |
| `PULSE402_API_KEY` | unset | Optional Pulse402 API key, sent as `X-API-Key`. A free key covers the 4 pump.fun tools and the 6 prediction-market tools, with separate quotas; a Pro key covers all paid tools. |
| `PULSE402_BASE_URL` | `https://api.pulse402.com` | API base URL. |
| `PULSE402_MAX_USD_PER_CALL` | `0.05` | Maximum USD amount the server may sign for a single call. |
| `PULSE402_TIMEOUT_MS` | `30000` | HTTP timeout per request. |

## Safety cap

Before signing anything, the client decodes the 402 payment requirements and checks them:

1. The option must use scheme `exact` on Base mainnet (`eip155:8453`) and the Base USDC asset (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`). Anything else is refused.
2. The atomic USDC amount (6 decimals) is compared with `PULSE402_MAX_USD_PER_CALL` (default `$0.05`). If the server asks for more, the tool returns `status: "payment_refused_safety_cap"` with `signed: false`, and no signature is created.

The most expensive Pulse402 endpoint costs `$0.03`, so the default cap leaves room for price changes while blocking unexpected charges.

## Tool results

Every tool returns JSON text:

- Success: `{ "ok": true, "http_status": 200, "paid": true, "payment": { "payer", "amount_usd", "network", "transaction", "settlement_success" }, "data": { ... } }`
- Served with an API key: `{ "ok": true, "http_status": 200, "paid": false, "data": { ... } }`
- Dry run (no payment key and no API key that covers the call): `status: "payment_required"` (see above)
- Cap exceeded: `status: "payment_refused_safety_cap"`
- Upstream errors (400/404/503) are passed through with `ok: false` and the response body in `data`.

## Development

```bash
npm install
npm test        # spawns the MCP server over stdio; paid flows use a local mock x402 server and a throwaway key
```

## License

MIT

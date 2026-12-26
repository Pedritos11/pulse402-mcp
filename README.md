# pulse402-mcp

[![npm](https://img.shields.io/npm/v/pulse402-mcp.svg)](https://www.npmjs.com/package/pulse402-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![MCP](https://img.shields.io/badge/MCP-stdio-blue.svg)](https://modelcontextprotocol.io)
[![pulse402-mcp MCP server](https://glama.ai/mcp/servers/Pedritos11/pulse402-mcp/badges/score.svg)](https://glama.ai/mcp/servers/Pedritos11/pulse402-mcp)

Model Context Protocol (MCP) server for **[Pulse402](https://api.pulse402.com)**, a pay-per-call data API for AI agents. It gives Claude Desktop, Cursor, Windsurf, Cline, Glama.ai and other MCP clients seven tools for:

- **Solana pump.fun risk signals**: live market regime, pre-buy token gatekeeper, wallet sniper / smart-money profiles and deployer reputation.
- **Prediction markets**: cross-venue Polymarket vs Kalshi spreads (net of fees) and historical order book depth.

Paid endpoints use the [x402](https://www.x402.org/) protocol: each call is paid in USDC on Base (`eip155:8453`) with a signed authorization. No account or API key is needed.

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

Full API description: [https://api.pulse402.com/openapi.json](https://api.pulse402.com/openapi.json)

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

Omit `-e PULSE402_PRIVATE_KEY` to run in dry-run mode.

## Try it without a payment key

If no private key is configured, the server still starts and `pulse402_health` works normally. Calling a paid tool fetches the live HTTP 402 challenge from Pulse402 and returns a structured quote instead of an error, for example:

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

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PULSE402_PRIVATE_KEY` | unset | Hex private key of a Base wallet that holds USDC and pays for calls. Use a dedicated wallet with a small balance. No ETH is needed because the x402 facilitator submits the transaction and pays gas. |
| `X402_PRIVATE_KEY` | unset | Fallback if `PULSE402_PRIVATE_KEY` is not set. |
| `PULSE402_BASE_URL` | `https://api.pulse402.com` | API base URL. |
| `PULSE402_MAX_USD_PER_CALL` | `0.05` | Maximum USD amount the server may sign for a single call. |
| `PULSE402_TIMEOUT_MS` | `30000` | HTTP timeout per request. |

## Safety cap

Before signing anything, the client decodes the 402 payment requirements and checks them:

1. The option must use scheme `exact` on Base mainnet (`eip155:8453`) and the Base USDC asset (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`). Anything else is refused.
2. The atomic USDC amount (6 decimals) is compared with `PULSE402_MAX_USD_PER_CALL` (default `$0.05`). If the server asks for more, the tool returns `status: "payment_refused_safety_cap"` with `signed: false`, and no signature is created.

The most expensive Pulse402 endpoint costs `$0.02`, so the default cap leaves room for price changes while blocking unexpected charges.

## Tool results

Every tool returns JSON text:

- Success: `{ "ok": true, "http_status": 200, "paid": true, "payment": { "payer", "amount_usd", "network", "transaction", "settlement_success" }, "data": { ... } }`
- Dry run (no key): `status: "payment_required"` (see above)
- Cap exceeded: `status: "payment_refused_safety_cap"`
- Upstream errors (400/404/503) are passed through with `ok: false` and the response body in `data`.

## Development

```bash
npm install
npm test        # spawns the MCP server over stdio; paid flows use a local mock x402 server and a throwaway key
```

## License

MIT

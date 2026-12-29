/**
 * Shared Pulse402 x402 client logic.
 *
 * Flow for a paid endpoint:
 *   0. If PULSE402_API_KEY (or options.apiKey) is set, every request carries X-API-Key.
 *      A key that covers the endpoint gets HTTP 200 directly and nothing is paid.
 *   1. GET the resource without payment.
 *   2. If the server answers 402, decode the x402 PaymentRequired challenge
 *      (PAYMENT-REQUIRED header, or the JSON body for v1).
 *   3. Validate the challenge: scheme "exact", network eip155:8453 (Base),
 *      asset = Base USDC, integer atomic amount.
 *   4. Enforce the per-call USD safety cap BEFORE any signature is created.
 *   5. If no signer is configured, return a structured quote (dry-run) instead of paying.
 *   6. Otherwise sign an EIP-3009 authorization with @x402/core + @x402/evm and retry.
 */

import { x402Client, x402HTTPClient } from "@x402/core/client";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

export const DEFAULT_BASE_URL = "https://api.pulse402.com";
export const DEFAULT_MAX_USD_PER_CALL = 0.05;
export const BASE_MAINNET = "eip155:8453";
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const USDC_DECIMALS = 6;
export const VERSION = "0.4.1";

/** Catalog of Pulse402 endpoints exposed by the distribution packages. */
export const ENDPOINTS = {
  health: {
    tool: "pulse402_health",
    method: "GET",
    path: "/health",
    priceUsd: 0,
    description:
      "Live Pulse402 API status, dataset freshness (indexed pump.fun mints, snipers, deployers, Polymarket/Kalshi markets and cross-venue pairs), and endpoint pricing. Free.",
  },
  pump_regime: {
    tool: "pulse402_pump_regime",
    method: "GET",
    path: "/v1/pump-regime",
    priceUsd: 0.01,
    description:
      "Live Solana pump.fun market regime (HOT, NORMAL, or COLD) from hourly launches, graduations, and 30-min survival rate, updated every minute. Costs $0.01 USDC on Base via x402, free with a free-tier X-API-Key (10k/mo shared pump.fun pool), or with a Pro API key.",
  },
  gatekeeper: {
    tool: "pulse402_gatekeeper",
    method: "GET",
    path: "/v1/gatekeeper/{mint}",
    priceUsd: 0.02,
    description:
      "Pre-buy PASS/CAUTION/AVOID/INSUFFICIENT_DATA risk check for a Solana pump.fun token: risk score (null when INSUFFICIENT_DATA), data_status, verdict_basis, coverage metadata (unmeasured fields are null, never 0), deployer history, snipers/bundles, holder concentration, and buyer flow. Free with a free-tier X-API-Key (10k/mo shared pump.fun pool), with a Pro API key, or $0.02 USDC on Base via x402.",
  },
  wallet_sniper_profile: {
    tool: "pulse402_wallet_sniper_profile",
    method: "GET",
    path: "/v1/wallet/{address}/sniper-profile",
    priceUsd: 0.02,
    description:
      "Historical early-buy / sniper profile for a Solana wallet: tokens sniped, unbiased graduation hit rate, bundle rate, slot-0 buys, label (SMART_SNIPER, BUNDLE_FARMER, etc.), and 0-100 smart-money and risk scores. Costs $0.02 USDC on Base via x402, free with a free-tier X-API-Key (10k/mo shared pump.fun pool), or with a Pro API key.",
  },
  deployer_reputation: {
    tool: "pulse402_deployer_reputation",
    method: "GET",
    path: "/v1/deployer/{wallet}",
    priceUsd: 0.005,
    description:
      "Historical creator reputation for any Solana pump.fun deployer wallet: total launches, graduations, graduation rate, serial-launcher flag, and risk label. Costs $0.005 USDC on Base via x402, free with a free-tier X-API-Key (10k/mo shared pump.fun pool), or with a Pro API key.",
  },
  prediction_spreads: {
    tool: "pulse402_prediction_spreads",
    method: "GET",
    path: "/v1/prediction-markets/spreads",
    priceUsd: 0.02,
    description:
      "Cross-venue Polymarket vs Kalshi executable spreads for strictly matched equivalent prediction markets: YES bid/ask/mid, gross and net spread in bps after taker fees, best direction, top liquidity, and 24h stats. Costs $0.02 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
  prediction_orderbook: {
    tool: "pulse402_prediction_orderbook",
    method: "GET",
    path: "/v1/prediction-markets/orderbook/{venue}/{marketId}",
    priceUsd: 0.01,
    description:
      "Latest order book snapshot and history for one Polymarket or Kalshi market: best bid/ask, mid, spread_bps, USD depth within 1%/2%/5%, 2% imbalance, top levels, window stats, and snapshot series. Costs $0.01 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
  prediction_history: {
    tool: "pulse402_prediction_history",
    method: "GET",
    path: "/v1/prediction-markets/history",
    priceUsd: 0.025,
    description:
      "Historical cross-venue Polymarket vs Kalshi spread and 2% orderbook depth time-series (1-min resolution on top 50 active pairs, 5-min full coverage, up to 14d, optional 5m/15m/1h bucketing) with per-pair summary stats. Costs $0.025 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
  polymarket_wallet: {
    tool: "pulse402_polymarket_wallet",
    method: "GET",
    path: "/v1/prediction-markets/wallet/{address}",
    priceUsd: 0.03,
    description:
      "Win-rate profile for any Polymarket wallet: resolved wins/losses, win_rate_pct, profit factor, realized and unrealized PnL, 0-100 smart score, tier, category edge, top open positions, recent closed positions, and recent activity. Costs $0.03 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
  smart_wallets: {
    tool: "pulse402_smart_wallets",
    method: "GET",
    path: "/v1/prediction-markets/smart-wallets",
    priceUsd: 0.025,
    description:
      "Ranked Polymarket smart wallets and whales from the top PnL leaderboard, scored by win rate, profit factor, sample size, and realized PnL, with tier, category edge, and filters. Costs $0.025 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
  smart_flow: {
    tool: "pulse402_smart_flow",
    method: "GET",
    path: "/v1/prediction-markets/smart-flow",
    priceUsd: 0.03,
    description:
      "Live Polymarket whale consensus and smart-money flow: markets where scored smart wallets hold active exposure or traded recently, with per-outcome exposure and buy/sell USD, dominant outcome and share, 0-100 weighted consensus score, market price, contrarian signals, and top wallets. Costs $0.03 USDC on Base via x402, free with a free-tier X-API-Key (1k/mo shared prediction-market pool), or with a Pro API key.",
  },
};

export class Pulse402ConfigError extends Error {}

function readEnv(env, name) {
  const v = env?.[name];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

/** Normalize a hex private key (adds 0x if missing). Throws Pulse402ConfigError on bad format. */
export function normalizePrivateKey(pk) {
  let k = String(pk).trim();
  if (!k.startsWith("0x") && !k.startsWith("0X")) k = "0x" + k;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) {
    throw new Pulse402ConfigError(
      "Invalid private key format: expected 32-byte hex (64 hex characters, optionally 0x-prefixed).",
    );
  }
  return k;
}

/**
 * Resolve configuration from explicit options and environment variables.
 * Options win over env vars.
 */
export function resolveConfig(options = {}, env = process.env) {
  const baseUrl = (options.baseUrl ?? readEnv(env, "PULSE402_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Pulse402ConfigError(`Invalid Pulse402 base URL: ${baseUrl}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Pulse402ConfigError(`Pulse402 base URL must be http(s): ${baseUrl}`);
  }

  const rawCap = options.maxUsdPerCall ?? readEnv(env, "PULSE402_MAX_USD_PER_CALL");
  let maxUsdPerCall = DEFAULT_MAX_USD_PER_CALL;
  if (rawCap !== undefined && rawCap !== null && rawCap !== "") {
    maxUsdPerCall = Number(rawCap);
    if (!Number.isFinite(maxUsdPerCall) || maxUsdPerCall < 0) {
      throw new Pulse402ConfigError(
        `Invalid PULSE402_MAX_USD_PER_CALL: ${rawCap} (expected a non-negative number of USD)`,
      );
    }
  }

  const rawKey =
    options.privateKey ?? readEnv(env, "PULSE402_PRIVATE_KEY") ?? readEnv(env, "X402_PRIVATE_KEY");
  const privateKey = rawKey ? normalizePrivateKey(rawKey) : undefined;

  const timeoutMs = Number(options.timeoutMs ?? readEnv(env, "PULSE402_TIMEOUT_MS") ?? 30000);

  // Optional Pulse402 API key (free tier or Pro), sent as the X-API-Key header.
  // x402 pay-per-call stays the default when no API key is configured.
  const apiKey = options.apiKey ?? readEnv(env, "PULSE402_API_KEY");
  if (apiKey !== undefined && !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new Pulse402ConfigError("Invalid PULSE402_API_KEY: expected a single token without spaces or control characters.");
  }

  return {
    baseUrl,
    maxUsdPerCall,
    privateKey,
    apiKey,
    signer: options.signer,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000,
    fetch: options.fetch ?? globalThis.fetch,
    userAgent: options.userAgent ?? `pulse402-client/${VERSION}`,
  };
}

/** Build a request URL for an endpoint key with path params and query params. */
export function buildUrl(baseUrl, endpointKey, pathParams = {}, query = {}) {
  const ep = ENDPOINTS[endpointKey];
  if (!ep) throw new Error(`Unknown Pulse402 endpoint: ${endpointKey}`);
  let path = ep.path;
  for (const [k, v] of Object.entries(pathParams)) {
    path = path.replace(`{${k}}`, encodeURIComponent(String(v)));
  }
  if (/\{[^}]+\}/.test(path)) throw new Error(`Missing path parameter for ${ep.path}`);
  const url = new URL(baseUrl + path);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  return url.toString();
}

function atomicToUsd(atomic) {
  return Number(atomic) / 10 ** USDC_DECIMALS;
}

function usdToAtomic(usd) {
  // Round to avoid binary floating point noise (e.g. 0.05 * 1e6 = 49999.99999).
  return BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
}

function decodeJsonSafe(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function decodeSettlement(headers) {
  const h = headers.get("payment-response") ?? headers.get("x-payment-response");
  if (!h) return undefined;
  try {
    return JSON.parse(Buffer.from(h, "base64").toString("utf8"));
  } catch {
    return { raw: h };
  }
}

/**
 * Pick and validate the payment option we are willing to pay.
 * Returns { requirement } or { error }.
 */
export function selectRequirement(paymentRequired) {
  const accepts = Array.isArray(paymentRequired?.accepts) ? paymentRequired.accepts : [];
  if (accepts.length === 0) return { error: "The 402 response did not list any payment options (accepts)." };
  const exact = accepts.filter((a) => a && a.scheme === "exact");
  const onBase = exact.filter((a) => a.network === BASE_MAINNET || a.network === "base");
  if (onBase.length === 0) {
    return {
      error: `No supported payment option: Pulse402 clients only pay scheme "exact" on ${BASE_MAINNET}. Offered: ${accepts
        .map((a) => `${a?.scheme}@${a?.network}`)
        .join(", ")}`,
    };
  }
  const usdc = onBase.find((a) => String(a.asset ?? "").toLowerCase() === BASE_USDC.toLowerCase());
  if (!usdc) {
    return {
      error: `Payment option is not Base USDC (${BASE_USDC}). Offered assets: ${onBase.map((a) => a.asset).join(", ")}`,
    };
  }
  const atomic = usdc.amount ?? usdc.maxAmountRequired;
  if (typeof atomic !== "string" || !/^[0-9]+$/.test(atomic)) {
    return { error: `Payment option has a non-integer atomic amount: ${JSON.stringify(atomic)}` };
  }
  return { requirement: usdc, atomic };
}

function summarizeRequirement(req, atomic) {
  return {
    scheme: req.scheme,
    network: req.network === "base" ? BASE_MAINNET : req.network,
    asset: req.asset,
    asset_name: req.extra?.name ?? "USDC",
    payTo: req.payTo,
    amount_atomic: atomic,
    price_usd: atomicToUsd(atomic),
    max_timeout_seconds: req.maxTimeoutSeconds,
  };
}

async function doFetch(cfg, url, headers) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    return await cfg.fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": cfg.userAgent,
        ...(cfg.apiKey ? { "x-api-key": cfg.apiKey } : {}),
        ...(headers ?? {}),
      },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

/** Free health check. Never pays. */
export async function fetchHealth(cfg) {
  const url = buildUrl(cfg.baseUrl, "health");
  try {
    const res = await doFetch(cfg, url);
    const body = decodeJsonSafe(await res.text());
    return { ok: res.ok, http_status: res.status, url, paid: false, data: body };
  } catch (err) {
    return { ok: false, status: "network_error", url, error: String(err?.message ?? err) };
  }
}

/**
 * Resolve the EVM signer to use: explicit signer (e.g. AgentKit wallet) or private key.
 */
function resolveSigner(cfg) {
  if (cfg.signer) return cfg.signer;
  if (cfg.privateKey) return privateKeyToAccount(cfg.privateKey);
  return undefined;
}

/**
 * Call a paid Pulse402 endpoint with automatic x402 payment.
 * Always resolves to a structured result object; never throws for protocol/payment issues.
 */
export async function callPaid(cfg, endpointKey, pathParams = {}, query = {}) {
  const ep = ENDPOINTS[endpointKey];
  const url = buildUrl(cfg.baseUrl, endpointKey, pathParams, query);
  const base = { endpoint: `${ep.method} ${ep.path}`, url, list_price_usd: ep.priceUsd };

  let res;
  try {
    res = await doFetch(cfg, url);
  } catch (err) {
    return { ok: false, status: "network_error", ...base, error: String(err?.message ?? err) };
  }
  const text = await res.text();

  if (res.status !== 402) {
    const body = decodeJsonSafe(text);
    return { ok: res.ok, http_status: res.status, ...base, paid: false, data: body };
  }

  // --- Decode the 402 challenge ---
  const body = decodeJsonSafe(text);
  const probe = new x402HTTPClient(new x402Client());
  let paymentRequired;
  try {
    paymentRequired = probe.getPaymentRequiredResponse((n) => res.headers.get(n), typeof body === "object" ? body : undefined);
  } catch (err) {
    return {
      ok: false,
      status: "invalid_payment_required",
      ...base,
      http_status: 402,
      error: `Could not decode x402 payment requirements: ${String(err?.message ?? err)}`,
    };
  }

  const sel = selectRequirement(paymentRequired);
  if (sel.error) {
    return { ok: false, status: "unsupported_payment_requirements", ...base, http_status: 402, error: sel.error };
  }
  const quote = summarizeRequirement(sel.requirement, sel.atomic);

  // --- Safety cap: checked BEFORE any signature is created ---
  if (BigInt(sel.atomic) > usdToAtomic(cfg.maxUsdPerCall)) {
    return {
      ok: false,
      status: "payment_refused_safety_cap",
      ...base,
      http_status: 402,
      payment_required: quote,
      max_usd_per_call: cfg.maxUsdPerCall,
      signed: false,
      message: `Refused to pay: the server requested $${quote.price_usd} USDC, which exceeds the per-call safety cap of $${cfg.maxUsdPerCall} (PULSE402_MAX_USD_PER_CALL). Nothing was signed.`,
    };
  }

  const signer = resolveSigner(cfg);
  if (!signer) {
    return {
      ok: false,
      status: "payment_required",
      dry_run: true,
      ...base,
      http_status: 402,
      payment_required: quote,
      max_usd_per_call: cfg.maxUsdPerCall,
      signed: false,
      message: `This endpoint costs $${quote.price_usd} USDC on Base (${quote.network}), paid to ${quote.payTo}. No payment key is configured, so nothing was signed or paid.`,
      setup: {
        env: "PULSE402_PRIVATE_KEY",
        fallback_env: "X402_PRIVATE_KEY",
        instructions:
          "Set PULSE402_PRIVATE_KEY to the hex private key of a dedicated Base wallet holding a small amount of USDC (no ETH needed; the facilitator pays gas), then restart the client. Use PULSE402_MAX_USD_PER_CALL to change the per-call spending cap (default 0.05 USD). Alternatively, set PULSE402_API_KEY to a Pulse402 API key (sent as X-API-Key): a free key covers the 4 pump.fun endpoints and the 6 prediction-market endpoints within separate monthly quotas, and a Pro key covers all paid endpoints.",
      },
    };
  }

  // --- Sign and retry ---
  let payHeaders;
  try {
    const client = new x402Client();
    registerExactEvmScheme(client, { signer });
    const httpClient = new x402HTTPClient(client);
    // Only offer the validated Base USDC option to the payment client.
    const filtered = { ...paymentRequired, accepts: [sel.requirement] };
    const payload = await httpClient.createPaymentPayload(filtered);
    payHeaders = httpClient.encodePaymentSignatureHeader(payload);
  } catch (err) {
    return {
      ok: false,
      status: "payment_signing_failed",
      ...base,
      payment_required: quote,
      error: String(err?.message ?? err),
    };
  }

  let paidRes;
  try {
    paidRes = await doFetch(cfg, url, payHeaders);
  } catch (err) {
    return { ok: false, status: "network_error", ...base, signed: true, error: String(err?.message ?? err) };
  }
  const paidText = await paidRes.text();
  const paidBody = decodeJsonSafe(paidText);
  const settlement = decodeSettlement(paidRes.headers);

  if (paidRes.status === 402) {
    let reason;
    try {
      const pr = probe.getPaymentRequiredResponse((n) => paidRes.headers.get(n), typeof paidBody === "object" ? paidBody : undefined);
      reason = pr?.error;
    } catch {}
    return {
      ok: false,
      status: "payment_rejected",
      ...base,
      http_status: 402,
      payment_required: quote,
      payer: signer.address,
      error: reason ?? "The server rejected the payment (HTTP 402 after signing).",
      data: paidBody,
    };
  }

  return {
    ok: paidRes.ok,
    http_status: paidRes.status,
    ...base,
    paid: Boolean(settlement?.success ?? paidRes.ok),
    payment: {
      payer: settlement?.payer ?? signer.address,
      amount_usd: quote.price_usd,
      network: quote.network,
      transaction: settlement?.transaction,
      settlement_success: settlement?.success,
    },
    data: paidBody,
  };
}

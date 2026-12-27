export interface Pulse402Signer {
  readonly address: `0x${string}`;
  signTypedData(message: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
}

export interface Pulse402ClientOptions {
  baseUrl?: string;
  maxUsdPerCall?: number | string;
  privateKey?: string;
  /** Pulse402 API key (free tier or Pro), sent as X-API-Key. Defaults to PULSE402_API_KEY. */
  apiKey?: string;
  signer?: Pulse402Signer;
  timeoutMs?: number;
  fetch?: typeof fetch;
  userAgent?: string;
}

export interface Pulse402Config {
  baseUrl: string;
  maxUsdPerCall: number;
  privateKey?: string;
  apiKey?: string;
  signer?: Pulse402Signer;
  timeoutMs: number;
  fetch: typeof fetch;
  userAgent: string;
}

export interface Pulse402Endpoint {
  tool: string;
  method: "GET";
  path: string;
  priceUsd: number;
  description: string;
}

export type Pulse402EndpointKey =
  | "health"
  | "pump_regime"
  | "gatekeeper"
  | "wallet_sniper_profile"
  | "deployer_reputation"
  | "prediction_spreads"
  | "prediction_orderbook"
  | "prediction_history"
  | "polymarket_wallet"
  | "smart_wallets"
  | "smart_flow";

export interface Pulse402Result {
  ok: boolean;
  status?: string;
  http_status?: number;
  endpoint?: string;
  url?: string;
  paid?: boolean;
  signed?: boolean;
  dry_run?: boolean;
  data?: unknown;
  error?: string;
  message?: string;
  [key: string]: unknown;
}

export declare const DEFAULT_BASE_URL: string;
export declare const DEFAULT_MAX_USD_PER_CALL: number;
export declare const BASE_MAINNET: "eip155:8453";
export declare const BASE_USDC: string;
export declare const USDC_DECIMALS: 6;
export declare const VERSION: string;
export declare const ENDPOINTS: Record<Pulse402EndpointKey, Pulse402Endpoint>;
export declare class Pulse402ConfigError extends Error {}
export declare function normalizePrivateKey(pk: string): string;
export declare function resolveConfig(options?: Pulse402ClientOptions, env?: Record<string, string | undefined>): Pulse402Config;
export declare function buildUrl(
  baseUrl: string,
  endpointKey: Pulse402EndpointKey,
  pathParams?: Record<string, string | number>,
  query?: Record<string, string | number | boolean | undefined | null>,
): string;
export declare function selectRequirement(paymentRequired: unknown): { requirement?: any; atomic?: string; error?: string };
export declare function fetchHealth(cfg: Pulse402Config): Promise<Pulse402Result>;
export declare function callPaid(
  cfg: Pulse402Config,
  endpointKey: Exclude<Pulse402EndpointKey, "health">,
  pathParams?: Record<string, string | number>,
  query?: Record<string, string | number | boolean | undefined | null>,
): Promise<Pulse402Result>;

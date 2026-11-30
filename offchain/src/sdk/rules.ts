// The demo rules file (demo/rules.json), in base units: sizes 1e-8, quote
// amounts 1e-6, token raw units. Validated as strictly as Deploy.s.sol validates it (market names,
// uint ranges, addresses), so the off-chain model and the deployed guard never read it differently.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isAddress } from "viem";

export const DEFAULT_RULES_FILE = fileURLToPath(new URL("../../../demo/rules.json", import.meta.url));

export interface MarketConfig {
  /** 1-16 ASCII letters or digits, as in Deploy.s.sol. */
  name: string;
  /** Largest order size, 1e-8 units. */
  maxSize: bigint;
}

export interface DemoRules {
  markets: MarketConfig[];
  maxOrderNotional: bigint;
  dailyCap: bigint;
  maxOrdersPerDay: number;
  maxLeverage: number;
  confirmAbove: bigint;
  expiresInSeconds: number;
  maxPerTransfer: bigint;
  receivers: `0x${string}`[];
  vaultFunding: bigint;
}

export class RulesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RulesError";
  }
}

const UINT8 = 2n ** 8n - 1n;
const UINT32 = 2n ** 32n - 1n;
const UINT64 = 2n ** 64n - 1n;
const UINT128 = 2n ** 128n - 1n;
const UINT256 = 2n ** 256n - 1n;
const MARKET = /^[A-Za-z0-9]{1,16}$/;

function uint(value: unknown, field: string, max: bigint, maxName: string): bigint {
  let v: bigint;
  if (typeof value === "number" && Number.isSafeInteger(value)) v = BigInt(value);
  else if (typeof value === "string" && /^\d+$/.test(value)) v = BigInt(value);
  else throw new RulesError(`${field}: expected a whole number in base units (got ${JSON.stringify(value)})`);
  if (v < 0n || v > max) throw new RulesError(`${field}: out of range for ${maxName}`);
  return v;
}

export function parseRules(text: string): DemoRules {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RulesError("the rules file is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null) throw new RulesError("the rules file must be a JSON object");
  const r = raw as Record<string, unknown>;
  const need = (k: string): unknown => {
    if (!(k in r)) throw new RulesError(`${k}: missing`);
    return r[k];
  };

  const marketsRaw = need("markets");
  if (!Array.isArray(marketsRaw) || marketsRaw.length === 0) throw new RulesError("markets: at least one market is needed");
  const markets = marketsRaw.map((m: unknown, i): MarketConfig => {
    const mm = (m ?? {}) as Record<string, unknown>;
    if (typeof mm.name !== "string" || !MARKET.test(mm.name)) throw new RulesError(`markets[${i}].name: 1-16 letters or digits`);
    return { name: mm.name, maxSize: uint(mm.maxSize, `markets[${i}].maxSize`, UINT128, "uint128") };
  });

  const receiversRaw = need("receivers");
  if (!Array.isArray(receiversRaw)) throw new RulesError("receivers: expected a list of addresses");
  const receivers = receiversRaw.map((a: unknown, i) => {
    if (typeof a !== "string" || !isAddress(a, { strict: false })) throw new RulesError(`receivers[${i}]: not an address`);
    return a;
  });

  return {
    markets,
    maxOrderNotional: uint(need("maxOrderNotional"), "maxOrderNotional", UINT128, "uint128"),
    dailyCap: uint(need("dailyCap"), "dailyCap", UINT128, "uint128"),
    maxOrdersPerDay: Number(uint(need("maxOrdersPerDay"), "maxOrdersPerDay", UINT32, "uint32")),
    maxLeverage: Number(uint(need("maxLeverage"), "maxLeverage", UINT8, "uint8")),
    confirmAbove: uint(need("confirmAbove"), "confirmAbove", UINT128, "uint128"),
    expiresInSeconds: Number(uint(need("expiresInSeconds"), "expiresInSeconds", UINT64, "uint64")),
    maxPerTransfer: uint(need("maxPerTransfer"), "maxPerTransfer", UINT128, "uint128"),
    receivers,
    vaultFunding: uint(need("vaultFunding"), "vaultFunding", UINT256, "uint256"),
  };
}

export function loadRules(path: string = DEFAULT_RULES_FILE): DemoRules {
  return parseRules(readFileSync(path, "utf8"));
}

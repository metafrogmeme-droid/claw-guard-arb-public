// SPDX-License-Identifier: MIT
// `npm --prefix offchain run gen-vectors [-- --check]`: the shared engine vectors for M6 6.2.
// Every vector is one checkOrder / checkTransfer call with its expected answer, worked out by the
// TypeScript model (sdk/model.ts). PolicyEngineSol (Foundry) and the Stylus engine (Rust) both run
// the whole file and must give identical results. Inputs and answers are ABI-encoded, so both sides
// decode exactly the same bytes. Fixed seed: the file is reproducible; --check fails if it drifted.
import { readFileSync, writeFileSync } from "node:fs";
import { encodeAbiParameters, stringToHex, type Hex } from "viem";
import { InvalidProposalError, checkOrder, checkTransfer } from "../sdk/model.js";
import type { DemoRules } from "../sdk/rules.js";
import { REPO_ROOT } from "../paths.js";
import { log } from "../log.js";
import { isMain } from "./common.js";

export const VECTORS_FILE = `${REPO_ROOT}contracts/test/fixtures/engine_vectors.json`;
const SEED = 0x5eed2026;

const ORDER = { type: "tuple", components: [{ type: "bytes32", name: "market" }, { type: "bool", name: "isBuy" }, { type: "uint128", name: "size" }, { type: "uint128", name: "limitPrice" }, { type: "uint8", name: "leverage" }, { type: "bool", name: "ownerOkRequested" }] } as const;
const MARKET = { type: "tuple", components: [{ type: "bool", name: "listed" }, { type: "uint128", name: "maxSize" }] } as const;
const LIMITS = { type: "tuple", components: [{ type: "uint128", name: "maxOrderNotional" }, { type: "uint128", name: "dailyCap" }, { type: "uint32", name: "maxOrdersPerDay" }, { type: "uint8", name: "maxLeverage" }, { type: "uint64", name: "expiresAt" }, { type: "uint128", name: "confirmAbove" }] } as const;
const CONTEXT = { type: "tuple", components: [{ type: "bool", name: "paused" }, { type: "uint64", name: "timestamp" }, { type: "tuple", name: "today", components: [{ type: "uint128", name: "spent" }, { type: "uint32", name: "count" }] }] } as const;
const TRANSFER = { type: "tuple", components: [{ type: "address", name: "token" }, { type: "address", name: "to" }, { type: "uint128", name: "amount" }] } as const;
const TOKEN = { type: "tuple", components: [{ type: "bool", name: "listed" }, { type: "uint128", name: "maxPerTransfer" }] } as const;

const U128 = 2n ** 128n - 1n;
const U64 = 2n ** 64n - 1n;
const U32 = 2 ** 32 - 1;
const Q = 1_000_000n;
const NOW = 1_800_000_000n;
const BTC = stringToHex("BTC", { size: 32 });
const TOKEN_ADDR = "0x2222222222222222222222222222222222222222";
const RECEIVER = "0x1111111111111111111111111111111111111111";
const ZERO = "0x0000000000000000000000000000000000000000";

export interface Limits { maxOrderNotional: bigint; dailyCap: bigint; maxOrdersPerDay: number; maxLeverage: number; expiresAt: bigint; confirmAbove: bigint }
export interface Ctx { paused: boolean; timestamp: bigint; today: { spent: bigint; count: number } }
export interface Order { market: Hex; isBuy: boolean; size: bigint; limitPrice: bigint; leverage: number; ownerOkRequested: boolean }
export interface Market { listed: boolean; maxSize: bigint }
export interface Transfer { token: `0x${string}`; to: `0x${string}`; amount: bigint }
export interface Token { listed: boolean; maxPerTransfer: bigint }

export type Case =
  | { kind: "order"; note: string; order: Order; market: Market; limits: Limits; ctx: Ctx }
  | { kind: "transfer"; note: string; transfer: Transfer; token: Token; receiverListed: boolean; limits: Limits; ctx: Ctx };

export interface Vector { kind: "order" | "transfer"; note: string; input: Hex; expect: Hex | "invalid" }

const demoLimits = (): Limits => ({ maxOrderNotional: 500n * Q, dailyCap: 1200n * Q, maxOrdersPerDay: 10, maxLeverage: 3, expiresAt: NOW + 7n * 86400n, confirmAbove: 300n * Q });
const ctx0 = (): Ctx => ({ paused: false, timestamp: NOW, today: { spent: 0n, count: 0 } });
const btc = (): Market => ({ listed: true, maxSize: 1_000_000n });
const order = (o: Partial<Order> = {}): Order => ({ market: BTC, isBuy: true, size: 100_000n, limitPrice: 50_000n * Q, leverage: 2, ownerOkRequested: false, ...o });
const transfer = (t: Partial<Transfer> = {}): Transfer => ({ token: TOKEN_ADDR, to: RECEIVER, amount: 2n * Q, ...t });
const token = (): Token => ({ listed: true, maxPerTransfer: 5n * Q });

/** Hand-picked cases: one pass and one fail per rule, every cap at, below and above, rounding. */
function boundaryCases(): Case[] {
  const L = demoLimits();
  const o = (note: string, ord: Partial<Order>, m: Partial<Market> = {}, l: Partial<Limits> = {}, c: Partial<Ctx> = {}): Case => ({ kind: "order", note, order: order(ord), market: { ...btc(), ...m }, limits: { ...L, ...l }, ctx: { ...ctx0(), ...c } });
  const t = (note: string, tr: Partial<Transfer>, k: Partial<Token> = {}, listed = true, l: Partial<Limits> = {}, c: Partial<Ctx> = {}): Case => ({ kind: "transfer", note, transfer: transfer(tr), token: { ...token(), ...k }, receiverListed: listed, limits: { ...L, ...l }, ctx: { ...ctx0(), ...c } });
  return [
    o("order within limits", {}),
    o("paused", {}, {}, {}, { paused: true }),
    o("at the expiry second", {}, {}, {}, { timestamp: L.expiresAt }),
    o("one second after expiry", {}, {}, {}, { timestamp: L.expiresAt + 1n }),
    o("market not listed", {}, { listed: false }),
    o("leverage at the limit", { leverage: 3 }),
    o("leverage one above the limit", { leverage: 4 }),
    o("leverage 50x", { leverage: 50 }),
    o("leverage 255", { leverage: 255 }),
    o("size at the market max", { size: 1_000_000n, limitPrice: 10_000n * Q }),
    o("size one above the market max", { size: 1_000_001n, limitPrice: 10_000n * Q }),
    o("notional exactly at the order cap", { size: 1_000_000n, limitPrice: 50_000n * Q }, {}, { confirmAbove: 1000n * Q }),
    o("notional one unit over the order cap", { size: 1_000_000n, limitPrice: 50_000n * Q + 1n }, {}, { confirmAbove: 1000n * Q }),
    o("rounding up lands exactly on the cap", { size: 99n * 100_000_000n + 1n, limitPrice: 1n }, { maxSize: U128 }, { maxOrderNotional: 100n, confirmAbove: U128 }),
    o("rounding up passes the cap by one", { size: 100n * 100_000_000n + 1n, limitPrice: 1n }, { maxSize: U128 }, { maxOrderNotional: 100n, confirmAbove: U128 }),
    o("smallest order rounds up to one unit", { size: 1n, limitPrice: 1n }),
    o("largest inputs (no overflow)", { size: U128, limitPrice: U128, leverage: 1 }, { maxSize: U128 }),
    o("ninth decision of the day", {}, {}, {}, { today: { spent: 0n, count: 9 } }),
    o("tenth decision of the day", {}, {}, {}, { today: { spent: 0n, count: 10 } }),
    o("count at uint32 max", {}, {}, {}, { today: { spent: 0n, count: U32 } }),
    o("daily cap reached exactly", {}, {}, {}, { today: { spent: 1150n * Q, count: 3 } }),
    o("daily cap passed by one unit", {}, {}, {}, { today: { spent: 1150n * Q + 1n, count: 3 } }),
    o("spent at uint128 max", {}, {}, {}, { today: { spent: U128, count: 0 } }),
    o("notional at the confirm threshold", { size: 600_000n }),
    o("notional above the confirm threshold", { size: 800_000n }),
    o("the agent asks for the owner's OK", { ownerOkRequested: true }),
    o("asked for OK but leverage too high", { ownerOkRequested: true, leverage: 50 }),
    o("everything wrong: pause wins", { leverage: 50, size: U128 }, { listed: false }, {}, { paused: true, timestamp: U64, today: { spent: U128, count: U32 } }),
    o("everything wrong but not paused: expiry wins", { leverage: 50, size: U128 }, { listed: false }, {}, { timestamp: U64, today: { spent: U128, count: U32 } }),
    o("zero size", { size: 0n }),
    o("zero price", { limitPrice: 0n }),
    o("zero leverage", { leverage: 0 }),
    o("zero size while paused (invalid first)", { size: 0n }, {}, {}, { paused: true }),
    o("sell side", { isBuy: false }),
    o("confirm threshold zero: every order needs OK", {}, {}, { confirmAbove: 0n }),
    o("expiry at uint64 max", {}, {}, { expiresAt: U64 }, { timestamp: U64 }),
    t("transfer within limits", {}),
    t("transfer while paused", {}, {}, true, {}, { paused: true }),
    t("transfer after expiry", {}, {}, true, {}, { timestamp: L.expiresAt + 1n }),
    t("token not listed (before the receiver)", {}, { listed: false }, false),
    t("receiver not listed", {}, {}, false),
    t("transfer at the cap", { amount: 5n * Q }),
    t("transfer one unit over the cap", { amount: 5n * Q + 1n }),
    t("tenth decision of the day", {}, {}, true, {}, { today: { spent: 0n, count: 10 } }),
    t("daily cap reached exactly by a transfer", {}, {}, true, {}, { today: { spent: 1198n * Q, count: 3 } }),
    t("daily cap passed by a transfer", {}, {}, true, {}, { today: { spent: 1198n * Q + 1n, count: 3 } }),
    t("transfers never need OK", {}, {}, true, { confirmAbove: 0n }),
    t("zero amount", { amount: 0n }),
    t("zero receiver", { to: ZERO }),
    t("zero amount while paused (invalid first)", { amount: 0n }, {}, true, {}, { paused: true }),
    t("largest amount", { amount: U128 }, { maxPerTransfer: U128 }, true, { dailyCap: U128 }),
  ];
}

/** mulberry32: small, seeded, reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded random cases, with every value drawn near its rule's boundary half of the time. */
function randomCases(n: number): Case[] {
  const r = rng(SEED);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const big = (max: bigint): bigint => (BigInt(Math.floor(r() * 2 ** 32)) * BigInt(Math.floor(r() * 2 ** 32)) * BigInt(Math.floor(r() * 2 ** 32))) % (max + 1n);
  const near = (v: bigint, max: bigint): bigint => {
    const c = pick([v, v + 1n, v > 0n ? v - 1n : 0n, 0n, 1n, big(max), big(v * 3n + 1n)]);
    return c > max ? max : c;
  };
  /** Like near(), but zero (an invalid proposal) only about 5% of the time. */
  const nearNonZero = (v: bigint, max: bigint): bigint => {
    const c = near(v, max);
    return c === 0n && r() >= 0.05 ? (v > 0n ? v : 1n) : c;
  };
  const out: Case[] = [];
  for (let i = 0; i < n; i++) {
    const limits: Limits = {
      maxOrderNotional: pick([500n * Q, 500n * Q, 1n, big(10_000n * Q), U128]),
      dailyCap: pick([1200n * Q, 1200n * Q, 0n, big(10_000n * Q), U128]),
      maxOrdersPerDay: pick([10, 10, 0, 1, U32]),
      maxLeverage: pick([3, 3, 1, 0, 255]),
      expiresAt: NOW + BigInt(pick([86400, 86400, 86400, 1, 0, -1])),
      confirmAbove: pick([300n * Q, 0n, U128, big(1000n * Q)]),
    };
    const ctx: Ctx = { paused: r() < 0.1, timestamp: NOW, today: { spent: near(limits.dailyCap / 2n, U128), count: Number(near(BigInt(limits.maxOrdersPerDay), BigInt(U32))) } };
    if (r() < 0.65) {
      const market: Market = { listed: r() < 0.85, maxSize: pick([1_000_000n, U128, big(10n ** 10n)]) };
      const ord: Order = {
        market: BTC,
        isBuy: r() < 0.5,
        size: nearNonZero(pick([market.maxSize, 100_000n, 600_000n, 800_000n]), U128),
        limitPrice: nearNonZero(pick([50_000n * Q, 1n, 10_000n * Q]), U128),
        leverage: Number(nearNonZero(BigInt(Math.max(1, limits.maxLeverage)), 255n)),
        ownerOkRequested: r() < 0.15,
      };
      out.push({ kind: "order", note: `random order ${i}`, order: ord, market, limits, ctx });
    } else {
      const tok: Token = { listed: r() < 0.85, maxPerTransfer: pick([5n * Q, 0n, U128, big(100n * Q)]) };
      const tr: Transfer = { token: TOKEN_ADDR, to: r() < 0.05 ? ZERO : RECEIVER, amount: nearNonZero(pick([tok.maxPerTransfer, 2n * Q]), U128) };
      out.push({ kind: "transfer", note: `random transfer ${i}`, transfer: tr, token: tok, receiverListed: r() < 0.85, limits, ctx });
    }
  }
  return out;
}

/** The model's answer for one case, through the same DemoRules shape the demo uses. */
export function expected(c: Case): { outcome: number; reason: number; notional?: bigint } | "invalid" {
  const rules = (l: Limits, extra: Partial<DemoRules>): DemoRules => ({
    markets: [],
    maxOrderNotional: l.maxOrderNotional,
    dailyCap: l.dailyCap,
    maxOrdersPerDay: l.maxOrdersPerDay,
    maxLeverage: l.maxLeverage,
    confirmAbove: l.confirmAbove,
    expiresInSeconds: 0,
    maxPerTransfer: 0n,
    receivers: [],
    vaultFunding: 0n,
    ...extra,
  });
  const mctx = { paused: c.ctx.paused, timestamp: Number(c.ctx.timestamp), expiresAt: Number(c.limits.expiresAt), spent: c.ctx.today.spent, count: c.ctx.today.count };
  try {
    if (c.kind === "order") {
      const r = checkOrder(
        { market: "BTC", isBuy: c.order.isBuy, size: c.order.size, limitPrice: c.order.limitPrice, leverage: c.order.leverage, ownerOkRequested: c.order.ownerOkRequested },
        rules(c.limits, { markets: c.market.listed ? [{ name: "BTC", maxSize: c.market.maxSize }] : [] }),
        mctx,
      );
      return { outcome: r.outcome, reason: r.reason, notional: r.spend };
    }
    const r = checkTransfer(
      { to: c.transfer.to, amount: c.transfer.amount, token: c.token.listed ? "listed" : "unlisted" },
      rules(c.limits, { maxPerTransfer: c.token.maxPerTransfer, receivers: c.receiverListed ? [RECEIVER] : [] }),
      mctx,
    );
    return { outcome: r.outcome, reason: r.reason };
  } catch (e) {
    if (e instanceof InvalidProposalError) return "invalid";
    throw e;
  }
}

export function encode(c: Case): Vector {
  const want = expected(c);
  if (c.kind === "order") {
    const input = encodeAbiParameters([ORDER, MARKET, LIMITS, CONTEXT], [c.order, c.market, c.limits, c.ctx]);
    const expect = want === "invalid" ? "invalid" : encodeAbiParameters([{ type: "uint8" }, { type: "uint8" }, { type: "uint256" }], [want.outcome, want.reason, want.notional ?? 0n]);
    return { kind: "order", note: c.note, input, expect };
  }
  const input = encodeAbiParameters([TRANSFER, TOKEN, { type: "bool" }, LIMITS, CONTEXT], [c.transfer, c.token, c.receiverListed, c.limits, c.ctx]);
  const expect = want === "invalid" ? "invalid" : encodeAbiParameters([{ type: "uint8" }, { type: "uint8" }], [want.outcome, want.reason]);
  return { kind: "transfer", note: c.note, input, expect };
}

export function allCases(): Case[] {
  return [...boundaryCases(), ...randomCases(200)];
}

export function render(): string {
  const vectors = allCases().map(encode);
  // Columns (parallel arrays), so Foundry reads each with one parseJson*Array call.
  return `${JSON.stringify(
    {
      comment: "Generated by offchain/src/cli/gen_vectors.ts (npm --prefix offchain run gen-vectors). Do not edit by hand. Column i of each array is vector i. Inputs and expected answers are ABI-encoded; expect is \"invalid\" where the engine must revert with InvalidProposal().",
      seed: SEED,
      count: vectors.length,
      kind: vectors.map((v) => v.kind),
      note: vectors.map((v) => v.note),
      input: vectors.map((v) => v.input),
      expect: vectors.map((v) => v.expect),
    },
    null,
    1,
  )}\n`;
}

if (isMain(import.meta.url)) {
  const text = render();
  if (process.argv.includes("--check")) {
    if (readFileSync(VECTORS_FILE, "utf8") !== text) {
      log.error("gen-vectors: contracts/test/fixtures/engine_vectors.json is out of date; run npm --prefix offchain run gen-vectors");
      process.exitCode = 1;
    } else {
      log.info("gen-vectors: engine_vectors.json matches the model");
    }
  } else {
    writeFileSync(VECTORS_FILE, text);
    log.info(`gen-vectors: wrote ${allCases().length} vectors to contracts/test/fixtures/engine_vectors.json`);
  }
}

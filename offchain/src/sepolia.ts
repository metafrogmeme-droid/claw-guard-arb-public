// Offline checks and plans for `make demo-sepolia` (M4): the Claw Guard story on
// Arbitrum Sepolia (chain 421614) with the throwaway keys that `make keys` wrote into .env.
//   - never in CI (CI is offline only and holds no keys): ERR_CI_REFUSED;
//   - the RPC must answer 421614; Arbitrum One or any other mainnet is ERR_MAINNET_REFUSED, anvil
//     is ERR_USAGE (use `make demo`);
//   - OWNER/AGENT/GUARDIAN keys and addresses from .env: every key present, belonging to its address,
//     all three different;
//   - not within DAY_END_MARGIN_S of 00:00 UTC (the guard's daily counters reset there, so a run
//     across midnight would not match the plan): ERR_DAY_END;
//   - enough test ETH on the owner key for both deploys, the owner's steps and the gas top-ups of the
//     agent and guardian keys: ERR_NEEDS_FUNDS names the address and the amount.
// Reads no network itself; the CLI passes chain id, balances and the clock in. Messages name
// variables and addresses, never a key.
import { type Address, formatEther, getAddress, isAddress, parseEther, zeroAddress } from "viem";
import { privateKeyToAddress } from "viem/accounts";
import { CgError, ERR_CI_REFUSED, ERR_DAY_END, ERR_ENV_FILE, ERR_NEEDS_FUNDS, ERR_ROLES_NOT_DISTINCT, ERR_USAGE } from "./errors.js";
import { envValue } from "./envfile.js";
import { Secret } from "./log.js";
import { ARBITRUM_SEPOLIA_CHAIN_ID, assertTestChainId } from "./networks.js";

export type SepoliaRole = "owner" | "agent" | "guardian";

export const SEPOLIA_ROLES: readonly { role: SepoliaRole; addressName: string; keyName: string }[] = [
  { role: "owner", addressName: "OWNER_ADDRESS", keyName: "OWNER_PRIVATE_KEY" },
  { role: "agent", addressName: "AGENT_ADDRESS", keyName: "AGENT_PRIVATE_KEY" },
  { role: "guardian", addressName: "GUARDIAN_ADDRESS", keyName: "GUARDIAN_PRIVATE_KEY" },
];

/**
 * Gas budget per run, in test ETH. Measured: the whole story uses about 9.7M gas on anvil; Arbitrum
 * Sepolia adds a small parent-chain data fee and its gas price is about 0.02 gwei, so one run costs
 * well under 0.002 ETH. The budget keeps a wide margin for a gas price spike.
 */
export const OWNER_RUN_BUDGET_WEI = parseEther("0.005");
/** The agent sends about 16 proposals, the guardian one pause. Topped up from the owner key when low. */
export const MIN_GAS_WEI: Readonly<Record<"agent" | "guardian", bigint>> = { agent: parseEther("0.001"), guardian: parseEther("0.0002") };
export const TOP_UP_WEI: Readonly<Record<"agent" | "guardian", bigint>> = { agent: parseEther("0.002"), guardian: parseEther("0.0005") };
/** Amount to ask a faucet (or the owner) for: enough for a few runs. */
export const SUGGESTED_OWNER_FUNDING_ETH = "0.02";
/** Refuse to start this close to 00:00 UTC. */
export const DAY_END_MARGIN_S = 20 * 60;

export interface SepoliaKeys {
  owner: { address: Address; key: Secret };
  agent: { address: Address; key: Secret };
  guardian: { address: Address; key: Secret };
}

/** First check, before any file is read: CI never runs a network demo. */
export function refuseSepoliaInCi(shell: NodeJS.ProcessEnv): void {
  if ((shell.CI ?? "").trim() !== "") {
    throw new CgError(ERR_CI_REFUSED, "CI never runs the Arbitrum Sepolia demo (the CI variable is set); CI runs `make demo` on anvil");
  }
}

/** The three role keys from .env, each checked against its address. */
export function loadSepoliaKeys(envText: string): SepoliaKeys {
  const out: Partial<Record<SepoliaRole, { address: Address; key: Secret }>> = {};
  for (const { role, addressName, keyName } of SEPOLIA_ROLES) {
    const rawKey = envValue(envText, keyName);
    if (rawKey === undefined) throw new CgError(ERR_ENV_FILE, `${keyName} is not set in .env (run \`make keys\`)`);
    const key = new Secret(rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`);
    let derived: Address;
    try {
      derived = privateKeyToAddress(key.reveal() as `0x${string}`);
    } catch {
      throw new CgError(ERR_ENV_FILE, `${keyName} in .env is not a valid private key`);
    }
    const rawAddress = envValue(envText, addressName);
    if (rawAddress === undefined) throw new CgError(ERR_ENV_FILE, `${addressName} is not set in .env (run \`make keys\`)`);
    if (!isAddress(rawAddress, { strict: false }) || getAddress(rawAddress) === zeroAddress) {
      throw new CgError(ERR_ENV_FILE, `${addressName} in .env is not a valid non-zero address`);
    }
    if (getAddress(rawAddress) !== derived) throw new CgError(ERR_ENV_FILE, `${keyName} in .env does not belong to ${addressName}`);
    out[role] = { address: derived, key };
  }
  const keys = out as SepoliaKeys;
  const list = SEPOLIA_ROLES.map(({ role }) => keys[role].address);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (list[i] === list[j]) {
        throw new CgError(ERR_ROLES_NOT_DISTINCT, `${SEPOLIA_ROLES[i]?.addressName} and ${SEPOLIA_ROLES[j]?.addressName} are the same address; use three separate keys`);
      }
    }
  }
  return keys;
}

/** The RPC must be Arbitrum Sepolia. Mainnets are refused by assertTestChainId; anvil goes to `make demo`. */
export function assertSepoliaChain(chainId: number): void {
  assertTestChainId(chainId);
  if (chainId !== ARBITRUM_SEPOLIA_CHAIN_ID) {
    throw new CgError(ERR_USAGE, `demo-sepolia needs an Arbitrum Sepolia RPC (chain ${ARBITRUM_SEPOLIA_CHAIN_ID}), got chain ${chainId}; use \`make demo\` for anvil`);
  }
}

/** Refuse a start within DAY_END_MARGIN_S of 00:00 UTC. `nowSeconds` is a unix time. */
export function assertNotNearDayEnd(nowSeconds: number, margin = DAY_END_MARGIN_S): void {
  const left = 86_400 - (Math.floor(nowSeconds) % 86_400);
  if (left < margin) {
    throw new CgError(ERR_DAY_END, `00:00 UTC is ${Math.ceil(left / 60)} min away and the guard's daily counters reset there; start again after 00:00 UTC`);
  }
}

export interface TopUp {
  role: "agent" | "guardian";
  to: Address;
  wei: bigint;
}

/**
 * The gas top-ups the owner key sends before the run, and the check that the owner can pay for them
 * plus the run. Throws ERR_NEEDS_FUNDS with the address and amount to send.
 */
export function planFunding(keys: SepoliaKeys, balances: Readonly<Record<SepoliaRole, bigint>>): TopUp[] {
  const topUps: TopUp[] = [];
  for (const role of ["agent", "guardian"] as const) {
    if (balances[role] < MIN_GAS_WEI[role]) topUps.push({ role, to: keys[role].address, wei: TOP_UP_WEI[role] });
  }
  const needed = OWNER_RUN_BUDGET_WEI + topUps.reduce((sum, t) => sum + t.wei, 0n);
  if (balances.owner < needed) {
    throw new CgError(
      ERR_NEEDS_FUNDS,
      `OWNER_ADDRESS ${keys.owner.address} has ${formatEther(balances.owner)} ETH on Arbitrum Sepolia and needs at least ${formatEther(needed)} ETH ` +
        `(suggested: ${SUGGESTED_OWNER_FUNDING_ETH} ETH, test ETH only, from an Arbitrum Sepolia faucet). Nothing was sent.`,
    );
  }
  return topUps;
}

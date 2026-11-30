// SPDX-License-Identifier: MIT
// TEST ONLY. The local anvil node the e2e tests run against: start it, run the scripted demo on it
// (the same `make demo` scenarios as CI and Sepolia), impersonate the demo's roles so the test
// provider and the tests can send transactions for them without any key, and act as the agent.
import { clawGuardAbi } from "@sdk/abi";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, http, parseEther, stringToHex, type Address } from "viem";
import { foundry } from "viem/chains";

export const ANVIL_PORT = Number(process.env.E2E_ANVIL_PORT ?? "8546");
export const ANVIL_RPC = `http://127.0.0.1:${ANVIL_PORT}`;
export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export interface Deployed {
  readonly guard: Address;
  readonly owner: Address;
  readonly token: Address;
}

export const deployment = (label: "A" | "B"): Deployed => JSON.parse(readFileSync(`${REPO_ROOT}deployments/31337-${label}.json`, "utf8")) as Deployed;

const transport = http(ANVIL_RPC);
export const publicClient = createPublicClient({ chain: foundry, transport });
const walletClient = createWalletClient({ chain: foundry, transport });

export async function startAnvil(): Promise<ChildProcess> {
  const proc = spawn("anvil", ["--port", String(ANVIL_PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await publicClient.getChainId();
      return proc;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  proc.kill();
  throw new Error("anvil did not start");
}

/** The scripted demo: deploys guards A and B with Deploy.s.sol and writes the 12 + 4 receipts. */
export function runDemo(): void {
  const res = spawnSync("npm", ["--prefix", "offchain", "run", "--silent", "demo", "--", "--rpc", ANVIL_RPC], { cwd: REPO_ROOT, encoding: "utf8" });
  const out = `${res.stdout}${res.stderr}`;
  if (res.status !== 0 || !out.includes("DEMO OK")) throw new Error(`demo failed:\n${out}`);
}

export async function roles(guard: Address): Promise<{ owner: Address; agent: Address; guardian: Address }> {
  const read = { address: guard, abi: clawGuardAbi } as const;
  const [owner, agent, guardian] = await Promise.all([
    publicClient.readContract({ ...read, functionName: "owner" }),
    publicClient.readContract({ ...read, functionName: "agent" }),
    publicClient.readContract({ ...read, functionName: "guardian" }),
  ]);
  return { owner, agent, guardian };
}

/** Unlock an account on anvil (no key involved) and give it gas. */
export async function impersonate(account: Address): Promise<void> {
  await publicClient.request({ method: "anvil_impersonateAccount" as never, params: [account] as never });
  await publicClient.request({ method: "anvil_setBalance" as never, params: [account, `0x${parseEther("10").toString(16)}`] as never });
}

/** The agent proposes a BTC limit order at 50000 with 1x leverage; returns the receipt id. */
export async function agentProposesBtc(guard: Address, size: bigint): Promise<bigint> {
  const { agent } = await roles(guard);
  await impersonate(agent);
  const id = await publicClient.readContract({ address: guard, abi: clawGuardAbi, functionName: "nextId" });
  const hash = await walletClient.writeContract({
    account: agent,
    address: guard,
    abi: clawGuardAbi,
    functionName: "proposeOrder",
    args: [{ market: stringToHex("BTC", { size: 32 }), isBuy: true, size, limitPrice: 50_000_000_000n, leverage: 1, ownerOkRequested: false }],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  return id;
}

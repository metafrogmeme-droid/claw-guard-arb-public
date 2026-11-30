// `make demo` (or `npm --prefix offchain run demo`): the whole Claw Guard story
// on a local anvil node, with no .env and no setup. Prototype. Test networks only. Not audited.
//
//  1. starts anvil on a free port (or uses --rpc, which must answer chain id 31337);
//  2. makes throwaway owner, agent and guardian keys in memory and funds them on anvil;
//  3. deploys guard A and guard B with contracts/script/Deploy.s.sol and demo/rules.json (the owner
//     key reaches forge only through its environment; forge output is redacted);
//  4. runs the plan from agent/scenarios.ts (worked out by the guard model from the rules), prints
//     every decision as one of the three allowed strings, and checks each one against the plan;
//  5. reads all receipts back from the logs, prints the totals and the final line, and exits 1 on
//     any mismatch.
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { parseArgs } from "node:util";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import type { Step } from "../agent/scenarios.js";
import type { Wallet } from "../sdk/client.js";
import { CgError, ERR_USAGE } from "../errors.js";
import { Secret, log } from "../log.js";
import { ANVIL_CHAIN_ID, assertTestChainId } from "../networks.js";
import { REPO_ROOT } from "../paths.js";
import { DEFAULT_RULES_FILE, loadRules } from "../sdk/rules.js";
import { isMain, runCli } from "./common.js";
import { forgeDeploy, runStory } from "./story.js";

export { checkResult } from "./story.js";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr !== null ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function startAnvil(): Promise<{ rpc: string; proc: ChildProcess }> {
  const port = await freePort();
  const proc = spawn("anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  proc.on("error", () => undefined);
  const rpc = `http://127.0.0.1:${port}`;
  const client = createPublicClient({ transport: http(rpc) });
  for (let i = 0; i < 100; i++) {
    try {
      await client.getChainId();
      return { rpc, proc };
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  proc.kill();
  throw new Error("anvil did not start (is Foundry installed? see README, Developer setup)");
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let values;
  try {
    values = parseArgs({ args: argv, options: { rpc: { type: "string" }, rules: { type: "string" } }, strict: true, allowPositionals: false }).values;
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. Usage: make demo [--rpc URL] [--rules FILE]`);
  }
  const rulesFile = values.rules ?? DEFAULT_RULES_FILE;
  const rules = loadRules(rulesFile);
  const started = Date.now();
  const anvil = values.rpc === undefined ? await startAnvil() : undefined;
  const rpc = values.rpc ?? (anvil as { rpc: string }).rpc;
  try {
    const publicClient = createPublicClient({ chain: foundry, transport: http(rpc) });
    const chainId = await publicClient.getChainId();
    assertTestChainId(chainId);
    if (chainId !== ANVIL_CHAIN_ID) throw new CgError(ERR_USAGE, "the local demo funds throwaway keys with anvil_setBalance: use a local anvil node (chain 31337)");

    const keys = { owner: new Secret(generatePrivateKey()), agent: new Secret(generatePrivateKey()), guardian: new Secret(generatePrivateKey()) };
    const wallet = (k: Secret): Wallet =>
      createWalletClient({ account: privateKeyToAccount(k.reveal() as `0x${string}`), chain: foundry, transport: http(rpc) });
    const wallets: Record<Step["actor"], Wallet> = { owner: wallet(keys.owner), agent: wallet(keys.agent), guardian: wallet(keys.guardian) };
    for (const wlt of Object.values(wallets)) {
      await publicClient.request({ method: "anvil_setBalance" as never, params: [wlt.account.address, `0x${parseEther("10").toString(16)}`] as never });
    }
    log.info(`Local anvil node (chain ${chainId}). Throwaway keys made in memory; nothing is written to .env.`);
    log.info(`owner ${wallets.owner.account.address} · agent ${wallets.agent.account.address} · guardian ${wallets.guardian.account.address}`);

    log.info(`Rules: ${rulesFile.replace(REPO_ROOT, "")}`);
    const fromBlock = 0n;
    const story = await runStory({
      publicClient,
      wallets,
      rules,
      fromBlock,
      started,
      deployGuard: (label) =>
        forgeDeploy({ rpc, ownerKey: keys.owner, agent: wallets.agent.account.address, guardian: wallets.guardian.account.address, rulesFile, out: `${REPO_ROOT}deployments/31337-${label}.json`, label }),
    });
    return story.code;
  } finally {
    anvil?.proc.kill();
  }
}

if (isMain(import.meta.url)) void runCli(() => main());

#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// `npm run dev:anvil`: the web UI against a local anvil node with the demo guards. Starts anvil on
// 127.0.0.1:8545, runs the scripted demo (deploys guards A and B, writes the demo receipts), then
// starts Vite with VITE_CHAIN=anvil and the two deployments. Local only: no key is written or
// printed, no public network is used. To make changes, connect a wallet on chain 31337 whose
// account is a role of the demo guards (the e2e tests do this with anvil impersonation).
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rpc = "http://127.0.0.1:8545";

const anvil = spawn("anvil", ["--port", "8545", "--silent"], { stdio: "ignore" });
const stop = () => anvil.kill();
process.on("exit", stop);
process.on("SIGINT", () => process.exit(130));

async function up() {
  for (let i = 0; i < 50; i++) {
    const ok = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' }).then((r) => r.ok, () => false);
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("anvil did not start (is Foundry installed? see README, Developer setup)");
}

await up();
const demo = spawnSync("npm", ["--prefix", "offchain", "run", "--silent", "demo", "--", "--rpc", rpc], { cwd: root, stdio: "inherit" });
if (demo.status !== 0) process.exit(demo.status ?? 1);

const guards = Object.fromEntries(["A", "B"].map((l) => [l, JSON.parse(readFileSync(`${root}deployments/31337-${l}.json`, "utf8"))]));
const vite = spawn("npx", ["vite"], {
  cwd: `${root}web`,
  stdio: "inherit",
  env: { ...process.env, VITE_CHAIN: "anvil", VITE_ANVIL_RPC_URL: rpc, VITE_LOCAL_GUARDS: JSON.stringify(guards) },
});
vite.on("exit", (code) => process.exit(code ?? 0));

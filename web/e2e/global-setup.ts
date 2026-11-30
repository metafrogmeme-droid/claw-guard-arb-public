// SPDX-License-Identifier: MIT
// TEST ONLY. Starts anvil, runs the demo, impersonates the demo roles, builds the app in anvil mode
// and serves it with `vite preview`. Everything is local; nothing reaches a public network.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { ANVIL_RPC, REPO_ROOT, deployment, impersonate, roles, runDemo, startAnvil } from "./chain";

export const PREVIEW_PORT = Number(process.env.E2E_PREVIEW_PORT ?? "4180");

export default async function globalSetup(): Promise<() => void> {
  const anvil = await startAnvil();
  runDemo();
  for (const label of ["A", "B"] as const) {
    const r = await roles(deployment(label).guard);
    for (const a of [r.owner, r.guardian, r.agent]) await impersonate(a);
  }
  const env = {
    ...process.env,
    VITE_CHAIN: "anvil",
    VITE_ANVIL_RPC_URL: ANVIL_RPC,
    VITE_LOCAL_GUARDS: JSON.stringify({ A: deployment("A"), B: deployment("B") }),
  };
  const build = spawnSync("npx", ["vite", "build", "--outDir", "e2e/.dist"], { cwd: `${REPO_ROOT}web`, env, encoding: "utf8" });
  if (build.status !== 0) throw new Error(`vite build failed:\n${build.stdout}${build.stderr}`);
  const preview = spawn("npx", ["vite", "preview", "--outDir", "e2e/.dist", "--port", String(PREVIEW_PORT), "--strictPort"], { cwd: `${REPO_ROOT}web`, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    const up = await fetch(`http://localhost:${PREVIEW_PORT}/`).then((r) => r.ok, () => false);
    if (up) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  writeFileSync(`${REPO_ROOT}web/e2e/.state.json`, JSON.stringify({ base: `http://localhost:${PREVIEW_PORT}` }));
  return () => {
    preview.kill();
    anvil.kill();
  };
}

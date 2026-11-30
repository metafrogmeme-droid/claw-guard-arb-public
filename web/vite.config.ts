// SPDX-License-Identifier: MIT
// Vite config. Only VITE_* variables reach the browser bundle.
// @sdk points at the shared off-chain SDK (offchain/src/sdk): the UI reuses its ABIs, decoder,
// enums and units instead of re-implementing them. viem is deduplicated so the SDK and wagmi share
// web/'s single copy.
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { buildCsp } from "./csp";

const sdk = fileURLToPath(new URL("../offchain/src/sdk", import.meta.url));

/** Adds the Content-Security-Policy meta tag to the built index.html (not the dev server: HMR). */
const csp = (env: Record<string, string>): Plugin => ({
  name: "claw-guard-csp",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: buildCsp(env) }, injectTo: "head-prepend" }],
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), csp({ ...loadEnv(mode, process.cwd(), "VITE_"), ...pickVite(process.env) })],
  envPrefix: "VITE_",
  resolve: {
    alias: { "@sdk": sdk },
    dedupe: ["viem"],
  },
  server: {
    // The deployment files and the SDK live outside web/.
    fs: { allow: [".."] },
  },
}));

function pickVite(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[0].startsWith("VITE_") && e[1] !== undefined));
}

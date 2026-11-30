// SPDX-License-Identifier: MIT
// The validated runtime config. A bad VITE_* value stops the app at load with a clear message.
// VITE_CHAIN picks Arbitrum Sepolia (default, the committed guards A, B and C) or a local anvil node
// (development and the Playwright tests, guards from VITE_LOCAL_GUARDS).
import { parseConfig } from "./core/config";
import { ANVIL_CHAIN_ID, KNOWN_GUARDS, SEPOLIA_CHAIN_ID, parseLocalGuards } from "./core/deployments";

export const APP_CONFIG = parseConfig(import.meta.env);
export const ACTIVE_CHAIN_ID = APP_CONFIG.chain === "anvil" ? ANVIL_CHAIN_ID : SEPOLIA_CHAIN_ID;
export const ACTIVE_CHAIN_NAME = APP_CONFIG.chain === "anvil" ? "the local anvil node" : "Arbitrum Sepolia";
export const APP_GUARDS = APP_CONFIG.localGuards === undefined ? KNOWN_GUARDS : parseLocalGuards(APP_CONFIG.localGuards);

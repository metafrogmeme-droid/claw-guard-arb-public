// `npm --prefix offchain run cg-keys -- [flags]` (or `make keys`):
// make fresh throwaway keys for the owner, agent and guardian roles on a TEST network and write
// them into the local .env only. Only addresses are printed; a key is never printed or logged.
//
// Rules (CLAUDE.md §3 "cli/cg-keys", §5 rules 2-4):
//   - Arbitrum Sepolia (default) or local anvil only. A mainnet name or chain id, from --network,
//     the CG_NETWORK shell variable or CG_NETWORK in the .env file, is refused with
//     ERR_MAINNET_REFUSED before any key is made. There is no override.
//   - An existing key is never replaced without --force (ERR_KEY_EXISTS). The owner key needs
//     --force --replace-owner-key; --force alone is refused (ERR_OWNER_FORCE_REFUSED), because the
//     owner key is the only key that can change rules on a guard deployed with it.
//   - All or nothing: any refusal happens before a key exists, and nothing is written.
//   - The .env is written atomically at file mode 600 (src/envfile.ts); a symlinked .env is refused.
// Sends nothing to any network. The server never holds mainnet keys or signs for users.
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { CgError, ERR_KEY_EXISTS, ERR_OWNER_FORCE_REFUSED, ERR_USAGE } from "../errors.js";
import { assertEnvTarget, envValue, upsertEnv, writeEnvAtomic } from "../envfile.js";
import { Secret, log } from "../log.js";
import { DEFAULT_NETWORK, type TestNetwork, resolveNetwork } from "../networks.js";
import { DEFAULT_ENV_FILE, ENV_EXAMPLE_FILE } from "../paths.js";
import { isMain, runCli } from "./common.js";

export const ROLES = {
  owner: { keyName: "OWNER_PRIVATE_KEY", addressName: "OWNER_ADDRESS" },
  agent: { keyName: "AGENT_PRIVATE_KEY", addressName: "AGENT_ADDRESS" },
  guardian: { keyName: "GUARDIAN_PRIVATE_KEY", addressName: "GUARDIAN_ADDRESS" },
} as const;
export type Role = keyof typeof ROLES;
const ALL_ROLES: readonly Role[] = ["owner", "agent", "guardian"];

export const USAGE =
  "Usage: npm --prefix offchain run cg-keys -- [--network arbitrum-sepolia|anvil] [--role all|owner|agent|guardian] " +
  "[--force] [--replace-owner-key] [--env-path PATH]";
export const NO_SERVER_KEYS_LINE = "Never use these keys on any mainnet. The server never holds mainnet keys or signs for users.";
const FAUCET_LINE = "Fund the addresses from an Arbitrum Sepolia faucet: https://docs.arbitrum.io/stylus/reference/testnet-information";

const OPTIONS = {
  network: { type: "string" },
  role: { type: "string" },
  force: { type: "boolean" },
  "replace-owner-key": { type: "boolean" },
  "env-path": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

export interface CgKeysOptions {
  /** Defaults to the repo-root .env. `--env-path` overrides both. */
  envPath?: string;
  /** Template used when the .env does not exist yet. */
  examplePath?: string;
  /** Shell environment (CG_NETWORK is read from here). */
  env?: NodeJS.ProcessEnv;
}

function parseFlags(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({ options: OPTIONS, args: argv, strict: true, allowPositionals: false, tokens: true });
  } catch (err) {
    throw new CgError(ERR_USAGE, `${err instanceof Error ? err.message : String(err)}. ${USAGE}`);
  }
  const seen = new Set<string>();
  for (const token of parsed.tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name)) throw new CgError(ERR_USAGE, `--${token.name} given more than once. ${USAGE}`);
    seen.add(token.name);
  }
  return parsed.values;
}

function parseRoles(value: string | undefined): readonly Role[] {
  if (value === undefined || value === "all") return ALL_ROLES;
  if (value === "owner" || value === "agent" || value === "guardian") return [value];
  throw new CgError(ERR_USAGE, `--role must be all, owner, agent or guardian (got "${value}"). ${USAGE}`);
}

/** Exit code: 0 written, 1 refused (an error is thrown and printed by runCli). */
export function main(argv: string[] = process.argv.slice(2), options: CgKeysOptions = {}): number {
  const flags = parseFlags(argv);
  if (flags.help === true) {
    log.info(USAGE);
    log.info(NO_SERVER_KEYS_LINE);
    return 0;
  }

  // 1. Network guards, flag and shell first (nothing has been read or made yet).
  const env = options.env ?? process.env;
  let network: TestNetwork | undefined;
  if (flags.network !== undefined) network = resolveNetwork(flags.network, "--network");
  const shellNetwork = env.CG_NETWORK?.trim();
  if (shellNetwork !== undefined && shellNetwork !== "") {
    const fromShell = resolveNetwork(shellNetwork, "CG_NETWORK (shell)");
    network ??= fromShell;
  }

  const roles = parseRoles(flags.role);
  const force = flags.force === true;
  const replaceOwner = flags["replace-owner-key"] === true;
  if (replaceOwner && !force) {
    throw new CgError(ERR_USAGE, "--replace-owner-key needs --force as well. Nothing was written.");
  }
  if (replaceOwner && !roles.includes("owner")) {
    throw new CgError(ERR_USAGE, "--replace-owner-key applies only with --role owner or --role all. Nothing was written.");
  }

  // 2. The .env file: refuse a symlink or a non-file before reading; start from the template if missing.
  const envPath = flags["env-path"] ?? options.envPath ?? DEFAULT_ENV_FILE;
  const examplePath = options.examplePath ?? ENV_EXAMPLE_FILE;
  assertEnvTarget(envPath);
  const current = existsSync(envPath) ? readFileSync(envPath, "utf8") : existsSync(examplePath) ? readFileSync(examplePath, "utf8") : "";
  const fileNetwork = envValue(current, "CG_NETWORK");
  if (fileNetwork !== undefined) {
    const fromFile = resolveNetwork(fileNetwork, `CG_NETWORK in ${envPath}`);
    network ??= fromFile;
  }
  network ??= resolveNetwork(DEFAULT_NETWORK, "default network");

  // 3. Overwrite rules, all checked before any key exists. Owner first: it has the stricter rule.
  for (const role of [...roles].sort((a, b) => (a === "owner" ? -1 : b === "owner" ? 1 : 0))) {
    const { keyName } = ROLES[role];
    if (envValue(current, keyName) === undefined) continue;
    if (!force) {
      throw new CgError(ERR_KEY_EXISTS, `${keyName} is already set in ${envPath}; pass --force to replace it. Nothing was written.`);
    }
    if (role === "owner" && !replaceOwner) {
      throw new CgError(
        ERR_OWNER_FORCE_REFUSED,
        `${keyName} is already set in ${envPath}. Replacing the owner key locks it out of any guard deployed with it, ` +
          "so --force alone is not enough: pass --force --replace-owner-key. Nothing was written.",
      );
    }
  }

  // 4. Make the keys (registered for redaction at once), write once, atomically.
  const made = roles.map((role) => {
    const key = new Secret(generatePrivateKey());
    return { role, key, address: privateKeyToAddress(key.reveal() as `0x${string}`) };
  });
  const updates: Record<string, string> = { CG_NETWORK: network.name };
  for (const { role, key, address } of made) {
    updates[ROLES[role].keyName] = key.reveal();
    updates[ROLES[role].addressName] = address;
  }
  const next = upsertEnv(current, updates);
  for (const [name, value] of Object.entries(updates)) {
    if (envValue(next, name) !== value) {
      throw new CgError(ERR_USAGE, `${name} would not read back from ${envPath}. Nothing was written.`);
    }
  }
  writeEnvAtomic(envPath, next);

  log.info(`cg-keys: ${network.label} (chain ${network.chainId}).`);
  log.info(`Wrote ${made.length} new throwaway key(s) to ${envPath} (file mode 600). Keys are not shown.`);
  for (const { role, address } of made) log.info(`${ROLES[role].addressName}=${address}`);
  if (made.some((m) => m.role === "owner") && replaceOwner) {
    log.info("The previous owner key was replaced. A guard deployed with it can no longer be managed with this .env.");
  }
  if (network.name === "arbitrum-sepolia") log.info(FAUCET_LINE);
  log.info(NO_SERVER_KEYS_LINE);
  return 0;
}

if (isMain(import.meta.url)) void runCli(() => main());

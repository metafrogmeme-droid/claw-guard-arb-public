// Offline checks `make demo-mainnet` runs before anything else (owner
// decisions Q4, Q13, Q4b in docs/OPEN_QUESTIONS.md). Arbitrum One runs only on the owner's operator
// computer; this code never runs it from CI and the coding agent never runs it at all.
// Same rules as contracts/script/DeployGuards.sol:
//   - never in CI (any non-empty CI variable): ERR_MAINNET_REFUSED;
//   - MAINNET_GO=yes in the shell for this one run, else ERR_MAINNET_REFUSED; a MAINNET_GO line in
//     .env is ignored, so a go never outlives the run it was given for (second-opinion review R7);
//   - OWNER_ADDRESS, AGENT_ADDRESS, GUARDIAN_ADDRESS from .env: valid, non-zero, all different
//     (ERR_ROLES_NOT_DISTINCT); a *_PRIVATE_KEY present in .env must belong to its address;
//   - TEAM_WALLET from .env: set, valid, non-zero, and none of the three demo addresses (ERR_TEAM_WALLET);
//   - no contracts/.env: forge reads a .env in the Foundry project folder by itself, so a MAINNET_GO
//     line there would count as a go for Deploy.s.sol (runbook review MR1): ERR_ENV_FILE;
//   - the .env with the mainnet keys is readable by its owner only (mode 600; runbook review MR6).
// Reads no network. Error messages name variables, never a key.
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getAddress, isAddress, zeroAddress } from "viem";
import { privateKeyToAddress } from "viem/accounts";
import { CgError, ERR_ENV_FILE, ERR_ROLES_NOT_DISTINCT, ERR_TEAM_WALLET, ERR_USAGE, MainnetRefusedError } from "./errors.js";
import { envValue } from "./envfile.js";
import { Secret } from "./log.js";
import { REPO_ROOT } from "./paths.js";

/** The folder forge runs in for every script and verification: it holds foundry.toml (review W4). */
export const FORGE_CWD = `${REPO_ROOT}contracts`;

/** The .env forge would load by itself when it runs in FORGE_CWD (runbook review MR1). */
export const FORGE_DOTENV = `${FORGE_CWD}/.env`;

/** What a tool uses forge for, which decides what a line in contracts/.env could do (review W5). */
export type ForgeDotenvUse = "deploy" | "verify";

const DOTENV_RISK: Record<ForgeDotenvUse, string> = {
  deploy: "a MAINNET_GO line there would count as a go for Deploy.s.sol",
  verify: "a line there could send the verification, with the explorer key, to another host",
};

/**
 * MR1, S1: refuse while contracts/.env exists, whatever it holds. Review W2: fails closed, so only
 * "not there" (ENOENT) passes; any other answer from lstat, including a broken symlink or a folder
 * that cannot be read, refuses. Never reads or prints the file.
 */
export function refuseForgeDotenv(path: string = FORGE_DOTENV, use: ForgeDotenvUse = "deploy", stat: (p: string) => unknown = lstatSync): void {
  try {
    stat(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return;
    throw new CgError(
      ERR_ENV_FILE,
      `contracts/.env could not be checked (${code ?? "error"}): forge reads it by itself if it is there, so ${DOTENV_RISK[use]}. Make contracts/ readable and make sure contracts/.env is gone (review W2). Nothing was read or sent`,
    );
  }
  throw new CgError(
    ERR_ENV_FILE,
    `contracts/.env exists. forge reads it by itself, so ${DOTENV_RISK[use]}. Move what it holds into the repo root .env and delete contracts/.env (runbook review MR1${use === "verify" ? ", S1" : ""})`,
  );
}

/**
 * MR6: the .env that holds the mainnet keys must be readable by its owner only. `mode` is the file's
 * st_mode; any group or other bit refuses. Not checked on Windows, where POSIX modes do not apply.
 */
export function refuseOpenEnvFile(mode: number, path: string, platform: NodeJS.Platform = process.platform): void {
  if (platform === "win32") return;
  const perms = mode & 0o777;
  if ((perms & 0o077) !== 0) {
    throw new CgError(ERR_ENV_FILE, `${path} can be read or written by other users (mode ${perms.toString(8)}); run chmod 600 on it (runbook review MR6)`);
  }
}

export const MAINNET_ROLES = [
  { role: "owner", addressName: "OWNER_ADDRESS", keyName: "OWNER_PRIVATE_KEY" },
  { role: "agent", addressName: "AGENT_ADDRESS", keyName: "AGENT_PRIVATE_KEY" },
  { role: "guardian", addressName: "GUARDIAN_ADDRESS", keyName: "GUARDIAN_PRIVATE_KEY" },
] as const;

export interface MainnetPlan {
  owner: `0x${string}`;
  agent: `0x${string}`;
  guardian: `0x${string}`;
  teamWallet: `0x${string}`;
}

function parseAddress(raw: string | undefined, name: string, code: typeof ERR_ROLES_NOT_DISTINCT | typeof ERR_TEAM_WALLET): `0x${string}` {
  if (raw === undefined) throw new CgError(code, `${name} is not set in .env`);
  if (!isAddress(raw, { strict: false })) throw new CgError(code, `${name} in .env is not an address`);
  const address = getAddress(raw);
  if (address === zeroAddress) throw new CgError(code, `${name} in .env is the zero address`);
  return address;
}

/** First check of every mainnet path, before any file is read: CI never runs mainnet. */
/** Variable prefixes forge reads from its environment to change where it reads and writes. */
export const FORGE_OVERRIDE_PREFIXES = ["FOUNDRY_", "ETH_", "DAPP_", "VERIFIER_"] as const;
/** Exact names forge reads that no prefix covers (review L1: `forge verify-contract` reads CHAIN). */
export const FORGE_OVERRIDE_NAMES = ["CHAIN"] as const;

/**
 * True for a variable that would steer forge (review H1, J1, L1), in any case (review P1): forge's
 * config layer reads foundry_*, Foundry_Profile, dapp_* and the like case-insensitively, also on
 * Linux, and on Windows environment names are case-insensitive anyway.
 */
export const isForgeOverride = (name: string): boolean => {
  const n = name.toUpperCase();
  return FORGE_OVERRIDE_PREFIXES.some((p) => n.startsWith(p)) || (FORGE_OVERRIDE_NAMES as readonly string[]).includes(n);
};

/**
 * Refused in the shell on top of the forge overrides (review Q1): MESC_* (forge's separate RPC
 * endpoint config, which can map the checked RPC URL to another endpoint) and the proxy and CA
 * variables forge's HTTP client honours (forge would reach the RPC by another path than our checks,
 * which do not use them). Owner decision: refuse while set; there is no opt-in.
 */
export const SHELL_REFUSED_PREFIXES = ["MESC_"] as const;
export const SHELL_REFUSED_NAMES = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  // Review V2: Node's own routing and start-up variables. They could send the viem reads and the
  // signed transactions by a different route than the one checked. Node reads NODE_OPTIONS before
  // our code runs, so this refusal stops the run and says so; it cannot undo what already loaded.
  // Checked offline (post-M8 PR B): npm and tsx set none of these themselves.
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_ENV_PROXY",
] as const;

/** True for any shell variable the mainnet tools refuse while set (any case). */
export const isRefusedShellVar = (name: string): boolean => {
  const n = name.toUpperCase();
  return isForgeOverride(name) || SHELL_REFUSED_PREFIXES.some((p) => n.startsWith(p)) || (SHELL_REFUSED_NAMES as readonly string[]).includes(n);
};

/** True for the explorer key forge reads, in any case (review P1: forge honours etherscan_api_key too). */
export const isExplorerKey = (name: string): boolean => name.toUpperCase() === "ETHERSCAN_API_KEY";

/** True for ETH_RPC_URL in any case (review H2, P1): forge would prefer it over the RPC we checked. */
export const isEthRpcUrl = (name: string): boolean => name.toUpperCase() === "ETH_RPC_URL";

/**
 * Review H1, J1, L1 and P1: a FOUNDRY_*, ETH_*, DAPP_* or VERIFIER_* variable, or CHAIN, in any
 * case, in the operator's shell changes forge's behaviour. FOUNDRY_BROADCAST or DAPP_BROADCAST
 * moves the broadcast folder the --run record check looks at (forge still reads the old dapptools
 * DAPP_* names); foundry_etherscan, VERIFIER_URL and VERIFIER_API_KEY send `forge verify-contract`,
 * with the explorer key, somewhere else; foundry_profile, foundry_src or foundry_remappings change
 * the build. CHAIN is refused to fail closed (review P2): verify-mainnet passes --chain 42161 on the
 * command line, which forge prefers, so it was never a live redirect. Review Q1 adds MESC_* and the
 * proxy and CA variables (isRefusedShellVar). The mainnet run refuses while any is set, naming the
 * variables as written but never their values.
 */
/** True for a proxy, CA or Node routing variable, in any case (review V2: pause-mainnet runs no forge). */
export const isNetworkRouteVar = (name: string): boolean => (SHELL_REFUSED_NAMES as readonly string[]).includes(name.toUpperCase());

/**
 * Review V2: pause-mainnet sends the guardian's pause through viem only, so the forge prefixes do not
 * apply, but a proxy, a CA file or a Node routing variable could still send it, and the reads before
 * it, by a different route than the RPC it checks. Refused while set, naming each, never its value.
 */
export function refuseNetworkRouteVars(shell: NodeJS.ProcessEnv): void {
  const set = Object.keys(shell)
    .filter((k) => isNetworkRouteVar(k) && (shell[k] ?? "").trim() !== "")
    .sort();
  if (set.length > 0) {
    throw new CgError(ERR_USAGE, `${set.join(", ")} ${set.length === 1 ? "is" : "are"} set in this shell: Node would read ${set.length === 1 ? "it" : "them"} and could send the reads and the pause by a different route than the RPC checked (review V2). Unset ${set.length === 1 ? "it" : "them"} for this run. Nothing was read or sent`);
  }
}

export function refuseForgeOverrides(shell: NodeJS.ProcessEnv): void {
  const set = Object.keys(shell)
    .filter((k) => isRefusedShellVar(k) && (shell[k] ?? "").trim() !== "")
    .sort();
  if (set.length > 0) {
    throw new CgError(ERR_USAGE, `${set.join(", ")} ${set.length === 1 ? "is" : "are"} set in this shell: forge or Node would read ${set.length === 1 ? "it" : "them"} and could write its broadcast files, send its verification or reach the RPC by a different route (review H1, L1, Q1, V2). Unset ${set.length === 1 ? "it" : "them"} for this run. Nothing was read or sent`);
  }
}

/**
 * Review J1: forge also reads a global config, <home>/.foundry/foundry.toml. It can move the
 * broadcast folder, and it can change the build where contracts/foundry.toml does not pin a setting
 * (via_ir, remappings), so the deployed bytecode could differ from the reviewed one. Fail closed:
 * refuse while anything is at that path (file, folder, symlink, broken symlink), when the check
 * itself fails for any reason but "not there", and when the home folder is unknown. The file is
 * never read: no "only if it conflicts" mode, which would rely on our reading of forge's merge rules.
 */
export function refuseGlobalForgeConfig(home?: string, findHome: () => string = homedir): void {
  const refuse = (why: string) =>
    new CgError(ERR_USAGE, `${why}: forge would read a global foundry.toml, which can move the broadcast folder or change the build (review J1). Move ~/.foundry/foundry.toml aside for this run. Nothing was read or sent`);
  // Review L3: the home folder is found here, after the CI refusal, and a failure to find it (no
  // HOME and no passwd entry) is the same refusal as an empty one, never a raw system error.
  let resolved = home;
  if (resolved === undefined) {
    try {
      resolved = findHome();
    } catch {
      resolved = "";
    }
  }
  if (resolved.trim() === "") throw refuse("the home folder is unknown, so ~/.foundry/foundry.toml cannot be ruled out");
  const path = join(resolved, ".foundry", "foundry.toml");
  try {
    lstatSync(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw refuse(`~/.foundry/foundry.toml could not be checked (${(err as NodeJS.ErrnoException).code ?? "error"})`);
  }
  throw refuse("~/.foundry/foundry.toml exists");
}

export function refuseInCi(shell: NodeJS.ProcessEnv): void {
  if ((shell.CI ?? "").trim() !== "") {
    throw new MainnetRefusedError("CI never runs mainnet (the CI variable is set)");
  }
}

/**
 * @param envText contents of the operator computer's .env
 * @param shell   process environment (CI, MAINNET_GO)
 */
export function mainnetPreflight(envText: string, shell: NodeJS.ProcessEnv): MainnetPlan {
  refuseInCi(shell);
  const go = (shell.MAINNET_GO ?? "").trim(); // shell only: never a standing go from .env (review R7)
  if (go !== "yes") {
    throw new MainnetRefusedError("MAINNET_GO=yes is required for Arbitrum One, set in the shell for this run (a MAINNET_GO line in .env does not count), and only on the owner's operator computer");
  }

  const addresses = MAINNET_ROLES.map(({ addressName, keyName }) => {
    const address = parseAddress(envValue(envText, addressName), addressName, ERR_ROLES_NOT_DISTINCT);
    const rawKey = envValue(envText, keyName);
    if (rawKey !== undefined) {
      const key = new Secret(rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`);
      let derived: string;
      try {
        derived = privateKeyToAddress(key.reveal() as `0x${string}`);
      } catch {
        throw new CgError(ERR_ENV_FILE, `${keyName} in .env is not a valid private key`);
      }
      if (derived !== address) throw new CgError(ERR_ENV_FILE, `${keyName} in .env does not belong to ${addressName}`);
    }
    return address;
  });
  for (let i = 0; i < addresses.length; i += 1) {
    for (let j = i + 1; j < addresses.length; j += 1) {
      if (addresses[i] === addresses[j]) {
        throw new CgError(
          ERR_ROLES_NOT_DISTINCT,
          `${MAINNET_ROLES[i]?.addressName} and ${MAINNET_ROLES[j]?.addressName} are the same address; use three separate keys`,
        );
      }
    }
  }
  const [owner, agent, guardian] = addresses as [`0x${string}`, `0x${string}`, `0x${string}`];

  const teamWallet = parseAddress(envValue(envText, "TEAM_WALLET"), "TEAM_WALLET", ERR_TEAM_WALLET);
  for (const { addressName } of MAINNET_ROLES) {
    if (teamWallet === getAddress(envValue(envText, addressName) ?? zeroAddress)) {
      throw new CgError(ERR_TEAM_WALLET, `TEAM_WALLET equals ${addressName}; it must be the team wallet, not a demo key`);
    }
  }
  return { owner, agent, guardian, teamWallet };
}

// SPDX-License-Identifier: MIT
// Review Q1 (option B, owner-approved): on the Arbitrum One path and in verify-mainnet, forge starts
// from a clean environment. Only the names below are taken from the operator's shell, matched in
// any case; everything else is dropped by default, so a variable that steers forge (FOUNDRY_*,
// ETH_*, DAPP_*, VERIFIER_*, CHAIN, MESC_*, XDG_*, proxy and CA settings, or one a future forge
// starts reading) never reaches it. Our own variables are added after, and always win.

/**
 * What forge needs from the shell to run: PATH to find forge and git; HOME (and on Windows the
 * profile folders) for its compiler cache; temp folders; locale and terminal for output; and the
 * Windows system variables a process needs to start programs and use the network.
 * Deliberately NOT here: XDG_* (XDG_DATA_HOME would point forge at another compiler folder), and
 * proxy or CA variables (forge would reach the RPC by another path than our checks; they are
 * refused while set, review Q1).
 */
export const FORGE_ENV_ALLOW = [
  "PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "TERM",
  "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT",
] as const;

/**
 * Always set for forge, on every network (review Q1, second layer): MESC, forge's separate RPC
 * endpoint config, is switched off, so it can never map the checked RPC URL to another endpoint.
 */
export const FORGE_ENV_FIXED = { MESC_MODE: "DISABLED" } as const;

/** True for a name forge may take from the operator's shell (any case). */
export const isAllowedForgeEnv = (name: string): boolean => (FORGE_ENV_ALLOW as readonly string[]).includes(name.toUpperCase());

/**
 * forge's environment: the allowed names from `shell`, then `ours`, then FORGE_ENV_FIXED. A shell
 * copy of one of ours, in any case, is removed first, so each of ours exists exactly once.
 */
export function cleanForgeEnv(shell: NodeJS.ProcessEnv, ours: Record<string, string>): NodeJS.ProcessEnv {
  const set: Record<string, string> = { ...ours, ...FORGE_ENV_FIXED };
  const taken = new Set(Object.keys(set).map((k) => k.toUpperCase()));
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(shell)) {
    if (v !== undefined && isAllowedForgeEnv(k) && !taken.has(k.toUpperCase())) env[k] = v;
  }
  return { ...env, ...set };
}

/** Sets FORGE_ENV_FIXED on an environment built another way (test networks), removing any-case copies first. */
export function withForgeFixed(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  for (const key of Object.keys(FORGE_ENV_FIXED)) {
    for (const k of Object.keys(env)) if (k.toUpperCase() === key) delete env[k];
  }
  return Object.assign(env, FORGE_ENV_FIXED);
}

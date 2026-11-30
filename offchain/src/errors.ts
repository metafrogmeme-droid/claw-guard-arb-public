// Error types with stable codes. Every CLI prints `<CODE>: <message>` and exits 1.
// Messages carry names, paths and codes only, never a key or any other secret.

export const ERR_MAINNET_REFUSED = "ERR_MAINNET_REFUSED";
export const ERR_NETWORK_UNKNOWN = "ERR_NETWORK_UNKNOWN";
export const ERR_OWNER_FORCE_REFUSED = "ERR_OWNER_FORCE_REFUSED";
export const ERR_KEY_EXISTS = "ERR_KEY_EXISTS";
export const ERR_ENV_FILE = "ERR_ENV_FILE";
export const ERR_USAGE = "ERR_USAGE";
export const ERR_ROLES_NOT_DISTINCT = "ERR_ROLES_NOT_DISTINCT";
export const ERR_TEAM_WALLET = "ERR_TEAM_WALLET";
export const ERR_NOT_READY = "ERR_NOT_READY";
export const ERR_CI_REFUSED = "ERR_CI_REFUSED";
export const ERR_NEEDS_FUNDS = "ERR_NEEDS_FUNDS";
export const ERR_DAY_END = "ERR_DAY_END";

export type ErrorCode =
  | typeof ERR_MAINNET_REFUSED
  | typeof ERR_NETWORK_UNKNOWN
  | typeof ERR_OWNER_FORCE_REFUSED
  | typeof ERR_KEY_EXISTS
  | typeof ERR_ENV_FILE
  | typeof ERR_USAGE
  | typeof ERR_ROLES_NOT_DISTINCT
  | typeof ERR_TEAM_WALLET
  | typeof ERR_NOT_READY
  | typeof ERR_CI_REFUSED
  | typeof ERR_NEEDS_FUNDS
  | typeof ERR_DAY_END;

/** A refusal or a usage/config problem. `message` always starts with the code. */
export class CgError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, reason: string) {
    super(`${code}: ${reason}`);
    this.name = "CgError";
    this.code = code;
  }
}

/** Thrown by every network guard: Arbitrum One (42161) or any other mainnet. */
export class MainnetRefusedError extends CgError {
  constructor(reason: string) {
    super(ERR_MAINNET_REFUSED, reason);
    this.name = "MainnetRefusedError";
  }
}

// SPDX-License-Identifier: MIT
// Turns a failed simulate / write into one short plain sentence. Custom errors come from the
// guard's ABI; nothing from the RPC or the wallet is shown raw.
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from "viem";

const CUSTOM: Readonly<Record<string, string>> = {
  NotOwner: "Only the owner of this guard can do this.",
  NotGuardianOrOwner: "Only the owner or the guardian can pause.",
  NotPendingOwner: "Only the pending owner can accept ownership.",
  NotAgent: "Only the agent can propose.",
  NotPending: "This order is no longer waiting for your OK.",
  ZeroAddress: "The zero address is not allowed here.",
  NotAContract: "That address is not a contract.",
  AgentIsPrivileged: "The agent cannot also be the owner or the guardian.",
  VenueNotSet: "The guard has no venue set.",
  RenounceNotConfirmed: "Giving up ownership needs the confirmation value.",
  Reentrancy: "The guard refused a nested call.",
  EngineFault: "The policy engine did not answer as expected.",
  TooManyHeld: "The most orders that can wait for your OK are already waiting. Approve or reject some first.",
  HeldByFormerAgent: "This order came from an agent key you have since replaced. You can only reject it.",
  TokenNotSixDecimals: "Only tokens with 6 decimals can be listed.",
  NotPaused: "Giving up ownership needs a paused guard.",
  TokenTransferFailed: "The token transfer failed.",
  // owner decision U17: setLimits refuses limits that do not fit together
  LimitIsZero: "A cap, decisions per day or max leverage of 0 blocks every proposal. Use Pause on the Guard page to stop every proposal.",
  OrderCapAboveDailyCap: "The per-order cap cannot be above the daily cap.",
  ExpiryNotInFuture: "The expiry must be in the future, or every proposal is blocked at once.",
  // review Z2 (owner decision U25): the agent may never pay itself
  AgentIsReceiver: "The agent key cannot also be a listed receiver. Take the address off the receiver list first, or use another agent key.",
};

export const GENERIC_FAILURE = "The guard did not accept this change. Nothing was changed.";

export function explainWriteError(err: unknown): string {
  if (!(err instanceof BaseError)) return GENERIC_FAILURE;
  if (err.walk((e) => e instanceof UserRejectedRequestError) instanceof UserRejectedRequestError) {
    return "You cancelled this in your wallet. Nothing was sent.";
  }
  const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
  if (reverted instanceof ContractFunctionRevertedError) {
    const name = reverted.data?.errorName;
    if (name !== undefined && name in CUSTOM) return CUSTOM[name] ?? GENERIC_FAILURE;
  }
  return GENERIC_FAILURE;
}

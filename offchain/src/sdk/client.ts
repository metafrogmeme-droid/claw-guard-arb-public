// A small typed client for one ClawGuard: the agent proposes, the owner
// approves or rejects, guardian/owner pause. Each write waits for its transaction and returns the
// Decision receipt from that transaction's own logs. Keys stay in viem accounts; nothing here logs.
import {
  type Account,
  type Address,
  BaseError,
  type Chain,
  ContractFunctionRevertedError,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { clawGuardAbi } from "./abi.js";
import type { ModelOrder, ModelTransfer } from "./model.js";
import { type Receipt, receiptsFromLogs } from "./receipts.js";

export type Wallet = WalletClient<Transport, Chain, Account>;

/** bytes32 market name, left-aligned like Deploy.s.sol. */
export function marketBytes32(name: string): `0x${string}` {
  const hex = Buffer.from(name, "ascii").toString("hex");
  return `0x${hex.padEnd(64, "0")}`;
}

export class GuardClient {
  constructor(
    readonly publicClient: PublicClient<Transport, Chain>,
    readonly guard: Address,
    readonly token: Address,
    /** Called with each transaction hash this client sends (the Sepolia demo records them). */
    readonly onTx?: ((hash: Hex) => void) | undefined,
  ) {}

  async #send(wallet: Wallet, functionName: string, args: readonly unknown[]): Promise<Receipt[]> {
    const { request } = await this.publicClient.simulateContract({
      account: wallet.account,
      address: this.guard,
      abi: clawGuardAbi,
      functionName: functionName as never,
      args: args,
    });
    const hash = await wallet.writeContract(request as never);
    this.onTx?.(hash);
    const tx = await this.publicClient.waitForTransactionReceipt({ hash });
    if (tx.status !== "success") throw new Error(`${functionName} transaction reverted (${hash})`);
    return receiptsFromLogs(tx.logs);
  }

  async #one(wallet: Wallet, functionName: string, args: readonly unknown[]): Promise<Receipt> {
    const [r, ...rest] = await this.#send(wallet, functionName, args);
    if (r === undefined || rest.length > 0) throw new Error(`${functionName}: expected exactly one Decision receipt`);
    return r;
  }

  proposeOrder(agent: Wallet, o: ModelOrder): Promise<Receipt> {
    return this.#one(agent, "proposeOrder", [
      { market: marketBytes32(o.market), isBuy: o.isBuy, size: o.size, limitPrice: o.limitPrice, leverage: o.leverage, ownerOkRequested: o.ownerOkRequested },
    ]);
  }

  proposeTransfer(agent: Wallet, t: ModelTransfer): Promise<Receipt> {
    return this.#one(agent, "proposeTransfer", [{ token: this.token, to: t.to as Address, amount: t.amount }]);
  }

  approvePending(owner: Wallet, id: bigint): Promise<Receipt> {
    return this.#one(owner, "approvePending", [id]);
  }

  rejectPending(owner: Wallet, id: bigint): Promise<Receipt> {
    return this.#one(owner, "rejectPending", [id]);
  }

  async pause(by: Wallet): Promise<void> {
    await this.#send(by, "pause", []);
  }

  async unpause(owner: Wallet): Promise<void> {
    await this.#send(owner, "unpause", []);
  }

  /**
   * Simulates a call as `from` and reports how the guard refuses it (no transaction is sent). Used to
   * show that the agent key cannot change rules, unpause or move vault funds.
   */
  async tryCall(from: Wallet, functionName: "setLimits" | "unpause" | "withdraw", args: readonly unknown[]): Promise<{ reverted: boolean; error?: string }> {
    try {
      await this.publicClient.simulateContract({
        account: from.account,
        address: this.guard,
        abi: clawGuardAbi,
        functionName: functionName as never,
        args: args,
      });
      return { reverted: false };
    } catch (err) {
      if (err instanceof BaseError) {
        const revert = err.walk((e) => e instanceof ContractFunctionRevertedError);
        if (revert instanceof ContractFunctionRevertedError) return { reverted: true, error: revert.data?.errorName ?? "reverted" };
      }
      throw err;
    }
  }
}

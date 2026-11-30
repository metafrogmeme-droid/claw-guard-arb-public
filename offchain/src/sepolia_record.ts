// The record of one `make demo-sepolia` run (deployments/421614-demo.json) and
// its rendering into docs/VERIFY.md: every address and transaction with an Arbiscan link. Also the
// `forge verify-contract` commands for the deployed contracts. Pure functions; no network, no keys.
import type { Address, Hex } from "viem";

export const SEPOLIA_EXPLORER = "https://sepolia.arbiscan.io";
export const VERIFY_START = "<!-- sepolia-run:start -->";
export const VERIFY_END = "<!-- sepolia-run:end -->";

export interface BroadcastTx {
  hash: Hex;
  type: "CREATE" | "CALL";
  contractName: string;
  contractAddress: Address;
  fn: string | undefined;
}

export interface GuardDeployment {
  label: "A" | "B" | "C";
  engine: Address;
  guard: Address;
  venue: Address;
  token: Address;
  txs: BroadcastTx[];
}

export interface StepRecord {
  label: string;
  actor: string;
  title: string;
  result: string;
  txs: Hex[];
}

export interface SepoliaRun {
  chainId: number;
  startedAt: string;
  owner: Address;
  agent: Address;
  guardian: Address;
  topUps: { role: string; to: Address; hash: Hex }[];
  deployments: GuardDeployment[];
  steps: StepRecord[];
  receipts: string;
  final: string;
}

/** The transactions in a forge broadcast file (broadcast/Deploy.s.sol/<chain>/run-latest.json). */
export function parseBroadcast(json: string): BroadcastTx[] {
  const data = JSON.parse(json) as { transactions?: unknown };
  if (!Array.isArray(data.transactions)) throw new Error("broadcast file has no transactions list");
  return data.transactions.map((raw: unknown, i: number) => {
    const t = raw as { hash?: unknown; transactionType?: unknown; contractName?: unknown; contractAddress?: unknown; function?: unknown };
    if (typeof t.hash !== "string" || typeof t.contractAddress !== "string") throw new Error(`broadcast transaction ${i} has no hash or address`);
    return {
      hash: t.hash as Hex,
      type: t.transactionType === "CREATE" ? "CREATE" : "CALL",
      contractName: typeof t.contractName === "string" ? t.contractName : "",
      contractAddress: t.contractAddress as Address,
      fn: typeof t.function === "string" ? t.function : undefined,
    };
  });
}

const addr = (a: string): string => `[\`${a}\`](${SEPOLIA_EXPLORER}/address/${a})`;
const tx = (h: string): string => `[\`${h.slice(0, 10)}…\`](${SEPOLIA_EXPLORER}/tx/${h})`;
const cell = (s: string): string => s.replace(/\|/g, "\\|");

/** Markdown for the Arbitrum Sepolia section of docs/VERIFY.md (between the markers). */
export function renderSepoliaRun(run: SepoliaRun): string {
  const lines: string[] = [];
  lines.push(`Run of ${run.startedAt} on Arbitrum Sepolia (chain ${run.chainId}). Result: \`${run.final}\``, "");
  lines.push("### Keys (throwaway test keys from `make keys`; addresses only)", "");
  lines.push("| Role | Address |", "|---|---|");
  lines.push(`| owner (deployer) | ${addr(run.owner)} |`, `| agent | ${addr(run.agent)} |`, `| guardian | ${addr(run.guardian)} |`, "");
  if (run.topUps.length > 0) {
    lines.push("Gas top-ups from the owner key:", "");
    for (const t of run.topUps) lines.push(`- ${t.role} ${addr(t.to)}: ${tx(t.hash)}`);
    lines.push("");
  }
  for (const d of run.deployments) {
    lines.push(`### Guard ${d.label}`, "");
    lines.push("| Contract | Address | Verified source |", "|---|---|---|");
    const rows: [string, Address][] = [
      ["ClawGuard", d.guard],
      ["PolicyEngineSol", d.engine],
      ["MockPerpVenue", d.venue],
      ['TestToken ("Mock USDC", `mUSDC`)', d.token],
    ];
    for (const [name, a] of rows) lines.push(`| ${name} | ${addr(a)} | [code](${SEPOLIA_EXPLORER}/address/${a}#code) |`);
    lines.push("", "| Deploy transaction | What | Tx |", "|---|---|---|");
    d.txs.forEach((t, i) => {
      const what = t.type === "CREATE" ? `create ${t.contractName}` : `${t.contractName || "call"}.${(t.fn ?? "").replace(/\(.*$/, "")}`;
      lines.push(`| ${i + 1} | ${cell(what)} | ${tx(t.hash)} |`);
    });
    lines.push("");
  }
  lines.push("### Demo steps", "", "| Step | Who | What | Result | Tx |", "|---|---|---|---|---|");
  for (const s of run.steps) {
    const txs = s.txs.length === 0 ? "simulated only (eth_call), nothing sent" : s.txs.map(tx).join(" ");
    lines.push(`| ${s.label} | ${s.actor} | ${cell(s.title)} | ${cell(s.result)} | ${txs} |`);
  }
  lines.push("", run.receipts);
  return lines.join("\n");
}

/** Replace the text between VERIFY_START and VERIFY_END (markers kept). */
export function replaceMarkedBlock(doc: string, block: string): string {
  const start = doc.indexOf(VERIFY_START);
  const end = doc.indexOf(VERIFY_END);
  if (start < 0 || end < start) throw new Error(`docs/VERIFY.md has no ${VERIFY_START} … ${VERIFY_END} block`);
  return `${doc.slice(0, start + VERIFY_START.length)}\n${block.trim()}\n${doc.slice(end)}`;
}

export type Verifier = "etherscan" | "sourcify";

export const SOURCES: Readonly<Record<"engine" | "guard" | "venue" | "token", string>> = {
  engine: "src/PolicyEngineSol.sol:PolicyEngineSol",
  guard: "src/ClawGuard.sol:ClawGuard",
  venue: "src/MockPerpVenue.sol:MockPerpVenue",
  token: "src/TestToken.sol:TestToken",
};

/**
 * `forge verify-contract` argument lists (run in contracts/) for one guard deployment on `chainId`
 * (Arbitrum Sepolia unless given; `make verify-mainnet` passes 42161). Constructor
 * arguments are read back from the creation transactions (--guess-constructor-args). The Etherscan
 * API key never goes on the command line: forge reads ETHERSCAN_API_KEY from its environment.
 */
/** `rpcUrl` undefined: forge reads the RPC from FOUNDRY_ETH_RPC_URL instead of the command line (review H2, J5). */
export function verifyCommands(d: GuardDeployment, rpcUrl: string | undefined, verifier: Verifier, chainId = 421614): { what: string; address: Address; args: string[] }[] {
  return (Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map((k) => ({
    what: `guard ${d.label} ${SOURCES[k].split(":")[1] ?? k}`,
    address: d[k],
    args: ["verify-contract", d[k], SOURCES[k], "--chain", String(chainId), ...(rpcUrl === undefined ? [] : ["--rpc-url", rpcUrl]), "--guess-constructor-args", "--verifier", verifier, "--watch"],
  }));
}

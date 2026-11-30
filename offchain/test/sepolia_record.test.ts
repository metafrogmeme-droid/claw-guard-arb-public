// The Sepolia run record: forge broadcast parsing, the docs/VERIFY.md section
// (every address and tx with an Arbiscan link, the three allowed strings only) and the
// `forge verify-contract` commands (never carrying an API key).
import { describe, expect, it } from "vitest";
import {
  type GuardDeployment,
  type SepoliaRun,
  VERIFY_END,
  VERIFY_START,
  parseBroadcast,
  renderSepoliaRun,
  replaceMarkedBlock,
  verifyCommands,
} from "../src/sepolia_record.js";

const A = (n: number): `0x${string}` => `0x${n.toString(16).padStart(40, "0")}`;
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;

const broadcast = JSON.stringify({
  transactions: [
    { hash: H(1), transactionType: "CREATE", contractName: "PolicyEngineSol", contractAddress: A(11), function: null },
    { hash: H(2), transactionType: "CALL", contractName: "ClawGuard", contractAddress: A(12), function: "setVenue(address)" },
  ],
});

const dep: GuardDeployment = { label: "A", engine: A(11), guard: A(12), venue: A(13), token: A(14), txs: parseBroadcast(broadcast) };

const run: SepoliaRun = {
  chainId: 421614,
  startedAt: "2026-11-02T10:00:00.000Z",
  owner: A(1),
  agent: A(2),
  guardian: A(3),
  topUps: [{ role: "agent", to: A(2), hash: H(9) }],
  deployments: [dep],
  steps: [
    { label: "6", actor: "agent", title: "buy 1000 DOGE at 0.1 (guard A)", result: "#5 Blocked by your rule: market DOGE is not on your list", txs: [H(20)] },
    { label: "17", actor: "agent", title: "the agent key tries to change your rules (guard B)", result: "refused by the guard (NotOwner): the agent key cannot do this", txs: [] },
  ],
  receipts: "Receipts read back from the logs: guard A 7 allowed, 5 blocked; guard B 2 allowed, 1 blocked, 1 needed your OK.",
  final: "DEMO OK (7 allowed, 5 blocked, 1 needed your OK, pause works, agent key locked)",
};

describe("parseBroadcast", () => {
  it("reads hash, type, contract and function", () => {
    expect(dep.txs).toEqual([
      { hash: H(1), type: "CREATE", contractName: "PolicyEngineSol", contractAddress: A(11), fn: undefined },
      { hash: H(2), type: "CALL", contractName: "ClawGuard", contractAddress: A(12), fn: "setVenue(address)" },
    ]);
  });
  it("refuses a file without transactions", () => {
    expect(() => parseBroadcast("{}")).toThrow(/no transactions/);
    expect(() => parseBroadcast(JSON.stringify({ transactions: [{}] }))).toThrow(/no hash or address/);
  });
});

describe("renderSepoliaRun", () => {
  const md = renderSepoliaRun(run);
  it("links every address and tx to sepolia.arbiscan.io", () => {
    for (const n of [1, 2, 3, 11, 12, 13, 14]) expect(md).toContain(`https://sepolia.arbiscan.io/address/${A(n)}`);
    for (const n of [1, 2, 9, 20]) expect(md).toContain(`https://sepolia.arbiscan.io/tx/${H(n)}`);
    expect(md).toContain(`https://sepolia.arbiscan.io/address/${A(12)}#code`);
    expect(md).toContain("| 2 | ClawGuard.setVenue |");
    expect(md).toContain("simulated only (eth_call), nothing sent");
    expect(md).toContain(run.final);
  });
});

describe("replaceMarkedBlock", () => {
  it("replaces only the text between the markers", () => {
    const doc = `head\n${VERIFY_START}\nold\n${VERIFY_END}\ntail\n`;
    expect(replaceMarkedBlock(doc, "new")).toBe(`head\n${VERIFY_START}\nnew\n${VERIFY_END}\ntail\n`);
    expect(() => replaceMarkedBlock("no markers", "x")).toThrow(/sepolia-run:start/);
  });
});

describe("verifyCommands", () => {
  it("verifies all four contracts on chain 421614 with constructor args from the chain, and no key on the command line", () => {
    const cmds = verifyCommands(dep, "https://rpc.example", "etherscan");
    expect(cmds.map((c) => c.address)).toEqual([A(11), A(12), A(13), A(14)]);
    expect(cmds[1]?.args).toEqual([
      "verify-contract", A(12), "src/ClawGuard.sol:ClawGuard", "--chain", "421614", "--rpc-url", "https://rpc.example", "--guess-constructor-args", "--verifier", "etherscan", "--watch",
    ]);
    for (const c of cmds) expect(c.args.join(" ")).not.toMatch(/api-key|etherscan-api/i);
  });
});

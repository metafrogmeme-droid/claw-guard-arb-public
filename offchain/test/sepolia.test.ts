// `make demo-sepolia` / `make verify-sepolia` (M4) offline checks: never in CI,
// Arbitrum Sepolia only (mainnets refused, anvil sent to `make demo`), .env keys that belong to their
// addresses, no start right before 00:00 UTC, and a funding plan that names the address and amount.
// Keys are made at run time; nothing touches a network.
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { errorText } from "../src/cli/common.js";
import { main as demoSepolia } from "../src/cli/demo_sepolia.js";
import { main as verifySepolia, pickVerifier } from "../src/cli/verify_sepolia.js";
import {
  DAY_END_MARGIN_S,
  OWNER_RUN_BUDGET_WEI,
  TOP_UP_WEI,
  assertNotNearDayEnd,
  assertSepoliaChain,
  loadSepoliaKeys,
  planFunding,
  refuseSepoliaInCi,
} from "../src/sepolia.js";

function account() {
  const key = generatePrivateKey();
  return { key, address: privateKeyToAddress(key) };
}

function envText(overrides: Record<string, string> = {}) {
  const [o, a, g] = [account(), account(), account()];
  const values: Record<string, string> = {
    OWNER_ADDRESS: o.address,
    OWNER_PRIVATE_KEY: o.key,
    AGENT_ADDRESS: a.address,
    AGENT_PRIVATE_KEY: a.key,
    GUARDIAN_ADDRESS: g.address,
    GUARDIAN_PRIVATE_KEY: g.key,
    ...overrides,
  };
  return { text: Object.entries(values).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", values, o, a, g };
}

const caught = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return errorText(err);
  }
  return "no error";
};

describe("refuseSepoliaInCi", () => {
  it("refuses any non-empty CI variable, before anything else", async () => {
    expect(caught(() => refuseSepoliaInCi({ CI: "true" }))).toMatch(/^ERR_CI_REFUSED: /);
    expect(() => refuseSepoliaInCi({ CI: " " })).not.toThrow();
    expect(() => refuseSepoliaInCi({})).not.toThrow();
    await expect(demoSepolia(["--check"], { CI: "1" })).rejects.toThrow(/^ERR_CI_REFUSED: /);
    await expect(verifySepolia([], { CI: "1" })).rejects.toThrow(/^ERR_CI_REFUSED: /);
  });
});

describe("assertSepoliaChain", () => {
  it("accepts 421614 only", () => {
    expect(() => assertSepoliaChain(421614)).not.toThrow();
  });
  it("refuses Arbitrum One and other mainnets with ERR_MAINNET_REFUSED", () => {
    for (const id of [42161, 42170, 1]) expect(caught(() => assertSepoliaChain(id))).toMatch(/^ERR_MAINNET_REFUSED: /);
  });
  it("sends anvil to make demo and refuses unknown chains", () => {
    expect(caught(() => assertSepoliaChain(31337))).toMatch(/^ERR_USAGE: .*make demo/);
    expect(caught(() => assertSepoliaChain(11155111))).toMatch(/^ERR_MAINNET_REFUSED: .*only 421614 and 31337/);
  });
});

describe("loadSepoliaKeys", () => {
  it("returns the three addresses and keeps keys out of every string form", () => {
    const { text, values } = envText();
    const k = loadSepoliaKeys(text);
    expect(k.owner.address).toBe(values.OWNER_ADDRESS);
    expect(k.agent.address).toBe(values.AGENT_ADDRESS);
    expect(k.guardian.address).toBe(values.GUARDIAN_ADDRESS);
    const shown = `${String(k.owner.key)} ${JSON.stringify(k)}`;
    for (const name of ["OWNER_PRIVATE_KEY", "AGENT_PRIVATE_KEY", "GUARDIAN_PRIVATE_KEY"]) expect(shown).not.toContain((values[name] ?? "").slice(2));
  });
  it("needs every key and address", () => {
    for (const name of ["OWNER_PRIVATE_KEY", "AGENT_ADDRESS", "GUARDIAN_PRIVATE_KEY"]) {
      expect(caught(() => loadSepoliaKeys(envText({ [name]: "" }).text))).toMatch(new RegExp(`^ERR_ENV_FILE: ${name} is not set`));
    }
  });
  it("refuses a key that does not belong to its address, without printing the key", () => {
    const other = account();
    const { text } = envText({ AGENT_PRIVATE_KEY: other.key });
    const msg = caught(() => loadSepoliaKeys(text));
    expect(msg).toBe("ERR_ENV_FILE: AGENT_PRIVATE_KEY in .env does not belong to AGENT_ADDRESS");
    expect(msg).not.toContain(other.key.slice(2));
  });
  it("refuses two roles on one key", () => {
    const same = account();
    const { text } = envText({ GUARDIAN_PRIVATE_KEY: same.key, GUARDIAN_ADDRESS: same.address, AGENT_PRIVATE_KEY: same.key, AGENT_ADDRESS: same.address });
    expect(caught(() => loadSepoliaKeys(text))).toMatch(/^ERR_ROLES_NOT_DISTINCT: AGENT_ADDRESS and GUARDIAN_ADDRESS/);
  });
  it("refuses a malformed key", () => {
    expect(caught(() => loadSepoliaKeys(envText({ OWNER_PRIVATE_KEY: "0x1234" }).text))).toBe("ERR_ENV_FILE: OWNER_PRIVATE_KEY in .env is not a valid private key");
  });
});

describe("assertNotNearDayEnd", () => {
  const midnight = 1_800_000_000 - (1_800_000_000 % 86_400) + 86_400;
  it("refuses a start inside the margin before 00:00 UTC", () => {
    expect(caught(() => assertNotNearDayEnd(midnight - 60))).toMatch(/^ERR_DAY_END: 00:00 UTC is 1 min away/);
    expect(caught(() => assertNotNearDayEnd(midnight - DAY_END_MARGIN_S + 1))).toMatch(/^ERR_DAY_END: /);
  });
  it("allows a start at the margin, right after midnight and at noon", () => {
    expect(() => assertNotNearDayEnd(midnight - DAY_END_MARGIN_S)).not.toThrow();
    expect(() => assertNotNearDayEnd(midnight)).not.toThrow();
    expect(() => assertNotNearDayEnd(midnight + 43_200)).not.toThrow();
  });
});

describe("planFunding", () => {
  const keys = loadSepoliaKeys(envText().text);
  it("names the owner address and the amount when the owner key is empty, and sends nothing", () => {
    const msg = caught(() => planFunding(keys, { owner: 0n, agent: 0n, guardian: 0n }));
    expect(msg).toMatch(new RegExp(`^ERR_NEEDS_FUNDS: OWNER_ADDRESS ${keys.owner.address} has 0 ETH on Arbitrum Sepolia and needs at least 0\\.0075 ETH`));
    expect(msg).toContain("suggested: 0.02 ETH");
    expect(msg).toContain("Nothing was sent.");
  });
  it("tops up low agent and guardian keys from the owner key", () => {
    const t = planFunding(keys, { owner: parseEther("1"), agent: 0n, guardian: 0n });
    expect(t).toEqual([
      { role: "agent", to: keys.agent.address, wei: TOP_UP_WEI.agent },
      { role: "guardian", to: keys.guardian.address, wei: TOP_UP_WEI.guardian },
    ]);
  });
  it("needs no top-up when every key has gas, and the run budget alone is enough", () => {
    expect(planFunding(keys, { owner: OWNER_RUN_BUDGET_WEI, agent: parseEther("1"), guardian: parseEther("1") })).toEqual([]);
    expect(caught(() => planFunding(keys, { owner: OWNER_RUN_BUDGET_WEI - 1n, agent: parseEther("1"), guardian: parseEther("1") }))).toMatch(/^ERR_NEEDS_FUNDS: /);
  });
});

describe("pickVerifier", () => {
  it("uses Arbiscan (etherscan) only with a key, else Sourcify", () => {
    expect(pickVerifier("abc")).toBe("etherscan");
    expect(pickVerifier(undefined)).toBe("sourcify");
    expect(pickVerifier("  ")).toBe("sourcify");
  });
});

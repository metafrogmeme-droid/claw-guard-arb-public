// SPDX-License-Identifier: MIT
// forge's environment for Deploy.s.sol (owner decision U15): test networks never see a mainnet
// variable, whatever the shell holds; Arbitrum One gets MAINNET_GO, TEAM_WALLET and OWNER_ADDRESS
// only through the explicit `mainnet` option.
import { describe, expect, it } from "vitest";
import { forgeEnv } from "../src/cli/story.js";
import { Secret } from "../src/log.js";

const base = {
  rpc: "https://rpc.example",
  ownerKey: new Secret(`0x${"11".repeat(32)}`),
  agent: "0x2222222222222222222222222222222222222222" as const,
  guardian: "0x3333333333333333333333333333333333333333" as const,
  rulesFile: "/repo/demo/rules.json",
  out: "/repo/deployments/x.json",
  label: "A",
};
const shell = { PATH: "/bin", MAINNET_GO: "yes", TEAM_WALLET: "0x4444444444444444444444444444444444444444", OWNER_ADDRESS: "0x5555555555555555555555555555555555555555" };

describe("forgeEnv", () => {
  it("test networks: a stray MAINNET_GO, TEAM_WALLET or OWNER_ADDRESS in the shell never reaches forge", () => {
    const env = forgeEnv(base, shell);
    expect(env.MAINNET_GO).toBeUndefined();
    expect(env.TEAM_WALLET).toBeUndefined();
    expect(env.OWNER_ADDRESS).toBeUndefined();
    expect(env).toMatchObject({ PATH: "/bin", OWNER_PRIVATE_KEY: `0x${"11".repeat(32)}`, AGENT_ADDRESS: base.agent, GUARDIAN_ADDRESS: base.guardian, RULES_FILE: base.rulesFile, DEPLOYMENT_OUT: base.out });
  });

  it("extraEnv cannot smuggle a go in either", () => {
    expect(forgeEnv({ ...base, extraEnv: { MAINNET_GO: "yes" } }, {}).MAINNET_GO).toBeUndefined();
  });

  it("Arbitrum One: MAINNET_GO=yes, the team wallet and the owner address from the checked plan only", () => {
    const teamWallet = "0x6666666666666666666666666666666666666666" as const;
    const ownerAddress = "0x7777777777777777777777777777777777777777" as const;
    const env = forgeEnv({ ...base, mainnet: { teamWallet, ownerAddress } }, shell);
    expect(env.MAINNET_GO).toBe("yes");
    expect(env.TEAM_WALLET).toBe(teamWallet);
    expect(env.OWNER_ADDRESS).toBe(ownerAddress);
  });
});

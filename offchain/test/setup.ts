// Unit tests never touch the network: any fetch fails the test.
// Review L2: they also never see the developer's real home folder. HOME and USERPROFILE point at a
// new, empty folder, so a global ~/.foundry/foundry.toml on the machine (refused by the mainnet
// tools, review J1) cannot make tests fail, and no test reads or writes the real home.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, vi } from "vitest";

vi.stubGlobal("fetch", (input: unknown) => {
  throw new Error(`network access is disabled in unit tests (fetch ${String(input)})`);
});

const testHome = mkdtempSync(join(tmpdir(), "cg-test-home-"));
process.env.HOME = testHome;
process.env.USERPROFILE = testHome;
// Review P3: remove this file's temporary home when its tests are done.
afterAll(() => rmSync(testHome, { recursive: true, force: true }));

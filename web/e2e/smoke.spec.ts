// SPDX-License-Identifier: MIT
// M5 acceptance smokes (M5_BUILD 5.7) against the local anvil node and the demo guards A and B.
// The wallet is the test provider (e2e/testProvider.ts), playing the account each test names.
import { clawGuardAbi } from "@sdk/abi";
import { expect, test, type Page } from "@playwright/test";
import { ANVIL_RPC, agentProposesBtc, deployment, publicClient, roles } from "./chain";
import { testProviderScript } from "./testProvider";

const STRANGER = "0x1111111111111111111111111111111111111111";

async function openAs(page: Page, account: string, guard: "A" | "B"): Promise<void> {
  await page.addInitScript(testProviderScript(ANVIL_RPC, account, "0x7a69"));
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Injected" }).click();
  await expect(page.getByText(/^Connected:/)).toBeVisible();
  await page.getByRole("button", { name: guard, exact: true }).click();
}

/** Click a write button, check the summary, sign in the (test) wallet, wait for "Done". */
async function signWrite(page: Page, label: string, summary: RegExp, waitForDone = true): Promise<void> {
  await page.getByRole("button", { name: label, exact: true }).click();
  await expect(page.getByText(summary)).toBeVisible();
  await page.getByRole("button", { name: "Sign in your wallet" }).click();
  if (waitForDone) await expect(page.getByText(/^Done\./)).toBeVisible();
}

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Pages" }).getByRole("button", { name });

test("1. connect the wallet: network badge and address; the strict CSP raises no violation", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
  });
  const { owner } = await roles(deployment("A").guard);
  await openAs(page, owner, "A");
  await expect(page.getByText("Receipts written")).toBeVisible();
  expect(violations).toEqual([]);
  await expect(page.getByTestId("network-badge")).toHaveText("Local anvil · test network");
  await expect(page.getByText(owner)).toHaveCount(2); // header + Owner row
});

test("2. the owner edits a rule and sees the LimitsSet result", async ({ page }) => {
  const { guard } = deployment("A");
  const { owner } = await roles(guard);
  await openAs(page, owner, "A");
  await tab(page, "Rules").click();
  await page.getByLabel(/Per-order cap/).fill("450");
  await expect(page.getByRole("list", { name: "Changes" })).toHaveText("Per-order cap: 500 quote units → 450 quote units (tighter)");
  await signWrite(page, "Save limits", /Per-order cap: 500 quote units -> 450 quote units \(tighter\)/);
  await expect(page.getByRole("row", { name: /Per-order cap/ })).toContainText("450 quote units");
  const limits = await publicClient.readContract({ address: guard, abi: clawGuardAbi, functionName: "limits" });
  expect(limits.maxOrderNotional).toBe(450_000_000n);
  const logs = await publicClient.getContractEvents({ address: guard, abi: clawGuardAbi, eventName: "LimitsSet", fromBlock: 0n });
  expect(logs.at(-1)?.args.limits?.maxOrderNotional).toBe(450_000_000n);
});

test("3. pause: the next proposal is 'Blocked by your rule: agent is paused', then unpause", async ({ page }) => {
  const { guard } = deployment("B");
  const { owner } = await roles(guard);
  await openAs(page, owner, "B");
  await signWrite(page, "Pause the guard", /Now: running\. After: paused\./);
  await expect(page.getByText(/^Paused:/)).toBeVisible();
  const id = await agentProposesBtc(guard, 100_000n);
  await tab(page, "Receipts").click();
  await expect(page.getByRole("row", { name: new RegExp(`^${id} Order Blocked by your rule: agent is paused`) })).toBeVisible();
  await tab(page, "Guard").click();
  await signWrite(page, "Unpause the guard", /Now: paused\. After: running\./);
  await expect(page.getByText("Running", { exact: true })).toBeVisible();
});

test("4. the owner approves a held order and sees its second receipt", async ({ page }) => {
  const { guard } = deployment("B");
  const { owner } = await roles(guard);
  const id = await agentProposesBtc(guard, 700_000n); // 350 quote units, above the 300 threshold
  await openAs(page, owner, "B");
  await tab(page, "Pending").click();
  const card = page.getByRole("article", { name: `Held order ${id}` });
  await expect(card).toContainText("Needs your OK: this order is above your confirm threshold");
  await expect(card).toContainText("buy 0.007 BTC, limit price 50000, 1x leverage (order value 350 quote units)");
  // The held card leaves the page once the order is decided, so the proof is the Decided list.
  await signWrite(page, `Approve #${id}`, /The guard checks every other rule again now/, false);
  await expect(page.getByRole("list", { name: "Decided held orders" })).toContainText(
    `#${id} Needs your OK: this order is above your confirm threshold → Allowed: within your limits`,
  );
  await tab(page, "Receipts").click();
  await expect(page.getByRole("row", { name: new RegExp(`^${id} Order Allowed: within your limits`) })).toBeVisible();
});

test("5. the receipts tally for guard A matches the anvil demo (7 allowed, 5 blocked)", async ({ page }) => {
  await openAs(page, STRANGER, "A");
  await tab(page, "Receipts").click();
  await expect(page.getByTestId("tally")).toHaveText("12 receipts: 7 allowed, 5 blocked, 0 needed your OK.");
});

test("6. a wrong account never gets an enabled write button", async ({ page }) => {
  await openAs(page, STRANGER, "B");
  await expect(page.getByRole("button", { name: "Pause the guard", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Unpause the guard", exact: true })).toBeDisabled();
  await expect(page.getByText("Only the owner or the guardian can pause. Your wallet is neither.")).toBeVisible();
  await tab(page, "Rules").click();
  await page.getByLabel(/Per-order cap/).fill("1");
  await expect(page.getByRole("button", { name: "Save limits" })).toBeDisabled();
  await expect(page.getByText("Only the owner of this guard can do this. Your wallet is not the owner.").first()).toBeVisible();
});

test("7. try an order: the guard's own engine answers through eth_call, and nothing is sent", async ({ page }) => {
  const { guard } = deployment("A");
  const before = await publicClient.readContract({ address: guard, abi: clawGuardAbi, functionName: "nextId" });
  await openAs(page, STRANGER, "A"); // no owner rights needed: a dry run signs nothing
  await tab(page, "Try an order").click();
  await page.getByLabel(/^Market/).fill("DOGE");
  await page.getByLabel(/^Size/).fill("0.001");
  await page.getByLabel(/^Limit price/).fill("50000");
  await page.getByRole("button", { name: "Try it" }).click();
  const answer = page.getByRole("status", { name: "Dry run answer" });
  await expect(answer).toContainText("Blocked by your rule: market DOGE is not on your list");
  await page.getByLabel(/^Market/).fill("BTC");
  await page.getByLabel(/^Leverage/).fill("50");
  await page.getByRole("button", { name: "Try it" }).click();
  await expect(answer).toContainText("Blocked by your rule: leverage 50x is above your limit of 3x");
  await expect(answer).toContainText("nothing was signed or sent");
  const after = await publicClient.readContract({ address: guard, abi: clawGuardAbi, functionName: "nextId" });
  expect(after).toBe(before); // no receipt was written
});
